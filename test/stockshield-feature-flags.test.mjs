import test from "node:test";
import assert from "node:assert/strict";
import { getStockShieldFeatureFlags, gateBuyExecutionByFeatureFlag } from "../src/stockshield-feature-flags.mjs";

test("wallet signing and wallet dashboard are disabled by default", () => {
  assert.deepEqual(getStockShieldFeatureFlags({}), {
    buyQuoteEnabled: true,
    buyExecutionEnabled: false,
    sellExecutionEnabled: false,
    zeroExX402Enabled: false,
    zeroExX402TrustedPayTo: [],
    walletDashboardEnabled: false,
    productionReady: false
  });
});

test("execution and dashboard flags require explicit true strings", () => {
  const flags = getStockShieldFeatureFlags({
    STOCKSHIELD_BUY_EXECUTION_ENABLED: "true",
    STOCKSHIELD_SELL_EXECUTION_ENABLED: "true",
    PAYGUARD_ZEROEX_X402_CLIENT_ENABLED: "true",
    STOCKSHIELD_WALLET_DASHBOARD_ENABLED: "true"
  });
  assert.equal(flags.buyExecutionEnabled, true);
  assert.equal(flags.sellExecutionEnabled, true);
  assert.equal(flags.zeroExX402Enabled, true);
  assert.equal(flags.walletDashboardEnabled, true);
  assert.equal(flags.productionReady, false);
});

test("truthy strings cannot enable sensitive features", () => {
  const flags = getStockShieldFeatureFlags({
    STOCKSHIELD_BUY_EXECUTION_ENABLED: "1",
    STOCKSHIELD_SELL_EXECUTION_ENABLED: "yes",
    PAYGUARD_ZEROEX_X402_CLIENT_ENABLED: "1",
    STOCKSHIELD_WALLET_DASHBOARD_ENABLED: "yes"
  });
  assert.equal(flags.buyExecutionEnabled, false);
  assert.equal(flags.sellExecutionEnabled, false);
  assert.equal(flags.zeroExX402Enabled, false);
  assert.equal(flags.walletDashboardEnabled, false);
  assert.equal(flags.productionReady, false);
});

test("server-side execution gate strips unsigned transaction data when disabled", () => {
  const decision = {
    executable: true,
    decision: "READY_FOR_USER_SIGNATURE",
    blockedBy: [],
    checks: [{ id: "risk", status: "PASS" }],
    approval: { required: true, amount: "100" },
    transaction: { to: "0x1111111111111111111111111111111111111111", data: "0x1234", value: "0" },
    limitations: []
  };
  const blocked = gateBuyExecutionByFeatureFlag(decision, getStockShieldFeatureFlags({}));
  assert.equal(blocked.executable, false);
  assert.equal(blocked.decision, "BLOCKED");
  assert.equal(blocked.transaction, null);
  assert.equal(blocked.approval.required, false);
  assert.ok(blocked.blockedBy.includes("execution_flag"));
  assert.equal(blocked.checks.find(item => item.id === "execution_flag").status, "FAIL");
  assert.ok(decision.transaction, "the original quote object must not be mutated");

  const enabled = gateBuyExecutionByFeatureFlag(decision, getStockShieldFeatureFlags({ STOCKSHIELD_BUY_EXECUTION_ENABLED: "true" }));
  assert.equal(enabled, decision);
});
