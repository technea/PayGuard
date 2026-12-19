import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveDomainIdentity, OFFICIAL_DOMAIN_RECORDS, FIRST_PARTY_LINKED_SERVICE_RECORDS } from "../src/domain-identity.mjs";
import { inspectThreatIntelligence, describeCoverage, clearThreatIntelligenceCacheForTests } from "../src/threat-intelligence.mjs";

const json = body => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const text = body => new Response(body, { status: 200 });
const down = () => new Response("nope", { status: 503 });

/** Feed stub. `fail` lists feed keys that answer 503. `block` adds hostnames to the ScamSniffer domain list. */
function feeds({ fail = [], block = [], fuzzy = [] } = {}) {
  return async url => {
    const u = String(url);
    if (u.includes("eth-phishing-detect")) return fail.includes("metamask") ? down() : json({ blacklist: [], whitelist: ["coinbase.com"], fuzzylist: fuzzy, tolerance: 1 });
    if (u.includes("blacklist/domains.json")) return fail.includes("scamDomains") ? down() : json(["unrelated-bad.example", ...block]);
    if (u.includes("blacklist/address.json")) return fail.includes("scamAddresses") ? down() : json(["0x" + "a".repeat(40)]);
    if (u.includes("phantom")) return fail.includes("phantom") ? down() : text("blocklist:\n  - url: other-bad.example\n");
    if (u.includes("api.llama.fi/protocols")) return fail.includes("defillama") ? down() : json([{ name: "Coinbase", slug: "coinbase", url: "https://www.coinbase.com", audits: "2", audit_links: ["https://example.com/audit.pdf"] }]);
    return down();
  };
}
const inspect = (url, opts) => { clearThreatIntelligenceCacheForTests(); return inspectThreatIntelligence(url, { fetchImpl: feeds(opts) }); };

test("partial coverage names the available and the unavailable sources and never says no lookup occurred", async () => {
  const intel = await inspect("https://www.coinbase.com/", { fail: ["phantom"] });
  assert.equal(intel.status, "PARTIAL");
  assert.deepEqual(intel.source_coverage, { available: 2, total: 3, contextual_available: 2, contextual_total: 2 });
  assert.equal(intel.coverage.complete, false);
  assert.match(intel.coverage.summary, /No exact match was returned by the 2 of 3 available domain blocklists/);
  assert.match(intel.coverage.summary, /Phantom blocklist \(UNAVAILABLE\)/);
  assert.match(intel.coverage.summary, /not safe/);
  assert.doesNotMatch(intel.coverage.summary, /has not been verified against a threat-intelligence service|no lookup/i);
  assert.deepEqual(intel.coverage.unavailable_sources.map(s => s.name), ["Phantom blocklist"]);
  assert.equal(intel.verdict, "UNKNOWN");
  assert.deepEqual(intel.coverage.domain_blocklists, { available: 2, total: 3 });
  assert.equal(intel.coverage.contextual_sources.available, 2);
});

test("complete coverage says all sources answered, and still claims no safety", async () => {
  const intel = await inspect("https://www.coinbase.com/");
  assert.equal(intel.status, "NO_MATCH");
  assert.equal(intel.coverage.complete, true);
  assert.match(intel.coverage.summary, /all 3 available domain blocklists/);
  assert.match(intel.coverage.summary, /not proof/);
  assert.equal(intel.coverage.unavailable_sources.length, 0);
});

test("with no source responding the result is unknown, not safe", async () => {
  const intel = await inspect("https://www.coinbase.com/", { fail: ["metamask", "scamDomains", "scamAddresses", "phantom", "defillama"] });
  assert.equal(intel.status, "UNAVAILABLE");
  assert.match(intel.coverage.summary, /unknown, not safe/);
});

test("DefiLlama directory match is INFO evidence, not a threat", async () => {
  const intel = await inspect("https://www.coinbase.com/");
  const finding = intel.findings.find(item => item.source === "DEFILLAMA");
  assert.equal(finding.severity, "INFO");
  assert.equal(finding.protocols[0].evidence_status, "PROTOCOL_DIRECTORY_MATCH");
  assert.equal(intel.matched, false);
  assert.match(intel.coverage.note, /not proof of safety/);
});

test("an exact malicious match is reported as KNOWN_MALICIOUS even for an official hostname", async () => {
  const intel = await inspect("https://www.coinbase.com/", { block: ["www.coinbase.com"] });
  assert.equal(intel.status, "MATCH");
  assert.equal(intel.verdict, "KNOWN_MALICIOUS");
  assert.equal(intel.allowlist_match, true, "the allowlist entry is context and does not override the match");
  const identity = resolveDomainIdentity({ hostname: "www.coinbase.com", threatIntelligence: intel });
  assert.equal(identity.status, "WITHHELD_SECURITY_EVIDENCE");
  assert.equal(identity.evidence.length, 0);
});

test("a lookalike signal withholds identity and is not a verified domain", async () => {
  const intel = await inspect("https://coinbaze.com/", { fuzzy: ["coinbase.com"] });
  assert.equal(intel.verdict, "SUSPICIOUS_LOOKALIKE");
  const identity = resolveDomainIdentity({ hostname: "coinbaze.com", threatIntelligence: intel });
  assert.equal(identity.status, "WITHHELD_SECURITY_EVIDENCE");
  assert.notEqual(identity.status, "OFFICIAL_DOMAIN_VERIFIED");
});

test("only an exact first-party-backed hostname is OFFICIAL_DOMAIN_VERIFIED", () => {
  const ok = resolveDomainIdentity({ hostname: "www.coinbase.com" });
  assert.equal(ok.status, "OFFICIAL_DOMAIN_VERIFIED");
  assert.equal(ok.organisation, "Coinbase");
  assert.match(ok.evidence[0].url, /^https:\/\/help\.coinbase\.com\//);
  assert.match(ok.evidence[0].statement, /https:\/\/www\.coinbase\.com/);
  assert.match(ok.basis, /not the safety of the page/);

  for (const host of ["evil.coinbase.com", "coinbase.com.evil.example", "login-coinbase.com", "www.coinbase.com.evil.io"]) {
    assert.notEqual(resolveDomainIdentity({ hostname: host }).status, "OFFICIAL_DOMAIN_VERIFIED", host);
  }
  for (const record of OFFICIAL_DOMAIN_RECORDS) {
    assert.ok(record.evidence.length > 0 && record.evidence.every(item => /^https:\/\//.test(item.url) && item.statement), "every verified record carries first-party evidence");
  }
});

test("Base-linked block explorers are recognized services, not Base-owned domains", () => {
  for (const host of ["mainnet.base.org", "sepolia.base.org", "basescan.org", "sepolia.basescan.org"]) {
    const identity = resolveDomainIdentity({ hostname: host });
    assert.equal(identity.status, "FIRST_PARTY_LINKED_SERVICE", host);
    assert.match(identity.basis, /does not establish domain ownership/);
  }
});

test("hostnames kept without first-party evidence are reported as unreviewed, never verified", () => {
  for (const host of ["coinbase.com", "wallet.coinbase.com"]) {
    assert.equal(resolveDomainIdentity({ hostname: host }).status, "KNOWN_REFERENCE_UNREVIEWED", host);
  }
});

test("Base’s first-party publication verifies base.org and bridge.base.org as official web properties", () => {
  for (const host of ["base.org", "bridge.base.org"]) {
    const identity = resolveDomainIdentity({ hostname: host });
    assert.equal(identity.status, "OFFICIAL_DOMAIN_VERIFIED", host);
    assert.equal(identity.organisation, "Base");
    assert.match(identity.evidence[0].url, /www\.base\.org\/blog\/open-sourcing-bases-contracts-and-frontend/);
    assert.match(identity.evidence[0].statement, /base\.org.*docs\.base\.org.*bridge\.base\.org/);
    assert.match(identity.basis, /not the safety of the page/);
  }
});

test("Base first-party identity stays separate from absent ecosystem-directory membership", () => {
  const identity = resolveDomainIdentity({
    hostname: "base.org",
    baseEcosystem: { is_part_of_base_ecosystem: false }
  });
  assert.equal(identity.status, "OFFICIAL_DOMAIN_VERIFIED");
  assert.equal(identity.directory_listing.status, "NOT_LISTED_OR_UNKNOWN");
});

test("an exact malicious match still withholds a Base first-party identity", () => {
  const identity = resolveDomainIdentity({
    hostname: "base.org",
    threatIntelligence: { status: "MATCH", matched: true, verdict: "KNOWN_MALICIOUS" }
  });
  assert.equal(identity.status, "WITHHELD_SECURITY_EVIDENCE");
  assert.equal(identity.evidence.length, 0);
});

test("Base directory membership alone is a listing, not verification", () => {
  const identity = resolveDomainIdentity({ hostname: "aerodrome.finance", baseEcosystem: { is_part_of_base_ecosystem: true } });
  assert.equal(identity.status, "BASE_DIRECTORY_LISTED");
  assert.equal(identity.directory_listing.status, "LISTED");
  assert.match(identity.basis, /not domain-ownership verification/);
  assert.ok(identity.never_proof.some(line => /DefiLlama/.test(line)));
});

test("context feed outages do not reduce domain blocklist coverage", async () => {
  clearThreatIntelligenceCacheForTests();
  const fetchImpl = async url => {
    const value = String(url);
    if (value.includes("eth-phishing-detect")) return json({ blacklist: [], whitelist: [], fuzzylist: [] });
    if (value.includes("blacklist/domains.json")) return json(["unrelated-bad.example"]);
    if (value.includes("blacklist/address.json")) return down();
    if (value.includes("phantom/blocklist")) return text("blocklist:\n  - url: unrelated-bad.example\n");
    if (value.includes("api.llama.fi/protocols")) return down();
    return down();
  };
  const intel = await inspectThreatIntelligence("https://clean-example.invalid", { fetchImpl });
  assert.equal(intel.status, "NO_MATCH");
  assert.deepEqual(intel.source_coverage, { available: 3, total: 3, contextual_available: 0, contextual_total: 2 });
  assert.equal(intel.coverage.complete, true);
  assert.deepEqual(intel.coverage.contextual_sources.unavailable_sources.map(item => item.name), [
    "ScamSniffer address database", "DefiLlama protocol directory"
  ]);
});

test("credential-bearing URLs are checked against their parsed hostname only", async () => {
  clearThreatIntelligenceCacheForTests();
  const requested = [];
  const fixture = feeds();
  const fetchImpl = async url => {
    requested.push(String(url));
    return fixture(url);
  };
  const intel = await inspectThreatIntelligence("https://coinbase.com:secret@evil.example/private?token=do-not-send", { fetchImpl });
  assert.equal(intel.host, "evil.example");
  assert.ok(requested.every(url => !url.includes("coinbase.com:secret")));
  assert.ok(requested.every(url => !url.includes("/private?token=")));
  assert.equal(intel.status, "NO_MATCH");
});

test("a security verdict from the analyzer also withholds identity", () => {
  for (const baseVerdict of ["SUSPICIOUS", "KNOWN_MALICIOUS"]) {
    assert.equal(resolveDomainIdentity({ hostname: "www.coinbase.com", baseVerdict }).status, "WITHHELD_SECURITY_EVIDENCE");
  }
});

test("describeCoverage counts a stale source as unavailable", () => {
  const sources = [
    { source: "metamask", name: "A", status: "AVAILABLE", freshness: "STALE", role: "DOMAIN_BLOCKLIST" },
    { source: "phantom", name: "B", status: "AVAILABLE", freshness: "FRESH", role: "DOMAIN_BLOCKLIST" }
  ];
  const c = describeCoverage(sources, false, false);
  assert.deepEqual(c.unavailable_sources.map(s => [s.name, s.status]), [["A", "STALE"]]);
});

test("URL Analysis page: identity is separate, listing is not green, missing records are informational", () => {
  const html = readFileSync(new URL("../public/assets/url-analysis.html", import.meta.url), "utf8");
  assert.match(html, /Domain identity \(separate from the security verdict\)/);
  assert.match(html, /Official domain verified \(first-party source\)/);
  assert.match(html, /Base directory listing, not verification/);
  assert.doesNotMatch(html, /\["expected","Part of Base ecosystem"\]/);
  assert.match(html, /a missing record is not malicious evidence/);
  assert.match(html, /threatIntel\.coverage\.summary/);
});

test("every evidence-backed official hostname is on the plugin's reference list (kept in sync, no cross-import)", async () => {
  const { BASE_OFFICIAL_DOMAINS, BASE_LINKED_SERVICE_HOSTNAMES, BASE_REFERENCE_HOSTNAMES } = await import("../src/plugin.mjs");
  for (const record of OFFICIAL_DOMAIN_RECORDS) {
    for (const host of record.hostnames) assert.ok(BASE_OFFICIAL_DOMAINS.includes(host), host);
  }
  for (const record of FIRST_PARTY_LINKED_SERVICE_RECORDS) {
    for (const host of record.hostnames) {
      assert.ok(BASE_LINKED_SERVICE_HOSTNAMES.includes(host), host);
      assert.ok(BASE_REFERENCE_HOSTNAMES.includes(host), host);
      assert.ok(!BASE_OFFICIAL_DOMAINS.includes(host), host);
    }
  }
});


test("Phantom blocklist loads from the canonical repository-root endpoint", async () => {
  clearThreatIntelligenceCacheForTests();
  const requested = [];
  const primary = "https://raw.githubusercontent.com/phantom/blocklist/refs/heads/master/blocklist.yaml";
  const obsolete = "https://raw.githubusercontent.com/phantom/blocklist/master/blocklist/blocklist.yaml";
  const fetchImpl = async url => {
    const value = String(url);
    requested.push(value);
    if (value.includes("eth-phishing-detect")) return json({ blacklist: [], whitelist: [], fuzzylist: [] });
    if (value.includes("blacklist/domains.json")) return json(["unrelated-bad.example"]);
    if (value.includes("blacklist/address.json")) return json(["0x" + "a".repeat(40)]);
    if (value === primary) return text('- url: phantom-bad.example\nversionTag: "0.13.0"\n');
    if (value.includes("api.llama.fi/protocols")) return json([{ name: "Example", url: "https://example.test" }]);
    return down();
  };
  const intel = await inspectThreatIntelligence("https://phantom-bad.example/", { fetchImpl });
  const phantom = intel.sources.find(source => source.source === "phantom");
  assert.ok(requested.includes(primary), "canonical Phantom URL must be requested");
  assert.ok(!requested.includes(obsolete), "obsolete nested path must never be requested");
  assert.equal(phantom.status, "AVAILABLE");
  assert.equal(phantom.freshness, "FRESH");
  assert.equal(phantom.count, 1);
  assert.equal(intel.verdict, "KNOWN_MALICIOUS");
  assert.equal(intel.findings.some(item => item.source === "PHANTOM" && item.matched_domain === "phantom-bad.example"), true);
});

test("Phantom CDN fallback uses the repository-root blocklist path", async () => {
  clearThreatIntelligenceCacheForTests();
  const requested = [];
  const primary = "https://raw.githubusercontent.com/phantom/blocklist/refs/heads/master/blocklist.yaml";
  const fallback = "https://cdn.jsdelivr.net/gh/phantom/blocklist@master/blocklist.yaml";
  const fetchImpl = async url => {
    const value = String(url);
    requested.push(value);
    if (value.includes("eth-phishing-detect")) return json({ blacklist: [], whitelist: [], fuzzylist: [] });
    if (value.includes("blacklist/domains.json")) return json(["unrelated-bad.example"]);
    if (value.includes("blacklist/address.json")) return json(["0x" + "a".repeat(40)]);
    if (value === primary) return down();
    if (value === fallback) return text('- url: phantom-bad.example\nversionTag: "0.13.0"\n');
    if (value.includes("api.llama.fi/protocols")) return json([{ name: "Example", url: "https://example.test" }]);
    return down();
  };
  const intel = await inspectThreatIntelligence("https://phantom-bad.example/", { fetchImpl });
  const phantom = intel.sources.find(source => source.source === "phantom");
  assert.ok(requested.includes(primary), "primary Phantom URL must be attempted first");
  assert.ok(requested.includes(fallback), "correct jsDelivr fallback URL must be attempted");
  assert.equal(phantom.status, "AVAILABLE");
  assert.equal(phantom.freshness, "FRESH");
  assert.equal(intel.verdict, "KNOWN_MALICIOUS");
});
