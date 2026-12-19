import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  lookupLocalBaseEcosystem, listLocalBaseEcosystemProjects, searchLocalBaseEcosystem, getLocalBaseEcosystemCatalogMetadata
} from "../src/base-ecosystem-catalog.mjs";
import { clearThreatIntelligenceCacheForTests } from "../src/threat-intelligence.mjs";

const CATALOG = JSON.parse(readFileSync(new URL("../data/base_ecosystem_catalog.json", import.meta.url), "utf8"));
const EXPECTED_PROJECTS = 596;
const EXPECTED_DOMAINS = 585;

test("all 596 directory entries are loaded, not just a first page", () => {
  const raw = CATALOG.domains.reduce((n, d) => n + d.projects.length, 0);
  assert.equal(raw, EXPECTED_PROJECTS, "the data file holds 596 project entries");
  assert.equal(listLocalBaseEcosystemProjects().length, EXPECTED_PROJECTS, "the loader exposes all 596");
  const meta = getLocalBaseEcosystemCatalogMetadata();
  assert.equal(meta.project_count, EXPECTED_PROJECTS);
  assert.equal(meta.domain_count, EXPECTED_DOMAINS);
  assert.equal(CATALOG.project_count, EXPECTED_PROJECTS);
  assert.equal(new Set(CATALOG.domains.map(d => d.registered_domain)).size, EXPECTED_DOMAINS, "no duplicate registered domains");
});

test("catalog keys and hosts are clean (no whitespace, lower case)", () => {
  for (const d of CATALOG.domains) {
    assert.equal(d.registered_domain, d.registered_domain.trim().toLowerCase(), d.registered_domain);
    for (const host of d.hosts) assert.equal(host, host.trim().toLowerCase(), host);
    for (const p of d.projects) assert.equal(p.url, p.url.trim(), p.url);
  }
});

test("every one of the 596 entries is eligible: its own URL resolves to BASE_ECOSYSTEM_VERIFIED", () => {
  const failures = [];
  let checked = 0;
  for (const d of CATALOG.domains) {
    for (const p of d.projects) {
      checked += 1;
      const r = lookupLocalBaseEcosystem(p.url);
      if (!r || r.status !== "BASE_ECOSYSTEM_VERIFIED" || r.registered_domain !== d.registered_domain || r.is_part_of_base_ecosystem !== true) {
        failures.push(`${p.name} ${p.url} -> ${r && r.status}/${r && r.registered_domain}`);
      }
    }
  }
  assert.equal(checked, EXPECTED_PROJECTS);
  assert.deepEqual(failures, []);
});

test("every listed hostname and a supported subdomain of every listed domain verify", () => {
  for (const d of CATALOG.domains) {
    for (const host of d.hosts) {
      assert.equal(lookupLocalBaseEcosystem(`https://${host}/`).status, "BASE_ECOSYSTEM_VERIFIED", host);
    }
    assert.equal(lookupLocalBaseEcosystem(`https://app.sub.${d.registered_domain}/path?x=1`).status, "BASE_ECOSYSTEM_VERIFIED", d.registered_domain);
  }
});

test("every entry is searchable by name and by domain", () => {
  const rows = listLocalBaseEcosystemProjects();
  const missing = [];
  for (const row of rows) {
    const byName = searchLocalBaseEcosystem(row.name, { limit: 700 }).results;
    if (!byName.some(hit => hit.name === row.name && hit.registered_domain === row.registered_domain)) missing.push("name:" + row.name);
    const byDomain = searchLocalBaseEcosystem(row.registered_domain, { limit: 700 }).results;
    if (!byDomain.some(hit => hit.name === row.name && hit.registered_domain === row.registered_domain)) missing.push("domain:" + row.registered_domain);
  }
  assert.deepEqual(missing, []);
  const hit = searchLocalBaseEcosystem("aerodrome").results[0];
  assert.equal(hit.status, "BASE_ECOSYSTEM_VERIFIED");
  assert.equal(hit.security_verdict, "SAFE");
  assert.deepEqual(searchLocalBaseEcosystem("").results, []);
  assert.deepEqual(searchLocalBaseEcosystem("zzzz-not-a-listed-project-zzzz").results, []);
});

test("unlisted domains are never marked verified, including shared hosting and lookalikes", () => {
  for (const url of [
    "https://example.com/", "https://aerodrome.finance.evil.io/", "https://aerodrome-finance.com/", "https://aerodromefinance.xyz/",
    "https://vercel.app/", "https://some-other-site.vercel.app/", "https://evil.f1337.vercel.app.attacker.io/", "https://base.org/", "https://www.base.org/",
    "https://github.io/", "https://notlisted.github.io/"
  ]) {
    const r = lookupLocalBaseEcosystem(url);
    assert.notEqual(r && r.status, "BASE_ECOSYSTEM_VERIFIED", url);
    assert.ok(!r || r.is_part_of_base_ecosystem === false, url);
  }
  // F1337 is a listed project on a shared host: only that host (and its subdomains) is listed, not all of vercel.app.
  assert.equal(lookupLocalBaseEcosystem("https://f1337.vercel.app/").status, "BASE_ECOSYSTEM_VERIFIED");
});

test("the listed status confirms directory membership without claiming first-party ownership", () => {
  const r = lookupLocalBaseEcosystem("https://morpho.org/");
  assert.equal(r.status, "BASE_ECOSYSTEM_VERIFIED");
  assert.equal(r.verified_official, false);
  assert.equal(r.verification_scope, "BASE_ECOSYSTEM_DIRECTORY_MEMBERSHIP");
  assert.match(r.note, /does not prove domain ownership/);
});

// ----- route level: membership stays separate from the security verdict -----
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

test("a listed domain is SAFE when threat coverage is partial and no threat hit exists", async () => {
  const { body } = await analyze("https://aerodrome.finance/");
  assert.equal(body.baseEcosystem.status, "BASE_ECOSYSTEM_VERIFIED");
  assert.equal(body.verdict, "SAFE");
  assert.equal(body.riskLevel, "LOW");
  assert.notEqual(body.domainIdentity.status, "OFFICIAL_DOMAIN_VERIFIED");
  const membership = body.checks.find(c => c.id === "base_ecosystem_membership");
  assert.equal(membership.severity, "info");
  assert.match(membership.detail, /SAFE/);
});

test("a listed domain with an exact malicious match remains KNOWN_MALICIOUS / CRITICAL", async () => {
  const { body } = await analyze("https://aerodrome.finance/", { block: ["aerodrome.finance"] });
  assert.equal(body.baseEcosystem.status, "BASE_ECOSYSTEM_VERIFIED");
  assert.equal(body.verdict, "KNOWN_MALICIOUS");
  assert.equal(body.riskLevel, "CRITICAL");
  assert.equal(body.domainIdentity.status, "WITHHELD_SECURITY_EVIDENCE");
});

test("a phishing lookalike of a listed domain is not verified", async () => {
  const { body } = await analyze("https://aerodrome-finance.com/");
  assert.notEqual(body.baseEcosystem?.status, "BASE_ECOSYSTEM_VERIFIED");
  assert.notEqual(body.domainIdentity.status, "OFFICIAL_DOMAIN_VERIFIED");
});

test("exact first-party Base hostnames are SAFE even when absent from the ecosystem directory", async () => {
  for (const host of ["base.org", "www.base.org", "bridge.base.org", "docs.base.org"]) {
    const { body } = await analyze("https://" + host + "/");
    assert.equal(body.domainIdentity.status, "OFFICIAL_DOMAIN_VERIFIED", host);
    assert.equal(body.domainIdentity.organisation, "Base", host);
    assert.equal(body.verdict, "SAFE", host);
    assert.equal(body.riskLevel, "LOW", host);
    assert.ok(body.checks.some(item => item.id === "first_party_base_domain_safe_policy" && item.status === "pass"), host);
  }
  const { body } = await analyze("https://base.org/");
  assert.equal(body.baseEcosystem.status, "NOT_LISTED_IN_BASE_ECOSYSTEM_DIRECTORY");
});

test("GET /api/base-ecosystem/search returns listed entries with SAFE policy verdict", async () => {
  const port = server.address().port;
  const res = await realFetch(`http://127.0.0.1:${port}/api/base-ecosystem/search?q=aerodrome`);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.ok(body.total >= 1);
  assert.equal(body.results[0].status, "BASE_ECOSYSTEM_VERIFIED");
  assert.equal(body.results[0].security_verdict, "SAFE");
  assert.match(body.note, /SAFE policy verdict/);
  const empty = await (await realFetch(`http://127.0.0.1:${port}/api/base-ecosystem/search?q=zzzznotlisted`)).json();
  assert.equal(empty.total, 0);
});

test("URL Analysis page labels: BASE ECOSYSTEM VERIFIED with INFO · VERIFIED; first-party non-entry labelled", () => {
  const html = readFileSync(new URL("../public/assets/url-analysis.html", import.meta.url), "utf8");
  assert.match(html, /BASE ECOSYSTEM VERIFIED/);
  assert.match(html, /SAFE · Base ecosystem registered/);
  assert.match(html, /INFO · VERIFIED/);
  assert.match(html, /NOT A DIRECTORY ENTRY/);
  assert.match(html, /OFFICIAL DOMAIN VERIFIED · NOT A DIRECTORY ENTRY/);
  assert.match(html, /Separate from the security verdict/);
});

// ----- finding status rules -----
const finding = (body, id) => body.checks.find(c => c.id === id);

test("base.org: first-party identity VERIFIED, directory NOT LISTED, no INFO UNKNOWN finding", async () => {
  const { body } = await analyze("https://base.org/");
  const identity = finding(body, "first_party_base_domain_identity");
  assert.deepEqual([identity.severity, identity.status], ["info", "verified"]);
  const membership = finding(body, "base_ecosystem_membership");
  assert.deepEqual([membership.severity, membership.status], ["info", "not_listed"]);
  assert.equal(body.checks.filter(c => c.severity === "info" && c.status === "unknown" && /base_ecosystem|first_party/.test(c.id)).length, 0);
  assert.equal(body.verdict, "SAFE");
  assert.equal(body.riskLevel, "LOW");
  assert.ok(finding(body, "first_party_base_domain_safe_policy"));
});

test("morpho.org: ecosystem membership VERIFIED, no first-party identity finding", async () => {
  const { body } = await analyze("https://morpho.org/");
  const membership = finding(body, "base_ecosystem_membership");
  assert.deepEqual([membership.severity, membership.status], ["info", "verified"]);
  assert.equal(finding(body, "first_party_base_domain_identity"), undefined);
});

test("an unlisted domain is NOT LISTED, never VERIFIED", async () => {
  const { body } = await analyze("https://example.com/");
  const membership = finding(body, "base_ecosystem_membership");
  assert.deepEqual([membership.severity, membership.status], ["info", "not_listed"]);
  assert.equal(finding(body, "first_party_base_domain_identity"), undefined);
});

test("a listed domain with an exact malicious match keeps the malicious security verdict", async () => {
  const { body } = await analyze("https://morpho.org/", { block: ["morpho.org"] });
  assert.equal(finding(body, "base_ecosystem_membership").status, "verified");
  assert.equal(body.verdict, "KNOWN_MALICIOUS");
  assert.equal(body.riskLevel, "CRITICAL");
});

test("an unavailable catalog lookup stays UNKNOWN", async () => {
  const { body } = await analyze("https://vercel.app/");
  assert.equal(body.baseEcosystem ?? null, null);
  const membership = finding(body, "base_ecosystem_membership");
  assert.deepEqual([membership.severity, membership.status], ["info", "unknown"]);
});

test("page renders verified and not_listed without turning them into OBSERVED or UNKNOWN", () => {
  const html = readFileSync(new URL("../public/assets/url-analysis.html", import.meta.url), "utf8");
  assert.match(html, /status === "verified" && severity === "info"\) return "expected"/);
  assert.match(html, /status === "not_listed"\) return "notchecked"/);
  assert.match(html, /first-party Base domain identity/);
});
