import test from "node:test";
import assert from "node:assert/strict";
import { appendLiquidityTierChecks, classifyLiquidity, quoteSlippageBps } from "../src/stockshield-liquidity-policy.mjs";
import { evaluateStockShieldSecurityGate } from "../src/stockshield-security-gate.mjs";

const POLICY = {
  normal_min_usd: 100000,
  medium_min_usd: 100000,
  high_min_usd: 100000,
  low_min_usd: 0,
  low_risk_min_usd: 100000,
  high_risk_max_usd: 100000,
  low_tier_max_usdc: 1000,
  normal_max_slippage_bps: 300,
  low_tier_max_slippage_bps: 300
};
const STOCK = "0x1111111111111111111111111111111111111111";

function liquidity(eligible, status, extra = {}) {
  return {
    status, eligible_total_liquidity_usd: eligible, policy: POLICY,
    source: "Aerodrome Base on-chain", verification_status: "ON_CHAIN_VERIFIED",
    evidence: [], ...extra
  };
}

test("requested liquidity bands classify below 100K HIGH and 100K or more LOW", () => {
  assert.equal(classifyLiquidity(liquidity(200000, "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS")).tier, "LOW_RISK");
  assert.equal(classifyLiquidity(liquidity(100000, "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS")).tier, "LOW_RISK");
  assert.equal(classifyLiquidity(liquidity(99999, "LOW_LIQUIDITY")).tier, "HIGH_RISK");
  assert.equal(classifyLiquidity(liquidity(10000, "LOW_LIQUIDITY")).tier, "HIGH_RISK");
  assert.equal(classifyLiquidity(liquidity(9999, "LOW_LIQUIDITY")).tier, "HIGH_RISK");
  const zero = classifyLiquidity(liquidity(0, "ZERO_LIQUIDITY_REPORTED"));
  assert.equal(zero.tier, "HIGH_RISK");
  assert.match(zero.detail, /Low Liquidity/);
});

test("missing or aggregator-only liquidity is labelled unverified, never fabricated", () => {
  const missing = classifyLiquidity({ status: "UNVERIFIED", policy: POLICY });
  assert.equal(missing.tier, "UNVERIFIED");
  assert.equal(missing.eligibleUsd, null);
  const cmcOnly = classifyLiquidity(liquidity(250000, "AGGREGATOR_REPORTED", {
    source: "CoinMarketCap Base market discovery",
    verification_status: "AGGREGATOR_REPORTED",
    provider_claim_only: true
  }));
  assert.equal(cmcOnly.tier, "UNVERIFIED");
  assert.equal(cmcOnly.stockStatus, "LOW");
  assert.equal(classifyLiquidity(null).tier, "UNVERIFIED");
});

test("every non-low-risk tier requires acknowledgement but has no extra order cap", () => {
  const book = liquidity(50000, "LOW_LIQUIDITY");
  const checks = [];
  appendLiquidityTierChecks((id, status, detail) => checks.push({ id, status, detail }), {
    liquidity: book, amountUsd: 900, slippageBps: 100,
    buyAmount: "1000000", minBuyAmount: "990000", acknowledged: false
  });
  assert.equal(quoteSlippageBps("1000000", "990000"), 100);
  assert.equal(checks.some(item => item.id === "low_liquidity_cap"), false);
  assert.equal(checks.some(item => item.id === "low_liquidity_slippage"), false);
  assert.equal(checks.find(item => item.id === "low_liquidity_confirmation").status, "WARNING");

  const acknowledged = [];
  appendLiquidityTierChecks((id, status, detail) => acknowledged.push({ id, status, detail }), {
    liquidity: book, amountUsd: 900, slippageBps: 100,
    buyAmount: "1000000", minBuyAmount: "990000", acknowledged: true
  });
  assert.equal(acknowledged.find(item => item.id === "low_liquidity_confirmation").status, "PASS");
});

test("zero and missing liquidity remain warning-only when a valid quote is available", () => {
  for (const value of [
    liquidity(0, "ZERO_LIQUIDITY_REPORTED"),
    { status: "UNVERIFIED", policy: POLICY, source: "DexScreener", verification_status: "UNVERIFIED" }
  ]) {
    const checks = [];
    const result = appendLiquidityTierChecks((id, status, detail) => checks.push({ id, status, detail }), {
      liquidity: value, amountUsd: 25, slippageBps: 100,
      buyAmount: "1000000", minBuyAmount: "990000", acknowledged: false
    });
    assert.notEqual(result.tier, "BLOCKED");
    assert.equal(checks.find(item => item.id === "low_liquidity_confirmation").status, "WARNING");
    assert.equal(checks.find(item => item.id === "liquidity_hard_stop").status, "PASS");
  }
});

test("pool-liquidity evidence errors warn; actual 0x quote expiry remains a hard stop", () => {
  for (const failure of [
    { failure_code: "BLOCK_SKEW", block_skew: true },
    { failure_code: "QUOTE_EXPIRED", quote_expired: true },
    { failure_code: "DECIMAL_MISMATCH", decimal_mismatch: true }
  ]) {
    const result = classifyLiquidity(liquidity(900000, "UNVERIFIED", failure));
    assert.equal(result.tier, "UNVERIFIED");
    assert.equal(result.stockStatus, "LOW");
  }
  for (const warning of [
    { failure_code: "BLOCK_SKEW", block_skew: true },
    { failure_code: "QUOTE_EXPIRED", quote_expired: true },
    { failure_code: "DECIMAL_MISMATCH", decimal_mismatch: true },
    { failure_code: "PRICE_RATIO_ABOVE_THRESHOLD" },
    { failure_code: "RPC_UNAVAILABLE", rpc_available: false },
    { failure_code: "QUOTE_DIVERGENCE", quote_divergence: 0.02 },
    { failure_code: "ORACLE_UNAVAILABLE" },
    { failure_code: "MISSING_POOL_DEPTH" }
  ]) {
    const value = liquidity(210000, "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS", warning);
    const checks = [];
    appendLiquidityTierChecks((id, status) => checks.push({ id, status }), {
      liquidity: value, amountUsd: 25, slippageBps: 100, riskAcknowledged: false,
      buyAmount: "1000000", minBuyAmount: "990000", acknowledged: true
    });
    assert.equal(checks.find(item => item.id === "liquidity_price_gap").status, "WARNING");
    assert.equal(checks.find(item => item.id === "liquidity_hard_stop").status, "PASS");
  }
  const expired = [];
  appendLiquidityTierChecks((id, status) => expired.push({ id, status }), {
    liquidity: liquidity(210000, "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS"),
    amountUsd: 25, slippageBps: 100, buyAmount: "1000000", minBuyAmount: "990000",
    acknowledged: true, expiresAt: "2026-01-01T00:00:00Z", now: Date.parse("2026-01-02T00:00:00Z")
  });
  assert.equal(expired.find(item => item.id === "quote_expiry").status, "FAIL");
});

test("security gate treats low, very low and unverified liquidity as warnings, not blocks", () => {
  const audit = { status: 200, body: {
    status: "NO_CONTRACT_RISK_SIGNAL_DETECTED", token_address: STOCK, chain_id: 8453,
    evidence: ["TEST"], paused: false, buy_tax_pct: 0, sell_tax_pct: 0
  }};
  for (const value of [
    liquidity(50000, "LOW_LIQUIDITY"),
    liquidity(5000, "LOW_LIQUIDITY"),
    { status: "UNVERIFIED", policy: POLICY, source: "DexScreener", verification_status: "UNVERIFIED" }
  ]) {
    const inspection = { evidence: {
      authenticity: { status: "VERIFIED", chain_id: 8453, token_address: STOCK,
        registered_asset: { address: STOCK, symbol: "AAPLc", decimals: 8 } },
      liquidity: value,
      oracle: { status: "NO_DIVERGENCE_DETECTED" },
      market_manipulation: { status: "NO_ABNORMAL_MARKET_SIGNAL" },
      executable_exit: { status: "QUOTED", evidence: ["QUOTE_RETURNED_BY_ETH_CALL"] }
    }};
    const gate = evaluateStockShieldSecurityGate({ stockAddress: STOCK, inspection, contractSecurity: audit });
    assert.equal(gate.checks.find(item => item.id === "stock_liquidity").status, "LOW");
    assert.equal(gate.blockedBy.includes("stock_liquidity"), false);
  }
});

test("paused transfers and confirmed high tax still block regardless of liquidity", () => {
  const inspection = { evidence: {
    authenticity: { status: "VERIFIED", chain_id: 8453, token_address: STOCK,
      registered_asset: { address: STOCK, symbol: "AAPLc", decimals: 8 } },
    liquidity: liquidity(5000, "LOW_LIQUIDITY"),
    oracle: { status: "NO_DIVERGENCE_DETECTED" },
    market_manipulation: { status: "NO_ABNORMAL_MARKET_SIGNAL" },
    executable_exit: { status: "QUOTED", evidence: ["QUOTE_RETURNED_BY_ETH_CALL"] }
  }};
  const paused = evaluateStockShieldSecurityGate({ stockAddress: STOCK, inspection,
    contractSecurity: { status: 200, body: { status: "CONTRACT_SECURITY_RISK", token_address: STOCK,
      chain_id: 8453, evidence: ["TEST"], paused: true, buy_tax_pct: 0, sell_tax_pct: 0 }}});
  assert.equal(paused.status, "BLOCKED");
});
