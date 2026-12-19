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
    if (value.includes("phantom/blocklist")) return new Response(`---
  - url: phantom-bad.example
    versionTag: '0.13.0'
  - url: phantom-second.example
`, { status: 200 });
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

test("exact matches from MetaMask, ScamSniffer and Phantom are independent high-severity findings", async () => {
  clearThreatIntelligenceCacheForTests();
  const fetchImpl = fixtureFetch();
  for (const [url, source] of [
    ["https://bad.example", "METAMASK"],
    ["https://scam.example", "SCAMNIFFER"],
    ["https://phantom-bad.example", "PHANTOM"]
  ]) {
    const result = await inspectThreatIntelligence(url, { fetchImpl });
    assert.equal(result.status, "MATCH");
    assert.equal(result.verdict, "KNOWN_MALICIOUS");
    assert.ok(result.findings.some(item => item.source === source && item.type === "EXACT_BLOCKLIST_MATCH"));
  }
});

test("Phantom feed uses the canonical raw.githubusercontent.com refs/heads branch URL", async () => {
  clearThreatIntelligenceCacheForTests();
  let phantomUrl = null;
  const requested = [];
  const fixture = fixtureFetch();
  const fetchImpl = async url => {
    const value = String(url);
    if (value.includes("phantom/blocklist")) {
      phantomUrl = value;
      requested.push(value);
    }
    return fixture(url);
  };
  const status = await getThreatIntelligenceSourceStatus({ fetchImpl });
  const phantom = status.find(source => source.source === "phantom");
  assert.equal(phantom.status, "AVAILABLE");
  assert.equal(phantom.count, 2);
  assert.equal(phantomUrl, "https://raw.githubusercontent.com/phantom/blocklist/refs/heads/master/blocklist.yaml");
  assert.ok(!requested.some(url => url === "https://raw.githubusercontent.com/phantom/blocklist/master/blocklist.yaml"),
    "legacy shorthand raw URL must not be used");
});

test("Phantom feed falls back to jsDelivr and parses the upstream YAML list schema", async () => {
  clearThreatIntelligenceCacheForTests();
  const calls = [];
  const fixture = fixtureFetch();
  const fetchImpl = async url => {
    const value = String(url);
    if (value.includes("raw.githubusercontent.com/phantom/blocklist")) {
      calls.push("primary");
      return new Response("not found", { status: 404 });
    }
    if (value.includes("cdn.jsdelivr.net/gh/phantom/blocklist")) {
      calls.push("fallback");
      return new Response(`---
  - url: phantom-one.example
    versionTag: '0.13.0'
  - url: phantom-two.example
`, { status: 200 });
    }
    return fixture(url);
  };
  const status = await getThreatIntelligenceSourceStatus({ fetchImpl });
  const phantom = status.find(source => source.source === "phantom");
  assert.deepEqual(calls, ["primary", "fallback"]);
  assert.equal(phantom.status, "AVAILABLE");
  assert.equal(phantom.count, 2);
  assert.deepEqual(phantom.fetch_attempts, [
    { endpoint: "PRIMARY", status: "NOT_FOUND", http_status: 404, failure_reason: null },
    { endpoint: "FALLBACK_1", status: "AVAILABLE", http_status: 200, failure_reason: null }
  ]);
});

test("an available Phantom feed with no matching URL reports NO_MATCH, not a zero-entry feed", async () => {
  clearThreatIntelligenceCacheForTests();
  const result = await inspectThreatIntelligence("https://clean-example.invalid", { fetchImpl: fixtureFetch() });
  const phantom = result.sources.find(source => source.source === "phantom");
  assert.equal(phantom.status, "AVAILABLE");
  assert.equal(phantom.count, 2, "count is the number of entries in the provider feed");
  assert.equal(result.status, "NO_MATCH");
  assert.equal(result.matched, false);
  assert.equal(result.findings.some(item => item.source === "PHANTOM"), false);
});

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
    if (value.includes("eth-phishing-detect")) return Response.json({ blacklist: ["bad.example"], whitelist: [], fuzzylist: [] });
    if (value.includes("scam-database") && value.endsWith("domains.json")) return Response.json(["scam.example"]);
    if (value.includes("scam-database") && value.endsWith("address.json")) return Response.json([]);
    if (value.includes("phantom/blocklist")) return new Response("offline", { status: 503 });
    if (value.endsWith("/protocols")) return Response.json([{ name: "Example", slug: "example", url: "https://example.org" }]);
    if (value.endsWith("/protocol/example")) return Response.json({ name: "Example", url: "https://example.org" });
    return new Response("not found", { status: 404 });
  };
  const result = await inspectThreatIntelligence("https://clean-example.invalid", { fetchImpl });
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.verdict, "UNKNOWN");
  assert.deepEqual(result.source_coverage, { available: 2, total: 3, contextual_available: 1, contextual_total: 2 });
});

test("feed outage returns UNAVAILABLE and never a clean verdict", async () => {
  clearThreatIntelligenceCacheForTests();
  const result = await inspectThreatIntelligence("https://unknown.example", { fetchImpl: fixtureFetch({ unavailable: true }) });
  assert.equal(result.status, "UNAVAILABLE");
  assert.equal(result.verdict, "UNKNOWN");
  assert.deepEqual(result.source_coverage, { available: 0, total: 3, contextual_available: 0, contextual_total: 2 });
  const status = await getThreatIntelligenceSourceStatus({ fetchImpl: fixtureFetch({ unavailable: true }) });
  assert.equal(status.length, 5);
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
  assert.equal(result.source_coverage.available, 3);
  assert.equal(result.source_coverage.total, 3);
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


test("source status exposes primary and fallback HTTP outcomes when a feed is unavailable", async () => {
  clearThreatIntelligenceCacheForTests();
  const fixture = fixtureFetch();
  const fetchImpl = async url => {
    const value = String(url);
    if (value.includes("raw.githubusercontent.com/phantom/blocklist")) return new Response("missing", { status: 404 });
    if (value.includes("cdn.jsdelivr.net/gh/phantom/blocklist")) return new Response("missing", { status: 404 });
    if (value.includes("api.github.com/repos/phantom/blocklist/contents/blocklist.yaml")) return new Response("missing", { status: 404 });
    return fixture(url);
  };
  const status = await getThreatIntelligenceSourceStatus({ fetchImpl });
  const phantom = status.find(source => source.source === "phantom");
  assert.equal(phantom.status, "NOT_FOUND");
  assert.deepEqual(phantom.fetch_attempts, [
    { endpoint: "PRIMARY", status: "NOT_FOUND", http_status: 404, failure_reason: null },
    { endpoint: "FALLBACK_1", status: "NOT_FOUND", http_status: 404, failure_reason: null },
    { endpoint: "FALLBACK_2", status: "NOT_FOUND", http_status: 404, failure_reason: null }
  ]);
});


test("Phantom GitHub Contents API fallback decodes base64 blocklist after raw and CDN 404", async () => {
  clearThreatIntelligenceCacheForTests();
  const yaml = `---
  - url: phantom-bad.example
    versionTag: '0.13.0'
  - url: phantom-second.example
versionTag: "0.13.0"
`;
  const calls = [];
  const fixture = fixtureFetch();
  const fetchImpl = async url => {
    const value = String(url);
    if (value.includes("raw.githubusercontent.com/phantom/blocklist")) {
      calls.push("primary");
      return new Response("missing", { status: 404 });
    }
    if (value.includes("cdn.jsdelivr.net/gh/phantom/blocklist")) {
      calls.push("cdn");
      return new Response("missing", { status: 404 });
    }
    if (value.includes("api.github.com/repos/phantom/blocklist/contents/blocklist.yaml")) {
      calls.push("github-api");
      return Response.json({
        encoding: "base64",
        content: Buffer.from(yaml, "utf8").toString("base64")
      });
    }
    return fixture(url);
  };
  const status = await getThreatIntelligenceSourceStatus({ fetchImpl });
  const phantom = status.find(source => source.source === "phantom");
  assert.deepEqual(calls, ["primary", "cdn", "github-api"]);
  assert.equal(phantom.status, "AVAILABLE");
  assert.equal(phantom.freshness, "FRESH");
  assert.equal(phantom.count, 2);
  assert.deepEqual(phantom.fetch_attempts.map(item => [item.endpoint, item.status, item.http_status]), [
    ["PRIMARY", "NOT_FOUND", 404],
    ["FALLBACK_1", "NOT_FOUND", 404],
    ["FALLBACK_2", "AVAILABLE", 200]
  ]);
  const result = await inspectThreatIntelligence("https://phantom-bad.example/", { fetchImpl });
  assert.equal(result.verdict, "KNOWN_MALICIOUS");
  assert.ok(result.findings.some(item => item.source === "PHANTOM" && item.matched_domain === "phantom-bad.example"));
});
