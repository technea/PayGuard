import test from "node:test";
import assert from "node:assert/strict";
import { appendLiquidityTierChecks, classifyLiquidity, quoteSlippageBps } from "../src/stockshield-liquidity-policy.mjs";
import { evaluateStockShieldSecurityGate } from "../src/stockshield-security-gate.mjs";

const POLICY = {
  normal_min_usd: 200000,
  low_min_usd: 0,
  low_tier_max_usdc: 100,
  normal_max_slippage_bps: 300,
  low_tier_max_slippage_bps: 50
};
const STOCK = "0x1111111111111111111111111111111111111111";

function liquidity(eligible, status, extra = {}) {
  return {
    status,
    eligible_total_liquidity_usd: eligible,
    policy: POLICY,
    source: "Aerodrome Base on-chain",
    verification_status: "ON_CHAIN_VERIFIED",
    evidence: [],
    ...extra
  };
}

test("every positive depth below $200k is low-liquidity warning; zero remains blocked", () => {
  assert.equal(classifyLiquidity(liquidity(0, "ZERO_LIQUIDITY_REPORTED")).tier, "BLOCKED");
  assert.equal(classifyLiquidity(liquidity(0, "ZERO_LIQUIDITY_REPORTED")).stockStatus, "FAIL");
  assert.equal(classifyLiquidity(liquidity(1, "LIQUIDITY_LOW_TIER")).tier, "LOW");
  assert.equal(classifyLiquidity(liquidity(1, "LIQUIDITY_LOW_TIER")).stockStatus, "LOW");
  assert.equal(classifyLiquidity(liquidity(99999, "LOW_LIQUIDITY")).tier, "LOW");
  assert.equal(classifyLiquidity(liquidity(99999, "LOW_LIQUIDITY")).stockStatus, "LOW");
  assert.equal(classifyLiquidity(liquidity(100000, "LIQUIDITY_LOW_TIER")).tier, "LOW");
  assert.equal(classifyLiquidity(liquidity(100000, "LIQUIDITY_LOW_TIER")).stockStatus, "LOW");
  assert.equal(classifyLiquidity(liquidity(199999, "LIQUIDITY_LOW_TIER")).tier, "LOW");
  assert.equal(classifyLiquidity(liquidity(200000, "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS")).tier, "NORMAL");
  assert.equal(classifyLiquidity(liquidity(200000, "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS")).stockStatus, "PASS");
});

test("CoinMarketCap reported-only liquidity is not an eligible source for the buy gate", () => {
  const cmcOnly = liquidity(250000, "AGGREGATOR_REPORTED", {
    source: "CoinMarketCap Base market discovery",
    verification_status: "AGGREGATOR_REPORTED",
    provider_claim_only: true
  });
  assert.equal(classifyLiquidity(cmcOnly).tier, "BLOCKED");
  assert.equal(classifyLiquidity(cmcOnly).stockStatus, "UNKNOWN");
});

test("a missing policy or unknown status never passes", () => {
  const missing = { ...liquidity(250000, "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS") };
  delete missing.policy;
  assert.equal(classifyLiquidity(missing).stockStatus, "UNKNOWN");
  assert.equal(classifyLiquidity(liquidity(250000, "SOMETHING_ELSE")).stockStatus, "UNKNOWN");
  const missingSource = liquidity(250000, "VERIFIED");
  delete missingSource.source;
  assert.equal(classifyLiquidity(missingSource).stockStatus, "UNKNOWN");
  const missingVerification = liquidity(250000, "VERIFIED");
  delete missingVerification.verification_status;
  assert.equal(classifyLiquidity(missingVerification).stockStatus, "UNKNOWN");
  assert.equal(classifyLiquidity(null), null);
});

test("low tier cap, quote slippage and confirmation are enforced", () => {
  const book = liquidity(150000, "LIQUIDITY_LOW_TIER");
  const buy = "1000000";
  const locked = "995000";
  assert.equal(quoteSlippageBps(buy, locked), 50);
  const checks = [];
  appendLiquidityTierChecks((id, status, detail) => checks.push({ id, status, detail }), {
    liquidity: book, amountUsd: 100, slippageBps: 50, buyAmount: buy, minBuyAmount: locked, acknowledged: false,
    expiresAt: "2099-01-01T00:00:00.000Z", now: Date.parse("2026-12-26T00:00:00.000Z")
  });
  assert.equal(checks.find(item => item.id === "low_liquidity_cap").status, "PASS");
  assert.equal(checks.find(item => item.id === "low_liquidity_slippage").status, "PASS");
  assert.equal(checks.find(item => item.id === "low_liquidity_confirmation").status, "WARNING");
  assert.match(checks.find(item => item.id === "low_liquidity_confirmation").detail, /50 bps/);
  assert.match(checks.find(item => item.id === "low_liquidity_confirmation").detail, /995000/);

  const over = [];
  appendLiquidityTierChecks((id, status) => over.push({ id, status }), {
    liquidity: book, amountUsd: 100.01, slippageBps: 51, buyAmount: buy, minBuyAmount: "990000", acknowledged: true
  });
  assert.equal(over.find(item => item.id === "low_liquidity_cap").status, "FAIL");
  assert.equal(over.find(item => item.id === "low_liquidity_slippage").status, "FAIL");
  assert.equal(over.find(item => item.id === "low_liquidity_confirmation").status, "PASS");
});

test("hard liquidity failures block while price/data gaps remain acknowledgement warnings", () => {
  const deep = 900000;
  for (const failure of [
    { failure_code: "DECIMAL_MISMATCH", evidence: ["DECIMAL_MISMATCH"] },
    { failure_code: "BLOCK_SKEW", block_skew: true },
    { failure_code: "QUOTE_EXPIRED", quote_expired: true }
  ]) {
    const result = classifyLiquidity(liquidity(deep, "UNVERIFIED", failure));
    assert.equal(result.tier, "BLOCKED", failure.failure_code);
    assert.equal(result.stockStatus, "UNKNOWN", failure.failure_code);
  }
  for (const warning of [
    { failure_code: "PRICE_RATIO_ABOVE_THRESHOLD" },
    { failure_code: "RPC_UNAVAILABLE", rpc_available: false },
    { failure_code: "QUOTE_DIVERGENCE", quote_divergence: 0.02 },
    { failure_code: "ORACLE_UNAVAILABLE" },
    { failure_code: "MISSING_POOL_DEPTH" }
  ]) {
    const value = liquidity(deep, "UNVERIFIED", warning);
    assert.equal(classifyLiquidity(value).tier, "NORMAL", warning.failure_code);
    const checks = [];
    appendLiquidityTierChecks((id, status) => checks.push({ id, status }), {
      liquidity: value, amountUsd: 25, slippageBps: 100, riskAcknowledged: false
    });
    assert.equal(checks.find(item => item.id === "liquidity_price_gap").status, "WARNING", warning.failure_code);
  }
  const checks = [];
  appendLiquidityTierChecks((id, status) => checks.push({ id, status }), {
    liquidity: liquidity(deep, "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS"),
    amountUsd: 25,
    slippageBps: 100,
    expiresAt: "2020-01-01T00:00:00.000Z",
    now: Date.parse("2026-12-26T00:00:00.000Z")
  });
  assert.equal(checks.find(item => item.id === "quote_expiry").status, "FAIL");
  assert.equal(checks.find(item => item.id === "liquidity_hard_stop").status, "PASS");
});

test("the security gate keeps low liquidity reviewable, blocks pause and tax, and warns on unverified audit", () => {
  const inspection = {
    evidence: {
      authenticity: { status: "VERIFIED", chain_id: 8453, token_address: STOCK, registered_asset: { address: STOCK, symbol: "AAPLc", decimals: 8 } },
      liquidity: liquidity(150000, "LIQUIDITY_LOW_TIER"),
      oracle: { status: "NO_DIVERGENCE_DETECTED" },
      market_manipulation: { status: "NO_ABNORMAL_MARKET_SIGNAL" },
      executable_exit: { status: "QUOTED", evidence: ["QUOTE_RETURNED_BY_ETH_CALL"] }
    }
  };
  const cleanAudit = {
    status: 200,
    body: { status: "NO_CONTRACT_RISK_SIGNAL_DETECTED", token_address: STOCK, chain_id: 8453, evidence: ["TEST"], paused: false, buy_tax_pct: 0, sell_tax_pct: 0 }
  };
  const low = evaluateStockShieldSecurityGate({ stockAddress: STOCK, inspection, contractSecurity: cleanAudit });
  assert.equal(low.checks.find(item => item.id === "stock_liquidity").status, "LOW");
  assert.equal(low.status, "PASS");
  assert.equal(low.checks.find(item => item.id === "token_restrictions").status, "PASS");

  const paused = evaluateStockShieldSecurityGate({
    stockAddress: STOCK, inspection,
    contractSecurity: { ...cleanAudit, body: { ...cleanAudit.body, paused: true } }
  });
  assert.equal(paused.checks.find(item => item.id === "token_restrictions").status, "FAIL");
  assert.equal(paused.status, "BLOCKED");

  const unverified = evaluateStockShieldSecurityGate({
    stockAddress: STOCK, inspection,
    contractSecurity: { ...cleanAudit, body: { ...cleanAudit.body, status: "UNVERIFIED" } }
  });
  assert.equal(unverified.checks.find(item => item.id === "stock_contract_security").status, "WARNING");
  assert.equal(unverified.status, "WARNING");
});

test("positive verified-source depth with MISSING_POOL_DEPTH or price-ratio signals stays usable with warning", () => {
  for (const failure_code of ["MISSING_POOL_DEPTH", "PRICE_RATIO_ABOVE_THRESHOLD"]) {
    const value = liquidity(210000, "UNVERIFIED");
    value.source = "Aerodrome";
    value.failure_code = failure_code;
    value.price_ratio_above_threshold = failure_code === "PRICE_RATIO_ABOVE_THRESHOLD";
    const classified = classifyLiquidity(value);
    assert.equal(classified.tier, "NORMAL");
    const checks = [];
    appendLiquidityTierChecks((id, status, detail) => checks.push({ id, status, detail }), {
      liquidity: value, amountUsd: 10, slippageBps: 50, buyAmount: "100000", minBuyAmount: "99500",
      acknowledged: false, riskAcknowledged: false
    });
    assert.equal(checks.find(item => item.id === "liquidity_price_gap").status, "WARNING");
    assert.ok(checks.find(item => item.id === "stock_liquidity") === undefined);
  }
});

test("liquidity source and verification are shown in tier details", () => {
  const value = liquidity(150000, "LIQUIDITY_LOW_TIER");
  value.source = "Aerodrome";
  value.verification_status = "ON_CHAIN_VERIFIED";
  const result = classifyLiquidity(value);
  assert.equal(result.tier, "LOW");
  assert.match(result.detail, /Aerodrome/);
  assert.match(result.detail, /ON_CHAIN_VERIFIED/);
});
