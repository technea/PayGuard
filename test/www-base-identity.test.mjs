import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveDomainIdentity, OFFICIAL_DOMAIN_RECORDS } from "../src/domain-identity.mjs";
import { clearThreatIntelligenceCacheForTests } from "../src/threat-intelligence.mjs";

const { server } = await import("../server.mjs");
const realFetch = globalThis.fetch;
const json = body => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const bad = () => new Response("x", { status: 503 });

function stubFeeds({ block = [] } = {}) {
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith("http://127.0.0.1")) return realFetch(url, init);
    if (u.includes("eth-phishing-detect")) return bad();
    if (u.includes("blacklist/domains.json")) return json(["unrelated-bad.example", ...block]);
    if (u.includes("blacklist/address.json")) return json(["0x" + "a".repeat(40)]);
    return bad();
  };
}
async function analyze(url, feeds) {
  clearThreatIntelligenceCacheForTests();
  stubFeeds(feeds);
  const res = await realFetch(`http://127.0.0.1:${server.address().port}/api/analyze-url`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
  return { status: res.status, body: await res.json() };
}
test.before(() => new Promise(resolve => server.listen(0, "127.0.0.1", resolve)));
test.after(async () => { globalThis.fetch = realFetch; await new Promise(resolve => server.close(resolve)); });

test("www.base.org is OFFICIAL_DOMAIN_VERIFIED with the Base homepage as evidence", () => {
  const identity = resolveDomainIdentity({ hostname: "www.base.org" });
  assert.equal(identity.status, "OFFICIAL_DOMAIN_VERIFIED");
  assert.equal(identity.organisation, "Base");
  assert.ok(identity.evidence.some(e => e.url === "https://www.base.org/"));
});

test("base.org and bridge.base.org behave as before", () => {
  for (const host of ["base.org", "bridge.base.org", "docs.base.org"]) {
    const identity = resolveDomainIdentity({ hostname: host });
    assert.equal(identity.status, "OFFICIAL_DOMAIN_VERIFIED", host);
    assert.match(identity.evidence[0].url, /^https:\/\/(www|docs)\.base\.org\//);
  }
});

test("no wildcard: only explicitly verified base.org hostnames are verified", () => {
  for (const host of ["www.base.org.evil.io", "evil-base.org", "wwwbase.org", "app.base.org", "x.www.base.org", "learn.base.org", "api.base.org"]) {
    assert.notEqual(resolveDomainIdentity({ hostname: host }).status, "OFFICIAL_DOMAIN_VERIFIED", host);
  }
  const hosts = OFFICIAL_DOMAIN_RECORDS.flatMap(r => r.hostnames);
  assert.ok(hosts.every(h => !h.startsWith("*")));
});

test("a malicious match for www.base.org withholds identity", () => {
  const identity = resolveDomainIdentity({
    hostname: "www.base.org",
    threatIntelligence: { status: "MATCH", matched: true, verdict: "KNOWN_MALICIOUS" }
  });
  assert.equal(identity.status, "WITHHELD_SECURITY_EVIDENCE");
});

test("a suspicious lookalike verdict withholds identity", () => {
  const identity = resolveDomainIdentity({ hostname: "www.base.org", baseVerdict: "SUSPICIOUS" });
  assert.notEqual(identity.status, "OFFICIAL_DOMAIN_VERIFIED");
});

test("plugin and domain-identity registries stay synchronized for Base hostnames", async () => {
  const { BASE_OFFICIAL_DOMAINS } = await import("../src/plugin.mjs");
  const isBaseOrg = h => h === "base.org" || h.endsWith(".base.org");
  const identityHosts = OFFICIAL_DOMAIN_RECORDS.flatMap(r => r.hostnames).filter(isBaseOrg).sort();
  assert.deepEqual(BASE_OFFICIAL_DOMAINS.filter(isBaseOrg).sort(), identityHosts);
  assert.ok(BASE_OFFICIAL_DOMAINS.includes("www.base.org"));
  const src = readFileSync(new URL("../src/plugin.mjs", import.meta.url), "utf8");
  assert.match(src, /hostnames: \["base\.org", "www\.base\.org", "bridge\.base\.org"\]/);
  assert.match(src, /url: "https:\/\/www\.base\.org\/"/);
});

test("route: www.base.org is first-party VERIFIED and SAFE while directory membership stays separate", async () => {
  const { body } = await analyze("https://www.base.org/");
  assert.equal(body.domainIdentity.status, "OFFICIAL_DOMAIN_VERIFIED");
  assert.equal(body.baseEcosystem.status, "NOT_LISTED_IN_BASE_ECOSYSTEM_DIRECTORY");
  const identity = body.checks.find(c => c.id === "first_party_base_domain_identity");
  const membership = body.checks.find(c => c.id === "base_ecosystem_membership");
  assert.deepEqual([identity.severity, identity.status], ["info", "verified"]);
  assert.deepEqual([membership.severity, membership.status], ["info", "not_listed"]);
  assert.equal(body.verdict, "SAFE");
  assert.equal(body.riskLevel, "LOW");
  assert.ok(body.checks.some(c => c.id === "first_party_base_domain_safe_policy" && c.status === "pass"));
  assert.ok(body.checks.some(c => c.id === "threat_intelligence_coverage"));
});

test("route: lookalike www.base.org.evil.io is never verified", async () => {
  const { body } = await analyze("https://www.base.org.evil.io/");
  assert.notEqual(body.domainIdentity.status, "OFFICIAL_DOMAIN_VERIFIED");
  assert.equal(body.checks.find(c => c.id === "first_party_base_domain_identity"), undefined);
});

test("route: exact malicious match for www.base.org stays malicious and withholds identity", async () => {
  const { body } = await analyze("https://www.base.org/", { block: ["www.base.org"] });
  assert.equal(body.verdict, "KNOWN_MALICIOUS");
  assert.equal(body.domainIdentity.status, "WITHHELD_SECURITY_EVIDENCE");
});
