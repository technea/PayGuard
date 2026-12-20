/**
 * Safe-by-default rollout flags for the phased StockShield trading work.
 * Production readiness is intentionally not operator-toggleable: it requires
 * a real Base transaction and independent receipt/balance verification.
 */
export function getStockShieldFeatureFlags(env = process.env) {
  return {
    buyQuoteEnabled: true,
    buyExecutionEnabled: env?.STOCKSHIELD_BUY_EXECUTION_ENABLED === "true",
    walletDashboardEnabled: env?.STOCKSHIELD_WALLET_DASHBOARD_ENABLED === "true",
    productionReady: false
  };
}
