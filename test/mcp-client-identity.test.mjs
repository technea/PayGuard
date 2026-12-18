// Run in its own process: TRUSTED_PROXY_IPS is read when server.mjs loads.
process.env.TRUSTED_PROXY_IPS = "127.0.0.1";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
const { requestHandler, checkRateLimit } = await import("../server.mjs");
import { runWithClientIp, currentClientIp } from "../src/mcp/request-context.mjs";
import { createStockShieldTools } from "../src/mcp/stockshield-tools.mjs";
import { proxyStockShieldRequest } from "../src/stockshield-proxy.mjs";

const KEY = "backend-key-secret", TOKEN = "mcp-token-secret";
const ADDR = "0x1111111111111111111111111111111111111111";
let backend, mcp, mcpUrl, seenIps = [];
const saved = {};

before(async () => {
  backend = http.createServer((req, res) => {
    seenIps.push(req.headers["x-payguard-client-ip"] ?? null);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ token_address: ADDR, chain_id: 8453, status: "NO_ACTIVE_MARKET", evidence: [], price_usd: null }));
  });
  await new Promise(r => backend.listen(0, "127.0.0.1", r));
  mcp = http.createServer(requestHandler);
  await new Promise(r => mcp.listen(0, "127.0.0.1", r));
  mcpUrl = `http://127.0.0.1:${mcp.address().port}/mcp`;
  for (const k of ["MCP_ENABLE_STOCKSHIELD_TOOLS", "MCP_AUTH_TOKEN", "STOCKSHIELD_BACKEND_URL", "STOCKSHIELD_API_KEY"]) saved[k] = process.env[k];
  Object.assign(process.env, { MCP_ENABLE_STOCKSHIELD_TOOLS: "true", MCP_AUTH_TOKEN: TOKEN, STOCKSHIELD_BACKEND_URL: `http://127.0.0.1:${backend.address().port}`, STOCKSHIELD_API_KEY: KEY });
});
after(async () => {
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  await new Promise(r => mcp.close(r));
  await new Promise(r => backend.close(r));
});

async function priceCall(headers = {}) {
  seenIps = [];
  const res = await fetch(mcpUrl, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${TOKEN}`, ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_stock_price", arguments: { address: ADDR } } })
  });
  assert.equal(res.status, 200);
  return seenIps;
}

test("a trusted proxy peer's X-Real-IP becomes the per-request backend identity", async () => {
  assert.deepEqual(await priceCall({ "x-real-ip": "203.0.113.7" }), ["203.0.113.7"]);
  assert.deepEqual(await priceCall({ "x-real-ip": "2001:db8::9" }), ["2001:db8::9"]);
});

test("different MCP callers get different identities, never one shared value", async () => {
  const a = await priceCall({ "x-real-ip": "198.51.100.1" });
  const b = await priceCall({ "x-real-ip": "198.51.100.2" });
  assert.notDeepEqual(a, b);
  assert.ok(![...a, ...b].includes("mcp"));
});

test("X-Forwarded-For is ignored even from a trusted peer", async () => {
  assert.deepEqual(await priceCall({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "192.0.2.99" }), ["203.0.113.7"]);
  assert.deepEqual(await priceCall({ "x-forwarded-for": "192.0.2.99" }), ["127.0.0.1"]);
});

test("invalid or chained X-Real-IP falls back to the peer address and garbage is never forwarded", async () => {
  assert.deepEqual(await priceCall({ "x-real-ip": "not-an-ip" }), ["127.0.0.1"]);
  assert.deepEqual(await priceCall({ "x-real-ip": "203.0.113.1, 203.0.113.2" }), ["127.0.0.1"]);
  assert.deepEqual(await priceCall({ "x-real-ip": "mcp" }), ["127.0.0.1"]);
});

test("request context keeps concurrent requests isolated", async () => {
  const seen = await Promise.all(["203.0.113.1", "203.0.113.2", "203.0.113.3"].map((ip, i) =>
    runWithClientIp(ip, async () => {
      await new Promise(r => setTimeout(r, 15 - i * 5));
      return currentClientIp();
    })));
  assert.deepEqual(seen, ["203.0.113.1", "203.0.113.2", "203.0.113.3"]);
  assert.equal(currentClientIp(), undefined, "nothing leaks outside the request");
  assert.equal(runWithClientIp("not-an-ip", () => currentClientIp()), undefined);
});

test("tools pass the request identity, and nothing (not a placeholder) outside a request", async () => {
  const calls = [];
  const tools = createStockShieldTools({ proxy: async args => { calls.push(args.clientIp); return { status: 200, body: { status: "NO_ACTIVE_MARKET", price_usd: null, evidence: [], token_address: ADDR, chain_id: 8453 } }; } });
  const price = tools.find(t => t.name === "get_stock_price");
  await runWithClientIp("203.0.113.50", () => price.run({ address: ADDR }));
  await price.run({ address: ADDR });
  assert.deepEqual(calls, ["203.0.113.50", undefined]);
});

test("the backend proxy forwards only a real IP address, never a placeholder or injected text", async () => {
  const sent = [];
  const fetchImpl = async (_url, init) => { sent.push(init.headers["X-PayGuard-Client-IP"] ?? null); return new Response("{}", { status: 200, headers: { "content-type": "application/json" } }); };
  const env = { STOCKSHIELD_BACKEND_URL: "https://backend.example", STOCKSHIELD_API_KEY: KEY };
  for (const clientIp of ["203.0.113.5", "2001:db8::1", "mcp", "unknown", "1.2.3.4\r\nX-Evil: 1", "", undefined]) {
    await proxyStockShieldRequest({ operation: "market", address: ADDR, clientIp, env, fetchImpl });
  }
  assert.deepEqual(sent, ["203.0.113.5", "2001:db8::1", null, null, null, null, null]);
});
