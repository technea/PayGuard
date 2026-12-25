/**
 * Central fail-closed StockShield security policy shared by buy and sell preflight.
 *
 * Stock identity, liquidity, NAV/oracle and market-manipulation evidence come
 * from the inspection endpoint. Contract audit is a separate StockShield API
 * operation and is accepted only when its Base chain/address binding matches.
 *
 * This module performs no RPC, quote, simulation, signing, approval or broadcast.
 */
import {
  evaluateMarketClosedFallback,
  isHeldMarketClosedReference
} from "./stockshield-market-fallback.mjs";

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const CLEAN = Object.freeze({
  liquidity: new Set(["VERIFIED", "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS"]),
  oracle: new Set(["VERIFIED", "NO_DIVERGENCE_DETECTED"]),
  market_manipulation: new Set(["VERIFIED", "NO_ABNORMAL_MARKET_SIGNAL"])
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
const CONTRACT_AUDIT_STATUSES = new Set([
  "CONTRACT_SECURITY_RISK",
  "CONTRACT_SECURITY_CAUTION",
  "NO_CONTRACT_RISK_SIGNAL_DETECTED",
  "UNVERIFIED"
]);

function address(value) {
  return typeof value === "string" && ADDRESS_RE.test(value.trim()) ? value.trim().toLowerCase() : null;
}

function normalizeContractAudit(response, expectedAddress) {
  const body = response?.status === 200 && response.body && typeof response.body === "object"
    ? response.body
    : null;
  const auditAddress = address(body?.token_address);
  const valid = Boolean(
    expectedAddress &&
    body &&
    body.chain_id === 8453 &&
    auditAddress === expectedAddress &&
    CONTRACT_AUDIT_STATUSES.has(body.status) &&
    Array.isArray(body.evidence) &&
    body.evidence.every(item => typeof item === "string")
  );
  if (!valid) {
    return {
      valid: false,
      status: "UNVERIFIED",
      tokenAddress: auditAddress,
      chainId: Number.isInteger(body?.chain_id) ? body.chain_id : null,
      evidence: Array.isArray(body?.evidence) ? body.evidence.filter(item => typeof item === "string").slice(0, 20) : []
    };
  }
  return {
    valid: true,
    status: body.status,
    tokenAddress: auditAddress,
    chainId: 8453,
    evidence: body.evidence.slice(0, 20)
  };
}

/**
 * @returns {{status:"PASS"|"BLOCKED", checks:Array, blockedBy:string[], identity:any, contractSecurity:any}}
 */
export function evaluateStockShieldSecurityGate({
  stockAddress,
  inspection,
  contractSecurity,
  quote,
  sellAmount,
  slippageBps,
  fallbackAcknowledged = false,
  acknowledgeMarketClosedFallback = false,
  marketClosedFallbackAcknowledged = false
} = {}) {
  const expected = address(stockAddress);
  const body = inspection && typeof inspection === "object" ? inspection : {};
  const evidence = body.evidence && typeof body.evidence === "object" ? body.evidence : {};
  const authenticity = evidence.authenticity && typeof evidence.authenticity === "object" ? evidence.authenticity : {};
  const registered = authenticity.registered_asset && typeof authenticity.registered_asset === "object"
    ? authenticity.registered_asset : {};
  const audit = normalizeContractAudit(contractSecurity, expected);
  const checks = [];
  const add = (id, status, detail) => checks.push({ id, status, detail });
  const acknowledged = Boolean(
    fallbackAcknowledged ||
    acknowledgeMarketClosedFallback ||
    marketClosedFallbackAcknowledged
  );

  add("stock_identity",
    expected && authenticity.status === "VERIFIED" && address(registered.address) === expected ? "PASS" : "FAIL",
    "The exact requested Base stock contract must match the VERIFIED Coinbase tokenized-stock registry record.");

  for (const [key, label] of [
    ["liquidity", "liquidity"],
    ["oracle", "NAV/oracle"],
    ["market_manipulation", "market-manipulation"]
  ]) {
    const status = typeof evidence[key]?.status === "string" ? evidence[key].status : "NOT_CHECKED";
    if (key === "oracle" && isHeldMarketClosedReference(inspection)) {
      const fallback = evaluateMarketClosedFallback({
        inspection,
        quote,
        sellAmount,
        slippageBps,
        fallbackAcknowledged: acknowledged
      });
      if (fallback.status === "WARNING") {
        add("stock_oracle", "PASS", fallback.reason);
        continue;
      }
      if (fallback.status === "UNAVAILABLE") {
        add("stock_oracle", "UNKNOWN", fallback.reason);
        continue;
      }
      if (!quote) {
        add("stock_oracle", "UNKNOWN", "Market-closed fallback requires the actual swap route before fallback evidence can be evaluated.");
        continue;
      }
      add("stock_oracle", "FAIL", fallback.reason);
      continue;
    }
    if (CLEAN[key].has(status)) add("stock_" + key, "PASS", "StockShield " + label + " status is " + status + ".");
    else if (RISK.has(status)) add("stock_" + key, "FAIL", "StockShield detected " + label + " risk: " + status + ".");
    else add("stock_" + key, "UNKNOWN", "StockShield " + label + " evidence is " + status + "; unknown evidence blocks the trade.");
  }

  if (audit.valid && audit.status === "NO_CONTRACT_RISK_SIGNAL_DETECTED") {
    add("stock_contract_security", "PASS",
      "The separate StockShield contract audit completed for this exact Base address and reported no risk signal; this is not proof of safety.");
  } else if (audit.valid && RISK.has(audit.status)) {
    add("stock_contract_security", "FAIL", "StockShield contract audit detected " + audit.status + ".");
  } else {
    add("stock_contract_security", "UNKNOWN",
      "StockShield contract audit is " + audit.status + " or is not bound to the exact Base address; unknown audit evidence blocks the trade.");
  }

  const blockedBy = checks.filter(item => item.status !== "PASS").map(item => item.id);
  const marketClosedFallback = isHeldMarketClosedReference(inspection)
    ? (!quote
        ? { status: "ROUTE_REQUIRED", fallbackApplicable: true }
        : evaluateMarketClosedFallback({
            inspection,
            quote,
            sellAmount,
            slippageBps,
            fallbackAcknowledged: acknowledged
          }))
    : null;
  return {
    status: blockedBy.length ? "BLOCKED" : (marketClosedFallback?.status === "WARNING" ? "WARNING" : "PASS"),
    checks,
    blockedBy,
    marketClosedFallback,
    identity: {
      status: authenticity.status || "NOT_CHECKED",
      address: address(registered.address),
      symbol: typeof registered.symbol === "string" ? registered.symbol : null,
      decimals: Number.isInteger(registered.decimals) ? registered.decimals : null
    },
    contractSecurity: audit,
    readOnly: true,
    safetyProof: false
  };
}
