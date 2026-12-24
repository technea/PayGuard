import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { requestHandler } from "../server.mjs";
import plugin from "../src/plugin.mjs";
import { createStockShieldPlugin } from "../src/mcp/stockshield-plugin.mjs";
import { STOCKSHIELD_TOOL_NAMES } from "../src/mcp/stockshield-tools.mjs";
import { READONLY_BASE_TOOL_NAMES } from "../src/mcp/readonly-base-tools.mjs";
import { clearThreatIntelligenceCacheForTests } from "../src/threat-intelligence.mjs";

const TOKEN = "core-tools-test-token";
const NEW_TOOLS = [
  "payguard_analyze_stock_url", "payguard_scan_website_snapshot",
  "payguard_check_threat_intelligence_address", "payguard_get_threat_intelligence_status"
];
const BAD_ADDRESS = "0x" + "a".repeat(40);
const OTHER_ADDRESS = "0x" + "b".repeat(40);

const realFetch = globalThis.fetch;
const json = body => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const bad = () => new Response("x", { status: 503 });
let outbound = [];
/** mode: "ok" (all feeds), "partial" (MetaMask feed down), "down" (every feed down) */
function stubFeeds({ mode = "ok", block = [] } = {}) {
  outbound = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith("http://127.0.0.1")) return realFetch(url, init);
    outbound.push(u);
    if (mode === "down") return bad();
    if (u.includes("eth-phishing-detect")) return mode === "partial" ? bad() : json({ blacklist: [], whitelist: [], fuzzylist: [], tolerance: 1 });
    if (u.includes("blacklist/domains.json")) return json(["unrelated-bad.example", ...block]);
    if (u.includes("blacklist/address.json")) return json([BAD_ADDRESS]);
    if (u.includes("api.llama.fi/protocols")) return json([{ name: "Example", slug: "example", url: "https://example.org", audits: "0" }]);
    return bad();
  };
}

let server, base, rpcId = 1;
const saved = {};
before(async () => {
  for (const k of ["MCP_ENABLE_STOCKSHIELD_TOOLS", "MCP_AUTH_TOKEN", "STOCKSHIELD_BACKEND_URL", "STOCKSHIELD_API_KEY"]) saved[k] = process.env[k];
  process.env.MCP_AUTH_TOKEN = TOKEN;
  process.env.MCP_ENABLE_STOCKSHIELD_TOOLS = "false";
  server = http.createServer(requestHandler);
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  globalThis.fetch = realFetch;
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  await new Promise(r => server.close(r));
});

async function rpc(method, params) {
  const res = await realFetch(base + "/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer " + TOKEN },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params })
  });
  const text = await res.text();
  const data = (res.headers.get("content-type") || "").includes("text/event-stream")
    ? text.split("\n").filter(l => l.startsWith("data:")).map(l => l.slice(5).trim()).join("") : text;
  return { status: res.status, json: JSON.parse(data) };
}
async function mcp(name, args, feeds) {
  clearThreatIntelligenceCacheForTests();
  stubFeeds(feeds);
  const { json: j } = await rpc("tools/call", { name, arguments: args });
  const text = j.result.content[0].text;
  return { isError: j.result.isError, text, body: j.result.isError ? null : JSON.parse(text) };
}
async function api(path, payload, feeds, method = "POST") {
  clearThreatIntelligenceCacheForTests();
  stubFeeds(feeds);
  const res = await realFetch(base + path, { method, headers: { "content-type": "application/json" }, body: method === "POST" ? JSON.stringify(payload) : undefined });
  return { status: res.status, body: await res.json() };
}
/** Remove volatile timestamps so MCP and API results can be compared structurally. */
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).filter(([k]) => !/(^|_)(at|timestamp|time|duration_ms|generatedat|analyzedat|fetchedat|checkedat)$|At$|_at$/i.test(k)).map(([k, v]) => [k, stable(v)]));
  }
  return value;
}
const finding = (body, id) => body.checks.find(c => c.id === id);

test("inventory: 19 core tools (15 existing + 4 new), unique names, all registered in the base plugin", () => {
  assert.equal(plugin.tools.length, 19);
  const names = plugin.tools.map(t => t.name);
  assert.equal(new Set(names).size, 19);
  for (const name of NEW_TOOLS) assert.ok(names.includes(name), name);
  assert.ok(names.includes("payguard_analyze_url"));
  for (const tool of plugin.tools) assert.equal(tool.inputSchema?.type, "object", tool.name);
});

test("StockShield disabled: /mcp lists 19 tools. Enabled: 19 + 21 + 3 = 43 with the added tools present once", async () => {
  process.env.MCP_ENABLE_STOCKSHIELD_TOOLS = "false";
  const off = await rpc("tools/list");
  assert.equal(off.json.result.tools.length, 19);
  assert.ok(!off.json.result.tools.some(t => STOCKSHIELD_TOOL_NAMES.includes(t.name)));

  process.env.MCP_ENABLE_STOCKSHIELD_TOOLS = "true";
  process.env.STOCKSHIELD_BACKEND_URL = "http://127.0.0.1:9";
  process.env.STOCKSHIELD_API_KEY = "unused-test-key";
  try {
    const on = await rpc("tools/list");
    const names = on.json.result.tools.map(t => t.name);
    assert.equal(names.length, 43);
    assert.equal(new Set(names).size, 43);
    for (const name of [...NEW_TOOLS, ...STOCKSHIELD_TOOL_NAMES, ...READONLY_BASE_TOOL_NAMES]) assert.ok(names.includes(name), name);
    assert.equal(STOCKSHIELD_TOOL_NAMES.length, 21);
    assert.equal(READONLY_BASE_TOOL_NAMES.length, 3);
    assert.equal(createStockShieldPlugin().tools.length, 43);
  } finally {
    process.env.MCP_ENABLE_STOCKSHIELD_TOOLS = "false";
  }
  assert.ok(!names_have_write_tools(plugin.tools.map(t => t.name).filter(n => NEW_TOOLS.includes(n))));
});
function names_have_write_tools(names) { return names.some(n => /(send|swap|sign|approve|transfer|execute|trade)/i.test(n)); }

test("payguard_analyze_url over MCP returns the same enriched evidence as POST /api/analyze-url", async () => {
  for (const url of ["https://morpho.org/", "https://www.base.org/", "https://example.com/", "https://www.base.org.evil.io/"]) {
    const viaMcp = await mcp("payguard_analyze_url", { url }, { mode: "partial" });
    const viaApi = await api("/api/analyze-url", { url }, { mode: "partial" });
    assert.equal(viaMcp.isError, false, url);
    assert.deepEqual(stable(viaMcp.body), stable(viaApi.body), url);
    for (const key of ["threatIntelligence", "baseEcosystem", "domainIdentity", "domainIntelligence", "checks", "verdict"]) assert.ok(key in viaMcp.body, url + " " + key);
    assert.notEqual(viaMcp.body.urlFetched, true);
  }
});

test("MCP analyze_url: structure checks still run (Punycode / lookalike) and the URL is never fetched", async () => {
  const { body } = await mcp("payguard_analyze_url", { url: "https://xn--pple-43d.com/login" }, { mode: "ok" });
  assert.ok(body.checks.some(c => /punycode|idn|lookalike|unicode/i.test(c.id)), JSON.stringify(body.checks.map(c => c.id)));
  assert.ok(!outbound.some(u => u.includes("pple-43d")), "the submitted host must never be contacted");
});

test("MCP analyze_url: exact malicious match keeps precedence, even for a listed domain and a Base first-party host", async () => {
  const listed = await mcp("payguard_analyze_url", { url: "https://morpho.org/" }, { mode: "ok", block: ["morpho.org"] });
  assert.equal(listed.body.verdict, "KNOWN_MALICIOUS");
  assert.equal(listed.body.riskLevel, "CRITICAL");
  const firstParty = await mcp("payguard_analyze_url", { url: "https://www.base.org/" }, { mode: "ok", block: ["www.base.org"] });
  assert.equal(firstParty.body.verdict, "KNOWN_MALICIOUS");
  assert.equal(firstParty.body.domainIdentity.status, "WITHHELD_SECURITY_EVIDENCE");
});

test("MCP analyze_url: Base first-party identity, directory membership and lookalikes stay separate", async () => {
  const fp = await mcp("payguard_analyze_url", { url: "https://www.base.org/" }, { mode: "ok" });
  assert.equal(fp.body.domainIdentity.status, "OFFICIAL_DOMAIN_VERIFIED");
  assert.equal(finding(fp.body, "first_party_base_domain_identity").status, "verified");
  assert.equal(finding(fp.body, "base_ecosystem_membership").status, "not_listed");
  const listed = await mcp("payguard_analyze_url", { url: "https://morpho.org/" }, { mode: "ok" });
  assert.equal(finding(listed.body, "base_ecosystem_membership").status, "verified");
  assert.equal(finding(listed.body, "first_party_base_domain_identity"), undefined);
  const lookalike = await mcp("payguard_analyze_url", { url: "https://www.base.org.evil.io/" }, { mode: "ok" });
  assert.notEqual(lookalike.body.domainIdentity.status, "OFFICIAL_DOMAIN_VERIFIED");
  assert.notEqual(lookalike.body.verdict, "SAFE");
});

test("MCP analyze_url: partial or unavailable threat sources never turn an unlisted domain SAFE", async () => {
  for (const mode of ["partial", "down"]) {
    const { body } = await mcp("payguard_analyze_url", { url: "https://example.com/" }, { mode });
    assert.equal(body.verdict, "UNVERIFIED", mode);
    assert.equal(body.riskLevel, "UNKNOWN", mode);
    assert.notEqual(body.threatIntelligence.status, "NO_MATCH", mode);
    assert.equal(body.threatIntelligence.coverage.complete, false, mode);
  }
});

test("MCP analyze_url: optional flags are strictly typed; checkThreatIntelligence=false reports NOT_REQUESTED", async () => {
  const skipped = await mcp("payguard_analyze_url", { url: "https://example.com/", checkThreatIntelligence: false }, { mode: "ok" });
  assert.equal(skipped.body.threatIntelligence.status, "NOT_REQUESTED");
  assert.equal(skipped.body.domainIntelligence.status, "NOT_REQUESTED");
  const wrongType = await mcp("payguard_analyze_url", { url: "https://example.com/", checkDomainIntelligence: "yes" }, { mode: "ok" });
  assert.equal(wrongType.isError, true);
  assert.match(wrongType.text, /must be a boolean/);
});

test("payguard_analyze_stock_url runs Stock URL Analysis independently and matches POST /api/stock-url-analysis", async () => {
  const url = "https://morpho.org/";
  const viaMcp = await mcp("payguard_analyze_stock_url", { url }, { mode: "ok" });
  const viaApi = await api("/api/stock-url-analysis", { url }, { mode: "ok" });
  assert.equal(viaMcp.isError, false);
  assert.deepEqual(stable(viaMcp.body), stable(viaApi.body));
  // A Base-directory SAFE verdict in general URL Analysis must not leak into Stock URL Analysis.
  const general = await mcp("payguard_analyze_url", { url }, { mode: "ok" });
  assert.equal(general.body.verdict, "SAFE");
  assert.notEqual(viaMcp.body.verdict, "SAFE");
  assert.ok(!("domainIdentity" in viaMcp.body) && !("baseEcosystem" in viaMcp.body));
  const malicious = await mcp("payguard_analyze_stock_url", { url: "https://example.com/" }, { mode: "ok", block: ["example.com"] });
  assert.equal(malicious.isError, false);
  assert.equal(malicious.body.threat_intelligence.multi_source.status, "MATCH");
});

test("payguard_analyze_stock_url validates input", async () => {
  for (const args of [{}, { url: "" }, { url: "x".repeat(2049) }, { url: 5 }]) {
    const r = await mcp("payguard_analyze_stock_url", args, { mode: "ok" });
    assert.equal(r.isError, true, JSON.stringify(args).slice(0, 40));
  }
});

test("payguard_scan_website_snapshot analyses only supplied evidence and never fetches the site", async () => {
  const html = '<html><body><form action="http://collect.example/x"><input type="password" name="p"></form></body></html>';
  const r = await mcp("payguard_scan_website_snapshot", {
    targetUrl: "https://snapshot-target.example/", html, responseHeaders: { "content-type": "text/html" }, redirects: ["https://snapshot-target.example/a"]
  }, { mode: "ok" });
  assert.equal(r.isError, false);
  assert.equal(r.body.scanMode, "passive_snapshot");
  assert.equal(r.body.networkRequestsMade, 0);
  assert.equal(r.body.urlOpened, false);
  assert.ok(r.body.findingCount >= 1);
  assert.ok(r.body.limitations.some(l => /not proof/i.test(l)));
  assert.ok(!outbound.some(u => u.includes("snapshot-target.example")));
  const api2 = await api("/api/scan-website-snapshot", { targetUrl: "https://snapshot-target.example/", html, responseHeaders: { "content-type": "text/html" }, redirects: ["https://snapshot-target.example/a"] }, { mode: "ok" });
  assert.deepEqual(stable(r.body), stable(api2.body));
});

test("payguard_scan_website_snapshot enforces the existing size, scheme and redirect limits", async () => {
  const cases = [
    {},
    { targetUrl: "javascript:alert(1)" },
    { targetUrl: "https://user:pw@example.com/" },
    { targetUrl: "https://example.com/", html: "a".repeat(49 * 1024) },
    { targetUrl: "https://example.com/", redirects: Array.from({ length: 6 }, () => "https://example.com/") },
    { targetUrl: "https://example.com/", responseHeaders: { "x-bad": "a\r\nb" } }
  ];
  for (const args of cases) {
    const r = await mcp("payguard_scan_website_snapshot", args, { mode: "ok" });
    assert.equal(r.isError, true, JSON.stringify(args).slice(0, 60));
  }
});

test("payguard_check_threat_intelligence_address: MATCH, NO_MATCH (not proof of safety) and unavailable feed", async () => {
  const hit = await mcp("payguard_check_threat_intelligence_address", { address: BAD_ADDRESS }, { mode: "ok" });
  assert.equal(hit.body.status, "MATCH");
  assert.equal(hit.body.verdict, "KNOWN_MALICIOUS");
  const miss = await mcp("payguard_check_threat_intelligence_address", { address: OTHER_ADDRESS }, { mode: "ok" });
  assert.equal(miss.body.status, "NO_MATCH");
  assert.equal(miss.body.verdict, "UNKNOWN");
  assert.match(miss.body.note, /not proof of safety/);
  const down = await mcp("payguard_check_threat_intelligence_address", { address: OTHER_ADDRESS }, { mode: "down" });
  assert.equal(down.isError, false);
  assert.notEqual(down.body.status, "NO_MATCH");
  assert.notEqual(down.body.status, "MATCH");
  assert.equal(down.body.verdict, "UNKNOWN");
  const viaApi = await api("/api/threat-intelligence/address", { address: BAD_ADDRESS }, { mode: "ok" });
  assert.deepEqual(stable(hit.body), stable(viaApi.body));
});

test("payguard_check_threat_intelligence_address rejects non-addresses and is distinct from the GoPlus tool", async () => {
  for (const address of ["0x123", "not-an-address", "0x" + "g".repeat(40), "", 5]) {
    const r = await mcp("payguard_check_threat_intelligence_address", { address }, { mode: "ok" });
    assert.equal(r.isError, true, String(address));
  }
  assert.ok(plugin.tools.some(t => t.name === "payguard_check_address_security"));
  assert.notEqual("payguard_check_threat_intelligence_address", "payguard_check_address_security");
});

test("payguard_get_threat_intelligence_status reports availability, freshness and coverage honestly", async () => {
  const ok = await mcp("payguard_get_threat_intelligence_status", {}, { mode: "ok" });
  assert.equal(ok.isError, false);
  assert.equal(ok.body.sources.length, 4);
  for (const s of ok.body.sources) for (const key of ["source", "status", "freshness", "fetched_at", "role"]) assert.ok(key in s, s.source + " " + key);
  assert.match(ok.body.notice, /never interpreted as clean/);

  const partial = await mcp("payguard_get_threat_intelligence_status", {}, { mode: "partial" });
  const metamask = partial.body.sources.find(s => /metamask/i.test(s.source));
  assert.notEqual(metamask.status, "AVAILABLE");
  assert.ok(partial.body.sources.some(s => s.status === "AVAILABLE"));

  const down = await mcp("payguard_get_threat_intelligence_status", {}, { mode: "down" });
  assert.ok(down.body.sources.every(s => s.status !== "AVAILABLE"));
  const apiStatus = await api("/api/threat-intelligence/status", undefined, { mode: "ok" }, "GET");
  assert.deepEqual(stable(ok.body.sources), stable(apiStatus.body.sources));

  const extra = await mcp("payguard_get_threat_intelligence_status", { foo: 1 }, { mode: "ok" });
  assert.equal(extra.isError, true);
});

test("without the server service registered, the new tools fail closed instead of inventing results", async () => {
  const { default: freshPlugin } = await import("../src/plugin.mjs?isolated=" + Date.now());
  for (const [name, args] of [
    ["payguard_analyze_stock_url", { url: "https://example.com/" }],
    ["payguard_scan_website_snapshot", { targetUrl: "https://example.com/" }],
    ["payguard_check_threat_intelligence_address", { address: BAD_ADDRESS }],
    ["payguard_get_threat_intelligence_status", {}]
  ]) {
    await assert.rejects(async () => freshPlugin.invokeTool(name, args), /unavailable.*unknown, not safe/s, name);
  }
  // payguard_analyze_url stays backward compatible: the base analyzer still answers.
  const base = await freshPlugin.invokeTool("payguard_analyze_url", { url: "https://paybox-login.attacker.example" });
  assert.equal(typeof base.verdict, "string");
  assert.notEqual(base.urlFetched, true);
});
