import test from "node:test";
import assert from "node:assert/strict";
import { buildStockShieldRegistryFallback } from "../src/stockshield-registry-fallback.mjs";

const directory = {
  checked_at: "2026-12-12T00:00:00.000Z",
  tokens: [
    { symbol: "NVDAc", name: "NVIDIA", contract_address: "0xAb00000000000000000000000000000000000001", decimals: 8, nav_price: "180.50", nav_price_updated_at: "2026-12-11T00:00:00.000Z" },
    { symbol: "MSFTc", name: "Microsoft", contract_address: "0xAb00000000000000000000000000000000000002", decimals: 8, nav_price: null },
  ],
};

test("fallback merges BaseStocks price and liquidity by exact address without replacing Coinbase NAV", () => {
  const result = buildStockShieldRegistryFallback(directory, 503, {
    checked_at: "2026-12-12T01:00:00.000Z",
    stocks: [{ address: "0xab00000000000000000000000000000000000001", dexPriceUsd: 181.25, liquidityUsd: 123456.78, dexChange24hPct: 2.5, volume24hUsd: 9876 }],
  });
  const nvda = result.stocks[0];
  assert.equal(result.count, 2);
  assert.equal(nvda.reference_price_usd, 180.5);
  assert.equal(nvda.market.price_usd, 181.25);
  assert.equal(nvda.market.liquidity.reported_total_liquidity_usd, 123456.78);
  assert.equal(nvda.market.price_source, "BStocks public Base market API");
  assert.deepEqual(nvda.market.evidence, ["EXACT_ADDRESS_MATCH_BSTOCKS_MARKET_DATA"]);
});

test("assets absent from BaseStocks remain explicitly unavailable", () => {
  const result = buildStockShieldRegistryFallback(directory, 503, {
    checked_at: "2026-12-12T01:00:00.000Z",
    stocks: [{ address: "0xab00000000000000000000000000000000000001", dexPriceUsd: 181.25, liquidityUsd: 123456.78 }],
  });
  const msft = result.stocks[1];
  assert.equal(msft.market.price_usd, null);
  assert.equal(msft.market.liquidity.reported_total_liquidity_usd, null);
  assert.equal(msft.market.status, "UNVERIFIED");
  assert.equal(msft.market.liquidity.pool_count, null);
  assert.deepEqual(msft.market.evidence, ["STOCKSHIELD_BACKEND_UNAVAILABLE_MARKET_OBSERVATION_WITHHELD"]);
});

test("Coinbase-only fallback remains fail-closed when BaseStocks is unavailable", () => {
  const result = buildStockShieldRegistryFallback(directory, 503, null);
  assert.equal(result.status, "UNVERIFIED");
  assert.equal(result.market_data_status, "UNVERIFIED");
  assert.equal(result.market_data_summary.live_price_available, 0);
  assert.equal(result.stocks[0].market.price_usd, null);
  assert.equal(result.stocks[0].market.liquidity.reported_total_liquidity_usd, null);
});


test("fallback keeps null BStocks observations unavailable instead of coercing them to zero", () => {
  const result = buildStockShieldRegistryFallback(directory, 503, {
    checked_at: "2026-12-12T02:00:00.000Z",
    stocks: [{ address: "0xab00000000000000000000000000000000000001", dexPriceUsd: null, liquidityUsd: null, dexChange24hPct: null, volume24hUsd: null }],
  });
  const market = result.stocks[0].market;
  assert.equal(market.price_usd, null);
  assert.equal(market.liquidity.reported_total_liquidity_usd, null);
  assert.equal(market.price_change_24h_pct, null);
  assert.equal(market.volume_24h_usd, null);
});
