/**
 * Liquidity bands are user-facing risk labels, not buy eligibility limits.
 * Hard quote-integrity failures remain hard stops; low/zero/missing liquidity
 * is disclosed and requires acknowledgement, while a real executable quote
 * is still required before the wallet step.
 */
const HARD_LIQUIDITY_CODES = new Set();
const WARNING_LIQUIDITY_CODES = new Set([
  "RPC_UNAVAILABLE", "QUOTE_DIVERGENCE", "PRICE_RATIO_ABOVE_THRESHOLD", "ORACLE_UNAVAILABLE", "MISSING_POOL_DEPTH", "DECIMAL_MISMATCH", "BLOCK_SKEW", "QUOTE_EXPIRED"
]);
const VALID_LIQUIDITY_SOURCE = /(aerodrome|dexscreener|uniswap|dexpaprika|on.?chain|bstocks|base markets)/i;

function verificationStatusForLiquidity(liquidity) {
  return typeof liquidity?.verification_status === "string" ? liquidity.verification_status.toUpperCase() : "";
}

function sourceDescription(liquidity) {
  const source = typeof liquidity?.source === "string" && liquidity.source.trim() ? liquidity.source.trim() : "source not reported";
  const verification = typeof liquidity?.verification_status === "string" ? liquidity.verification_status : "UNVERIFIED";
  return "Source: " + source + "; verification: " + verification + ".";
}

export function readLiquidityPolicy(liquidity) {
  const policy = liquidity?.policy;
  if (!policy || typeof policy !== "object") return null;
  const normalMinUsd = policy.normal_min_usd;
  const mediumMinUsd = policy.medium_min_usd;
  const highMinUsd = policy.high_min_usd;
  const lowMinUsd = policy.low_min_usd;
  const normalMaxSlippageBps = policy.normal_max_slippage_bps;
  const lowTierMaxSlippageBps = policy.low_tier_max_slippage_bps;
  const lowRiskMinUsd = policy.low_risk_min_usd;
  const highRiskMaxUsd = policy.high_risk_max_usd;
  const numbers = [normalMinUsd, mediumMinUsd, highMinUsd, lowMinUsd, normalMaxSlippageBps, lowTierMaxSlippageBps];
  if (!numbers.every(value => typeof value === "number" && Number.isFinite(value))) return null;
  if (typeof lowRiskMinUsd === "number" && Number.isFinite(lowRiskMinUsd) &&
      typeof highRiskMaxUsd === "number" && Number.isFinite(highRiskMaxUsd) &&
      lowRiskMinUsd > 0 && highRiskMaxUsd > 0 && lowRiskMinUsd === highRiskMaxUsd &&
      lowMinUsd >= 0 && normalMaxSlippageBps >= 0 && lowTierMaxSlippageBps >= normalMaxSlippageBps) {
    return { normalMinUsd: lowRiskMinUsd, mediumMinUsd: lowRiskMinUsd,
      highMinUsd: highRiskMaxUsd, lowMinUsd, normalMaxSlippageBps,
      lowTierMaxSlippageBps, riskBandMode: "TWO_TIER" };
  }
  // Keep the requested 100K boundary effective while older backends still
  // return the legacy four-tier policy shape.
  if (normalMaxSlippageBps >= 0 && lowTierMaxSlippageBps >= normalMaxSlippageBps && lowMinUsd >= 0) {
    return { normalMinUsd: 100000, mediumMinUsd: 100000, highMinUsd: 100000,
      lowMinUsd: 0, normalMaxSlippageBps, lowTierMaxSlippageBps, riskBandMode: "TWO_TIER" };
  }
  if (!(normalMinUsd > mediumMinUsd && mediumMinUsd > highMinUsd && highMinUsd > lowMinUsd &&
      lowMinUsd >= 0 && normalMaxSlippageBps >= 0 && lowTierMaxSlippageBps >= normalMaxSlippageBps)) return null;
  return { normalMinUsd, mediumMinUsd, highMinUsd, lowMinUsd, normalMaxSlippageBps, lowTierMaxSlippageBps, riskBandMode: "FOUR_TIER" };
}

export function quoteSlippageBps(buyAmount, minBuyAmount) {
  if (!/^[1-9]\d*$/.test(String(buyAmount ?? "")) || !/^[1-9]\d*$/.test(String(minBuyAmount ?? ""))) return null;
  const quoted = BigInt(buyAmount);
  const minimum = BigInt(minBuyAmount);
  if (minimum > quoted) return null;
  return Number((quoted - minimum) * 10000n / quoted);
}

export function minAmountIsLocked(buyAmount, minBuyAmount, maxSlippageBps) {
  const implied = quoteSlippageBps(buyAmount, minBuyAmount);
  if (implied === null || !Number.isInteger(maxSlippageBps) || maxSlippageBps < 0) return false;
  const quoted = BigInt(buyAmount);
  const minimum = BigInt(minBuyAmount);
  const floor = quoted - (quoted * BigInt(maxSlippageBps) / 10000n);
  return implied <= maxSlippageBps && minimum >= floor && minimum <= quoted;
}

export function classifyLiquidity(liquidity) {
  if (!liquidity || typeof liquidity !== "object") {
    return { tier: "UNVERIFIED", stockStatus: "LOW", eligibleUsd: null,
      detail: "Liquidity check not completed. No amount is inferred; an executable 0x quote is still required. Review and acknowledge this uncertainty." };
  }
  const code = typeof liquidity.failure_code === "string" ? liquidity.failure_code : "";
  const evidence = Array.isArray(liquidity.evidence) ? liquidity.evidence : [];
  const codes = new Set([code, ...(Array.isArray(liquidity.failure_codes) ? liquidity.failure_codes : [])]
    .filter(item => typeof item === "string" && item));
  for (const item of evidence) if (HARD_LIQUIDITY_CODES.has(item)) codes.add(item);
  const hard = [...codes].some(item => HARD_LIQUIDITY_CODES.has(item));
  if (hard) {
    return { tier: "BLOCKED", stockStatus: "UNKNOWN", eligibleUsd: null,
      detail: "Hard quote-integrity check failed (" + ([...codes][0] || "unavailable") + "). This is not a low-liquidity rejection." };
  }

  if (codes.has("BLOCK_SKEW") || codes.has("QUOTE_EXPIRED") || codes.has("DECIMAL_MISMATCH") ||
      liquidity.block_skew === true || liquidity.quote_expired === true || liquidity.decimal_mismatch === true) {
    return { tier: "UNVERIFIED", stockStatus: "LOW", eligibleUsd: null,
      detail: "Liquidity snapshot integrity is incomplete (" + [...codes].join(", ") + "). The reported pool amount is not used to assign a risk band. A real executable 0x quote is required; review and acknowledge this warning." };
  }

  const eligible = typeof liquidity.eligible_total_liquidity_usd === "number"
    ? liquidity.eligible_total_liquidity_usd
    : verificationStatusForLiquidity(liquidity) === "PROVIDER_REPORTED"
      ? liquidity.risk_reference_liquidity_usd : null;
  if (typeof eligible !== "number" || !Number.isFinite(eligible) || eligible < 0) {
    return { tier: "UNVERIFIED", stockStatus: "LOW", eligibleUsd: null,
      detail: "Liquidity amount is not verified. No dollar value or risk band is invented. A real executable quote and explicit risk acknowledgement are required." };
  }
  const policy = readLiquidityPolicy(liquidity);
  if (!policy) {
    return { tier: "UNVERIFIED", stockStatus: "LOW", eligibleUsd: eligible,
      detail: "Liquidity risk thresholds are unavailable or invalid. The amount is shown as reported, but no risk category is inferred. Acknowledge the incomplete check." };
  }

  const validSource = typeof liquidity.source === "string" && VALID_LIQUIDITY_SOURCE.test(liquidity.source);
  const verificationStatus = typeof liquidity.verification_status === "string"
    ? liquidity.verification_status.toUpperCase() : "";
  const validVerification = ["ON_CHAIN_VERIFIED", "AGGREGATOR_REPORTED", "PROVIDER_REPORTED"].includes(verificationStatus);
  const measuredStatus = [
    "ZERO_LIQUIDITY_REPORTED", "LIQUIDITY_LOW_TIER", "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS",
    "VERIFIED", "LOW_LIQUIDITY", "UNVERIFIED", "LIQUIDITY_REPORTED", "AGGREGATOR_REPORTED"
  ].includes(liquidity.status);
  if (!measuredStatus || !validSource || !validVerification) {
    return { tier: "UNVERIFIED", stockStatus: "LOW", eligibleUsd: eligible,
      detail: "Liquidity amount " + eligible + " USD is not independently attributable to an accepted source/verification status. " +
        sourceDescription(liquidity) + " Treat the risk as unverified; do not invent a verified band." };
  }

  let tier;
  let label;
  if (policy.riskBandMode === "TWO_TIER") {
    if (eligible >= policy.normalMinUsd) { tier = "LOW_RISK"; label = "Low Risk"; }
    else { tier = "HIGH_RISK"; label = "High Risk — Low Liquidity"; }
  } else if (eligible >= policy.normalMinUsd) { tier = "LOW_RISK"; label = "Low Risk"; }
  else if (eligible >= policy.mediumMinUsd) { tier = "MEDIUM_RISK"; label = "Medium Risk"; }
  else if (eligible >= policy.highMinUsd) { tier = "HIGH_RISK"; label = "High Risk"; }
  else { tier = "VERY_HIGH_RISK"; label = "Very High Risk — Low Liquidity"; }

  const detail = "Eligible liquidity " + eligible + " USD: " + label + ". " + sourceDescription(liquidity) +
    (eligible < policy.normalMinUsd
      ? " This tier is a warning, not a buy-gate rejection. A real executable quote and separate user acknowledgement are required."
      : " This is a measured depth label, not a guarantee of execution or exit.");
  const providerQualifier = verificationStatus === "PROVIDER_REPORTED" ? " Provider-reported liquidity; not independently on-chain verified." : "";
  return { tier, stockStatus: eligible >= policy.normalMinUsd ? "PASS" : "LOW", eligibleUsd: eligible, detail: detail + providerQualifier };
}

export function appendLiquidityTierChecks(check, {
  liquidity, amountUsd, slippageBps, buyAmount, minBuyAmount, acknowledged, riskAcknowledged = false, expiresAt, now = Date.now()
} = {}) {
  const classified = classifyLiquidity(liquidity);
  const source = liquidity && typeof liquidity === "object" ? liquidity : {};
  const sourceCodes = new Set([source.failure_code, ...(Array.isArray(source.failure_codes) ? source.failure_codes : []),
    ...(Array.isArray(source.evidence) ? source.evidence : [])].filter(item => typeof item === "string" && item));
  const hard = classified?.tier === "BLOCKED";
  check("liquidity_hard_stop", hard ? "UNKNOWN" : "PASS",
    hard ? classified.detail : "Liquidity tier itself does not block a buy; hard quote-integrity checks remain separate.");

  const expiry = typeof expiresAt === "string" ? Date.parse(expiresAt) : NaN;
  if (typeof expiresAt === "string") {
    if (!Number.isFinite(expiry) || expiry <= now) check("quote_expiry", "FAIL", "The quote has expired. Fetch a new quote.");
    else check("quote_expiry", "PASS", "The quote expiry is still in the future.");
  }

  const warningCodes = [...sourceCodes].filter(code => WARNING_LIQUIDITY_CODES.has(code));
  if (source.rpc_available === false) warningCodes.push("RPC_UNAVAILABLE");
  if (source.block_skew === true) warningCodes.push("BLOCK_SKEW");
  if (source.quote_expired === true) warningCodes.push("QUOTE_EXPIRED");
  if (source.decimal_mismatch === true) warningCodes.push("DECIMAL_MISMATCH");
  if (source.price_ratio_above_threshold === true) warningCodes.push("PRICE_RATIO_ABOVE_THRESHOLD");
  if (typeof source.quote_divergence === "number" && source.quote_divergence > 0.01) warningCodes.push("QUOTE_DIVERGENCE");
  if (warningCodes.length) {
    const measured = warningCodes.map(code => code === "QUOTE_DIVERGENCE" && typeof source.quote_divergence === "number"
      ? code + " (" + (source.quote_divergence * 100).toFixed(2) + "%)" : code);
    check("liquidity_price_gap", riskAcknowledged === true ? "PASS" : "WARNING",
      "Liquidity/price evidence warning: " + [...new Set(measured)].join(", ") + ". " + sourceDescription(source) +
      " This does not by itself block a buy; review and acknowledge the measured gap.");
  }

  if (classified?.tier === "LOW_RISK" || classified?.tier === "BLOCKED") return classified;
  const implied = quoteSlippageBps(buyAmount, minBuyAmount);
  const quoteValid = implied !== null && Number.isInteger(slippageBps) && slippageBps >= 0 && slippageBps <= 300 &&
    implied <= 300 && minAmountIsLocked(buyAmount, minBuyAmount, 300);
  check("low_liquidity_confirmation", acknowledged === true && quoteValid ? "PASS" : "WARNING",
    acknowledged === true && quoteValid
      ? "The user acknowledged the displayed liquidity risk; the quote minimum remains locked within the ordinary 300 bps limit."
      : "Liquidity risk tier: " + (classified?.tier || "UNVERIFIED") + ". Review the actual amount/source and acknowledge. The normal 300 bps quote limit applies; there is no extra low-liquidity order cap.");
  return classified;
}
