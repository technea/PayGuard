import test from "node:test";
import assert from "node:assert/strict";
import {
  inspectThreatIntelligence,
  inspectThreatAddress,
  getThreatIntelligenceSourceStatus,
  clearThreatIntelligenceCacheForTests
} from "../src/threat-intelligence.mjs";

const address = "0x1111111111111111111111111111111111111111";
function fixtureFetch({ unavailable = false } = {}) {
  return async url => {
    if (unavailable) return new Response("offline", { status: 503 });
    const value = String(url);
    if (value.includes("eth-phishing-detect")) return Response.json({
      blacklist: ["bad.example"], whitelist: ["safe.example"], fuzzylist: ["metamask.io"]
    });
    if (value.includes("scam-database") && value.endsWith("domains.json")) return Response.json(["scam.example"]);
    if (value.includes("scam-database") && value.endsWith("address.json")) return Response.json([address]);
    if (value.endsWith("/protocols")) return Response.json([
      { name: "Example Protocol", slug: "example-protocol", url: "https://protocol.example", category: "DEX" }
    ]);
    if (value.endsWith("/protocol/example-protocol")) return Response.json({
      name: "Example Protocol", url: "https://protocol.example", audits: "2",
      audit_links: ["https://auditor.example/report"]
    });
    return new Response("not found", { status: 404 });
  };
}

test("MetaMask allowlist never suppresses an exact blocklist match", async () => {
  clearThreatIntelligenceCacheForTests();
  const result = await inspectThreatIntelligence("https://bad.example", { fetchImpl: fixtureFetch() });
  assert.equal(result.allowlist_match, false);
  assert.equal(result.status, "MATCH");
  assert.match(result.allowlist_note, /never overrides/i);
});

test("MetaMask fuzzylist produces lookalike evidence without claiming a blocklist match", async () => {
  clearThreatIntelligenceCacheForTests();
  const result = await inspectThreatIntelligence("https://metamaskl.io", { fetchImpl: fixtureFetch() });
  assert.equal(result.status, "NO_MATCH");
  assert.equal(result.verdict, "SUSPICIOUS_LOOKALIKE");
  assert.ok(result.findings.some(item => item.type === "FUZZY_LOOKALIKE_MATCH"));
});

test("DefiLlama detail metadata exposes audit references without marking a protocol verified", async () => {
  clearThreatIntelligenceCacheForTests();
  const result = await inspectThreatIntelligence("https://protocol.example", { fetchImpl: fixtureFetch() });
  const finding = result.findings.find(item => item.source === "DEFILLAMA");
  assert.ok(finding);
  assert.equal(finding.protocols[0].audit_status, "AUDIT_REFERENCES_AVAILABLE");
  assert.deepEqual(finding.protocols[0].audit_links, ["https://auditor.example/report"]);
  assert.equal(finding.protocols[0].evidence_status, "PROTOCOL_DIRECTORY_MATCH");
  assert.equal(Object.hasOwn(finding.protocols[0], "verified"), false);
});

test("ScamSniffer address endpoint matches exact normalized EVM addresses", async () => {
  clearThreatIntelligenceCacheForTests();
  const result = await inspectThreatAddress(address.toUpperCase().replace("0X", "0x"), { fetchImpl: fixtureFetch() });
  assert.equal(result.status, "MATCH");
  assert.equal(result.verdict, "KNOWN_MALICIOUS");
  assert.equal(result.address, address);
});

test("partial threat-intelligence coverage is PARTIAL, never NO_MATCH", async () => {
  clearThreatIntelligenceCacheForTests();
  const fetchImpl = async url => {
    const value = String(url);
    if (value.includes("eth-phishing-detect")) return new Response("offline", { status: 503 });
    if (value.includes("scam-database") && value.endsWith("domains.json")) return Response.json(["scam.example"]);
    if (value.includes("scam-database") && value.endsWith("address.json")) return Response.json([]);
    if (value.endsWith("/protocols")) return Response.json([{ name: "Example", slug: "example", url: "https://example.org" }]);
    if (value.endsWith("/protocol/example")) return Response.json({ name: "Example", url: "https://example.org" });
    return new Response("not found", { status: 404 });
  };
  const result = await inspectThreatIntelligence("https://clean-example.invalid", { fetchImpl });
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.verdict, "UNKNOWN");
  assert.deepEqual(result.source_coverage, { available: 1, total: 2, contextual_available: 1, contextual_total: 2 });
});

test("feed outage returns UNAVAILABLE and never a clean verdict", async () => {
  clearThreatIntelligenceCacheForTests();
  const result = await inspectThreatIntelligence("https://unknown.example", { fetchImpl: fixtureFetch({ unavailable: true }) });
  assert.equal(result.status, "UNAVAILABLE");
  assert.equal(result.verdict, "UNKNOWN");
  assert.deepEqual(result.source_coverage, { available: 0, total: 2, contextual_available: 0, contextual_total: 2 });
  const status = await getThreatIntelligenceSourceStatus({ fetchImpl: fixtureFetch({ unavailable: true }) });
  assert.deepEqual(status.map(item => item.source), ["metamask", "scamsnifferDomains", "scamsnifferAddresses", "defillama"]);
  assert.ok(status.every(item => item.status === "UNAVAILABLE"));
});

test("credential-bearing URLs are reduced to the hostname before feed lookups", async () => {
  clearThreatIntelligenceCacheForTests();
  const requested = [];
  const fixture = fixtureFetch();
  const fetchImpl = async url => {
    requested.push(String(url));
    return fixture(url);
  };
  const result = await inspectThreatIntelligence("https://user:password@evil.example/private?token=secret", { fetchImpl });
  assert.equal(result.host, "evil.example");
  assert.ok(requested.every(url => !url.includes("user:password")));
  assert.ok(requested.every(url => !url.includes("/private?token=")));
});

test("context feed outages do not make complete domain blocklist coverage PARTIAL", async () => {
  clearThreatIntelligenceCacheForTests();
  const fetchImpl = async url => {
    const value = String(url);
    if (value.includes("eth-phishing-detect")) return Response.json({ blacklist: [], whitelist: [], fuzzylist: [] });
    if (value.includes("scam-database") && value.endsWith("domains.json")) return Response.json(["unrelated-bad.example"]);
    if (value.includes("scam-database") && value.endsWith("address.json")) return new Response("offline", { status: 503 });
    if (value.includes("phantom/blocklist")) return new Response("blocklist:\n  - url: unrelated-bad.example\n", { status: 200 });
    if (value.endsWith("/protocols")) return new Response("offline", { status: 503 });
    return new Response("not found", { status: 404 });
  };
  const result = await inspectThreatIntelligence("https://clean-example.invalid", { fetchImpl });
  assert.equal(result.status, "NO_MATCH");
  assert.equal(result.source_coverage.available, 2);
  assert.equal(result.source_coverage.total, 2);
  assert.equal(result.source_coverage.contextual_available, 0);
  assert.equal(result.source_coverage.contextual_total, 2);
  assert.equal(result.coverage.complete, true);
});

test("invalid hostnames and addresses are rejected with 422-compatible errors", async () => {
  await assert.rejects(() => inspectThreatIntelligence("http://localhost", { fetchImpl: fixtureFetch() }), error => error.statusCode === 422);
  await assert.rejects(() => inspectThreatAddress("not-an-address", { fetchImpl: fixtureFetch() }), error => error.statusCode === 422);
});

test("malformed upstream schemas are reported as INVALID_RESPONSE, not empty clean feeds", async () => {
  clearThreatIntelligenceCacheForTests();
  const fetchImpl = async url => {
    const value = String(url);
    if (value.includes("eth-phishing-detect")) return Response.json({ unexpected: [] });
    return new Response("offline", { status: 503 });
  };
  const result = await inspectThreatIntelligence("https://unknown.example", { fetchImpl });
  const metamask = result.sources.find(source => source.source === "metamask");
  assert.equal(metamask.status, "INVALID_RESPONSE");
  assert.equal(result.verdict, "UNKNOWN");
});



test("threat source status exposes the two domain blocklists and two context feeds", async () => {
  clearThreatIntelligenceCacheForTests();
  const status = await getThreatIntelligenceSourceStatus({ fetchImpl: fixtureFetch() });
  assert.deepEqual(status.map(item => [item.source, item.role]), [
    ["metamask", "DOMAIN_BLOCKLIST"],
    ["scamsnifferDomains", "DOMAIN_BLOCKLIST"],
    ["scamsnifferAddresses", "ADDRESS_DATABASE"],
    ["defillama", "PROTOCOL_DIRECTORY"]
  ]);
});
