import test from "node:test";
import assert from "node:assert/strict";
import {
  decodeAggregate3, encodeAggregate3, readOnChainLiquidity, coversMostLiquidity, verifyLiquidityEvidenceOnChain,
  ETH_USD_FEED, FACTORIES, USDC
} from "../src/onchain-liquidity.mjs";
import { resolveStockLiquidity, formatMcpLiquidityResponse } from "../src/liquidity-aggregator.mjs";
import { withDexLiquidity } from "../src/dex-liquidity-directory.mjs";

const STOCK = "0x" + "5".repeat(40);
const POOL = "0x" + "a".repeat(40);
const FAKE = "0x" + "b".repeat(40);
const UNI = Object.keys(FACTORIES)[0];
const NOW = 1_800_000_000_000;
const w = v => BigInt(v).toString(16).padStart(64, "0");
const hex = (...values) => "0x" + values.map(w).join("");

// A USDC/stock Uniswap v3 pool at $100: 500,000 USDC and 5,000 shares (8 decimals).
function answer({ to, data }) {
  const selector = data.slice(0, 10);
  if (to === ETH_USD_FEED) return hex(1, 3000e8, 0, NOW / 1000, 1);
  if (selector === "0x0dfe1681") return hex(STOCK);
  if (selector === "0xd21220a7") return hex(USDC);
  if (selector === "0xc45a0155") return hex(UNI);
  if (selector === "0xddca3f43") return hex(3000);
  if (selector === "0x313ce567") return hex(8);
  if (selector === "0x1698ee82") return hex(POOL); // the factory knows only the real pool
  if (selector === "0x70a08231") return to === USDC ? hex(500_000e6) : hex(5000e8);
  if (selector === "0x3850c7bd") return hex(BigInt(Math.round(Math.sqrt(1e6 * 100 / 1e8) * 2 ** 96)), 0);
  return null;
}

// Reads the calls back out of the aggregate3 payload and encodes the replies.
function rpc(data) {
  const body = data.slice(10);
  const at = byte => Number(BigInt("0x" + body.slice(byte * 2, byte * 2 + 64)));
  const count = at(32);
  const results = Array.from({ length: count }, (_, i) => {
    const tuple = 64 + at(64 + i * 32);
    const to = "0x" + body.slice(tuple * 2 + 24, tuple * 2 + 64);
    const length = at(tuple + 96);
    return answer({ to, data: "0x" + body.slice((tuple + 128) * 2, (tuple + 128 + length) * 2) });
  });
  const tuples = results.map(r => w(r ? 1 : 0) + w(64) + w(r ? (r.length - 2) / 2 : 0) + (r ? r.slice(2) : ""));
  let offset = count * 32;
  const offsets = tuples.map(t => { const o = w(offset); offset += t.length / 2; return o; });
  return "0x" + w(32) + w(count) + offsets.join("") + tuples.join("");
}
const fetchImpl = async (url, options) => {
  if (options?.method === "POST") return { ok: true, json: async () => ({ result: rpc(JSON.parse(options.body).params[0].data) }) };
  const pairs = [{ chainId: "base", dexId: "uniswap", labels: ["v3"], pairAddress: POOL, baseToken: { address: STOCK }, quoteToken: { address: USDC }, priceUsd: "100", liquidity: { usd: 990000 } }];
  return { ok: true, json: async () => pairs };
};
const read = pools => readOnChainLiquidity([{ address: STOCK, pools, referencePriceUsd: 100 }], { fetchImpl, rpcUrl: "http://rpc.test", now: () => NOW });

test("aggregate3 encoding follows the ABI layout", () => {
  const data = encodeAggregate3([{ to: USDC, data: "0x313ce567" }]);
  assert.equal(data.slice(0, 10), "0x82ad56cb");
  assert.equal(data.length, 10 + 64 * 8);
  assert.deepEqual(decodeAggregate3("0x" + w(32) + w(1) + w(32) + w(1) + w(64) + w(32) + w(6)), [hex(6)]);
});

test("a factory-registered pool is valued from its balances; an impostor is not counted", async () => {
  const found = (await read([POOL, FAKE])).get(STOCK);
  assert.equal(found.uniswap.pool_count, 1);
  assert.ok(Math.abs(found.uniswap.liquidity_usd - 1_000_000) < 1);
  assert.equal((await read([FAKE])).size, 0);
});

test("a small verified pool never replaces a much larger indexed total", () => {
  assert.equal(coversMostLiquidity(10_000, 5_000_000), false);
  assert.equal(coversMostLiquidity(4_000_000, 5_000_000), true);
});

test("single-stock answer is on-chain verified when the pool read covers the depth", async () => {
  const body = await resolveStockLiquidity(STOCK, null, { fetchImpl, chainReader: async () => read([POOL]) });
  assert.equal(formatMcpLiquidityResponse(body).verification_status, "ON_CHAIN_VERIFIED");
});

test("directory rows take the verified figure and keep the indexed one if the chain read fails", async () => {
  const payload = { stocks: [{ contract_address: STOCK, market: { price_usd: 100 } }] };
  const verified = await withDexLiquidity(payload, { fetchImpl, onChainReader: async () => read([POOL]), store: new Map() });
  assert.equal(verified.stocks[0].market.liquidity.verification_status, "ON_CHAIN_VERIFIED");
  const failed = await withDexLiquidity(payload, { fetchImpl, onChainReader: async () => { throw new Error("rpc down"); }, store: new Map() });
  assert.equal(failed.stocks[0].market.liquidity.verification_status, "AGGREGATOR_REPORTED");
});

test("shared liquidity normalizer upgrades indexed depth only after factory and reserve verification", async () => {
  const indexed = {
    status: "UNVERIFIED",
    eligible_total_liquidity_usd: 990000,
    reported_total_liquidity_usd: 990000,
    policy: { normal_min_usd: 200000, low_min_usd: 0 },
    pool_evidence: [{ pair_address: POOL, liquidity_usd: 990000 }]
  };
  const verified = await verifyLiquidityEvidenceOnChain(STOCK, indexed, 100, { reader: async stocks => read(stocks[0].pools) });
  assert.equal(verified.verification_status, "ON_CHAIN_VERIFIED");
  assert.equal(verified.status, "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS");
  assert.ok(Math.abs(verified.eligible_total_liquidity_usd - 1000000) < 1);
  assert.equal(verified.provider_claim_only, false);
});

test("CoinMarketCap reported-only fallback never becomes eligible liquidity", async () => {
  const result = await verifyLiquidityEvidenceOnChain(STOCK, {
    status: "UNVERIFIED",
    source: "CoinMarketCap Base market discovery",
    reported_total_liquidity_usd: 990000,
    eligible_total_liquidity_usd: null,
    pool_evidence: []
  }, 100);
  assert.equal(result.eligible_total_liquidity_usd, null);
  assert.notEqual(result.verification_status, "AGGREGATOR_REPORTED");
  assert.equal(result.onchain_verification.status, "UNVERIFIED");
});

test("backend multi-source directory rows are also checked against on-chain factories", async () => {
  const payload = { stocks: [{
    contract_address: STOCK,
    market: { price_usd: 100, liquidity: {
      status: "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS",
      reported_total_liquidity_usd: 990000,
      eligible_total_liquidity_usd: 990000,
      pool_evidence: [{ pair_address: POOL }],
      sources_checked: { dexscreener: "OK", aerodrome: "OK" }
    } }
  }] };
  const verified = await withDexLiquidity(payload, {
    fetchImpl: async () => { throw new Error("backend rows must not need browser DexScreener lookup"); },
    onChainReader: async stocks => {
      assert.equal(stocks[0].address, STOCK);
      assert.deepEqual(stocks[0].pools, [POOL]);
      return read(stocks[0].pools);
    },
    store: new Map()
  });
  assert.equal(verified.stocks[0].market.liquidity.verification_status, "ON_CHAIN_VERIFIED");
  assert.equal(verified.market_data_summary.on_chain_verified, 1);
});

test("verifyLiquidityEvidenceOnChain sums verified Aerodrome and Uniswap v3 reserves and emits 4-band risk tiers", async () => {
  const indexed = {
    status: "UNVERIFIED",
    eligible_total_liquidity_usd: 220000,
    reported_total_liquidity_usd: 220000,
    policy: { normal_min_usd: 200000, medium_min_usd: 100000, high_min_usd: 10000, low_min_usd: 0 },
    pool_evidence: [{ pair_address: POOL, liquidity_usd: 110000 }, { pair_address: FAKE, liquidity_usd: 110000 }]
  };
  const multiVenue = await verifyLiquidityEvidenceOnChain(STOCK, indexed, 100, {
    reader: async () => new Map([[STOCK, {
      aerodrome: { dex: "aerodrome", source: "Aerodrome Base on-chain", liquidity_usd: 110000, pool_count: 1, pools: [{ pool_address: POOL, dex: "Aerodrome", quote_token: USDC, liquidity_usd: 110000 }], checked_at: "2026-12-29T00:00:00Z" },
      uniswap: { dex: "uniswap", source: "Uniswap v3 Base on-chain", liquidity_usd: 110000, pool_count: 1, pools: [{ pool_address: FAKE, dex: "Uniswap v3", quote_token: USDC, liquidity_usd: 110000 }], checked_at: "2026-12-29T00:00:01Z" }
    }]])
  });
  assert.equal(multiVenue.eligible_total_liquidity_usd, 220000);
  assert.equal(multiVenue.pool_count, 2);
  assert.equal(multiVenue.liquidity_tier, "LOW_RISK");
  assert.equal(multiVenue.status, "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS");
  assert.equal(multiVenue.verification_status, "ON_CHAIN_VERIFIED");
  assert.equal(multiVenue.source, "Aerodrome + Uniswap v3 Base on-chain");
  assert.equal(multiVenue.source_tier, 1);

  const checkBand = async (usd, expected) => {
    const out = await verifyLiquidityEvidenceOnChain(STOCK, { ...indexed, eligible_total_liquidity_usd: usd, reported_total_liquidity_usd: usd }, 100, {
      reader: async () => new Map([[STOCK, {
        aerodrome: { dex: "aerodrome", source: "Aerodrome Base on-chain", liquidity_usd: usd, pool_count: 1, pools: [{ pool_address: POOL, dex: "Aerodrome", quote_token: USDC, liquidity_usd: usd }], checked_at: "2026-12-29T00:00:00Z" }
      }]])
    });
    assert.equal(out.liquidity_tier, expected);
    assert.equal(out.status, expected === "LOW_RISK" ? "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS" : "LIQUIDITY_LOW_TIER");
  };
  await checkBand(150000, "MEDIUM_RISK");
  await checkBand(50000, "HIGH_RISK");
  await checkBand(5000, "VERY_HIGH_RISK");
});
