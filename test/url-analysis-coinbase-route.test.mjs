import test from "node:test";
import assert from "node:assert/strict";
import { clearThreatIntelligenceCacheForTests } from "../src/threat-intelligence.mjs";

const { server } = await import("../server.mjs");
const realFetch = globalThis.fetch;
const json = body => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const bad = () => new Response("x", { status: 503 });

function stubFeeds({ fail = [], block = [] } = {}) {
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith("http://127.0.0.1")) return realFetch(url, init);
    if (u.includes("eth-phishing-detect")) return fail.includes("metamask") ? bad() : json({ blacklist: [], whitelist: [], fuzzylist: [], tolerance: 1 });
    if (u.includes("blacklist/domains.json")) return json(["unrelated-bad.example", ...block]);
    if (u.includes("blacklist/address.json")) return json(["0x" + "a".repeat(40)]);
    if (u.includes("api.llama.fi/protocols")) return json([{ name: "Coinbase", slug: "coinbase", url: "https://www.coinbase.com", audits: "2" }]);
    return bad();
  };
}

async function analyze(url, feedOptions) {
  clearThreatIntelligenceCacheForTests();
  stubFeeds(feedOptions);
  const port = server.address().port;
  const res = await realFetch(`http://127.0.0.1:${port}/api/analyze-url`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
  return { status: res.status, body: await res.json() };
}

test.before(() => new Promise(resolve => server.listen(0, "127.0.0.1", resolve)));
test.after(async () => { globalThis.fetch = realFetch; await new Promise(resolve => server.close(resolve)); });

test("Coinbase with one of two domain blocklists: honest coverage, separate identity, verdict stays UNVERIFIED/UNKNOWN", async () => {
  const { status, body } = await analyze("https://www.coinbase.com/", { fail: ["metamask"] });
  assert.equal(status, 200);
  assert.equal(body.verdict, "UNVERIFIED");
  assert.equal(body.riskLevel, "UNKNOWN");
  assert.equal(body.threatIntelligence.status, "PARTIAL");
  assert.deepEqual(body.threatIntelligence.source_coverage, { available: 1, total: 2, contextual_available: 2, contextual_total: 2 });
  assert.deepEqual(body.threatIntelligence.coverage.domain_blocklists, { available: 1, total: 2 });
  assert.deepEqual(body.threatIntelligence.coverage.contextual_sources.available_sources, ["ScamSniffer address database", "DefiLlama protocol directory"]);
  assert.match(body.summary, /No exact match was returned by the 1 of 2 available domain blocklists/);
  assert.match(body.summary, /MetaMask eth-phishing-detect \(UNAVAILABLE\)/);
  assert.doesNotMatch(body.summary, /has not been verified against a threat-intelligence service/);
  assert.equal(body.domainIdentity.status, "OFFICIAL_DOMAIN_VERIFIED");
  assert.equal(body.domainIdentity.organisation, "Coinbase");
  assert.ok(body.checks.some(c => c.id === "threat_intelligence_coverage" && c.status === "unknown"));
  const membership = body.checks.find(c => c.id === "base_ecosystem_membership");
  assert.match(membership.detail, /not a security or ownership verification/);
});

test("complete domain-blocklist coverage with no match stays UNVERIFIED/UNKNOWN", async () => {
  const { body } = await analyze("https://www.coinbase.com/");
  assert.equal(body.threatIntelligence.status, "NO_MATCH");
  assert.equal(body.threatIntelligence.source_coverage.available, 2);
  assert.equal(body.threatIntelligence.source_coverage.total, 2);
  assert.equal(body.verdict, "UNVERIFIED");
  assert.equal(body.riskLevel, "UNKNOWN");
  assert.match(body.summary, /No exact match was returned by all 2 available domain blocklists/);
  assert.match(body.summary, /not proof that the site is safe or genuine/i);
  assert.match(body.summary, /remains UNVERIFIED \/ UNKNOWN/i);
  assert.ok(body.checks.some(check => check.id === "threat_intelligence_coverage" && check.status === "observed"));
  assert.equal(body.domainIdentity.status, "OFFICIAL_DOMAIN_VERIFIED");
});

test("an exact malicious match overrides an official-domain record", async () => {
  const { body } = await analyze("https://www.coinbase.com/", { block: ["www.coinbase.com"] });
  assert.equal(body.verdict, "KNOWN_MALICIOUS");
  assert.equal(body.riskLevel, "CRITICAL");
  assert.equal(body.domainIdentity.status, "WITHHELD_SECURITY_EVIDENCE");
  assert.equal(body.domainIdentity.evidence.length, 0);
});

test("a subdomain or lookalike of Coinbase is not verified", async () => {
  for (const url of ["https://evil.coinbase.com/", "https://coinbase.com.evil.example/", "https://c0inbase.com/"]) {
    const { body } = await analyze(url, { fail: ["metamask"] });
    assert.notEqual(body.domainIdentity.status, "OFFICIAL_DOMAIN_VERIFIED", url);
    assert.equal(body.isOfficialBaseProject, false, url);
  }
});

test("Base directory membership alone is a listing: UNVERIFIED verdict, no verified identity", async () => {
  const { body } = await analyze("https://aerodrome.finance/", { fail: ["metamask"] });
  assert.equal(body.baseEcosystem?.is_part_of_base_ecosystem, true);
  assert.equal(body.domainIdentity.status, "BASE_DIRECTORY_LISTED");
  assert.equal(body.verdict, "UNVERIFIED");
  assert.equal(body.riskLevel, "UNKNOWN");
});

test("a URL with embedded credentials still gets the analyzer verdict instead of a 422", async () => {
  const { status, body } = await analyze("https://www.coinbase.com@evil.example/");
  assert.equal(status, 200);
  assert.equal(body.verdict, "SUSPICIOUS");
  assert.equal(body.threatIntelligence.status, "NO_MATCH");
  assert.equal(body.threatIntelligence.host, "evil.example");
  assert.equal(body.verdict, "SUSPICIOUS");
  assert.equal(body.threatIntelligence.source_coverage.available, 2);
  assert.match(body.threatIntelligence.coverage.summary, /not proof that the site is safe/);
  assert.notEqual(body.domainIdentity.status, "OFFICIAL_DOMAIN_VERIFIED");
});

test("base.org is first-party verified while incomplete threat coverage keeps the verdict unknown", async () => {
  const { body } = await analyze("https://base.org/", { fail: ["metamask"] });
  assert.equal(body.domainIdentity.status, "OFFICIAL_DOMAIN_VERIFIED");
  assert.equal(body.domainIdentity.organisation, "Base");
  assert.equal(body.isOfficialBaseProject, true);
  assert.equal(body.referenceListed, true);
  assert.equal(body.baseEcosystem?.is_part_of_base_ecosystem, false);
  assert.equal(body.baseEcosystem?.status, "NOT_LISTED_IN_BASE_ECOSYSTEM_DIRECTORY");
  assert.equal(body.verdict, "UNVERIFIED");
  assert.equal(body.riskLevel, "UNKNOWN");
  const membership = body.checks.find(item => item.id === "base_ecosystem_membership");
  assert.equal(membership.status, "not_listed");
  assert.match(membership.detail, /does not negate first-party domain identity/);
  const identityFinding = body.checks.find(item => item.id === "first_party_base_domain_identity");
  assert.equal(identityFinding.status, "verified");
});

test("an exact malicious match still overrides base.org first-party identity", async () => {
  const { body } = await analyze("https://base.org/", { block: ["base.org"] });
  assert.equal(body.verdict, "KNOWN_MALICIOUS");
  assert.equal(body.riskLevel, "CRITICAL");
  assert.equal(body.domainIdentity.status, "WITHHELD_SECURITY_EVIDENCE");
  assert.equal(body.domainIdentity.evidence.length, 0);
  assert.equal(body.isOfficialBaseProject, false);
});

test("one unavailable domain blocklist keeps partial coverage and the verdict unknown", async () => {
  const { body } = await analyze("https://www.coinbase.com/", { fail: ["metamask"] });
  assert.equal(body.threatIntelligence.status, "PARTIAL");
  assert.equal(body.verdict, "UNVERIFIED");
  assert.equal(body.riskLevel, "UNKNOWN");
});


test("Base first-party identity with complete no-match coverage remains UNKNOWN risk", async () => {
  const { body } = await analyze("https://base.org/");
  assert.equal(body.threatIntelligence.status, "NO_MATCH");
  assert.equal(body.verdict, "UNVERIFIED");
  assert.equal(body.riskLevel, "UNKNOWN");
  assert.equal(body.domainIdentity.status, "OFFICIAL_DOMAIN_VERIFIED");
  assert.match(body.summary, /no-match results do not establish domain legitimacy or page safety/i);
});
