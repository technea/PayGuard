import test from "node:test";
import assert from "node:assert/strict";
import { getStockShieldFeatureFlags } from "../src/stockshield-feature-flags.mjs";

test("wallet signing and wallet dashboard are disabled by default", () => {
  assert.deepEqual(getStockShieldFeatureFlags({}), {
    buyQuoteEnabled: true,
    buyExecutionEnabled: false,
    walletDashboardEnabled: false,
    productionReady: false
  });
});

test("execution and dashboard flags require explicit true strings", () => {
  const flags = getStockShieldFeatureFlags({
    STOCKSHIELD_BUY_EXECUTION_ENABLED: "true",
    STOCKSHIELD_WALLET_DASHBOARD_ENABLED: "true"
  });
  assert.equal(flags.buyExecutionEnabled, true);
  assert.equal(flags.walletDashboardEnabled, true);
  assert.equal(flags.productionReady, false);
});

test("truthy strings cannot enable sensitive features", () => {
  const flags = getStockShieldFeatureFlags({
    STOCKSHIELD_BUY_EXECUTION_ENABLED: "1",
    STOCKSHIELD_WALLET_DASHBOARD_ENABLED: "yes"
  });
  assert.equal(flags.buyExecutionEnabled, false);
  assert.equal(flags.walletDashboardEnabled, false);
  assert.equal(flags.productionReady, false);
});
