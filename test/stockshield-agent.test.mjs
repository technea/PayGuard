import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createStockShieldTools } from "../src/mcp/stockshield-tools.mjs";
import { runAgentQuery, detectIntent, SUGGESTED_PROMPTS } from "../src/stockshield-agent.mjs";

const ADDR = "0xb20000000000000000000078ee7ce2fE4908108C";
const STOCK = { symbol: "NVDAc", name: "NVIDIA", contract_address: ADDR };
const NOW = () => new Date("2026-12-18T10:00:00Z");

function makeTools({ search = { status: "MATCH_FOUND", query: "NVDAc", matches: [STOCK], stock: STOCK }, fail = [] } = {}) {
  const calls = [];
  const proxy = async args => {
    calls.push(args.operation);
    if (fail.includes(args.operation)) return { status: 503, body: { error: "down" } };
    if (args.operation === "search") return { status: 200, body: search };
    if (args.operation === "market") return { status: 200, body: { token_address: ADDR, chain_id: 8453, status: "AVAILABLE", evidence: [], price_usd: 190.5 } };
    if (args.operation === "liquidity") return { status: 200, body: { status: "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS", evidence: [], eligible_total_liquidity_usd: 900000, reported_total_liquidity_usd: 900000, pool_count: 3 } };
    if (args.operation === "authenticity") return { status: 200, body: { status: "UNVERIFIED", evidence: [] } };
    return { status: 200, body: { status: "OK" } };
  };
  return { tools: createStockShieldTools({ proxy, now: NOW }), calls };
}

test("intent routing is deterministic", () => {
  assert.equal(detectIntent("what is the price of NVDAc"), "price");
  assert.equal(detectIntent("how much liquidity"), "liquidity");
  assert.equal(detectIntent("is this the official contract"), "verify");
  assert.equal(detectIntent("show the NAV"), "nav");
  assert.equal(detectIntent("NVDAc"), "overview");
  assert.ok(SUGGESTED_PROMPTS.length >= 4);
});

test("a ticker is resolved by search, then the real tool values come back with sources and time", async () => {
  const { tools, calls } = makeTools();
  const r = await runAgentQuery({ message: "What is the price of NVDAc?" }, { tools, now: NOW });
  assert.equal(r.status, "OK");
  assert.equal(r.resolved.contract_address, ADDR);
  assert.deepEqual(calls, ["search", "market"]);
  const price = r.results.find(x => x.tool === "get_stock_price");
  assert.match(price.interpretation.headline, /\$190\.50/);
  assert.equal(price.sources[0].state, "OBSERVED");
  assert.ok(price.observed_at);
  assert.equal(r.read_only, true);
  assert.equal("data" in price, false, "raw backend data is not forwarded to the browser");
});

test("overview runs price, liquidity and identity; UNVERIFIED identity stays not confirmed", async () => {
  const { tools, calls } = makeTools();
  const r = await runAgentQuery({ message: "tell me about NVDAc" }, { tools, now: NOW });
  assert.deepEqual(calls.sort(), ["authenticity", "liquidity", "market", "search"]);
  const liq = r.results.find(x => x.tool === "get_stock_liquidity");
  assert.match(liq.interpretation.headline, /\$900,000/);
  const id = r.results.find(x => x.tool === "get_stock_details");
  assert.doesNotMatch(JSON.stringify(id.interpretation), /is verified as the official/i);
  assert.ok(id.interpretation.not_confirmed.length > 0);
});

test("a failed lookup is marked unavailable and never reported as safe", async () => {
  const { tools } = makeTools({ fail: ["market"] });
  const r = await runAgentQuery({ message: "price of NVDAc" }, { tools, now: NOW });
  assert.equal(r.status, "UNAVAILABLE");
  assert.match(r.headline, /not a safe or clean result/);
  assert.equal(r.results.at(-1).status, "UNAVAILABLE");
  assert.doesNotMatch(r.headline, /\bsafe\b(?! or clean)/);
});

test("a partial failure is PARTIAL, with the failed tool marked", async () => {
  const { tools } = makeTools({ fail: ["liquidity"] });
  const r = await runAgentQuery({ message: "NVDAc overview" }, { tools, now: NOW });
  assert.equal(r.status, "PARTIAL");
  assert.equal(r.results.find(x => x.tool === "get_stock_liquidity").status, "UNAVAILABLE");
});

test("ambiguous and unknown names do not guess a token", async () => {
  const multi = makeTools({ search: { status: "MULTIPLE_MATCHES", query: "n", matches: [STOCK, { ...STOCK, symbol: "NVDAx" }] } });
  const a = await runAgentQuery({ message: "price of nvda" }, { tools: multi.tools, now: NOW });
  assert.equal(a.status, "NEEDS_SELECTION");
  assert.equal(a.candidates.length, 2);
  assert.deepEqual(multi.calls, ["search"]);
  const none = makeTools({ search: { status: "NOT_FOUND", query: "zzz", matches: [] } });
  const b = await runAgentQuery({ message: "price of ZZZNOPE" }, { tools: none.tools, now: NOW });
  assert.equal(b.status, "NOT_FOUND");
  assert.deepEqual(none.calls, ["search"]);
});

test("malformed or multiple addresses are rejected before any tool runs", async () => {
  const { tools, calls } = makeTools();
  const bad = await runAgentQuery({ message: "price of 0x1234" }, { tools, now: NOW });
  assert.equal(bad.status, "INVALID_INPUT");
  const two = await runAgentQuery({ message: `compare ${ADDR} and 0x1111111111111111111111111111111111111111` }, { tools, now: NOW });
  assert.equal(two.status, "INVALID_INPUT");
  const bad2 = await runAgentQuery({ message: "price", tokenAddress: "0xnope" }, { tools, now: NOW });
  assert.equal(bad2.status, "INVALID_INPUT");
  const empty = await runAgentQuery({ message: "  " }, { tools, now: NOW });
  assert.equal(empty.status, "INVALID_INPUT");
  assert.deepEqual(calls, []);
});

test("an address in the message skips the directory search", async () => {
  const { tools, calls } = makeTools();
  const r = await runAgentQuery({ message: `liquidity for ${ADDR}` }, { tools, now: NOW });
  assert.deepEqual(calls, ["liquidity"]);
  assert.equal(r.resolved.contract_address, ADDR);
});

test("page calls the structured endpoint, renders text only, and shows loading and suggestions", () => {
  const html = readFileSync(new URL("../public/stockshield-workstation.html", import.meta.url), "utf8");
  assert.match(html, /\/api\/stockshield\/agent/);
  assert.match(html, /id="chatPrompts"/);
  assert.match(html, /agent-loading/);
  assert.doesNotMatch(html, /\.innerHTML\s*=/);
  assert.doesNotMatch(html, /STOCKSHIELD_API_KEY|X-API-Key/i, "no backend secret in the page");
});

test("POST /api/stockshield/agent uses the server-side proxy and returns structured evidence", async () => {
  process.env.STOCKSHIELD_BACKEND_URL = "https://backend.invalid";
  process.env.STOCKSHIELD_API_KEY = "secret-test-key";
  const seen = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    seen.push({ url: String(url), key: init.headers?.["X-API-Key"] ?? init.headers?.get?.("x-api-key") });
    return new Response(JSON.stringify({ token_address: ADDR, chain_id: 8453, status: "AVAILABLE", evidence: [], price_usd: 12.5 }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const { server } = await import("../server.mjs");
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const port = server.address().port;
    const raw = globalThis.fetch;
    globalThis.fetch = (url, init) => String(url).startsWith(`http://127.0.0.1:${port}`) ? realFetch(url, init) : raw(url, init);
    const res = await realFetch(`http://127.0.0.1:${port}/api/stockshield/agent`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: `price ${ADDR}` }) });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.results[0].tool, "get_stock_price");
    assert.match(body.results[0].interpretation.headline, /\$12\.50/);
    assert.doesNotMatch(JSON.stringify(body), /secret-test-key/);
    assert.ok(seen.length >= 1 && seen.every(s => s.url.startsWith("https://backend.invalid")));
    const bad = await realFetch(`http://127.0.0.1:${port}/api/stockshield/agent`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "" }) });
    assert.equal(bad.status, 400);
  } finally {
    globalThis.fetch = realFetch;
    await new Promise(resolve => server.close(resolve));
  }
});
