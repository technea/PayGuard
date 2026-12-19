import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveDomainIdentity, OFFICIAL_DOMAIN_RECORDS } from "../src/domain-identity.mjs";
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
  assert.deepEqual(intel.source_coverage, { available: 4, total: 5 });
  assert.equal(intel.coverage.complete, false);
  assert.match(intel.coverage.summary, /No exact match was returned by the 4 available sources/);
  assert.match(intel.coverage.summary, /Phantom blocklist \(UNAVAILABLE\)/);
  assert.match(intel.coverage.summary, /not safe/);
  assert.doesNotMatch(intel.coverage.summary, /has not been verified against a threat-intelligence service|no lookup/i);
  assert.deepEqual(intel.coverage.unavailable_sources.map(s => s.name), ["Phantom blocklist"]);
  assert.equal(intel.verdict, "UNKNOWN");
  assert.deepEqual(intel.coverage.domain_blocklists, { available: 2, total: 3 });
});

test("complete coverage says all sources answered, and still claims no safety", async () => {
  const intel = await inspect("https://www.coinbase.com/");
  assert.equal(intel.status, "NO_MATCH");
  assert.equal(intel.coverage.complete, true);
  assert.match(intel.coverage.summary, /any of the 5 sources/);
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

test("hostnames kept without first-party evidence are reported as unreviewed, never verified", () => {
  for (const host of ["coinbase.com", "base.org", "wallet.coinbase.com"]) {
    assert.equal(resolveDomainIdentity({ hostname: host }).status, "KNOWN_REFERENCE_UNREVIEWED", host);
  }
});

test("Base directory membership alone is a listing, not verification", () => {
  const identity = resolveDomainIdentity({ hostname: "aerodrome.finance", baseEcosystem: { is_part_of_base_ecosystem: true } });
  assert.equal(identity.status, "BASE_DIRECTORY_LISTED");
  assert.equal(identity.directory_listing.status, "LISTED");
  assert.match(identity.basis, /not domain-ownership verification/);
  assert.ok(identity.never_proof.some(line => /DefiLlama/.test(line)));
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
  const { BASE_OFFICIAL_DOMAINS } = await import("../src/plugin.mjs");
  for (const record of OFFICIAL_DOMAIN_RECORDS) {
    for (const host of record.hostnames) assert.ok(BASE_OFFICIAL_DOMAINS.includes(host), host);
  }
});
