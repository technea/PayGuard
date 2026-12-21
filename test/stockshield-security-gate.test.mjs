import test from "node:test";
import assert from "node:assert/strict";
import { evaluateStockShieldSecurityGate } from "../src/stockshield-security-gate.mjs";

const STOCK = "0x1111111111111111111111111111111111111111";
const OTHER = "0x9999999999999999999999999999999999999999";

function inspection(overrides = {}) {
  return {
    evidence: {
      authenticity: { status: "VERIFIED", registered_asset: { address: STOCK, symbol: "AAPLc", decimals: 8 } },
      liquidity: { status: "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS" },
      oracle: { status: "NO_DIVERGENCE_DETECTED" },
      market_manipulation: { status: "NO_ABNORMAL_MARKET_SIGNAL" },
      contract_security: { status: "NO_CONTRACT_RISK_SIGNAL_DETECTED" },
      ...overrides
    }
  };
}

test("central StockShield gate passes only exact identity and all three clean evidence channels", () => {
  const result = evaluateStockShieldSecurityGate({ stockAddress: STOCK, inspection: inspection() });
  assert.equal(result.status, "PASS");
  assert.deepEqual(result.blockedBy, []);
  assert.deepEqual(result.checks.map(item => item.status), ["PASS", "PASS", "PASS", "PASS", "PASS"]);
  assert.equal(result.readOnly, true);
  assert.equal(result.safetyProof, false);
});

test("central StockShield gate blocks an unverified or mismatched issuer identity", () => {
  for (const [address, body] of [
    [STOCK, inspection({ authenticity: { status: "UNVERIFIED", registered_asset: { address: STOCK } } })],
    [OTHER, inspection()]
  ]) {
    const result = evaluateStockShieldSecurityGate({ stockAddress: address, inspection: body });
    assert.equal(result.status, "BLOCKED");
    assert.ok(result.blockedBy.includes("stock_identity"));
  }
});

test("central StockShield gate blocks known liquidity, oracle and manipulation risks", () => {
  for (const [key, status] of [
    ["liquidity", "ZERO_LIQUIDITY_REPORTED"],
    ["oracle", "ORACLE_STALE"],
    ["market_manipulation", "POSSIBLE_MANIPULATION_SIGNAL"],
    ["contract_security", "CONTRACT_SECURITY_RISK"]
  ]) {
    const result = evaluateStockShieldSecurityGate({ stockAddress: STOCK, inspection: inspection({ [key]: { status } }) });
    assert.equal(result.status, "BLOCKED");
    assert.ok(result.blockedBy.includes("stock_" + key));
  }
});

test("central StockShield gate keeps missing and unknown evidence as UNKNOWN, never PASS", () => {
  const result = evaluateStockShieldSecurityGate({
    stockAddress: STOCK,
    inspection: inspection({ liquidity: { status: "NOT_CHECKED" }, oracle: null, market_manipulation: { status: "UNAVAILABLE" }, contract_security: null })
  });
  assert.equal(result.status, "BLOCKED");
  assert.deepEqual(result.blockedBy, ["stock_liquidity", "stock_oracle", "stock_market_manipulation", "stock_contract_security"]);
  assert.ok(result.checks.filter(item => item.status === "UNKNOWN").every(item => item.detail.includes("unknown evidence blocks")));
});
