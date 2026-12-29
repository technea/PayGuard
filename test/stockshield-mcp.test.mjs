import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { requestHandler } from "../server.mjs";
import plugin from "../src/plugin.mjs";
import { STOCKSHIELD_TOOL_NAMES } from "../src/mcp/stockshield-tools.mjs";
import { READONLY_BASE_TOOL_NAMES } from "../src/mcp/readonly-base-tools.mjs";
import { calculateTrade } from "../public/assets/js/calculators-core.js";

const BACKEND_KEY = "test-backend-key-secret";
const MCP_TOKEN = "test-mcp-token-secret";
const AAPL = "0x1111111111111111111111111111111111111111";
const NVDA = "0x2222222222222222222222222222222222222222";
const MSFT_A = "0x3333333333333333333333333333333333333333";
const MSFT_B = "0x4444444444444444444444444444444444444444";
const UNKNOWN = "0x5555555555555555555555555555555555555555";
const BROKEN = "0x6666666666666666666666666666666666666666";

const rec = (symbol, name, address) => ({ symbol, name, contract_address: address, chain_id: 8453 });
const market = (address, extra = {}) => ({ token_address: address, chain_id: 8453, status: "AVAILABLE", evidence: ["BASE_DEX_POOL_INDEXED"], price_source: "DexScreener indexed Base pool", checked_at: "2026-12-15T05:00:00Z", ...extra });

const FIXTURES = {
  search: {
    AAPLc: { status: "MATCH_FOUND", query: "AAPLc", chain_id: 8453, count: 1, stock: rec("AAPLc", "Apple Inc.", AAPL), matches: [rec("AAPLc", "Apple Inc.", AAPL)] },
    NVDAc: { status: "MATCH_FOUND", query: "NVDAc", chain_id: 8453, count: 1, stock: rec("NVDAc", "NVIDIA Corp.", NVDA), matches: [rec("NVDAc", "NVIDIA Corp.", NVDA)] },
    MSFTc: { status: "MULTIPLE_MATCHES", query: "MSFTc", chain_id: 8453, count: 2, stock: null, matches: [rec("MSFTc", "Microsoft Corp.", MSFT_A), rec("MSFTc", "Microsoft Corp. (dup)", MSFT_B)] },
    ZZZ: { status: "NOT_FOUND", query: "ZZZ", chain_id: 8453, count: 0, stock: null, matches: [] }
  },
  market: {
    [AAPL.toLowerCase()]: market(AAPL, { price_usd: 190.5, volume_24h_usd: 12000, price_change_24h_pct: 1.25, liquidity: { status: "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS", reported_total_liquidity_usd: 800000 } }),
    [NVDA.toLowerCase()]: market(NVDA, { status: "NO_ACTIVE_MARKET", price_usd: null, evidence: ["NO_BASE_POOL_INDEXED"], liquidity: { status: "UNVERIFIED", reported_total_liquidity_usd: null } })
  },
  discovery: {
    status: "AVAILABLE", chain_id: 8453, count: 3,
    stocks: [
      { ...rec("AAPLc", "Apple Inc.", AAPL), market: { price_usd: 190.5, liquidity: { reported_total_liquidity_usd: 800000 } } },
      { ...rec("NVDAc", "NVIDIA Corp.", NVDA), market: { price_usd: null, liquidity: { reported_total_liquidity_usd: null } } },
      { ...rec("TSLAc", "Tesla Inc.", "0x7777777777777777777777777777777777777777"), market: { price_usd: 250, liquidity: { reported_total_liquidity_usd: 1500000 } } }
    ]
  }
};

let backend, backendUrl, mcpServer, mcpUrl;
let seen = [];
let backendKeyForServer = BACKEND_KEY;

function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function backendHandler(req, res) {
  const url = new URL(req.url, "http://x");
  seen.push({ path: url.pathname, query: url.search, key: req.headers["x-api-key"] });
  if (req.headers["x-api-key"] !== BACKEND_KEY) return sendJson(res, 401, { detail: "bad key" });
  const tail = url.pathname.split("/").pop().toLowerCase();
  if (url.pathname === "/stockshield/agent/search") return sendJson(res, 200, FIXTURES.search[url.searchParams.get("q")] ?? FIXTURES.search.ZZZ);
  if (url.pathname === "/stockshield/discovery") return sendJson(res, 200, FIXTURES.discovery);
  if (tail === BROKEN) { res.writeHead(500, { "content-type": "text/plain" }); return res.end("INTERNAL SECRET TRACE /srv/app.py"); }
  if (url.pathname.startsWith("/stockshield/market/")) {
    const m = FIXTURES.market[tail];
    return m ? sendJson(res, 200, m) : sendJson(res, 404, { detail: "nope" });
  }
  if (url.pathname.startsWith("/stockshield/liquidity/")) return sendJson(res, 200, { status: "UNVERIFIED", token_address: tail, evidence: ["NO_VALID_POOL_LIQUIDITY_DATA"], pools_total: 0, pools_with_liquidity: 0, pools_missing_liquidity: 0, eligible_total_liquidity_usd: 0, reported_total_liquidity_usd: 0, excluded_pools: [], pool_evidence: [], market_source: "DexScreener Base token pairs", source_status: "NO_POOLS_RETURNED" });
  if (url.pathname.startsWith("/stockshield/nav/")) return sendJson(res, 200, { status: "NO_DIVERGENCE_DETECTED", evidence: ["NAV_FRESH"], reference_price_usd: 190, dex_price_usd: 190.5, divergence_pct: 0.26, reference_updated_at: "2026-12-15T04:00:00Z" });
  if (url.pathname.startsWith("/stockshield/authenticity/")) return sendJson(res, 200, tail === UNKNOWN ? { status: "UNVERIFIED", evidence: ["NOT_IN_COINBASE_DIRECTORY"] } : { status: "VERIFIED", evidence: ["REGISTRY_MATCH"], chain_id: 8453, token_address: tail, registered_asset: { symbol: "AAPLc", name: "Apple Inc.", address: tail } });
  if (url.pathname.startsWith("/stockshield/contract-security/")) return sendJson(res, 200, { status: "UNVERIFIED", chain_id: 8453, token_address: tail, evidence: ["OPTIONAL_CONTRACT_AUDIT_UPSTREAM_UNAVAILABLE"] });
  if (url.pathname.startsWith("/stockshield/agent/inspect/")) {
    const src = (status) => ({ status, evidence: [] });
    return sendJson(res, 200, {
      status: "UNVERIFIED", token_address: tail, symbol: "AAPLc", findings: [], data_quality: ["CONTRACT_SECURITY_INCOMPLETE"], recommendation: "Do not treat missing evidence as clean.",
      evidence: { authenticity: src("UNVERIFIED"), oracle: src("UNVERIFIED"), liquidity: src("UNVERIFIED"), market_manipulation: src("UNVERIFIED") },
      ai_explanation: { status: "DISABLED", text: null }, agent: { mode: "deterministic", ai_narrative_enabled: false, can_override_deterministic_findings: false },
      transaction_protection: { advisory_only: true, read_only: true, signing_enabled: false, transaction_execution_enabled: false, approval_granted: false }
    });
  }
  return sendJson(res, 404, { detail: "unknown" });
}

const saved = {};
const ENV = () => ({
  MCP_ENABLE_STOCKSHIELD_TOOLS: "true", MCP_AUTH_TOKEN: MCP_TOKEN,
  STOCKSHIELD_BACKEND_URL: backendUrl, STOCKSHIELD_API_KEY: backendKeyForServer
});

before(async () => {
  backend = http.createServer(backendHandler);
  await new Promise(r => backend.listen(0, "127.0.0.1", r));
  backendUrl = `http://127.0.0.1:${backend.address().port}`;
  mcpServer = http.createServer(requestHandler);
  await new Promise(r => mcpServer.listen(0, "127.0.0.1", r));
  mcpUrl = `http://127.0.0.1:${mcpServer.address().port}/mcp`;
  for (const k of ["MCP_ENABLE_STOCKSHIELD_TOOLS", "MCP_AUTH_TOKEN", "MCP_ALLOW_UNAUTHENTICATED", "STOCKSHIELD_BACKEND_URL", "STOCKSHIELD_API_KEY"]) saved[k] = process.env[k];
});
after(async () => {
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  await new Promise(r => mcpServer.close(r));
  await new Promise(r => backend.close(r));
});
beforeEach(() => { seen = []; backendKeyForServer = BACKEND_KEY; Object.assign(process.env, ENV()); });

let rpcId = 1;
async function rpc(method, params, { token = MCP_TOKEN } = {}) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(mcpUrl, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }) });
  const text = await res.text();
  let json = null;
  try {
    if ((res.headers.get("content-type") || "").includes("text/event-stream")) {
      const data = text.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).trim()).join("");
      json = JSON.parse(data);
    } else json = JSON.parse(text);
  } catch { json = null; }
  return { status: res.status, json };
}
async function callTool(name, args) {
  const { status, json } = await rpc("tools/call", { name, arguments: args });
  assert.equal(status, 200);
  assert.equal(json.result.isError, false, JSON.stringify(json));
  return JSON.parse(json.result.content[0].text);
}

test("server exposes all 21 StockShield tools next to the 19 core tools, versions the catalogue per deployment, and exposes no write-capable tool", async () => {
  const { status, json } = await rpc("tools/list");
  assert.equal(status, 200);
  const names = json.result.tools.map(t => t.name);
  assert.equal(STOCKSHIELD_TOOL_NAMES.length, 21);
  assert.equal(names.length, plugin.tools.length + STOCKSHIELD_TOOL_NAMES.length + READONLY_BASE_TOOL_NAMES.length);
  for (const name of READONLY_BASE_TOOL_NAMES) assert.ok(names.includes(name), name);
  assert.equal(names.length, 43);
  const initialized = await rpc("initialize", { protocolVersion: "2025-11-25" });
  assert.match(initialized.json.result.serverInfo.version, /^\d+\.\d+\.\d+\+(?:[a-f0-9]{7,12}|stockshield21)$/i);
  for (const name of STOCKSHIELD_TOOL_NAMES) assert.ok(names.includes(name), name);
  for (const tool of json.result.tools.filter(t => STOCKSHIELD_TOOL_NAMES.includes(t.name))) {
    assert.ok(tool.description.length > 40 && tool.inputSchema?.type === "object", tool.name);
  }
  assert.ok(!names.some(n => /^(send|swap|sign|approve|transfer|execute)/i.test(n) || /_(send|swap|sign|approve|transfer)(_|$)/i.test(n)));
});

test("StockShield tools are off by default: /mcp keeps the 19 core tools", async () => {
  delete process.env.MCP_ENABLE_STOCKSHIELD_TOOLS;
  const { json } = await rpc("tools/list");
  assert.equal(json.result.tools.length, plugin.tools.length);
  assert.ok(!json.result.tools.some(t => t.name === "search_stocks"));
});

test("MCP authentication is enforced", async () => {
  const none = await rpc("tools/list", undefined, { token: null });
  const wrong = await rpc("tools/list", undefined, { token: "nope" });
  assert.ok([401, 403].includes(none.status), String(none.status));
  assert.ok([401, 403].includes(wrong.status), String(wrong.status));
  assert.equal(seen.length, 0);
});

test("search_stocks: match, ambiguous and not found keep the backend's own status", async () => {
  const one = await callTool("search_stocks", { query: "AAPLc" });
  assert.equal(one.status, "OK"); assert.equal(one.data.status, "MATCH_FOUND");
  assert.equal(one.data.stock.contract_address, AAPL);
  assert.equal((await callTool("search_stocks", { query: "MSFTc" })).data.status, "MULTIPLE_MATCHES");
  assert.equal((await callTool("search_stocks", { query: "ZZZ" })).data.status, "NOT_FOUND");
  assert.equal(one.read_only, true);
  assert.equal(one.sources[0].operation, "search");
  assert.ok(one.observed_at && one.sources[0].requested_at);
});

test("get_stock_price: observed values pass through; a missing price stays null, never zero", async () => {
  const live = await callTool("get_stock_price", { address: AAPL });
  assert.equal(live.data.price_usd, 190.5);
  assert.equal(live.data.checked_at, "2026-12-15T05:00:00Z");
  assert.match(live.limitations.join(" "), /not an executable quote/i);
  const none = await callTool("get_stock_price", { address: NVDA });
  assert.equal(none.status, "OK");
  assert.equal(none.data.price_usd, null);
  assert.equal(none.data.status, "NO_ACTIVE_MARKET");
});

test("get_stock_liquidity: compact default returns amount, source, verification and risk category; full breakdown only when requested", async () => {
  const compact = await callTool("get_stock_liquidity", { address: AAPL });
  assert.deepEqual(compact.data, {
    amount: null,
    currency: "USD",
    source: "UNKNOWN",
    verification_status: "UNKNOWN",
    risk_category: "UNVERIFIED"
  });
  assert.ok(!JSON.stringify(compact.data).includes("price_impact"));
  assert.match(compact.limitations.join(" "), /price impact is not inferred/i);

  const full = await callTool("get_stock_liquidity", { address: AAPL, includePoolBreakdown: true });
  assert.equal(full.data.status, "UNKNOWN");
  assert.equal(full.data.verification_status, "UNKNOWN");
  assert.equal(full.data.amount, null);
  assert.deepEqual(full.data.evidence, ["NO_VALID_POOL_LIQUIDITY_DATA"]);
  assert.ok(!JSON.stringify(full).includes("price_impact"));
  assert.match(full.limitations.join(" "), /price impact is not inferred/i);
});

test("verify_stock_contract: statuses are the backend's; unavailable audit is never clean; a ticker-only identity is UNVERIFIED", async () => {
  const ok = await callTool("verify_stock_contract", { address: AAPL });
  assert.equal(ok.data.identity_status, "VERIFIED");
  assert.equal(ok.data.contract_audit_status, "UNVERIFIED");
  assert.notEqual(ok.data.contract_audit_status, "NO_CONTRACT_RISK_SIGNAL_DETECTED");
  const unknown = await callTool("verify_stock_contract", { address: UNKNOWN });
  assert.equal(unknown.data.identity_status, "UNVERIFIED");
  assert.equal(unknown.sources.length, 2);
});

test("get_stock_nav: NAV is a labelled reference; an unreachable NAV is UNAVAILABLE, not filled in", async () => {
  const r = await callTool("get_stock_nav", { address: AAPL });
  assert.equal(r.data.reference_price_usd, 190);
  assert.equal(r.data.reference_updated_at, "2026-12-15T04:00:00Z");
  assert.match(r.limitations.join(" "), /not an executable market price/i);
  backendKeyForServer = "wrong"; Object.assign(process.env, ENV());
  const down = await callTool("get_stock_nav", { address: AAPL });
  assert.equal(down.status, "UNAVAILABLE");
  assert.equal(down.data, null);
  assert.match(down.errors.join(" "), /authentication failed/i);
});

test("get_stock_risk_report passes the consolidated inspection through unchanged", async () => {
  const r = await callTool("get_stock_risk_report", { address: AAPL });
  assert.equal(r.status, "OK");
  assert.equal(r.data.status, "UNVERIFIED");
  assert.deepEqual(r.data.data_quality, ["CONTRACT_SECURITY_INCOMPLETE"]);
  assert.equal(r.data.transaction_protection.signing_enabled, false);
});

test("get_stock_details returns the identity evidence for the address", async () => {
  const r = await callTool("get_stock_details", { address: AAPL });
  assert.equal(r.data.status, "VERIFIED");
  assert.equal(r.data.registered_asset.symbol, "AAPLc");
});

test("compare_stock_markets: resolves unique tickers, flags ambiguous ones, keeps missing values null", async () => {
  const r = await callTool("compare_stock_markets", { tokens: ["AAPLc", "NVDAc", "MSFTc"] });
  assert.equal(r.status, "PARTIAL");
  const [aapl, nvda, msft] = r.data.rows;
  assert.deepEqual([aapl.resolved, aapl.price_usd, aapl.liquidity_reported_usd], [true, 190.5, 800000]);
  assert.equal(aapl.identity.symbol, "AAPLc");
  assert.deepEqual([nvda.resolved, nvda.price_usd, nvda.liquidity_reported_usd, nvda.market_status], [true, null, null, "NO_ACTIVE_MARKET"]);
  assert.deepEqual([msft.resolved, msft.reason], [false, "AMBIGUOUS_MATCH"]);
  assert.equal(msft.candidates.length, 2);
  assert.ok(!("price_usd" in msft));
  assert.match(r.limitations.join(" "), /not zero and is not estimated/);
  assert.equal((await callTool("compare_stock_markets", { tokens: ["AAPLc", AAPL] })).status, "OK");
});

test("get_stock_market_overview: coverage counts, nulls ordered last, rows from the discovery snapshot", async () => {
  const r = await callTool("get_stock_market_overview", { limit: 2 });
  assert.equal(r.data.directory_total, 3);
  assert.equal(r.data.with_price, 2);
  assert.equal(r.data.with_reported_liquidity, 2);
  assert.deepEqual(r.data.rows.map(s => s.symbol), ["TSLAc", "AAPLc"]);
  const all = await callTool("get_stock_market_overview", {});
  assert.equal(all.data.rows.at(-1).symbol, "NVDAc");
});

test("get_stock_market_overview: short rows, paged by offset until next_offset is null", async () => {
  const first = await callTool("get_stock_market_overview", { limit: 2 });
  const rest = await callTool("get_stock_market_overview", { limit: 2, offset: first.data.next_offset });
  assert.equal(first.data.next_offset, 2);
  assert.equal(rest.data.next_offset, null);
  assert.deepEqual([...first.data.rows, ...rest.data.rows].map(s => s.symbol), ["TSLAc", "AAPLc", "NVDAc"]);
  assert.deepEqual(Object.keys(first.data.rows[0]), ["symbol", "contract_address", "price_usd", "liquidity_usd", "source", "verification_status"]);
  assert.equal(rest.data.rows[0].liquidity_usd, null);
  assert.equal(rest.data.rows[0].verification_status, "UNKNOWN");
});

test("calculate_position equals the existing calculator for equity 5000 and 2% risk", async () => {
  const r = await callTool("calculate_position", { equity: 5000, riskPct: 2, entryPrice: 100, stopLoss: 95 });
  assert.equal(r.status, "OK");
  const direct = calculateTrade({ buyFeePct: 0, sellFeePct: 0, buySlippagePct: 0, sellSlippagePct: 0, concentrationLimitPct: 20, minimumRiskReward: 1.5,
    equity: 5000, riskPct: 2, riskMode: "percent", stopLoss: 95, currentPrice: 100, lots: [{ quantity: 20, entryPrice: 100 }] });
  assert.equal(r.data.risk_budget_usd, 100);
  assert.equal(r.data.risk_sized_quantity, 20);
  assert.equal(r.data.risk_sized_notional_usd, 2000);
  assert.equal(r.data.maximum_loss_at_stop_usd, direct.outputs.maximumLossAtStop);
  assert.equal(r.data.exposure_pct_of_equity, direct.outputs.exposurePct);
  assert.deepEqual(r.warnings, direct.warnings);
  assert.ok(r.warnings.some(w => w.code === "concentration-high"));
  assert.equal(r.assumptions.concentrationLimitPct.source, "calculator default");
  assert.equal(r.assumptions.currentPrice.source, "defaulted to entryPrice");
  assert.deepEqual(r.sources.map(s => s.state), ["COMPUTED"]);
  assert.equal(seen.length, 0, "calculators never call the backend");
});

test("calculate_position rejects bad inputs explicitly", async () => {
  const both = await callTool("calculate_position", { equity: 5000, riskPct: 2, fixedRisk: 100, entryPrice: 100, stopLoss: 95 });
  assert.equal(both.status, "INVALID_INPUT");
  const neither = await callTool("calculate_position", { equity: 5000, entryPrice: 100, stopLoss: 95 });
  assert.equal(neither.status, "INVALID_INPUT");
  const above = await callTool("calculate_position", { equity: 5000, riskPct: 2, entryPrice: 100, stopLoss: 105 });
  assert.equal(above.status, "INVALID_INPUT");
  assert.match(above.errors.join(" "), /stop-loss must be below/i);
});

test("calculate_risk returns the calculator's outputs unchanged", async () => {
  const input = { quantity: 10, entryPrice: 100, currentPrice: 110, stopLoss: 90, equity: 10000, riskPct: 1 };
  const r = await callTool("calculate_risk", input);
  const direct = calculateTrade({ buyFeePct: 0, sellFeePct: 0, buySlippagePct: 0, sellSlippagePct: 0, concentrationLimitPct: 20, minimumRiskReward: 1.5,
    equity: 10000, riskPct: 1, riskMode: "percent", stopLoss: 90, currentPrice: 110, lots: [{ quantity: 10, entryPrice: 100 }] });
  assert.deepEqual(r.data.outputs, JSON.parse(JSON.stringify(direct.outputs)));
  assert.deepEqual(r.data.risk_summary, JSON.parse(JSON.stringify(direct.riskSummary)));
  const bad = await callTool("calculate_risk", { quantity: 0, entryPrice: 100, currentPrice: 110 });
  assert.equal(bad.status, "INVALID_INPUT");
  assert.ok(bad.errors.length > 0);
});

test("calculate_risk separates stop loss from a caller-defined adverse gap scenario", async () => {
  const r = await callTool("calculate_risk", { quantity: 10, entryPrice: 100, currentPrice: 100, stopLoss: 95, adverseExitGapPct: 5 });
  assert.equal(r.status, "OK");
  assert.equal(r.data.outputs.maximumLossAtStop, 50);
  assert.equal(r.data.adverse_exit_scenario.adverse_exit_gap_pct, 5);
  assert.equal(r.data.adverse_exit_scenario.assumed_exit_price_usd, 90.25);
  assert.equal(r.data.adverse_exit_scenario.estimated_loss_usd, 97.5);
  assert.equal(r.data.adverse_exit_scenario.additional_loss_vs_stop_usd, 47.5);
  assert.match(r.data.adverse_exit_scenario.warning, /not modeled/i);
  const invalid = await callTool("calculate_risk", { quantity: 10, entryPrice: 100, currentPrice: 100, adverseExitGapPct: 5 });
  assert.equal(invalid.status, "INVALID_INPUT");
});

test("calculate_position adds separate gap-risk sizing without changing stop-based sizing", async () => {
  const r = await callTool("calculate_position", {
    equity: 10000, riskPct: 0.5, entryPrice: 100, stopLoss: 95, adverseExitGapPct: 5
  });
  assert.equal(r.status, "OK");
  assert.equal(r.data.risk_sized_quantity, 10);
  assert.equal(r.data.risk_sized_notional_usd, 1000);
  assert.ok(Math.abs(r.data.gap_risk_sized_position.quantity - (50 / 9.75)) < 1e-10);
  assert.ok(Math.abs(r.data.gap_risk_sized_position.notional_usd - (100 * 50 / 9.75)) < 1e-8);
  assert.ok(Math.abs(r.data.gap_risk_sized_position.estimated_gap_loss_usd - 50) < 1e-8);
  assert.equal(r.data.adverse_exit_scenario.estimated_loss_usd, 97.5);
});

test("calculate_position applies optional concentration, notional and cash caps without changing stop-risk sizing", async () => {
  const r = await callTool("calculate_position", {
    equity: 10000, riskPct: 5, entryPrice: 100, stopLoss: 90,
    maxPositionPctOfEquity: 10
  });
  assert.equal(r.status, "OK");
  assert.equal(r.data.risk_sized_quantity, 50);
  assert.equal(r.data.recommended_position.quantity, 10);
  assert.equal(r.data.recommended_position.entry_notional_usd, 1000);
  assert.deepEqual(r.data.recommended_position.binding_constraints, ["max_position_pct_of_equity"]);
  assert.equal(r.data.recommended_position.exposure_pct_of_equity, 10);
});

test("calculate_position chooses the strictest combined gap, notional and available-capital constraint", async () => {
  const r = await callTool("calculate_position", {
    equity: 10000, riskPct: 2, entryPrice: 100, stopLoss: 90,
    adverseExitGapPct: 5, maxPositionPctOfEquity: 50,
    maxPositionNotionalUsd: 1500, availableCapitalUsd: 1000,
    buyFeePct: 1, buySlippagePct: 1
  });
  assert.equal(r.status, "OK");
  assert.ok(Math.abs(r.data.risk_sized_quantity - (200 / 12)) < 1e-10);
  assert.ok(Math.abs(r.data.gap_risk_sized_position.quantity - (200 / 16.5)) < 1e-10);
  assert.ok(Math.abs(r.data.recommended_position.quantity - (1000 / 102)) < 1e-10);
  assert.deepEqual(r.data.recommended_position.binding_constraints, ["available_capital_usd"]);
  assert.ok(Math.abs(r.data.recommended_position.estimated_total_entry_capital_usd - 1000) < 1e-8);
  assert.ok(Math.abs(r.data.recommended_position.estimated_gap_loss_usd - ((102 - 85.5) * (1000 / 102))) < 1e-8);
});

test("calculate_position supports fixed USD risk without requiring account equity", async () => {
  const r = await callTool("calculate_position", {
    fixedRisk: 100, entryPrice: 50, stopLoss: 45
  });
  assert.equal(r.status, "OK");
  assert.equal(r.data.risk_budget_usd, 100);
  assert.equal(r.data.risk_sized_quantity, 20);
  assert.equal(r.data.recommended_position.quantity, 20);
  assert.equal(r.data.recommended_position.exposure_pct_of_equity, null);
});

test("calculate_position validates optional hard-cap inputs", async () => {
  const tooHigh = await callTool("calculate_position", {
    equity: 10000, riskPct: 1, entryPrice: 100, stopLoss: 90,
    maxPositionPctOfEquity: 101
  });
  assert.equal(tooHigh.status, "INVALID_INPUT");
  const zeroCash = await callTool("calculate_position", {
    equity: 10000, riskPct: 1, entryPrice: 100, stopLoss: 90,
    availableCapitalUsd: 0
  });
  assert.equal(zeroCash.status, "INVALID_INPUT");
});

test("calculate_risk compares stop and adverse gap loss with equity and risk budget", async () => {
  const r = await callTool("calculate_risk", {
    quantity: 10, entryPrice: 100, currentPrice: 100, stopLoss: 95,
    equity: 10000, riskPct: 0.5, adverseExitGapPct: 5
  });
  assert.equal(r.status, "OK");
  assert.equal(r.data.risk_context.account_equity_usd, 10000);
  assert.equal(r.data.risk_context.risk_budget_usd, 50);
  assert.equal(r.data.risk_context.position_exposure_pct_of_equity, 10);
  assert.equal(r.data.risk_context.stop_loss_pct_of_equity, 0.5);
  assert.equal(r.data.risk_context.stop_loss_vs_risk_budget, "WITHIN");
  assert.equal(r.data.risk_context.adverse_exit_loss_pct_of_equity, 0.975);
  assert.equal(r.data.risk_context.adverse_exit_vs_risk_budget, "EXCEEDS");
});

test("calculate_pre_transaction_safety estimates costs, output, balances and approval exposure without execution", async () => {
  const r = await callTool("calculate_pre_transaction_safety", {
    transactionType: "swap", chainId: 8453,
    inputAmount: 500, inputAssetSymbol: "USDC", inputAssetPriceUsd: 1,
    outputAssetSymbol: "TOKEN", quotedOutputAmount: 2, outputAssetPriceUsd: 250,
    gasUnits: 150000, gasPriceGwei: 0.01, nativeTokenPriceUsd: 3000,
    protocolFeeUsd: 1.25, slippageBps: 100, priceImpactPct: 0.8,
    inputWalletBalance: 750, nativeWalletBalance: 0.01,
    approvalAmount: 500, approvalTokenPriceUsd: 1,
    tokenIdentityStatus: "VERIFIED", contractAuditStatus: "UNVERIFIED", spenderStatus: "VERIFIED"
  });
  assert.equal(r.status, "PARTIAL");
  assert.equal(r.data.read_only, true);
  assert.equal(r.data.execution_performed, false);
  assert.equal(r.data.cost.input_value_usd, 500);
  assert.equal(r.data.cost.estimated_gas_native, 0.0000015);
  assert.ok(Math.abs(r.data.cost.estimated_gas_usd - 0.0045) < 1e-12);
  assert.equal(r.data.cost.estimated_network_and_protocol_cost_usd, 1.2545);
  assert.equal(r.data.swap.minimum_output_amount_at_slippage_limit, 1.98);
  assert.equal(r.data.swap.slippage_exposure_usd, 5);
  assert.equal(r.data.swap.illustrative_price_impact_usd, 4);
  assert.equal(r.data.balances.input_asset_balance_after, 250);
  assert.equal(r.data.approval.estimated_approval_exposure_usd, 500);
  assert.equal(r.data.security.assessment, "REVIEW");
  assert.ok(r.data.security.warnings.includes("CONTRACT_AUDIT_NOT_VERIFIED"));
  assert.equal(seen.length, 0, "the calculator uses supplied observations and does not call the backend");

  const missing = await callTool("calculate_pre_transaction_safety", {
    transactionType: "swap", chainId: 8453,
    inputAmount: 10, inputAssetSymbol: "USDC", inputAssetPriceUsd: 1
  });
  assert.equal(missing.status, "PARTIAL");
  assert.equal(missing.data.cost.estimated_gas_usd, null);
  assert.equal(missing.data.swap.quoted_output_value_usd, null);
  assert.ok(missing.data.security.warnings.includes("GAS_COST_NOT_PROVIDED"));
  assert.ok(missing.data.security.warnings.includes("OUTPUT_QUOTE_NOT_PROVIDED"));
  assert.equal(missing.data.execution_performed, false);

  const bad = await callTool("calculate_pre_transaction_safety", {
    transactionType: "swap", chainId: 8453,
    inputAmount: -1, inputAssetSymbol: "USDC", inputAssetPriceUsd: 1
  });
  assert.equal(bad.status, "INVALID_INPUT");
});

test("calculate_pre_transaction_safety flags unlimited approvals and insufficient native gas balance", async () => {
  const r = await callTool("calculate_pre_transaction_safety", {
    transactionType: "approval", chainId: 8453,
    inputAmount: 1, inputAssetSymbol: "USDC", inputAssetPriceUsd: 1,
    gasUnits: 100000, gasPriceGwei: 1, nativeTokenPriceUsd: 3000,
    nativeWalletBalance: 0.000001, unlimitedApproval: true,
    tokenIdentityStatus: "NOT_CHECKED", contractAuditStatus: "NOT_CHECKED", spenderStatus: "UNVERIFIED"
  });
  assert.equal(r.data.approval.approval_amount, "UNLIMITED");
  assert.equal(r.data.approval.estimated_approval_exposure_usd, null);
  assert.ok(r.data.security.warnings.includes("UNLIMITED_APPROVAL_EXPOSURE"));
  assert.ok(r.data.security.warnings.includes("INSUFFICIENT_NATIVE_TOKEN_FOR_GAS"));
  assert.equal(r.data.execution_performed, false);
});

test("invalid addresses are refused before any backend call", async () => {
  for (const name of ["get_stock_details", "get_stock_price", "get_stock_liquidity", "verify_stock_contract", "get_stock_nav", "get_stock_risk_report"]) {
    for (const address of ["AAPLc", "0x123", "", undefined]) {
      const r = await callTool(name, { address });
      assert.equal(r.status, "INVALID_INPUT", `${name} ${address}`);
      assert.match(r.errors[0], /full Base token contract address/);
    }
  }
  assert.equal((await callTool("compare_stock_markets", { tokens: ["AAPLc"] })).status, "INVALID_INPUT");
  assert.equal((await callTool("search_stocks", { query: "  " })).status, "INVALID_INPUT");
  assert.equal(seen.length, 0);
});

test("backend failures are explicit UNAVAILABLE states and never echo upstream bodies", async () => {
  const r = await callTool("get_stock_price", { address: BROKEN });
  assert.equal(r.status, "UNAVAILABLE");
  assert.equal(r.data, null);
  assert.equal(r.sources[0].state, "UNAVAILABLE");
  assert.doesNotMatch(JSON.stringify(r), /INTERNAL SECRET TRACE|app\.py/);
  process.env.STOCKSHIELD_BACKEND_URL = "";
  const unconfigured = await callTool("get_stock_price", { address: AAPL });
  assert.equal(unconfigured.status, "UNAVAILABLE");
  assert.match(unconfigured.errors.join(" "), /not configured/i);
});

test("the backend API key is sent upstream and never appears in any tool result", async () => {
  const outputs = [];
  outputs.push(await callTool("search_stocks", { query: "AAPLc" }));
  outputs.push(await callTool("get_stock_price", { address: AAPL }));
  outputs.push(await callTool("verify_stock_contract", { address: AAPL }));
  outputs.push(await callTool("get_stock_risk_report", { address: AAPL }));
  backendKeyForServer = "wrong"; Object.assign(process.env, ENV());
  outputs.push(await callTool("get_stock_price", { address: AAPL }));
  const text = JSON.stringify(outputs);
  assert.ok(!text.includes(BACKEND_KEY) && !text.includes(MCP_TOKEN) && !text.includes("wrong"));
  assert.ok(seen.every(s => s.key !== undefined), "key header sent upstream");
});

test("unknown tools and malformed arguments are handled without crashing the server", async () => {
  const unknown = await rpc("tools/call", { name: "send_funds", arguments: {} });
  assert.equal(unknown.json.result.isError, true);
  const weird = await callTool("get_stock_price", "not-an-object");
  assert.equal(weird.status, "INVALID_INPUT");
});

test("initialize delivers the routing and honesty instructions when StockShield tools are on, and not otherwise", async () => {
  const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(init.status, 200);
  const instructions = init.json.result.instructions;
  assert.equal(typeof instructions, "string");
  for (const name of STOCKSHIELD_TOOL_NAMES) assert.ok(instructions.includes(name), name);
  assert.match(instructions, /read-only/);
  assert.match(instructions, /UNVERIFIED stays unverified/);

  delete process.env.MCP_ENABLE_STOCKSHIELD_TOOLS;
  const base = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(base.status, 200);
  assert.equal(base.json.result.instructions, undefined, "the base 19-tool contract is unchanged");
});

test("over HTTP, results carry an interpretation built from the backend's real values and unknowns stay unknown", async () => {
  const price = await callTool("get_stock_price", { address: AAPL });
  assert.match(price.interpretation.headline, /\$190\.50 \(DexScreener indexed Base pool, checked 2026-12-15T05:00:00Z\)/);
  const none = await callTool("get_stock_price", { address: NVDA });
  assert.match(none.interpretation.headline, /No price is reported.*NO_ACTIVE_MARKET/);
  const verify = await callTool("verify_stock_contract", { address: UNKNOWN });
  assert.match(verify.interpretation.headline, /Identity check: UNVERIFIED\. Contract audit: UNVERIFIED\./);
  assert.ok(verify.interpretation.not_confirmed.length >= 2);
  const broken = await callTool("get_stock_price", { address: BROKEN });
  assert.equal(broken.status, "UNAVAILABLE");
  assert.match(broken.interpretation.headline, /No evidence was returned/);
  assert.ok(!JSON.stringify(broken).includes("INTERNAL SECRET TRACE"));
  assert.ok(!JSON.stringify(price).includes(BACKEND_KEY));
});
