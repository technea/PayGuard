/**
 * The tier numbers live in PayGuard-backend app/stockshield/liquidity_policy.py.
 * This module only reads the policy object the backend puts on the liquidity result.
 * A missing or malformed policy never becomes a pass.
 */
const HARD_LIQUIDITY_CODES = new Set([
  "BLOCK_SKEW",
  "QUOTE_EXPIRED",
  "DECIMAL_MISMATCH"
]);
const WARNING_LIQUIDITY_CODES = new Set([
  "RPC_UNAVAILABLE", "QUOTE_DIVERGENCE", "PRICE_RATIO_ABOVE_THRESHOLD", "ORACLE_UNAVAILABLE", "MISSING_POOL_DEPTH"
]);
const VALID_LIQUIDITY_SOURCE = /(aerodrome|dexscreener|uniswap|dexpaprika|on.?chain)/i;

function sourceDescription(liquidity) {
  const source = typeof liquidity?.source === "string" && liquidity.source.trim() ? liquidity.source.trim() : "source not reported";
  const verification = typeof liquidity?.verification_status === "string" ? liquidity.verification_status : "UNVERIFIED";
  return "Source: " + source + "; verification: " + verification + ".";
}

export function readLiquidityPolicy(liquidity) {
  const policy = liquidity?.policy;
  if (!policy || typeof policy !== "object") return null;
  const normalMinUsd = policy.normal_min_usd;
  const lowMinUsd = policy.low_min_usd;
  const lowTierMaxUsdc = policy.low_tier_max_usdc;
  const normalMaxSlippageBps = policy.normal_max_slippage_bps;
  const lowTierMaxSlippageBps = policy.low_tier_max_slippage_bps;
  const numbers = [normalMinUsd, lowMinUsd, lowTierMaxUsdc, normalMaxSlippageBps, lowTierMaxSlippageBps];
  if (!numbers.every(value => typeof value === "number" && Number.isFinite(value))) return null;
  if (!(normalMinUsd > lowMinUsd && lowMinUsd >= 0 && lowTierMaxUsdc > 0 && normalMaxSlippageBps > lowTierMaxSlippageBps && lowTierMaxSlippageBps >= 0)) return null;
  return { normalMinUsd, lowMinUsd, lowTierMaxUsdc, normalMaxSlippageBps, lowTierMaxSlippageBps };
}

export function quoteSlippageBps(buyAmount, minBuyAmount) {
  if (!/^[1-9]\d*$/.test(String(buyAmount ?? "")) || !/^[1-9]\d*$/.test(String(minBuyAmount ?? ""))) return null;
  const quoted = BigInt(buyAmount);
  const minimum = BigInt(minBuyAmount);
  if (minimum > quoted) return null;
  return Number((quoted - minimum) * 10000n / quoted);
}

/** minAmountOut is locked to the quote minimum, and that minimum must fit the tier cap. */
export function minAmountIsLocked(buyAmount, minBuyAmount, maxSlippageBps) {
  const implied = quoteSlippageBps(buyAmount, minBuyAmount);
  if (implied === null || !Number.isInteger(maxSlippageBps) || maxSlippageBps < 0) return false;
  const quoted = BigInt(buyAmount);
  const minimum = BigInt(minBuyAmount);
  const floor = quoted - (quoted * BigInt(maxSlippageBps) / 10000n);
  return implied <= maxSlippageBps && minimum >= floor && minimum <= quoted;
}

export function classifyLiquidity(liquidity) {
  if (!liquidity || typeof liquidity !== "object") return null;
  const code = typeof liquidity.failure_code === "string" ? liquidity.failure_code : "";
  const evidence = Array.isArray(liquidity.evidence) ? liquidity.evidence : [];
  const codes = new Set([code, ...(Array.isArray(liquidity.failure_codes) ? liquidity.failure_codes : [])]
    .filter(item => typeof item === "string" && item));
  for (const item of evidence) if (HARD_LIQUIDITY_CODES.has(item)) codes.add(item);
  const hard = [...codes].some(item => HARD_LIQUIDITY_CODES.has(item))
    || liquidity.block_skew === true
    || liquidity.quote_expired === true || liquidity.decimal_mismatch === true;
  if (hard) {
    return {
      tier: "BLOCKED",
      stockStatus: "UNKNOWN",
      detail: "Hard liquidity check failed (" + ([...codes][0] || "unavailable") + "). Unknown or failed evidence blocks the trade at every depth."
    };
  }
  if (typeof liquidity.eligible_total_liquidity_usd !== "number" || !Number.isFinite(liquidity.eligible_total_liquidity_usd)) return null;
  const policy = readLiquidityPolicy(liquidity);
  if (!policy) {
    return { tier: "BLOCKED", stockStatus: "UNKNOWN", detail: "Liquidity tier settings are missing. Unknown evidence blocks the trade." };
  }
  const eligible = liquidity.eligible_total_liquidity_usd;
  const validSource = typeof liquidity.source === "string" && VALID_LIQUIDITY_SOURCE.test(liquidity.source);
  const verificationStatus = typeof liquidity.verification_status === "string"
    ? liquidity.verification_status.toUpperCase() : "";
  const validVerification = ["ON_CHAIN_VERIFIED", "AGGREGATOR_REPORTED"].includes(verificationStatus);
  const measuredZero = liquidity.status === "ZERO_LIQUIDITY_REPORTED" && eligible === 0;
  const measuredPositive = eligible > 0 && validSource && validVerification && [
    "LIQUIDITY_LOW_TIER",
    "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS",
    "VERIFIED",
    "LOW_LIQUIDITY",
    "UNVERIFIED",
    "LIQUIDITY_REPORTED",
    "AGGREGATOR_REPORTED"
  ].includes(liquidity.status);
  const measured = measuredZero || measuredPositive;
  if (!measured) {
    return { tier: "BLOCKED", stockStatus: "UNKNOWN", detail: "Liquidity status " + (liquidity.status || "missing") + " is not a measured depth tier." };
  }
  if (eligible <= 0 || eligible < policy.lowMinUsd) {
    return { tier: "BLOCKED", stockStatus: "FAIL", detail: "Eligible pool depth " + eligible + " USD is below " + policy.lowMinUsd + " USD, or no usable pool depth was verified." };
  }
  if (eligible < policy.normalMinUsd) {
    return {
      tier: "LOW",
      stockStatus: "LOW",
      detail: "Eligible pool depth " + eligible + " USD is in the low-liquidity band. " + sourceDescription(liquidity) + " The buy or sell stays inside the low-tier cap and needs a separate confirmation."
    };
  }
  return { tier: "NORMAL", stockStatus: "PASS", detail: "Eligible pool depth " + eligible + " USD meets the normal tier. " + sourceDescription(liquidity) };
}

export function appendLiquidityTierChecks(check, {
  liquidity, amountUsd, slippageBps, buyAmount, minBuyAmount, acknowledged, riskAcknowledged = false, expiresAt, now = Date.now()
} = {}) {
  const classified = classifyLiquidity(liquidity);
  const policy = readLiquidityPolicy(liquidity);
  const source = liquidity && typeof liquidity === "object" ? liquidity : {};
  const sourceCodes = new Set([source.failure_code, ...(Array.isArray(source.failure_codes) ? source.failure_codes : []),
    ...(Array.isArray(source.evidence) ? source.evidence : [])].filter(item => typeof item === "string" && item));
  const hard = classified?.tier === "BLOCKED" && classified.stockStatus !== "FAIL";
  if (hard) check("liquidity_hard_stop", "UNKNOWN", classified.detail);
  else check("liquidity_hard_stop", "PASS", "No hard liquidity, decimal, block-skew or quote-expiry failure was reported.");

  const expiry = typeof expiresAt === "string" ? Date.parse(expiresAt) : NaN;
  if (typeof expiresAt === "string") {
    if (!Number.isFinite(expiry) || expiry <= now) check("quote_expiry", "FAIL", "The quote has expired. Fetch a new one.");
    else check("quote_expiry", "PASS", "The quote expiry is still in the future.");
  }

  const warningCodes = [...sourceCodes].filter(item => WARNING_LIQUIDITY_CODES.has(item));
  if (source.rpc_available === false) warningCodes.push("RPC_UNAVAILABLE");
  if (source.price_ratio_above_threshold === true) warningCodes.push("PRICE_RATIO_ABOVE_THRESHOLD");
  if (typeof source.quote_divergence === "number" && source.quote_divergence > 0.01) warningCodes.push("QUOTE_DIVERGENCE");
  if (warningCodes.length) {
    const measured = warningCodes.map(code => {
      if (code === "QUOTE_DIVERGENCE" && typeof source.quote_divergence === "number") return code + " (" + (source.quote_divergence * 100).toFixed(2) + "%)";
      return code;
    });
    check("liquidity_price_gap", riskAcknowledged === true ? "PASS" : "WARNING",
      "Liquidity/price evidence warning: " + [...new Set(measured)].join(", ") + ". " + sourceDescription(source) +
      " This does not by itself block a buy; review and acknowledge the measured gap.");
  }

  if (classified?.tier !== "LOW") return classified;
  const capOk = typeof amountUsd === "number" && Number.isFinite(amountUsd) && amountUsd > 0 && amountUsd <= policy.lowTierMaxUsdc;
  check("low_liquidity_cap", capOk ? "PASS" : "FAIL",
    "A low-liquidity trade must be above zero and at most " + policy.lowTierMaxUsdc + " USDC.");
  const locked = minAmountIsLocked(buyAmount, minBuyAmount, policy.lowTierMaxSlippageBps);
  const implied = quoteSlippageBps(buyAmount, minBuyAmount);
  const slippageOk = locked && Number.isInteger(slippageBps) && slippageBps <= policy.lowTierMaxSlippageBps;
  check("low_liquidity_slippage", slippageOk ? "PASS" : "FAIL",
    "Low-tier slippage comes from the real quote (" + (implied ?? "unavailable") + " bps) and minAmountOut stays locked. The cap is " + policy.lowTierMaxSlippageBps + " bps, stricter than the normal " + policy.normalMaxSlippageBps + " bps cap.");
  check("low_liquidity_confirmation", acknowledged === true ? "PASS" : "WARNING",
    acknowledged === true
      ? "The user confirmed the low-liquidity warning, the quote slippage and the locked minimum output."
      : "Low liquidity. Review the warning, slippage " + (implied ?? "unavailable") + " bps and locked minimum " + (minBuyAmount ?? "unavailable") + " before the wallet step. A separate confirmation is required.");
  return classified;
}
