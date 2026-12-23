/**
 * Safe-by-default rollout flags for the phased StockShield trading work.
 * Production readiness is intentionally not operator-toggleable: it requires
 * a real Base transaction and independent receipt/balance verification.
 */
/** Recipients the operator has independently verified as 0x's x402 payTo. Empty by default. */
export function getTrustedX402PayTo(env = process.env) {
  return String(env?.PAYGUARD_ZEROEX_X402_TRUSTED_PAY_TO || "").split(",")
    .map(item => item.trim().toLowerCase())
    .filter(item => /^0x[0-9a-f]{40}$/.test(item) && !/^0x0{40}$/.test(item));
}

export function getStockShieldFeatureFlags(env = process.env) {
  const trustedPayTo = getTrustedX402PayTo(env);
  return {
    buyQuoteEnabled: true,
    buyExecutionEnabled: env?.STOCKSHIELD_BUY_EXECUTION_ENABLED === "true",
    sellExecutionEnabled: env?.STOCKSHIELD_SELL_EXECUTION_ENABLED === "true",
    zeroExX402Enabled: env?.PAYGUARD_ZEROEX_X402_CLIENT_ENABLED === "true",
    zeroExX402TrustedPayTo: trustedPayTo,
    walletDashboardEnabled: env?.STOCKSHIELD_WALLET_DASHBOARD_ENABLED === "true",
    productionReady: false
  };
}

export function gateBuyExecutionByFeatureFlag(decision, flags = getStockShieldFeatureFlags()) {
  if (!decision || typeof decision !== "object" || Array.isArray(decision)) {
    throw new TypeError("A buy-gate decision object is required.");
  }
  if (flags?.buyExecutionEnabled === true) return decision;

  const checks = Array.isArray(decision.checks) ? decision.checks.filter(item => item?.id !== "execution_flag") : [];
  checks.push({
    id: "execution_flag",
    status: "FAIL",
    detail: "Wallet execution is disabled by the server feature flag. No unsigned transaction data is returned."
  });
  const blockedBy = Array.isArray(decision.blockedBy) ? decision.blockedBy : [];
  const limitations = Array.isArray(decision.limitations) ? decision.limitations : [];
  return {
    ...decision,
    executable: false,
    decision: "BLOCKED",
    blockedBy: [...new Set([...blockedBy, "execution_flag"])],
    checks,
    approval: { required: false },
    transaction: null,
    executionEnabled: false,
    limitations: [...limitations, "Server-side wallet execution is disabled until STOCKSHIELD_BUY_EXECUTION_ENABLED is explicitly true."]
  };
}
