/**
 * Central fail-closed StockShield security policy shared by buy and sell preflight.
 *
 * Stock identity, liquidity, NAV/oracle and market-manipulation evidence come
 * from the inspection endpoint. Contract audit is a separate StockShield API
 * operation and is accepted only when its Base chain/address binding matches.
 *
 * This module performs no RPC, quote, simulation, signing, approval or broadcast.
 */
import { classifyLiquidity } from "./stockshield-liquidity-policy.mjs";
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
export function evaluateStockShieldSecurityGate({ stockAddress, inspection, contractSecurity } = {}) {
  const expected = address(stockAddress);
  const body = inspection && typeof inspection === "object" ? inspection : {};
  const evidence = body.evidence && typeof body.evidence === "object" ? body.evidence : {};
  const authenticity = evidence.authenticity && typeof evidence.authenticity === "object" ? evidence.authenticity : {};
  const registered = authenticity.registered_asset && typeof authenticity.registered_asset === "object"
    ? authenticity.registered_asset : {};
  const audit = normalizeContractAudit(contractSecurity, expected);
  const checks = [];
  const add = (id, status, detail) => checks.push({ id, status, detail });

  add("stock_identity",
    expected && authenticity.status === "VERIFIED" && address(registered.address) === expected ? "PASS" : "FAIL",
    "The exact requested Base stock contract must match the VERIFIED Coinbase tokenized-stock registry record.");

  for (const [key, label] of [
    ["liquidity", "liquidity"],
    ["oracle", "NAV/oracle"],
    ["market_manipulation", "market-manipulation"]
  ]) {
    const status = typeof evidence[key]?.status === "string" ? evidence[key].status : "NOT_CHECKED";
    const cachedLiquidity = key === "liquidity" && evidence.liquidity?.evidence_freshness === "CACHED_LAST_GOOD";
    const cachedNote = cachedLiquidity
      ? " Labelled cache of the last good result (" + (evidence.liquidity.cache_age_seconds ?? "unknown") + "s old, live read " + (evidence.liquidity.live_status || "UNVERIFIED") + "). This is not a conversion of the live UNKNOWN into PASS."
      : "";
    const failureCode = key === "liquidity" && typeof evidence.liquidity?.failure_code === "string"
      ? " failure_code=" + evidence.liquidity.failure_code + "."
      : "";
    const tier = key === "liquidity" ? classifyLiquidity(evidence.liquidity) : null;
    if (tier) add("stock_" + key, tier.stockStatus, tier.detail + cachedNote + failureCode);
    else if (CLEAN[key].has(status)) add("stock_" + key, "PASS", "StockShield " + label + " status is " + status + "." + cachedNote);
    else if (RISK.has(status)) add("stock_" + key, "FAIL", "StockShield detected " + label + " risk: " + status + "." + failureCode);
    else add("stock_" + key, "UNKNOWN", "StockShield " + label + " evidence is " + status + "; unknown evidence blocks the trade." + failureCode);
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

  const restrictions = audit.valid && contractSecurity?.body && typeof contractSecurity.body === "object" ? contractSecurity.body : null;
  if (restrictions && (restrictions.paused !== undefined || restrictions.buy_tax_pct !== undefined || restrictions.sell_tax_pct !== undefined)) {
    const buyTax = restrictions.buy_tax_pct;
    const sellTax = restrictions.sell_tax_pct;
    const taxNumber = value => typeof value === "number" && Number.isFinite(value) && value >= 0;

    // Pause state is a separate Base RPC evidence stream, not part of the
    // Binance contract-audit response. Bind it to this exact token and chain.
    const b20 = evidence.b20_state && typeof evidence.b20_state === "object" ? evidence.b20_state : null;
    const b20Bound = Boolean(
      expected &&
      b20?.status === "READ" &&
      b20.chain_id === 8453 &&
      address(b20.token_address) === expected
    );
    const transferState = b20Bound && b20.transfer_state && typeof b20.transfer_state === "object"
      ? b20.transfer_state.status
      : "UNVERIFIED";
    const transferPaused = transferState === "VERIFIED_PAUSED";
    const transferClear = transferState === "VERIFIED_CLEAR";
    const complete = transferClear && taxNumber(buyTax) && taxNumber(sellTax);

    if (transferPaused || (taxNumber(buyTax) && buyTax > 0) || (taxNumber(sellTax) && sellTax > 0)) {
      add("token_restrictions", "FAIL", "Base on-chain evidence reports transfers paused or the contract audit reports a positive transfer tax. That blocks every liquidity tier.");
    } else if (complete && buyTax === 0 && sellTax === 0) {
      add("token_restrictions", "PASS", "The exact Base token has verified transfers enabled and both reported transfer taxes are zero.");
    } else {
      add("token_restrictions", "UNKNOWN", "Token-bound Base transfer-pause evidence or complete buy/sell tax evidence is missing or unverified. Unknown evidence blocks the trade.");
    }
  }

  const blockedBy = checks.filter(item => item.status !== "PASS" && item.status !== "LOW").map(item => item.id);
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
    contractSecurity: audit,
    readOnly: true,
    safetyProof: false
  };
}
