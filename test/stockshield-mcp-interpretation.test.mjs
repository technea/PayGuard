import test from "node:test";
import assert from "node:assert/strict";
import { createStockShieldTools } from "../src/mcp/stockshield-tools.mjs";
import { SERVER_INSTRUCTIONS, usd, pct } from "../src/mcp/stockshield-interpret.mjs";
import { STOCKSHIELD_TOOL_NAMES } from "../src/mcp/stockshield-tools.mjs";

const ADDR = "0x1111111111111111111111111111111111111111";
const NOW = () => new Date("2026-12-16T10:00:00Z");

function testHistory(symbol) {
  const rows = [];
  let close = 100;
  const start = Date.parse("2026-11-16T00:00:00.000Z");
  for (let index = 0; index < 720; index += 1) {
    const open = close;
    const movement = index % 9 === 0 ? -0.01 : index % 5 === 0 ? 0.004 : 0.001;
    close = open * (1 + movement);
    rows.push({
      timestamp: start + index * 60 * 60 * 1000,
      open,
      high: Math.max(open, close) * 1.002,
      low: Math.min(open, close) * 0.998,
      close,
      volume_usd: 900
    });
  }
  return {
    status: "AVAILABLE", source: "GeckoTerminal Base pool OHLCV",
    checked_at: "2026-12-16T09:00:00Z", symbol, name: "Apple Inc.", contract_address: ADDR,
    reference: { nav_status: "FRESH", effective_nav_usd: 100 },
    pool: { address: "0x2222222222222222222222222222222222222222", liquidity_usd: 400000 },
    intervals: { "24h": rows.slice(-24), "7d": rows.slice(-168), "1m": rows }
  };
}

function tools(responses) {
  const list = createStockShieldTools({
    now: NOW,
    proxy: async ({ operation }) => {
      const r = responses[operation];
      if (typeof r === "function") return r();
      return r ?? { status: 502, body: { error: "StockShield service could not be reached. The evidence is unavailable." } };
    },
    quotePreparer: async () => ({
      statusCode: 200,
      body: { chainId: 8453, decision: "BLOCKED", executable: false, transaction: null, executionEnabled: false, signingEnabled: false, approvalGranted: false, transactionBroadcast: false, blockedBy: ["execution_flag"] }
    }),
    sellQuotePreparer: async () => ({
      statusCode: 200,
      body: { chainId: 8453, decision: "BLOCKED", quoteReady: false, quote: null, transaction: null, blockedBy: ["stock_liquidity"] }
    }),
    historyFetcher: async ({ symbol }) => testHistory(symbol)
  });
  const byName = Object.fromEntries(list.map(t => [t.name, t]));
  return (name, args) => byName[name].run(args);
}

const ok = body => ({ status: 200, body });
const all = i => [i.headline, ...i.observed, ...i.meaning, ...i.not_confirmed].join("\n");

test("formatting helpers copy values without inventing any", () => {
  assert.equal(usd(190.5), "$190.50");
  assert.equal(usd(800000), "$800,000");
  assert.equal(usd(0.000123), "$0.000123");
  assert.equal(usd(null), null);
  assert.equal(usd("5"), null);
  assert.equal(usd(NaN), null);
  assert.equal(pct(1.25), "+1.25%");
  assert.equal(pct(-3), "-3.00%");
  assert.equal(pct(undefined), null);
});

test("price: states the real value, source, time, and that it is not an executable quote", async () => {
  const call = tools({ market: ok({ token_address: ADDR, chain_id: 8453, status: "AVAILABLE", evidence: ["BASE_DEX_POOL_INDEXED"], price_usd: 190.5, price_change_24h_pct: 1.25, volume_24h_usd: 12000, price_source: "DexScreener indexed Base pool", checked_at: "2026-12-15T05:00:00Z", liquidity: { reported_total_liquidity_usd: 800000 } }) });
  const r = await call("get_stock_price", { address: ADDR });
  const i = r.interpretation;
  assert.match(i.headline, /\$190\.50/);
  assert.match(i.headline, /DexScreener indexed Base pool/);
  assert.match(i.headline, /2026-12-15T05:00:00Z/);
  assert.ok(i.observed.includes("24h price change: +1.25%."));
  assert.ok(i.observed.includes("24h volume: $12,000."));
  assert.ok(i.observed.includes("Provider-reported liquidity: $800,000."));
  assert.match(all(i), /not an executable quote/);
  assert.equal(r.data.price_usd, 190.5, "backend body stays verbatim");
});

test("price: a missing price is reported as missing, never as zero", async () => {
  const call = tools({ market: ok({ token_address: ADDR, chain_id: 8453, status: "NO_ACTIVE_MARKET", evidence: ["NO_BASE_POOL_INDEXED"], price_usd: null, liquidity: { status: "UNVERIFIED", reported_total_liquidity_usd: null } }) });
  const i = (await call("get_stock_price", { address: ADDR })).interpretation;
  assert.match(i.headline, /No price is reported/);
  assert.match(i.headline, /NO_ACTIVE_MARKET/);
  assert.match(all(i), /does not mean the price is zero/);
  assert.ok(!/\$/.test(i.headline), "no dollar amount is invented");
});

test("price: fields the provider omitted are listed as not reported, not filled in", async () => {
  const call = tools({ market: ok({ token_address: ADDR, chain_id: 8453, status: "AVAILABLE", evidence: [], price_usd: 10 }) });
  const i = (await call("get_stock_price", { address: ADDR })).interpretation;
  assert.match(i.headline, /\$10\.00/);
  assert.match(i.headline, /source not reported/);
  assert.match(i.headline, /time not reported/);
  assert.ok(i.not_confirmed.some(l => /24h price change was not reported/.test(l)));
  assert.ok(i.not_confirmed.some(l => /24h volume was not reported/.test(l)));
  assert.ok(i.not_confirmed.some(l => /liquidity is not available/.test(l)));
});

// Real FastAPI shape (app/stockshield/liquidity.py): reported_total includes excluded pools, eligible_total does not.
const REAL_LIQUIDITY = {
  status: "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS",
  reported_total_liquidity_usd: 1000000,
  eligible_total_liquidity_usd: 800000.4,
  reported_top_pool_liquidity_usd: 500000,
  top_pool_share_pct: 62.5,
  pool_count: 3, pools_total: 4, pools_with_liquidity: 3, pools_missing_liquidity: 0, pools_missing_liquidity_data: 0,
  excluded_pools: [{ pair_address: "0xaa", dex_id: "okx", eligible_for_aggregate: false, reason: "OKX_LIQUIDITY_SOURCE_UNVERIFIED_EXCLUDED", reported_liquidity_usd: 199999.6 }],
  pool_evidence: [],
  evidence: ["REPORTED_LIQUIDITY_MEETS_CONFIGURED_MINIMUMS"],
  market_source: "DexScreener Base token pairs",
  source_status: "INDEXED_POOL_DATA_AVAILABLE",
  advisory_only: true,
  warning: "DEX-reported liquidity is an estimate, not guaranteed executable depth. Low liquidity does not prove a token is fake."
};

test("liquidity: counts only eligible pools and explains the gap to the reported total", async () => {
  const call = tools({ liquidity: ok(REAL_LIQUIDITY) });
  const i = (await call("get_stock_liquidity", { address: ADDR })).interpretation;
  assert.equal(i.headline, "The backend counts $800,000 of pool liquidity across 3 pools (liquidity status LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS).");
  assert.ok(!i.headline.includes("$1,000,000"), "the reported total that includes excluded pools is not the headline");
  assert.ok(i.observed.some(l => /Providers reported \$1,000,000 across 4 pools; only \$800,000 is counted because 1 excluded pool/.test(l)));
  assert.ok(i.observed.some(l => /1 pool was excluded from the counted total \(OKX_LIQUIDITY_SOURCE_UNVERIFIED_EXCLUDED\)/.test(l)));
  assert.ok(i.observed.includes("The largest pool holds 62.50% of the counted liquidity."));
  assert.ok(i.observed.includes("Source: DexScreener Base token pairs."));
  assert.ok(i.observed.includes("Evidence codes: REPORTED_LIQUIDITY_MEETS_CONFIGURED_MINIMUMS."));
  assert.match(all(i), /not guaranteed executable depth/);
  assert.match(all(i), /No price impact is inferred/);
  assert.equal(i.not_confirmed.length, 0);
});

test("liquidity: no countable pools is unknown, never $0, and keeps evidence codes", async () => {
  const call = tools({ liquidity: ok({ status: "UNVERIFIED", evidence: ["NO_VALID_POOL_LIQUIDITY_DATA"], pools_total: 2, pools_with_liquidity: 0, pools_missing_liquidity: 2, eligible_total_liquidity_usd: 0, reported_total_liquidity_usd: 0, excluded_pools: [], advisory_only: true, source_status: "POOL_RECORDS_WITHOUT_VALID_LIQUIDITY", market_source: "DexScreener Base token pairs" }) });
  const i = (await call("get_stock_liquidity", { address: ADDR })).interpretation;
  assert.match(i.headline, /No pool liquidity could be counted \(liquidity status UNVERIFIED, source status POOL_RECORDS_WITHOUT_VALID_LIQUIDITY\)/);
  assert.ok(!/\$/.test(i.headline), "an eligible total of 0 from the backend is not presented as a dollar figure");
  assert.ok(i.not_confirmed.some(l => /unknown\. It is not zero/.test(l)));
  assert.ok(i.not_confirmed.some(l => /2 pools have no valid liquidity figure/.test(l)));
  assert.ok(i.observed.includes("Evidence codes: NO_VALID_POOL_LIQUIDITY_DATA."));
});

test("liquidity: an indexer with no pools is reported as such, not as zero liquidity", async () => {
  const call = tools({ liquidity: ok({ status: "UNVERIFIED", evidence: ["NO_VALID_POOL_LIQUIDITY_DATA"], pools_total: 0, pools_with_liquidity: 0, pools_missing_liquidity: 0, eligible_total_liquidity_usd: 0, reported_total_liquidity_usd: 0, excluded_pools: [], source_status: "NO_POOLS_RETURNED", market_source: "DexScreener Base token pairs" }) });
  const i = (await call("get_stock_liquidity", { address: ADDR })).interpretation;
  assert.match(i.headline, /^The indexer returned no Base pools for this token/);
  assert.ok(i.not_confirmed.some(l => /not a measured zero and not proof that no market exists/.test(l)));
});

test("liquidity: a failed provider call surfaces its real fields and evidence code", async () => {
  const call = tools({ liquidity: ok({ status: "UNVERIFIED", source_status: "SERVICE_ERROR", provider_error_type: "TimeoutError", token_address: ADDR, evidence: ["DEX_LIQUIDITY_SOURCE_UNAVAILABLE"], advisory_only: true }) });
  const i = (await call("get_stock_liquidity", { address: ADDR })).interpretation;
  assert.match(i.headline, /No pool liquidity could be counted \(liquidity status UNVERIFIED, source status SERVICE_ERROR\)/);
  assert.ok(i.observed.includes("The provider call failed with TimeoutError."));
  assert.ok(i.observed.includes("Evidence codes: DEX_LIQUIDITY_SOURCE_UNAVAILABLE."));
  assert.ok(i.not_confirmed.some(l => /not zero/.test(l)));
});

test("liquidity: a counted total with an UNVERIFIED status is not presented as clean", async () => {
  const call = tools({ liquidity: ok({ ...REAL_LIQUIDITY, status: "UNVERIFIED", pools_missing_liquidity: 1, evidence: ["REPORTED_LIQUIDITY_MEETS_CONFIGURED_MINIMUMS", "SOME_POOLS_MISSING_LIQUIDITY_DATA"] }) });
  const i = (await call("get_stock_liquidity", { address: ADDR })).interpretation;
  assert.ok(i.not_confirmed.some(l => /Liquidity status is UNVERIFIED, so the counted total is not a clean result/.test(l)));
  assert.ok(i.not_confirmed.some(l => /1 pool has no valid liquidity figure/.test(l)));
});

test("liquidity: the reader uses no field the backend does not return", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/mcp/stockshield-interpret.mjs", import.meta.url), "utf8");
  assert.ok(!src.includes("sources_checked"), "sources_checked is not part of the liquidity response on main");
  // An unknown extra field changes nothing about the reading.
  const base = tools({ liquidity: ok(REAL_LIQUIDITY) });
  const extra = tools({ liquidity: ok({ ...REAL_LIQUIDITY, sources_checked: { dexscreener: "UNAVAILABLE" } }) });
  const a = (await base("get_stock_liquidity", { address: ADDR })).interpretation;
  const b = (await extra("get_stock_liquidity", { address: ADDR })).interpretation;
  assert.deepEqual(b, a);
});

test("nav: reference versus DEX price with divergence, timestamp, and not-an-executable-price", async () => {
  const call = tools({ nav: ok({ status: "NO_DIVERGENCE_DETECTED", evidence: ["NAV_FRESH"], reference_price_usd: 190, dex_price_usd: 190.5, divergence_pct: 0.26, reference_updated_at: "2026-12-15T04:00:00Z" }) });
  const i = (await call("get_stock_nav", { address: ADDR })).interpretation;
  assert.match(i.headline, /\$190\.00 against an observed Base DEX price of \$190\.50, a divergence of \+0\.26%/);
  assert.ok(i.observed.includes("Reference last updated: 2026-12-15T04:00:00Z."));
  assert.match(all(i), /not an executable price/);
});

test("nav: missing reference or timestamp is unconfirmed, not assumed fresh", async () => {
  const call = tools({ nav: ok({ status: "UNVERIFIED", evidence: ["REFERENCE_UNAVAILABLE"], divergence_pct: null }) });
  const i = (await call("get_stock_nav", { address: ADDR })).interpretation;
  assert.match(i.headline, /could not be completed/);
  assert.ok(i.not_confirmed.some(l => /unconfirmed/.test(l)));
  assert.ok(i.not_confirmed.some(l => /freshness is unconfirmed/.test(l)));
});

test("verify: UNVERIFIED identity and audit are never described as verified or clean", async () => {
  const call = tools({
    authenticity: ok({ status: "UNVERIFIED", evidence: ["NOT_IN_COINBASE_DIRECTORY"] }),
    contractSecurity: ok({ status: "UNVERIFIED", chain_id: 8453, token_address: ADDR, evidence: ["OPTIONAL_CONTRACT_AUDIT_UPSTREAM_UNAVAILABLE"] })
  });
  const r = await call("verify_stock_contract", { address: ADDR });
  const i = r.interpretation;
  assert.equal(i.headline, "Identity check: UNVERIFIED. Contract audit: UNVERIFIED.");
  assert.ok(i.not_confirmed.some(l => /identity is not confirmed/i.test(l)));
  assert.ok(i.not_confirmed.some(l => /not a clean result/.test(l)));
  assert.ok(i.observed.includes("Identity evidence: NOT_IN_COINBASE_DIRECTORY."));
  assert.ok(!/\b(is|are|was) (safe|clean|verified|official)\b/i.test(all(i)));
});

test("verify: only the identity check's own VERIFIED counts as a registry match; no-signal is not a guarantee", async () => {
  const call = tools({
    authenticity: ok({ status: "VERIFIED", evidence: ["REGISTRY_MATCH"], chain_id: 8453, token_address: ADDR, registered_asset: { symbol: "AAPLc", name: "Apple Inc.", address: ADDR } }),
    contractSecurity: ok({ status: "NO_CONTRACT_RISK_SIGNAL_DETECTED", chain_id: 8453, token_address: ADDR, evidence: [] })
  });
  const i = (await call("verify_stock_contract", { address: ADDR })).interpretation;
  assert.ok(i.observed.includes("The address matched a registry record."));
  assert.match(all(i), /not a guarantee of safety/);
  assert.equal(i.not_confirmed.length, 0);
  const details = await call("get_stock_details", { address: ADDR });
  assert.match(details.interpretation.headline, /AAPLc \(Apple Inc\.\)/);
  assert.match(details.interpretation.meaning[0], /not an audit/);
});

test("details: unverified identity says it is not confirmed and does not trust a ticker", async () => {
  const call = tools({ authenticity: ok({ status: "UNVERIFIED", evidence: ["NOT_IN_COINBASE_DIRECTORY"] }) });
  const i = (await call("get_stock_details", { address: ADDR })).interpretation;
  assert.match(i.headline, /did not confirm/);
  assert.match(i.not_confirmed[0], /ticker or name is not proof/);
});

test("risk report: lists unconfirmed sources and data-quality notes instead of calling it clean", async () => {
  const src = status => ({ status, evidence: [] });
  const call = tools({ inspect: ok({ status: "UNVERIFIED", token_address: ADDR, symbol: "AAPLc", findings: [], data_quality: ["CONTRACT_SECURITY_INCOMPLETE"], recommendation: "Do not treat missing evidence as clean.", evidence: { authenticity: src("UNVERIFIED"), oracle: src("VERIFIED"), liquidity: src("UNVERIFIED"), market_manipulation: src("NO_MANIPULATION_SIGNAL_DETECTED") } }) });
  const i = (await call("get_stock_risk_report", { address: ADDR })).interpretation;
  assert.match(i.headline, /overall status is UNVERIFIED with 0 findings/);
  assert.ok(i.not_confirmed.includes("Not confirmed: authenticity, liquidity."));
  assert.ok(i.not_confirmed.includes("Data-quality notes: CONTRACT_SECURITY_INCOMPLETE."));
  assert.match(all(i), /must not be treated as clean or safe/);
});

test("search: a match is a directory record only, and points at verification", async () => {
  const rec = { symbol: "AAPLc", name: "Apple Inc.", contract_address: ADDR, chain_id: 8453 };
  const call = tools({ search: ok({ status: "MATCH_FOUND", query: "AAPLc", chain_id: 8453, count: 1, stock: rec, matches: [rec] }) });
  const i = (await call("search_stocks", { query: "AAPLc" })).interpretation;
  assert.match(i.headline, /AAPLc \(Apple Inc\.\) at 0x1111/);
  assert.match(all(i), /does not verify that this contract is the official token/);
  assert.deepEqual(i.follow_up.map(f => [f.tool, f.arguments.address]), [["verify_stock_contract", ADDR]]);
});

test("search: ambiguous matches are listed and no follow-up is guessed; not-found is not proof either way", async () => {
  const a = { symbol: "MSFTc", name: "Microsoft Corp.", contract_address: ADDR };
  const b = { symbol: "MSFTc", name: "Microsoft Corp. (dup)", contract_address: "0x2222222222222222222222222222222222222222" };
  const call = tools({ search: ok({ status: "MULTIPLE_MATCHES", query: "MSFTc", chain_id: 8453, count: 2, stock: null, matches: [a, b] }) });
  const i = (await call("search_stocks", { query: "MSFTc" })).interpretation;
  assert.match(i.headline, /matches 2 different directory records/);
  assert.equal(i.observed.length, 2);
  assert.deepEqual(i.follow_up, []);
  assert.match(i.meaning[0], /Ask which contract/);
  const none = tools({ search: ok({ status: "NOT_FOUND", query: "ZZZ", chain_id: 8453, count: 0, stock: null, matches: [] }) });
  const n = (await none("search_stocks", { query: "ZZZ" })).interpretation;
  assert.match(n.meaning[0], /does not prove the token does not exist/);
});

test("unavailable evidence: names the failure, concludes nothing, never echoes upstream bodies", async () => {
  const call = tools({ liquidity: { status: 502, body: { error: "StockShield service returned an invalid response. Evidence is unavailable." } } });
  const r = await call("get_stock_liquidity", { address: ADDR });
  assert.equal(r.status, "UNAVAILABLE");
  const i = r.interpretation;
  assert.match(i.headline, /No evidence was returned/);
  assert.ok(i.not_confirmed.includes("StockShield service returned an invalid response. Evidence is unavailable."));
  assert.match(all(i), /not a safe or clean result/);
  assert.ok(!/\$/.test(all(i)));
});

test("invalid input is explained and nothing is looked up", async () => {
  let calls = 0;
  const list = createStockShieldTools({ now: NOW, proxy: async () => { calls += 1; return ok({}); } });
  const r = await list.find(t => t.name === "get_stock_price").run({ address: "AAPL" });
  assert.equal(r.status, "INVALID_INPUT");
  assert.equal(calls, 0);
  assert.match(r.interpretation.headline, /input is invalid/);
  assert.ok(r.interpretation.not_confirmed[0].includes("full Base token contract address"));
});

test("compare: side-by-side values, unresolved entries explained, nulls shown as not reported", async () => {
  const MSFT_A = "0x3333333333333333333333333333333333333333";
  const MSFT_B = "0x4444444444444444444444444444444444444444";
  const m = (a, price, liq) => ok({ token_address: a, chain_id: 8453, status: "AVAILABLE", evidence: [], price_usd: price, price_source: "DexScreener", checked_at: "2026-12-15T05:00:00Z", liquidity: { reported_total_liquidity_usd: liq } });
  const list = createStockShieldTools({
    now: NOW,
    proxy: async ({ operation, address, query }) => {
      if (operation === "search") {
        return query === "MSFTc"
          ? ok({ status: "MULTIPLE_MATCHES", query, chain_id: 8453, count: 2, stock: null, matches: [{ symbol: "MSFTc", name: "A", contract_address: MSFT_A }, { symbol: "MSFTc", name: "B", contract_address: MSFT_B }] })
          : ok({ status: "MATCH_FOUND", query, chain_id: 8453, count: 1, stock: { symbol: "AAPLc", name: "Apple", contract_address: ADDR }, matches: [{ symbol: "AAPLc", name: "Apple", contract_address: ADDR }] });
      }
      return m(address, 190.5, null);
    }
  });
  const r = await list.find(t => t.name === "compare_stock_markets").run({ tokens: ["AAPLc", "MSFTc"] });
  const i = r.interpretation;
  assert.match(i.headline, /Compared 1 of 2 requested tokens; the rest could not be resolved/);
  assert.ok(i.observed[0].startsWith("AAPLc: price $190.50, 24h change not reported, 24h volume not reported, reported liquidity not reported"));
  assert.ok(i.not_confirmed.includes("MSFTc was not compared: AMBIGUOUS_MATCH."));
});

test("market overview: counts and ordering note, with unknown liquidity not counted as zero", async () => {
  const row = (symbol, price, liq) => ({ symbol, name: symbol, contract_address: ADDR, market: { price_usd: price, liquidity: { reported_total_liquidity_usd: liq } } });
  const call = tools({ discovery: ok({ status: "AVAILABLE", chain_id: 8453, count: 3, stocks: [row("AAPLc", 190.5, 800000), row("NVDAc", null, null), row("TSLAc", 250, 1500000)] }) });
  const r = await call("get_stock_market_overview", { limit: 2 });
  const i = r.interpretation;
  assert.match(i.headline, /lists 3 tokenized stocks: 2 have an observed price and 2 have provider-reported liquidity/);
  assert.match(i.observed[0], /^TSLAc: price \$250\.00, reported liquidity \$1,500,000\./);
  assert.ok(i.not_confirmed.includes("1 listed token has no observed price."));
});

test("quantitative risk tool calculates historical Base-pool risk and withholds thin 99% tails", async () => {
  const call = tools({});
  const r = await call("analyze_stock_quantitative_risk", { symbol: "AAPLc" });
  assert.equal(r.status, "OK");
  assert.equal(r.data.status, "AVAILABLE");
  assert.equal(r.data.symbol, "AAPLc");
  assert.ok(r.data.period_metrics["1m"].realized_volatility_annualized_pct > 0);
  assert.equal(r.data.historical_loss_risk.confidence_95.status, "AVAILABLE");
  assert.equal(r.data.historical_loss_risk.confidence_99.status, "INSUFFICIENT_DATA");
  assert.ok(r.interpretation.headline.includes("AAPLc"));
  assert.ok(r.interpretation.observed.some(line => /95% VaR loss/.test(line)));
  assert.ok(r.interpretation.not_confirmed.some(line => /99% VaR\/CVaR unavailable/.test(line)));
  assert.ok(r.interpretation.observed.some(line => /rolling 6h 95% VaR loss/.test(line)));
  assert.ok(r.interpretation.observed.some(line => /rolling 24h 95% VaR loss/.test(line)));
  assert.ok(r.interpretation.observed.some(line => /rolling 7d 95% VaR loss/.test(line)));
  assert.ok(r.interpretation.meaning.some(line => /overlapping rolling windows/.test(line)));
});

test("historical-risk sizing converts 7d 95% CVaR into a stop input and delegates to calculate_position", async () => {
  const call = tools({});
  const r = await call("calculate_stock_position_with_historical_risk", {
    symbol: "AAPLc",
    entryPrice: 100,
    horizon: "7d",
    confidenceLevel: 95,
    riskMeasure: "CVAR",
    equity: 10000,
    riskPct: 1,
    maxPositionNotionalUsd: 2500
  });
  assert.equal(r.status, "OK");
  assert.equal(r.data.historical_risk_sizing.horizon, "7d");
  assert.equal(r.data.historical_risk_sizing.confidence_pct, 95);
  assert.equal(r.data.historical_risk_sizing.risk_measure, "CVAR");
  assert.ok(r.data.historical_risk_sizing.historical_loss_pct > 0);
  assert.ok(r.data.historical_risk_sizing.synthetic_stop_price_usd < 100);
  assert.ok(r.data.risk_sized_quantity > 0);
  assert.equal(r.data.recommended_position.binding_constraints.includes("max_position_notional_usd"), true);
  assert.ok(r.interpretation.headline.includes("7d"));
  assert.ok(r.interpretation.meaning.some(line => /not a forecast/.test(line)));
});

test("historical-risk sizing withholds position when 99% weekly tail is under-sampled", async () => {
  const call = tools({});
  const r = await call("calculate_stock_position_with_historical_risk", {
    symbol: "AAPLc",
    entryPrice: 100,
    horizon: "7d",
    confidenceLevel: 99,
    riskMeasure: "CVAR",
    equity: 10000,
    riskPct: 1
  });
  assert.equal(r.status, "PARTIAL");
  assert.equal(r.data.historical_risk_sizing.metric_status, "INSUFFICIENT_DATA");
  assert.equal(r.data.historical_risk_sizing.historical_loss_pct, null);
  assert.match(r.data.historical_risk_sizing.reason, /insufficient data/);
});

test("historical-risk sizing rejects an invalid horizon before history lookup", async () => {
  let calls = 0;
  const list = createStockShieldTools({
    now: NOW,
    historyFetcher: async () => { calls += 1; return testHistory("AAPLc"); }
  });
  const tool = list.find(item => item.name === "calculate_stock_position_with_historical_risk");
  const r = await tool.run({
    symbol: "AAPLc", entryPrice: 100, horizon: "30d",
    fixedRisk: 100
  });
  assert.equal(r.status, "INVALID_INPUT");
  assert.equal(calls, 0);
});

test("historical-risk sizing converts 7d 95% CVaR into a constrained position using fixed USD risk", async () => {
  const base = testHistory("AAPLc");
  const downsideRows = [];
  let close = 100;
  for (let index = 0; index < 720; index += 1) {
    const open = close;
    close = open * (index % 9 === 0 ? 0.98 : index % 5 === 0 ? 1.002 : 1.0003);
    downsideRows.push({
      timestamp: base.intervals["1m"][index].timestamp,
      open,
      high: Math.max(open, close) * 1.002,
      low: Math.min(open, close) * 0.998,
      close,
      volume_usd: 1000
    });
  }
  const list = createStockShieldTools({
    now: NOW,
    historyFetcher: async () => ({
      ...base,
      intervals: { "24h": downsideRows.slice(-24), "7d": downsideRows.slice(-168), "1m": downsideRows }
    })
  });
  const tool = list.find(item => item.name === "calculate_stock_position_with_historical_risk");
  const r = await tool.run({
    symbol: "AAPLc",
    entryPrice: 100,
    horizon: "7d",
    confidenceLevel: 95,
    riskMeasure: "CVAR",
    fixedRisk: 500,
    maxPositionNotionalUsd: 500
  });
  assert.equal(r.status, "OK");
  assert.equal(r.data.historical_risk_sizing.horizon, "7d");
  assert.equal(r.data.historical_risk_sizing.confidence_pct, 95);
  assert.equal(r.data.historical_risk_sizing.risk_measure, "CVAR");
  assert.ok(r.data.historical_risk_sizing.historical_loss_pct > 0);
  assert.ok(r.data.historical_risk_sizing.synthetic_stop_price_usd < 100);
  assert.ok(r.data.risk_sized_quantity > 0);
  assert.equal(r.data.recommended_position.binding_constraints.includes("max_position_notional_usd"), true);
  assert.equal(r.data.recommended_position.exposure_pct_of_equity, null);
  assert.ok(r.interpretation.headline.includes("7d"));
  assert.ok(r.interpretation.meaning.some(line => /not a forecast/.test(line)));
});

test("historical-risk sizing withholds position when 99% weekly tail is under-sampled", async () => {
  const call = tools({});
  const r = await call("calculate_stock_position_with_historical_risk", {
    symbol: "AAPLc",
    entryPrice: 100,
    horizon: "7d",
    confidenceLevel: 99,
    riskMeasure: "CVAR",
    equity: 10000,
    riskPct: 1
  });
  assert.equal(r.status, "PARTIAL");
  assert.equal(r.data.historical_risk_sizing.metric_status, "INSUFFICIENT_DATA");
  assert.equal(r.data.historical_risk_sizing.historical_loss_pct, null);
  assert.match(r.data.historical_risk_sizing.reason, /insufficient data/);
});

test("historical-risk sizing does not size from a sample with no positive loss tail", async () => {
  const base = testHistory("AAPLc");
  const increasingRows = base.intervals["1m"].map((row, index) => {
    const close = 100 + index * 0.1;
    return { ...row, open: close, high: close + 0.05, low: close - 0.05, close };
  });
  const list = createStockShieldTools({
    now: NOW,
    historyFetcher: async () => ({
      ...base,
      intervals: { "24h": increasingRows.slice(-24), "7d": increasingRows.slice(-168), "1m": increasingRows }
    })
  });
  const tool = list.find(item => item.name === "calculate_stock_position_with_historical_risk");
  const r = await tool.run({
    symbol: "AAPLc", entryPrice: 100, horizon: "7d",
    confidenceLevel: 95, riskMeasure: "CVAR",
    equity: 10000, riskPct: 1
  });
  assert.equal(r.status, "PARTIAL");
  assert.equal(r.data.historical_risk_sizing.historical_loss_pct, null);
  assert.match(r.data.historical_risk_sizing.reason, /no positive loss estimate/);
});

test("historical-risk sizing rejects an invalid horizon before history lookup", async () => {
  let calls = 0;
  const list = createStockShieldTools({
    now: NOW,
    historyFetcher: async () => { calls += 1; return testHistory("AAPLc"); }
  });
  const tool = list.find(item => item.name === "calculate_stock_position_with_historical_risk");
  const r = await tool.run({
    symbol: "AAPLc", entryPrice: 100, horizon: "30d",
    fixedRisk: 100
  });
  assert.equal(r.status, "INVALID_INPUT");
  assert.equal(calls, 0);
});

test("ATR position sizing derives a stop from real hourly history and reuses the position calculator", async () => {
  const call = tools({});
  const r = await call("calculate_stock_position_with_atr", {
    symbol: "AAPLc", equity: 10000, riskPct: 1,
    entryPrice: 100, atrMultiplier: 2,
    maxPositionNotionalUsd: 2000
  });
  assert.equal(r.status, "OK");
  assert.equal(r.data.atr_stop.atr_sample_count, 14);
  assert.equal(r.data.atr_stop.atr_multiplier, 2);
  assert.ok(r.data.atr_stop.atr_14_usd > 0);
  assert.ok(r.data.atr_stop.stop_price_usd < 100);
  assert.ok(Math.abs(r.data.atr_stop.stop_price_usd - (100 - 2 * r.data.atr_stop.atr_14_usd)) < 1e-10);
  assert.equal(r.data.recommended_position.binding_constraints.includes("max_position_notional_usd"), true);
  assert.ok(r.interpretation.headline.includes("AAPLc"));
  assert.ok(r.interpretation.observed.some(line => /14-hour ATR/.test(line)));
  assert.ok(r.interpretation.meaning.some(line => /not a stop order/.test(line)));
});

test("ATR position sizing withholds size when fewer than 14 consecutive hourly ranges exist", async () => {
  const shortHistory = testHistory("AAPLc");
  const shortRows = shortHistory.intervals["1m"].slice(-8);
  const list = createStockShieldTools({
    now: NOW,
    historyFetcher: async () => ({
      ...shortHistory,
      intervals: { "24h": shortRows, "7d": shortRows, "1m": shortRows }
    })
  });
  const tool = list.find(item => item.name === "calculate_stock_position_with_atr");
  const result = await tool.run({
    symbol: "AAPLc", equity: 10000, riskPct: 1,
    entryPrice: 100, atrMultiplier: 2
  });
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.data.atr_14_usd, null);
  assert.equal(result.data.atr_sample_count, 7);
  assert.match(result.data.reason, /consecutive hourly ranges/);
});

test("ATR position sizing rejects an invalid multiplier without querying history", async () => {
  let calls = 0;
  const list = createStockShieldTools({
    now: NOW,
    historyFetcher: async () => { calls += 1; return testHistory("AAPLc"); }
  });
  const tool = list.find(item => item.name === "calculate_stock_position_with_atr");
  const result = await tool.run({
    symbol: "AAPLc", equity: 10000, riskPct: 1,
    entryPrice: 100, atrMultiplier: 0
  });
  assert.equal(result.status, "INVALID_INPUT");
  assert.equal(calls, 0);
});

test("portfolio risk tool calculates matched-sample covariance, correlation and concentration", async () => {
  const call = tools({});
  const r = await call("analyze_stock_portfolio_risk", {
    equityUsd: 10000,
    positions: [
      { symbol: "AAPLc", marketValueUsd: 5000 },
      { symbol: "NVDAc", marketValueUsd: 5000 }
    ]
  });
  assert.equal(r.status, "OK");
  assert.equal(r.data.status, "AVAILABLE");
  assert.equal(r.data.data_quality.matched_hourly_return_count, 719);
  assert.equal(r.data.concentration.hhi, 0.5);
  assert.ok(Math.abs(r.data.correlation_matrix.AAPLc.NVDAc - 1) < 1e-10);
  assert.ok(r.data.portfolio_statistics.realized_volatility_annualized_pct > 0);
  assert.ok(r.interpretation.headline.includes("2 positions"));
  assert.ok(r.interpretation.observed.some(line => /HHI/.test(line)));
  assert.ok(r.interpretation.meaning.some(line => /constant/.test(line)));
});

test("portfolio risk rejects invalid weights and duplicate stock tickers before history lookup", async () => {
  let calls = 0;
  const list = createStockShieldTools({
    now: NOW,
    historyFetcher: async ({ symbol }) => { calls += 1; return testHistory(symbol); }
  });
  const tool = list.find(item => item.name === "analyze_stock_portfolio_risk");
  const overEquity = await tool.run({
    equityUsd: 1000,
    positions: [
      { symbol: "AAPLc", marketValueUsd: 700 },
      { symbol: "NVDAc", marketValueUsd: 400 }
    ]
  });
  assert.equal(overEquity.status, "INVALID_INPUT");
  const duplicate = await tool.run({
    equityUsd: 1000,
    positions: [
      { symbol: "AAPLc", marketValueUsd: 200 },
      { symbol: "aaplc", marketValueUsd: 300 }
    ]
  });
  assert.equal(duplicate.status, "INVALID_INPUT");
  assert.equal(calls, 0);
});

test("portfolio risk is partial when one position has no real OHLCV history", async () => {
  const list = createStockShieldTools({
    now: NOW,
    historyFetcher: async ({ symbol }) => symbol.toUpperCase() === "AAPLc".toUpperCase()
      ? testHistory("AAPLc")
      : { status: "NO_REAL_DATA", symbol, reason: "No Base/USDC pool." }
  });
  const tool = list.find(item => item.name === "analyze_stock_portfolio_risk");
  const result = await tool.run({
    equityUsd: 10000,
    positions: [
      { symbol: "AAPLc", marketValueUsd: 5000 },
      { symbol: "NVDAc", marketValueUsd: 5000 }
    ]
  });
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.data.status, "INCOMPLETE_HISTORY");
  assert.equal(result.data.portfolio_statistics, null);
  assert.deepEqual(result.data.data_quality.unavailable_symbols, ["NVDAc"]);
});

test("quantitative risk rejects invalid symbols without invoking the history provider", async () => {
  let calls = 0;
  const list = createStockShieldTools({
    now: NOW,
    historyFetcher: async () => { calls += 1; return testHistory("AAPLc"); }
  });
  const tool = list.find(item => item.name === "analyze_stock_quantitative_risk");
  const result = await tool.run({ symbol: "0x1111111111111111111111111111111111111111" });
  assert.equal(result.status, "INVALID_INPUT");
  assert.equal(calls, 0);
});

test("calculators: the headline repeats the calculator's own numbers", async () => {
  const call = tools({});
  const p = await call("calculate_position", { equity: 5000, riskPct: 2, entryPrice: 50, stopLoss: 48 });
  assert.equal(p.status, "OK");
  assert.ok(p.interpretation.headline.includes(usd(p.data.risk_budget_usd)));
  assert.ok(p.interpretation.headline.includes(usd(p.data.maximum_loss_at_stop_usd)));
  assert.ok(p.interpretation.headline.includes(`${p.data.risk_sized_quantity} units`));
  assert.match(p.interpretation.meaning[0], /price impact is not modeled/);
  const rk = await call("calculate_risk", { quantity: 10, entryPrice: 50, currentPrice: 49 });
  assert.equal(rk.status, "OK");
  assert.ok(rk.interpretation.not_confirmed.some(l => /No stop-loss was supplied/.test(l)), "no stop means no loss figure, not zero");
  assert.ok(rk.interpretation.headline.includes("not reported"));
});

test("every tool result carries an interpretation and keeps read-only/advisory flags", async () => {
  const call = tools({});
  const samples = {
    search_stocks: { query: "x" }, get_stock_details: { address: ADDR }, get_stock_price: { address: ADDR }, get_stock_liquidity: { address: ADDR },
    get_stock_market_overview: {}, compare_stock_markets: { tokens: ["a", "b"] }, verify_stock_contract: { address: ADDR }, get_stock_nav: { address: ADDR },
    get_stock_risk_report: { address: ADDR }, analyze_stock_quantitative_risk: { symbol: "AAPLc" },
    analyze_stock_portfolio_risk: { equityUsd: 10000, positions: [{ symbol: "AAPLc", marketValueUsd: 5000 }, { symbol: "NVDAc", marketValueUsd: 5000 }] },
    calculate_stock_position_with_atr: { symbol: "AAPLc", equity: 10000, riskPct: 1, entryPrice: 100, atrMultiplier: 2 },
    calculate_stock_position_with_historical_risk: { symbol: "AAPLc", entryPrice: 100, horizon: "7d", fixedRisk: 100 },
    calculate_position: { equity: 1000, riskPct: 1, entryPrice: 10, stopLoss: 9 }, calculate_risk: { quantity: 1, entryPrice: 10, currentPrice: 10 },
    prepare_stock_buy_intent: { stockAddress: ADDR, taker: ADDR, usdcAmount: "0.01" },
    prepare_stock_sell_quote: { stockAddress: ADDR, taker: ADDR, stockAmount: "1" },
    calculate_pre_transaction_safety: { transactionType: "swap", chainId: 8453, inputAmount: 1, inputAssetSymbol: "USDC", inputAssetPriceUsd: 1, tokenIdentityStatus: "VERIFIED", contractAuditStatus: "VERIFIED", spenderStatus: "VERIFIED" }
  };
  assert.deepEqual(Object.keys(samples).sort(), [...STOCKSHIELD_TOOL_NAMES].sort());
  for (const [name, args] of Object.entries(samples)) {
    const r = await call(name, args);
    assert.ok(typeof r.interpretation.headline === "string" && r.interpretation.headline.length > 10, name);
    for (const key of ["observed", "meaning", "not_confirmed", "follow_up"]) assert.ok(Array.isArray(r.interpretation[key]), `${name}.${key}`);
    assert.equal(r.read_only, true);
    assert.equal(r.advisory_only, true);
    assert.ok(!/\b(safe|clean)\b/i.test(r.interpretation.headline) || /not|never/i.test(r.interpretation.headline), `${name} headline must not call unavailable evidence safe`);
  }
});

test("server instructions route every tool by intent and state the honesty rules", () => {
  for (const name of STOCKSHIELD_TOOL_NAMES) assert.ok(SERVER_INSTRUCTIONS.includes(name), `instructions mention ${name}`);
  for (const phrase of [
    "read-only", "cannot sign, trade, swap", "prepare_stock_buy_intent", "prepare_stock_sell_quote", "UNVERIFIED stays unverified", "never zero", "not executable depth", "reference, not an executable price",
    "Never present a quote", "Lead with the direct answer", "Do not ask the user for anything a tool can retrieve", "ticker alone never identifies"
  ]) assert.ok(SERVER_INSTRUCTIONS.includes(phrase), phrase);
});
