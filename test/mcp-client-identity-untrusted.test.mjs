// No TRUSTED_PROXY_IPS: every peer is untrusted, so forwarding headers must be ignored.
delete process.env.TRUSTED_PROXY_IPS;
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
const { requestHandler, checkRateLimit } = await import("../server.mjs");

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

test("an untrusted peer cannot choose its identity with forwarding headers", async () => {
  for (const headers of [{ "x-real-ip": "203.0.113.7" }, { "x-forwarded-for": "203.0.113.7" }, { "x-real-ip": "203.0.113.7", "x-forwarded-for": "203.0.113.8" }]) {
    seenIps = [];
    const res = await fetch(mcpUrl, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${TOKEN}`, ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_stock_price", arguments: { address: ADDR } } })
    });
    assert.equal(res.status, 200);
    assert.deepEqual(seenIps, ["127.0.0.1"], JSON.stringify(headers));
  }
});

test("MCP and website traffic use separate Node-side rate-limit buckets", async () => {
  // Exhaust the MCP bucket for one client; the website bucket for the same client is unaffected.
  let blocked = false;
  for (let i = 0; i < 1000 && !blocked; i += 1) blocked = !checkRateLimit("mcp:198.51.100.77");
  assert.ok(blocked, "the MCP bucket for that client eventually limits");
  assert.equal(checkRateLimit("198.51.100.77"), true, "the website bucket for the same client is separate");
});
