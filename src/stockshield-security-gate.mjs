/**
 * Central fail-closed StockShield security policy shared by buy and sell preflight.
 *
 * This module evaluates only provider evidence actually returned by StockShield.
 * Missing/unknown fields never become a clean result. It does not perform RPC,
 * quote, simulation, signing, approval or transaction broadcast.
 */
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const CLEAN = Object.freeze({
  liquidity: new Set(["VERIFIED", "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS"]),
  oracle: new Set(["VERIFIED", "NO_DIVERGENCE_DETECTED"]),
  market_manipulation: new Set(["VERIFIED", "NO_ABNORMAL_MARKET_SIGNAL"]),
  contract_security: new Set(["VERIFIED", "NO_CONTRACT_RISK_SIGNAL_DETECTED"])
});
const RISK = new Set([
  "RISK_DETECTED",
  "LOW_LIQUIDITY",
  "ZERO_LIQUIDITY_REPORTED",
  "LIQUIDITY_CONCENTRATION_RISK",
  "PRICE_ORACLE_RISK",
  "ORACLE_STALE",
  "POSSIBLE_MANIPULATION_SIGNAL",
  "CONTRACT_SECURITY_RISK",
  "CONTRACT_SECURITY_CAUTION"
]);

function address(value) {
  return typeof value === "string" && ADDRESS_RE.test(value.trim()) ? value.trim().toLowerCase() : null;
}

/**
 * @returns {{status:"PASS"|"BLOCKED", checks:Array, blockedBy:string[], identity:any}}
 */
export function evaluateStockShieldSecurityGate({ stockAddress, inspection } = {}) {
  const expected = address(stockAddress);
  const body = inspection && typeof inspection === "object" ? inspection : {};
  const evidence = body.evidence && typeof body.evidence === "object" ? body.evidence : {};
  const authenticity = evidence.authenticity && typeof evidence.authenticity === "object" ? evidence.authenticity : {};
  const registered = authenticity.registered_asset && typeof authenticity.registered_asset === "object"
    ? authenticity.registered_asset : {};
  const checks = [];
  const add = (id, status, detail) => checks.push({ id, status, detail });

  add("stock_identity",
    expected && authenticity.status === "VERIFIED" && address(registered.address) === expected ? "PASS" : "FAIL",
    "The exact requested Base stock contract must match the VERIFIED Coinbase tokenized-stock registry record.");

  for (const [key, label] of [
    ["liquidity", "liquidity"],
    ["oracle", "NAV/oracle"],
    ["market_manipulation", "market-manipulation"],
    ["contract_security", "contract-security"]
  ]) {
    const status = typeof evidence[key]?.status === "string" ? evidence[key].status : "NOT_CHECKED";
    if (CLEAN[key].has(status)) add("stock_" + key, "PASS", "StockShield " + label + " status is " + status + ".");
    else if (RISK.has(status)) add("stock_" + key, "FAIL", "StockShield detected " + label + " risk: " + status + ".");
    else add("stock_" + key, "UNKNOWN", "StockShield " + label + " evidence is " + status + "; unknown evidence blocks the trade.");
  }

  const blockedBy = checks.filter(item => item.status !== "PASS").map(item => item.id);
  return {
    status: blockedBy.length ? "BLOCKED" : "PASS",
    checks,
    blockedBy,
    identity: {
      status: authenticity.status || "NOT_CHECKED",
      address: address(registered.address),
      symbol: typeof registered.symbol === "string" ? registered.symbol : null,
      decimals: Number.isInteger(registered.decimals) ? registered.decimals : null
    },
    readOnly: true,
    safetyProof: false
  };
}
