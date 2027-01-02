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
const HIGH_TRANSFER_TAX_PCT = 5;

const RISK = new Set([
  "RISK_DETECTED",
  "LOW_LIQUIDITY",
  "ZERO_LIQUIDITY_REPORTED",
  "LIQUIDITY_CONCENTRATION_RISK",
  "PRICE_ORACLE_RISK",
  "ORACLE_STALE",
  "POSSIBLE_MANIPULATION_SIGNAL",
  "CONTRACT_SECURITY_RISK"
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
  const contractBody = contractSecurity?.body && typeof contractSecurity.body === "object" ? contractSecurity.body : {};
  const checks = [];
  const add = (id, status, detail) => checks.push({ id, status, detail });

  const b20Identity = evidence.b20_state && typeof evidence.b20_state === "object" ? evidence.b20_state : {};
  const b20IdentityCodes = Array.isArray(b20Identity.evidence) ? b20Identity.evidence : [];
  const b20SupplyRaw = String(b20Identity.raw_total_supply ?? "");
  const verifiedThirdPartyB20 = Boolean(
    expected && b20Identity.status === "READ" && b20Identity.chain_id === 8453 &&
    address(b20Identity.token_address) === expected && /^[1-9][0-9]*$/.test(b20SupplyRaw) &&
    ["B20_UI_MULTIPLIER_READ", "B20_SCALED_BALANCE_OF_READ", "ERC20_TOTAL_SUPPLY_READ", "ERC20_DECIMALS_READ",
      "B20_FACTORY_INITIALIZED_CONFIRMED"]
      .every(code => b20IdentityCodes.includes(code))
  );
  const verifiedCoinbaseIdentity = Boolean(
    expected && authenticity.status === "VERIFIED" && authenticity.chain_id === 8453 &&
    address(authenticity.token_address) === expected && address(registered.address) === expected
  );
  if (verifiedCoinbaseIdentity) {
    add("stock_identity", "PASS",
      "The exact requested Base contract matches the live Coinbase official registry address.");
    const registeredSupply = registered.total_supply === null || registered.total_supply === undefined
      ? null : Number(registered.total_supply);
    if (registeredSupply !== null && Number.isFinite(registeredSupply) && registeredSupply <= 0) {
      add("stock_supply", "FAIL", "The Coinbase registry reports zero total supply. This official B20 record is visible but has no positive supply and cannot be bought.");
    }
  } else if (verifiedThirdPartyB20) {
    const thirdPartySource = evidence.bstocks?.provider || evidence.bstocks?.source || "Base B20 on-chain methods";
    add("stock_identity", "WARNING",
      "This contract is not verified as a Coinbase-listed stock. It is independently identified as a live Base B20 token with positive supply at the exact address. Source: " + thirdPartySource + ". Treat issuer/backing as unverified and acknowledge before wallet review.");
  } else {
    add("stock_identity", "FAIL",
      "The requested contract is neither an exact Coinbase registry match nor a positively supplied Base B20 token verified by its documented on-chain methods.");
  }

  for (const [key, label] of [
    ["liquidity", "liquidity"],
    ["oracle", "NAV/oracle"],
    ["market_manipulation", "market-manipulation"]
  ]) {
    const source = evidence[key] && typeof evidence[key] === "object" ? evidence[key] : {};
    const status = typeof source.status === "string" ? source.status : "NOT_CHECKED";
    const sourceReason = typeof source.reason_detail === "string" ? source.reason_detail :
      typeof source.reason === "string" ? source.reason :
      Array.isArray(source.evidence) && source.evidence.length ? source.evidence.join(", ") : "provider did not return a more specific reason";
    const measurements = key === "oracle" || key === "market_manipulation"
      ? Object.entries(source).filter(([name, value]) => typeof value === "number" && Number.isFinite(value) &&
          /price|gap|deviation|impact|volume|nav/i.test(name))
          .map(([name, value]) => name + "=" + value).join(", ")
      : "";
    const cachedLiquidity = key === "liquidity" && evidence.liquidity?.evidence_freshness === "CACHED_LAST_GOOD";
    const cachedNote = cachedLiquidity
      ? " Labelled cache of the last good result (" + (evidence.liquidity.cache_age_seconds ?? "unknown") + "s old, live read " + (evidence.liquidity.live_status || "UNVERIFIED") + "). This is not a conversion of the live UNKNOWN into PASS."
      : "";
    const failureCode = key === "liquidity" && typeof evidence.liquidity?.failure_code === "string"
      ? " failure_code=" + evidence.liquidity.failure_code + "."
      : "";
    const tier = key === "liquidity" ? classifyLiquidity(evidence.liquidity) : null;
    if (tier) add("stock_" + key, tier.stockStatus, tier.detail + cachedNote + failureCode);
    else if (key === "liquidity") {
      const confirmedZero = status === "ZERO_LIQUIDITY_REPORTED";
      add("stock_liquidity", confirmedZero ? "FAIL" : "UNKNOWN",
        confirmedZero
          ? "StockShield reported zero liquidity; no executable depth is available."
          : "Liquidity status " + status + " was returned without a measured eligible depth; check not completed. No amount is inferred." + failureCode);
    }
    else if (CLEAN[key].has(status)) add("stock_" + key, "PASS", "StockShield " + label + " status is " + status + "." + cachedNote);
    else if (
      (key === "oracle" && ["ORACLE_STALE", "PRICE_ORACLE_RISK", "RISK_DETECTED"].includes(status)) ||
      (key === "market_manipulation" && ["POSSIBLE_MANIPULATION_SIGNAL", "RISK_DETECTED"].includes(status))
    ) add("stock_" + key, "WARNING", "StockShield " + label + " warning: " + status + ". Reason: " + sourceReason + (measurements ? " Measured values: " + measurements + "." : "") + failureCode + " Review and acknowledge before wallet review.");
    else if (RISK.has(status)) add("stock_" + key, "FAIL", "StockShield detected " + label + " risk: " + status + "." + failureCode);
    else add("stock_" + key, key === "liquidity" ? "UNKNOWN" : "WARNING", "StockShield " + label + " check not completed (" + status + "). Reason: " + sourceReason + "; no value is inferred." + failureCode);
  }

  if (!audit.valid && ((audit.tokenAddress && audit.tokenAddress !== expected) ||
      (audit.chainId !== null && audit.chainId !== 8453))) {
    add("stock_contract_security", "FAIL", "StockShield contract audit returned a different token address or chain. Mismatched evidence is rejected.");
  } else if (audit.valid && audit.status === "NO_CONTRACT_RISK_SIGNAL_DETECTED") {
    add("stock_contract_security", "PASS",
      "The separate StockShield contract audit completed for this exact Base address and reported no risk signal; this is not proof of safety.");
  } else if (audit.valid && audit.status === "CONTRACT_SECURITY_CAUTION") {
    add("stock_contract_security", "WARNING", "StockShield reported a contract caution (" + audit.status + "). Review the evidence and acknowledge before proceeding.");
  } else if (audit.valid && RISK.has(audit.status)) {
    add("stock_contract_security", "FAIL", "StockShield contract audit detected " + audit.status + ".");
  } else {
    add("stock_contract_security", "WARNING",
      "Contract security check not completed (" + audit.status + "). Reason: " + (typeof audit.body?.reason_detail === "string" ? audit.body.reason_detail : Array.isArray(audit.body?.evidence) ? audit.body.evidence.join(", ") : "the audit is unavailable, incomplete or not bound to the exact Base address") + ". Review and acknowledge this unknown evidence before proceeding.");
  }

  const exitEvidence = evidence.executable_exit && typeof evidence.executable_exit === "object" ? evidence.executable_exit : null;
  const exitCodes = Array.isArray(exitEvidence?.evidence) ? exitEvidence.evidence : [];
  if (["QUOTED", "SIMULATED"].includes(exitEvidence?.status)) {
    add("stock_executable_exit", "PASS", "A read-only Base exit simulation returned a quote for the configured USDC exit size.");
  } else if (exitEvidence?.status === "NO_SELL_ROUTE" ||
      exitEvidence?.route_scan_complete === true && !["QUOTED", "SIMULATED"].includes(exitEvidence?.status) ||
      exitCodes.some(code => ["NO_SUPPORTED_DIRECT_SELL_POOL_OR_QUOTES_FAILED", "SCAN_WINDOW_EXHAUSTED"].includes(code))) {
    add("stock_executable_exit", "FAIL", "The read-only Base exit simulation found no executable sell route or could not complete the route scan.");
  } else {
    const reason = exitEvidence ? (exitCodes[0] || exitEvidence.status || "UNKNOWN") : "EXIT_SIMULATION_NOT_RETURNED";
    add("stock_executable_exit", "WARNING", "Exit simulation check not completed (" + reason + "). Reason: no verified exit result is available; review and acknowledge before wallet review.");
  }

  // Always reported. A missing value is UNKNOWN, never PASS.
  const b20State = evidence.b20_state && typeof evidence.b20_state === "object" ? evidence.b20_state : null;
  const b20Bound = Boolean(b20State && b20State.chain_id === 8453 && address(b20State.token_address) === expected);
  const b20Pause = b20Bound && b20State.pause_state && typeof b20State.pause_state === "object" ? b20State.pause_state : {};
  const b20Transfer = b20Bound && b20State.transfer_state && typeof b20State.transfer_state === "object" ? b20State.transfer_state : {};
  const b20Authorization = b20Bound && b20State.authorization_state && typeof b20State.authorization_state === "object" ? b20State.authorization_state : {};
  const pauseEvidence = audit.valid && contractBody.pause_evidence && typeof contractBody.pause_evidence === "object"
    ? contractBody.pause_evidence : null;
  const pauseFeatures = Array.isArray(pauseEvidence?.paused_feature_names) ? pauseEvidence.paused_feature_names : null;
  const contractTransferPaused = Boolean(audit.valid && (
    pauseEvidence?.status === "VERIFIED_PAUSED" &&
      (pauseEvidence.transfer_paused === true || (pauseFeatures ? pauseFeatures.includes("TRANSFER") : contractBody.paused === true)) ||
    !pauseEvidence && contractBody.paused === true
  ));
  const pauseEvidenceConflict = Boolean(audit.valid && pauseEvidence &&
    typeof contractBody.paused === "boolean" &&
    ((pauseEvidence.status === "VERIFIED_PAUSED" && contractBody.paused !== true) ||
      (pauseEvidence.status === "VERIFIED_UNPAUSED" && contractBody.paused !== false)));
  const b20TransferPaused = b20Bound && (
    b20Transfer.status === "VERIFIED_PAUSED" ||
    b20Pause.transfer_paused === true ||
    (Array.isArray(b20Pause.paused_feature_names) && b20Pause.paused_feature_names.includes("TRANSFER"))
  );
  const authorizationRestricted = b20Bound && b20Authorization.status === "VERIFIED_RESTRICTED";
  const nonTransferPause = Boolean(
    b20Bound && b20Pause.status === "VERIFIED_PAUSED" && !b20TransferPaused ||
    audit.valid && pauseEvidence?.status === "VERIFIED_PAUSED" && !contractTransferPaused
  );
  const restrictions = audit.valid && audit.status !== "UNVERIFIED" ? contractSecurity.body : null;
  const legacyPaused = Boolean(restrictions && !pauseEvidence && restrictions.paused === true);
  const taxNumber = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
  const transferRestrictionLabels = [
    ...(Array.isArray(audit.body?.hit_risks) ? contractBody.hit_risks : []),
    ...(Array.isArray(audit.body?.hit_cautions) ? contractBody.hit_cautions : [])
  ];
  const confirmedTransferRestriction = restrictions && (
    restrictions.transfer_restricted === true || restrictions.can_transfer === false ||
    transferRestrictionLabels.some(label => /cannot sell|cannot transfer|transfer restricted|blacklist|whitelist|transfer.*(pause|freeze|restrict)/i.test(String(label)))
  );
  const taxesValid = taxNumber(restrictions?.buy_tax_pct) && taxNumber(restrictions?.sell_tax_pct);
  const highTax = taxesValid && (restrictions.buy_tax_pct >= HIGH_TRANSFER_TAX_PCT || restrictions.sell_tax_pct >= HIGH_TRANSFER_TAX_PCT);
  const lowTax = taxesValid && (restrictions.buy_tax_pct > 0 || restrictions.sell_tax_pct > 0);
  if (b20TransferPaused || contractTransferPaused || legacyPaused || pauseEvidenceConflict || authorizationRestricted || confirmedTransferRestriction || highTax) {
    add("token_restrictions", "FAIL",
      pauseEvidenceConflict
        ? "Pause status and pause-feature evidence conflict; transfer availability is not trusted."
        : b20TransferPaused || contractTransferPaused || legacyPaused
          ? "A verified Base transfer pause is active."
          : authorizationRestricted || confirmedTransferRestriction
            ? "A confirmed transfer or authorization restriction was reported."
            : "A confirmed buy or sell tax is at or above " + HIGH_TRANSFER_TAX_PCT + "%.");
  } else if (!restrictions || typeof restrictions.paused !== "boolean" || !taxesValid) {
    add("token_restrictions", "WARNING", "Pause or transfer-tax check not completed. Reason: required contract evidence or numeric tax values are missing; no zero-tax or unpaused claim is made. Review and acknowledge.");
  } else if (nonTransferPause) {
    add("token_restrictions", "WARNING", "A non-transfer B20 feature (such as mint, burn or seize) is paused; verified transfer status is clear. Review the feature-level pause evidence.");
  } else if (lowTax) {
    add("token_restrictions", "WARNING", "A non-zero transfer tax below " + HIGH_TRANSFER_TAX_PCT + "% was reported. Review the measured tax and acknowledge before wallet review.");
  } else {
    add("token_restrictions", "PASS", "The token is not paused and both transfer taxes are zero.");
  }

  const blockedBy = checks.filter(item => !["PASS", "LOW", "WARNING"].includes(item.status)).map(item => item.id);
  const warningIds = checks.filter(item => item.status === "WARNING").map(item => item.id);
  return {
    status: blockedBy.length ? "BLOCKED" : warningIds.length ? "WARNING" : "PASS",
    checks,
    blockedBy,
    warningIds,
    identity: {
      status: verifiedCoinbaseIdentity ? "VERIFIED" : verifiedThirdPartyB20 ? "B20_VERIFIED_THIRD_PARTY" : authenticity.status || "NOT_CHECKED",
      address: address(registered.address) || (verifiedThirdPartyB20 ? expected : null),
      symbol: typeof registered.symbol === "string" ? registered.symbol : null,
      decimals: Number.isInteger(registered.decimals) ? registered.decimals : null
    },
    contractSecurity: audit,
    readOnly: true,
    safetyProof: false
  };
}
