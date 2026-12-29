import test from "node:test";
import assert from "node:assert/strict";
import {
  LIQUIDITY_FALLBACK_ORDER,
  VERIFICATION_STATUS,
  classifyLiquidityDexTier,
  aggregateBaseStockLiquidity,
  formatMcpLiquidityResponse,
  inferVerificationStatus,
  resolveStockLiquidity
} from "../src/liquidity-aggregator.mjs";
import { withDexLiquidity } from "../src/dex-liquidity-directory.mjs";

const TOKEN = "0x1111111111111111111111111111111111111111";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const POOL_ADDR = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

test("fallback order is strictly Aerodrome -> Uniswap -> other Base DEXs -> aggregators -> BStocks", () => {
  assert.deepEqual(LIQUIDITY_FALLBACK_ORDER, [
    "aerodrome",
    "uniswap",
    "other_base_dexs",
    "aggregators",
    "bstocks"
  ]);
});

test("classifyLiquidityDexTier classifies Aerodrome/Slipstream, Uniswap v3/v4, and other Base DEXs", () => {
  assert.deepEqual(classifyLiquidityDexTier("aerodrome", ["Slipstream"]), {
    tier: 1,
    key: "aerodrome",
    label: "Aerodrome Slipstream"
  });
  assert.deepEqual(classifyLiquidityDexTier("aerodrome"), {
    tier: 1,
    key: "aerodrome",
    label: "Aerodrome"
  });
  assert.deepEqual(classifyLiquidityDexTier("uniswap", ["v3"]), {
    tier: 2,
    key: "uniswap",
    label: "Uniswap v3"
  });
  assert.deepEqual(classifyLiquidityDexTier("uniswap-v4"), {
    tier: 2,
    key: "uniswap",
    label: "Uniswap v4"
  });
  assert.equal(classifyLiquidityDexTier("baseswap")?.tier, 3);
  assert.equal(classifyLiquidityDexTier("sushiswap")?.tier, 3);
  assert.equal(classifyLiquidityDexTier("unknown-dex"), null);
});

test("prefers Aerodrome (including Slipstream) and never mixes BStocks into on-chain DEX liquidity", async () => {
  const result = await aggregateBaseStockLiquidity(TOKEN, {
    aerodromeReader: async () => ({
      source: "Aerodrome Slipstream Base on-chain",
      liquidity_usd: 250000,
      pools: [{ pool_address: POOL_ADDR, dex: "Aerodrome Slipstream", liquidity_usd: 250000, reserves: { base: 1000, quote: 125000 } }]
    }),
    uniswapReader: async () => ({ liquidity_usd: 100000 }),
    otherBaseDexReader: async () => ({ liquidity_usd: 50000 }),
    dexScreenerReader: async () => ({ liquidity_usd: 245000 }),
    coinMarketCapReader: async () => ({ liquidity_usd: 255000 }),
    bstocksReader: async () => ({ liquidity_usd: 999999 })
  });

  assert.equal(result.amount, 250000);
  assert.equal(result.currency, "USD");
  assert.equal(result.source_tier, 1);
  assert.equal(result.verification_status, VERIFICATION_STATUS.ON_CHAIN_VERIFIED);
  assert.equal(result.on_chain_verified, true);
  assert.equal(result.sources_checked.bstocks, "UNAVAILABLE");
  assert.equal(result.cross_check.sources_agree, true);
});

test("falls back to Uniswap v3/v4 when Aerodrome is unavailable, then other Base DEXs", async () => {
  const uniswap = await aggregateBaseStockLiquidity(TOKEN, {
    aerodromeReader: async () => { throw new Error("rpc down"); },
    uniswapReader: async () => ({ source: "Uniswap v3/v4 Base on-chain", liquidity_usd: 120000 }),
    otherBaseDexReader: async () => ({ liquidity_usd: 40000 }),
    dexScreenerReader: async () => null,
    coinMarketCapReader: null,
    bstocksReader: async () => ({ liquidity_usd: 999999 })
  });
  assert.equal(uniswap.source_tier, 2);
  assert.equal(uniswap.amount, 120000);
  assert.equal(uniswap.verification_status, VERIFICATION_STATUS.ON_CHAIN_VERIFIED);

  const otherDex = await aggregateBaseStockLiquidity(TOKEN, {
    aerodromeReader: async () => null,
    uniswapReader: async () => null,
    otherBaseDexReader: async () => ({ source: "BaseSwap on-chain", liquidity_usd: 40000 }),
    dexScreenerReader: async () => null,
    coinMarketCapReader: null,
    bstocksReader: async () => ({ liquidity_usd: 999999 })
  });
  assert.equal(otherDex.source_tier, 3);
  assert.equal(otherDex.amount, 40000);
  assert.equal(otherDex.verification_status, VERIFICATION_STATUS.ON_CHAIN_VERIFIED);
});

test("uses DexScreener and CoinMarketCap for discovery and cross-checking when on-chain tiers have no data", async () => {
  const result = await aggregateBaseStockLiquidity(TOKEN, {
    dexScreenerReader: async () => ({ liquidity_usd: 80000, pool_count: 2 }),
    coinMarketCapReader: async () => ({ liquidity_usd: 82000, pool_count: 2 }),
    bstocksReader: async () => ({ liquidity_usd: 500000 })
  });
  assert.equal(result.source_tier, 4);
  assert.equal(result.amount, 80000);
  assert.equal(result.verification_status, VERIFICATION_STATUS.CROSS_CHECKED_AGGREGATOR);
  assert.equal(result.cross_check.sources_agree, true);
  assert.equal(result.on_chain_verified, false);
});

test("uses BStocks only as final fallback and labels it BSTOCKS_FALLBACK_UNVERIFIED", async () => {
  const result = await aggregateBaseStockLiquidity(TOKEN, {
    dexScreenerReader: async () => null,
    coinMarketCapReader: async () => null,
    bstocksReader: async () => ({ liquidity_usd: 75000 })
  });
  assert.equal(result.source_tier, 5);
  assert.equal(result.amount, 75000);
  assert.equal(result.verification_status, VERIFICATION_STATUS.BSTOCKS_FALLBACK_UNVERIFIED);
  assert.equal(result.on_chain_verified, false);
  assert.equal(result.provider_claim_only, true);
});

test("returns UNKNOWN (not zero) when no source provides a reliable figure", async () => {
  const result = await aggregateBaseStockLiquidity(TOKEN, {
    aerodromeReader: async () => ({ liquidity_usd: 0 }),
    uniswapReader: async () => null,
    otherBaseDexReader: async () => { throw new Error("timeout"); },
    dexScreenerReader: async () => null,
    coinMarketCapReader: null,
    bstocksReader: async () => ({ liquidity_usd: 0 })
  });
  assert.equal(result.status, "UNKNOWN");
  assert.equal(result.amount, null);
  assert.equal(result.source, "UNKNOWN");
  assert.equal(result.verification_status, VERIFICATION_STATUS.UNKNOWN);
  assert.notEqual(result.amount, 0);
});

test("BStocks can never masquerade as ON_CHAIN_VERIFIED", () => {
  const status = inferVerificationStatus({
    source: "BStocks public market API",
    verification_status: VERIFICATION_STATUS.ON_CHAIN_VERIFIED,
    on_chain_verified: true,
    reported_total_liquidity_usd: 50000
  });
  assert.equal(status, VERIFICATION_STATUS.BSTOCKS_FALLBACK_UNVERIFIED);
});

test("formatMcpLiquidityResponse returns only 4 fields by default and full breakdown only when requested", () => {
  const rich = {
    status: "VERIFIED",
    amount: 250000,
    currency: "USD",
    source: "Aerodrome Slipstream Base on-chain",
    verification_status: VERIFICATION_STATUS.ON_CHAIN_VERIFIED,
    eligible_total_liquidity_usd: 250000,
    pools: [{ pool_address: POOL_ADDR, reserves: { base: 100, quote: 125000 }, liquidity_usd: 250000 }],
    excluded_pools: []
  };

  const compact = formatMcpLiquidityResponse(rich);
  assert.deepEqual(Object.keys(compact).sort(), ["amount", "currency", "risk_category", "source", "verification_status"]);
  assert.deepEqual(compact, {
    amount: 250000,
    currency: "USD",
    source: "Aerodrome Slipstream Base on-chain",
    verification_status: VERIFICATION_STATUS.ON_CHAIN_VERIFIED,
    risk_category: "LOW_RISK"
  });

  const full = formatMcpLiquidityResponse(rich, { includePoolBreakdown: true });
  assert.equal(full.pools[0].pool_address, POOL_ADDR);
  assert.deepEqual(full.pools[0].reserves, { base: 100, quote: 125000 });
});

test("withDexLiquidity replaces BStocks fallback cleanly instead of mixing fields", async () => {
  const fetchImpl = async url => {
    const pair = {
      chainId: "base",
      dexId: "aerodrome",
      labels: ["Slipstream"],
      baseToken: { address: TOKEN },
      quoteToken: { address: USDC },
      liquidity: { usd: 15000 }
    };
    return { ok: true, json: async () => [pair] };
  };
  const payload = {
    stocks: [{
      contract_address: TOKEN,
      market: {
        liquidity: {
          source: "BStocks public market API",
          verification_status: VERIFICATION_STATUS.BSTOCKS_FALLBACK_UNVERIFIED,
          reported_total_liquidity_usd: 999999
        }
      }
    }]
  };
  const out = await withDexLiquidity(payload, { fetchImpl, store: new Map() });
  const liq = out.stocks[0].market.liquidity;
  assert.equal(liq.reported_total_liquidity_usd, 15000);
  assert.equal(liq.source, "DexScreener Base pools (Aerodrome Slipstream)");
  assert.equal(liq.source_tier, 1);
  assert.equal(liq.verification_status, VERIFICATION_STATUS.AGGREGATOR_REPORTED);
});

test("a DEX name in an index label is not on-chain verification", () => {
  const figure = { eligible_total_liquidity_usd: 9000, pool_count: 1, source: "Aerodrome/Aero pools (DexPaprika index)" };
  assert.equal(inferVerificationStatus(figure), "AGGREGATOR_REPORTED");
  assert.equal(inferVerificationStatus({ ...figure, on_chain_verified: true }), "ON_CHAIN_VERIFIED");
});

test("MCP liquidity resolver verifies backend pool evidence on-chain before returning provider depth", async () => {
  const backend = {
    status: "UNVERIFIED",
    source: "Aerodrome; DexScreener",
    verification_status: "AGGREGATOR_REPORTED",
    eligible_total_liquidity_usd: 0,
    reported_total_liquidity_usd: 210000,
    failure_code: "MISSING_POOL_DEPTH",
    pool_evidence: [{ pair_address: POOL_ADDR, liquidity_usd: 210000 }]
  };
  const resolved = await resolveStockLiquidity(TOKEN, backend, {
    fetchImpl: async () => ({ ok: true, json: async () => [] }),
    chainReader: async stocks => {
      assert.deepEqual(stocks[0].pools, [POOL_ADDR]);
      return new Map([[TOKEN, {
        aerodrome: {
          dex: "aerodrome", source: "Aerodrome Base on-chain",
          liquidity_usd: 205000, pool_count: 1, checked_at: "2026-12-29T09:00:00Z",
          pools: [{ pool_address: POOL_ADDR, dex: "Aerodrome", liquidity_usd: 205000, quote_token: USDC }]
        },
        uniswap: null
      }]]);
    }
  });
  assert.equal(resolved.verification_status, VERIFICATION_STATUS.ON_CHAIN_VERIFIED);
  assert.equal(resolved.eligible_total_liquidity_usd, 205000);
  assert.equal(resolved.source, "Aerodrome Base on-chain");
});
