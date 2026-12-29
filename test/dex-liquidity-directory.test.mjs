import test from "node:test";
import assert from "node:assert/strict";
import { readDexLiquidity, withDexLiquidity } from "../src/dex-liquidity-directory.mjs";

const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const address = n => "0x" + n.toString(16).padStart(40, "0");
const pool = (base, usd, quote = USDC) => ({ chainId: "base", baseToken: { address: base }, quoteToken: { address: quote }, liquidity: { usd } });

function dex(pools) {
  const urls = [];
  return { urls, fetchImpl: async url => {
    urls.push(url);
    const asked = url.split("/base/")[1].split(",");
    const mine = pools.filter(p => asked.includes(p.baseToken.address));
    const body = url.includes("/tokens/v1/") ? asked.map(a => mine.find(p => p.baseToken.address === a)).filter(Boolean) : mine.slice(0, 30);
    return { ok: true, json: async () => body };
  } };
}

test("all stocks are read in batches and every counted pool is added up", async () => {
  const stocks = Array.from({ length: 247 }, (_, i) => address(i + 1000));
  const pools = stocks.slice(0, 132).map(a => pool(a, 100));
  pools.push(pool(stocks[0], 50), pool(stocks[0], 9999, address(5)));
  const api = dex(pools);
  const found = await readDexLiquidity(stocks, { fetchImpl: api.fetchImpl, store: new Map() });
  assert.equal([...found.values()].filter(Boolean).length, 132);
  const { totalUsd, topUsd, pools: counted } = found.get(stocks[0]);
  assert.deepEqual({ totalUsd, topUsd, pools: counted }, { totalUsd: 150, topUsd: 100, pools: 2 });
  assert.equal(found.get(stocks[200]), null);
  assert.equal(api.urls.filter(u => u.includes("/tokens/v1/")).length, 9);
});

test("a failed read keeps the existing value and is not cached", async () => {
  const stock = { contract_address: address(7), market: { liquidity: { reported_total_liquidity_usd: 42 } } };
  const store = new Map();
  const out = await withDexLiquidity({ stocks: [stock] }, { fetchImpl: async () => ({ ok: false, status: 429 }), store });
  assert.equal(out.stocks[0].market.liquidity.reported_total_liquidity_usd, 42);
  assert.equal(store.size, 0);
});


test("backend DexScreener and Aerodrome liquidity is preserved without a browser-only overwrite", async () => {
  const stockAddress = address(9);
  let fetchCalls = 0;
  const backendStock = {
    contract_address: stockAddress,
    market: {
      price_usd: 10,
      status: "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS",
      liquidity: {
        status: "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS",
        reported_total_liquidity_usd: 375000,
        eligible_total_liquidity_usd: 320000,
        pool_count: 3,
        source: "DexScreener Base token pairs + Aerodrome pools (DexPaprika index)",
        sources_checked: { dexscreener: "OK", aerodrome: "AVAILABLE_KEYLESS_LIMITED" }
      }
    }
  };
  const out = await withDexLiquidity({ stocks: [backendStock] }, {
    fetchImpl: async () => { fetchCalls += 1; throw new Error("must not fetch"); },
    store: new Map()
  });
  assert.ok(fetchCalls > 0, "supplementary pool candidates are discovered for backend rows too");
  assert.equal(out.stocks[0].market.liquidity.reported_total_liquidity_usd, 375000);
  assert.equal(out.stocks[0].market.liquidity.eligible_total_liquidity_usd, 320000);
  assert.equal(out.stocks[0].market.liquidity.source, backendStock.market.liquidity.source);
});

test("liquidity is filled into the list and the summary", async () => {
  const api = dex([pool(address(7), 500)]);
  const out = await withDexLiquidity({ stocks: [{ contract_address: address(7), market: {} }, { contract_address: address(8), market: {} }] },
    { fetchImpl: api.fetchImpl, store: new Map() });
  assert.equal(out.stocks[0].market.liquidity.reported_total_liquidity_usd, 500);
  assert.equal(out.market_data_summary.liquidity_available, 1);
  assert.equal(out.stocks[1].market.liquidity, undefined);
});
