import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { aggregateVerifiedVenues, verifyLiquidityEvidenceOnChain } from "../src/onchain-liquidity.mjs";
import { classifyLiquidity } from "../src/stockshield-liquidity-policy.mjs";
import { evaluateStockShieldSecurityGate } from "../src/stockshield-security-gate.mjs";

const STOCK = "0x1111111111111111111111111111111111111111";
const AERO_POOL = "0x2222222222222222222222222222222222222222";
const UNI_POOL = "0x3333333333333333333333333333333333333333";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const POLICY = {
  normal_min_usd: 200_000,
  medium_min_usd: 100_000,
  high_min_usd: 10_000,
  low_min_usd: 0,
  low_tier_max_usdc: 1_000,
  normal_max_slippage_bps: 300,
  low_tier_max_slippage_bps: 300
};

test("Finding #1: sell preflight reads on-chain verified inspection.evidence.liquidity, not stale inspected.body", () => {
  const src = readFileSync(new URL("../src/stockshield-sell-preparation.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /const\s+liquidity\s*=\s*inspected\.body\?\.evidence\?\.liquidity/);
  assert.match(src, /const\s+liquidity\s*=\s*inspection\?\.evidence\?\.liquidity/);
});

test("Finding #3: verifyLiquidityEvidenceOnChain sums Aerodrome + Uniswap v3, deduplicates pools, and emits 4 risk-band names", async () => {
  const makeVenue = (dex, source, pool, usd) => ({
    dex,
    source,
    liquidity_usd: usd,
    pool_count: 1,
    pools: [{ pool_address: pool, dex, quote_token: USDC, liquidity_usd: usd, on_chain_verified: true }],
    checked_at: "2026-12-29T00:00:00.000Z"
  });

  // Multi-venue sum: $110k Aerodrome + $110k Uniswap v3 = $220k LOW_RISK
  const multi = await verifyLiquidityEvidenceOnChain(
    STOCK,
    {
      source: "DexScreener Base pools",
      verification_status: "AGGREGATOR_REPORTED",
      eligible_total_liquidity_usd: 220_000,
      reported_total_liquidity_usd: 220_000,
      pool_evidence: [{ pair_address: AERO_POOL }, { pair_address: UNI_POOL }],
      policy: POLICY
    },
    100,
    {
      reader: async () => new Map([[STOCK, {
        aerodrome: makeVenue("aerodrome", "Aerodrome Base on-chain", AERO_POOL, 110_000),
        uniswap: makeVenue("uniswap", "Uniswap v3 Base on-chain", UNI_POOL, 110_000)
      }]])
    }
  );
  assert.equal(multi.eligible_total_liquidity_usd, 220_000);
  assert.equal(multi.liquidity_tier, "LOW_RISK");
  assert.equal(multi.pool_count, 2);
  assert.equal(multi.source, "Aerodrome & Uniswap v3 Base on-chain");
  assert.equal(classifyLiquidity(multi).tier, "LOW_RISK");

  // Deduplication: same pool address across both venues is counted once
  const deduped = aggregateVerifiedVenues({
    aerodrome: makeVenue("aerodrome", "Aerodrome Base on-chain", AERO_POOL, 100_000),
    uniswap: makeVenue("uniswap", "Uniswap v3 Base on-chain", AERO_POOL, 100_000)
  }, 100_000);
  assert.equal(deduped.pool_count, 1);
  assert.equal(deduped.liquidity_usd, 100_000);

  // Exact 4 risk-band names
  for (const [usd, expected] of [
    [200_000, "LOW_RISK"],
    [199_999, "MEDIUM_RISK"],
    [100_000, "MEDIUM_RISK"],
    [99_999, "HIGH_RISK"],
    [10_000, "HIGH_RISK"],
    [9_999, "VERY_HIGH_RISK"]
  ]) {
    const out = await verifyLiquidityEvidenceOnChain(
      STOCK,
      { source: "DexScreener Base pools", eligible_total_liquidity_usd: usd, pool_evidence: [{ pair_address: AERO_POOL }], policy: POLICY },
      100,
      { reader: async () => new Map([[STOCK, { aerodrome: makeVenue("aerodrome", "Aerodrome Base on-chain", AERO_POOL, usd) }]]) }
    );
    assert.equal(out.liquidity_tier, expected, `expected ${expected} for $${usd}`);
  }
});

test("Finding #4: stock-buy.mjs preserves all non-PASS warnings when adding lowLiquidity.warning", () => {
  const src = readFileSync(new URL("../public/assets/js/stock-buy.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /if \(quote\?\.lowLiquidity\?\.warning\) \$\("details"\)\.textContent = quote\.lowLiquidity\.warning;/);
  assert.match(src, /existing \+ "\\n" \+ quote\.lowLiquidity\.warning/);
});

test("Finding #5: genuine hard quote-integrity failure codes produce BLOCKED in classifyLiquidity", () => {
  for (const code of [
    "QUOTE_PARAM_MISMATCH",
    "ALLOWANCE_TARGET_SPENDER_MISMATCH",
    "NON_CANONICAL_ALLOWANCE_HOLDER",
    "SETTLER_EXECUTION_ENVELOPE_UNVERIFIED",
    "INVALID_QUOTE_INTEGRITY"
  ]) {
    const res = classifyLiquidity({
      status: "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS",
      eligible_total_liquidity_usd: 500_000,
      source: "Aerodrome Base on-chain",
      verification_status: "ON_CHAIN_VERIFIED",
      failure_code: code,
      policy: POLICY
    });
    assert.equal(res.tier, "BLOCKED", `expected BLOCKED for ${code}`);
    assert.match(res.detail, /hard quote-integrity check failed/i);
  }

  // Low liquidity itself must remain buyable with acknowledgement, not BLOCKED
  const low = classifyLiquidity({
    status: "LOW_LIQUIDITY",
    eligible_total_liquidity_usd: 5_000,
    source: "Aerodrome Base on-chain",
    verification_status: "ON_CHAIN_VERIFIED",
    policy: POLICY
  });
  assert.equal(low.tier, "VERY_HIGH_RISK");
  assert.equal(low.stockStatus, "LOW");
});

test("Finding #7: missing critical contract/exit/restriction evidence fails closed as UNKNOWN", () => {
  const gate = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: {
      evidence: {
        authenticity: { status: "VERIFIED", chain_id: 8453, token_address: STOCK, registered_asset: { address: STOCK, symbol: "AAPLc", decimals: 8 } },
        liquidity: { status: "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS", eligible_total_liquidity_usd: 250_000, source: "Aerodrome Base on-chain", verification_status: "ON_CHAIN_VERIFIED", policy: POLICY },
        oracle: { status: "NO_DIVERGENCE_DETECTED" },
        market_manipulation: { status: "NO_ABNORMAL_MARKET_SIGNAL" }
      }
    },
    contractSecurity: null
  });
  assert.equal(gate.status, "BLOCKED");
  assert.ok(gate.blockedBy.includes("stock_contract_security"));
  assert.ok(gate.blockedBy.includes("stock_executable_exit"));
  assert.ok(gate.blockedBy.includes("token_restrictions"));
});
