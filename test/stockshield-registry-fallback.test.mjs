import test from "node:test";
import assert from "node:assert/strict";
import { buildStockShieldRegistryFallback, mergeThirdPartyStockDirectory } from "../src/stockshield-registry-fallback.mjs";

const directory = {
  checked_at: "2026-12-12T00:00:00.000Z",
  tokens: [
    { symbol: "NVDAc", name: "NVIDIA", contract_address: "0xAb00000000000000000000000000000000000001", decimals: 8, total_supply: 100, nav_price: "180.50", nav_price_updated_at: "2026-12-11T00:00:00.000Z", description: "NVIDIA is an onchain certificate issued by Coinbase Onchain SPV Ltd in the Abu Dhabi Global Market (ADGM)." },
    { symbol: "MSFTc", name: "Microsoft", contract_address: "0xAb00000000000000000000000000000000000002", decimals: 8, total_supply: 0, nav_price: null },
    { symbol: "AMZc", name: "Amazon", contract_address: "0xAb00000000000000000000000000000000000003", decimals: 8, total_supply: 25, nav_price: "250.00" },
  ],
};

test("fallback merges BaseStocks price and liquidity by exact address without replacing Coinbase NAV", () => {
  const result = buildStockShieldRegistryFallback(directory, 503, {
    source: "BStocks public Base market API",
    checked_at: "2026-12-12T01:00:00.000Z",
    stocks: [{ address: "0xab00000000000000000000000000000000000001", dexPriceUsd: 181.25, liquidityUsd: 123456.78, dexChange24hPct: 2.5, volume24hUsd: 9876 }],
  });
  const nvda = result.stocks[0];
  assert.equal(result.count, 3);
  assert.deepEqual(result.stocks.map(stock => stock.symbol).sort(), ["AMZc", "MSFTc", "NVDAc"]);
  assert.equal(result.market_directory_matched_count, 1);
  const unmatched = result.stocks.find(stock => stock.symbol === "AMZc");
  assert.equal(unmatched.market.price_usd, null);
  assert.equal(unmatched.market.liquidity.reported_total_liquidity_usd, null);
  assert.equal(nvda.reference_price_usd, 180.5);
  assert.equal(nvda.market.price_usd, 181.25);
  assert.equal(nvda.market.liquidity.reported_total_liquidity_usd, 123456.78);
  assert.equal(nvda.market.price_source, "BStocks public market API");
  assert.deepEqual(nvda.market.evidence, ["EXACT_ADDRESS_MATCH_BSTOCKS_MARKET_DATA"]);
});

test("positive-supply stocks remain visible without a matching market-data record", () => {
  const result = buildStockShieldRegistryFallback(directory, 503, {
    checked_at: "2026-12-12T01:00:00.000Z",
    stocks: [{ address: "0xab00000000000000000000000000000000000001", dexPriceUsd: 181.25, liquidityUsd: 123456.78 }],
  });
  assert.equal(result.count, 3);
  assert.deepEqual(result.stocks.map(stock => stock.symbol).sort(), ["AMZc", "MSFTc", "NVDAc"]);
  assert.equal(result.market_directory_status, "AVAILABLE");
  assert.equal(result.market_directory_matched_count, 1);
});

test("zero-supply Coinbase registry records remain visible and clearly non-buyable", () => {
  const result = buildStockShieldRegistryFallback(directory, 503, null);
  const zero = result.stocks.find(stock => stock.symbol === "MSFTc");
  assert.ok(zero);
  assert.equal(zero.contract_verification_status, "VERIFIED");
  assert.equal(zero.coinbase_listing_status, "VERIFIED");
  assert.equal(zero.asset_standard, "B20");
  assert.equal(zero.supply_status, "ZERO_SUPPLY");
  assert.equal(zero.buy_eligibility_status, "NO_POSITIVE_SUPPLY");
  assert.equal(zero.reference_price_usd, null);
});

test("fallback adds BStocks-only assets with explicit third-party and non-Coinbase labels", () => {
  const result = buildStockShieldRegistryFallback(directory, 503, {
    checked_at: "2026-12-12T01:00:00.000Z",
    stocks: [
      { address: "0xab00000000000000000000000000000000000001", dexPriceUsd: 181.25, liquidityUsd: 123456.78 },
      { status: "REFERENCE_AVAILABLE", address: "0xab00000000000000000000000000000000000004", symbol: "THIRDc", ticker: "THIRD", name: "Third Party Stock", dexPriceUsd: 12.5, liquidityUsd: 50000 }
    ],
  });
  const third = result.stocks.find(stock => stock.symbol === "THIRDc");
  assert.ok(third);
  assert.equal(result.third_party_only_count, 1);
  assert.equal(third.coinbase_api_exact_match, false);
  assert.equal(third.coinbase_listing_status, "NOT_IN_COINBASE_POSITIVE_SUPPLY_DIRECTORY");
  assert.equal(third.third_party_source, "BStocks public Base market API");
  assert.equal(third.market.price_usd, 12.5);
  assert.equal(third.market.liquidity.risk_reference_liquidity_usd, 50000);
  assert.equal(third.market.liquidity.verification_status, "PROVIDER_REPORTED");
});

test("fallback preserves positive-supply directory records when the market provider is unavailable", () => {
  const result = buildStockShieldRegistryFallback(directory, 503, null);
  assert.equal(result.status, "UNVERIFIED");
  assert.equal(result.market_data_status, "UNVERIFIED");
  assert.equal(result.market_directory_status, "UNAVAILABLE");
  assert.equal(result.market_data_summary.live_price_available, 0);
  assert.equal(result.count, 3);
  assert.deepEqual(result.stocks.map(stock => stock.symbol).sort(), ["AMZc", "MSFTc", "NVDAc"]);
  assert.ok(result.stocks.every(stock => stock.market.price_usd === null && stock.market.liquidity.reported_total_liquidity_usd === null));
});


test("fallback keeps null BStocks observations unavailable instead of coercing them to zero", () => {
  const result = buildStockShieldRegistryFallback(directory, 503, {
    checked_at: "2026-12-12T02:00:00.000Z",
    stocks: [{ address: "0xab00000000000000000000000000000000000001", dexPriceUsd: null, liquidityUsd: null, dexChange24hPct: null, volume24hUsd: null }],
  });
  assert.equal(result.count, 3);
  const market = result.stocks.find(stock => stock.symbol === "NVDAc").market;
  assert.equal(market.price_usd, null);
  assert.equal(market.liquidity.reported_total_liquidity_usd, null);
  assert.equal(market.price_change_24h_pct, null);
  assert.equal(market.volume_24h_usd, null);
});

test("fallback exposes the legal issuer parsed from the exact Coinbase token description", () => {
  const result = buildStockShieldRegistryFallback(directory, 503, {
    checked_at: "2026-12-12T01:00:00.000Z",
    stocks: [{ address: "0xab00000000000000000000000000000000000001", dexPriceUsd: 181.25, liquidityUsd: 123456.78 }],
  });
  assert.equal(result.stocks.find(stock => stock.symbol === "NVDAc").issuer_name, "Coinbase Onchain SPV Ltd");
  assert.equal(result.stocks.find(stock => stock.symbol === "NVDAc").issuer_reference_name, "Coinbase Tokenized Stocks reference directory");
});

test("fallback leaves issuer name unavailable when Coinbase description does not identify an issuer", () => {
  const noIssuerDirectory = {
    tokens: [{ ...directory.tokens[0], description: "Tokenized security listing." }],
  };
  const result = buildStockShieldRegistryFallback(noIssuerDirectory, 503, {
    stocks: [{ address: "0xab00000000000000000000000000000000000001", dexPriceUsd: 181.25, liquidityUsd: 123456.78 }],
  });
  assert.equal(result.stocks.find(stock => stock.symbol === "NVDAc").issuer_name, null);
});


test("live backend discovery is augmented with exact-address BStocks-only records without duplicates", () => {
  const upstream = {
    status: "PARTIAL", source: "StockShield backend", count: 1,
    stocks: [{ contract_address: "0xab00000000000000000000000000000000000001", symbol: "NVDAc" }],
    evidence: ["BACKEND_DISCOVERY"]
  };
  const merged = mergeThirdPartyStockDirectory(upstream, {
    source: "BStocks public Base market API",
    checked_at: "2026-12-12T01:00:00.000Z",
    stocks: [
      { status: "REFERENCE_AVAILABLE", address: "0xab00000000000000000000000000000000000001", symbol: "NVDAc", name: "NVIDIA", dexPriceUsd: 180, liquidityUsd: 150000 },
      { status: "REFERENCE_AVAILABLE", address: "0xab00000000000000000000000000000000000004", symbol: "THIRDc", ticker: "THIRD", name: "Third Party Stock", dexPriceUsd: 12.5, liquidityUsd: 50000 }
    ]
  });
  assert.equal(merged.count, 2);
  assert.equal(merged.stocks.filter(stock => stock.contract_address === "0xab00000000000000000000000000000000000001").length, 1);
  const third = merged.stocks.find(stock => stock.symbol === "THIRDc");
  assert.equal(third.coinbase_api_exact_match, false);
  assert.equal(third.third_party_source, "BStocks public Base market API");
  assert.equal(merged.third_party_only_count, 1);
});
