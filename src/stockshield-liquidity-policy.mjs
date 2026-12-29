/**
 * The tier numbers live in PayGuard-backend app/stockshield/liquidity_policy.py.
 * This module only reads the policy object the backend puts on the liquidity result.
 * A missing or malformed policy never becomes a pass.
 */
const HARD_LIQUIDITY_CODES = new Set([
  "RPC_UNAVAILABLE",
  "BLOCK_SKEW",
  "QUOTE_DIVERGENCE",
  "QUOTE_EXPIRED",
  "DECIMAL_MISMATCH",
  "PRICE_RATIO_ABOVE_THRESHOLD",
  "ORACLE_UNAVAILABLE"
]);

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
    || liquidity.rpc_available === false || liquidity.block_skew === true
    || liquidity.quote_expired === true || liquidity.decimal_mismatch === true
    || liquidity.price_ratio_above_threshold === true
    || (typeof liquidity.quote_divergence === "number" && liquidity.quote_divergence > 0.01);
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
  const measured = liquidity.status === "LIQUIDITY_LOW_TIER"
    || liquidity.status === "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS"
    || liquidity.status === "VERIFIED"
    || liquidity.status === "LOW_LIQUIDITY"
    || liquidity.status === "ZERO_LIQUIDITY_REPORTED"
    || (liquidity.status === "UNVERIFIED" && code === "MISSING_POOL_DEPTH");
  if (!measured) {
    return { tier: "BLOCKED", stockStatus: "UNKNOWN", detail: "Liquidity status " + (liquidity.status || "missing") + " is not a measured depth tier." };
  }
  const eligible = liquidity.eligible_total_liquidity_usd;
  if (eligible <= 0 || eligible < policy.lowMinUsd) {
    return { tier: "BLOCKED", stockStatus: "FAIL", detail: "Eligible pool depth " + eligible + " USD is below " + policy.lowMinUsd + " USD, or no usable pool depth was verified." };
  }
  if (eligible < policy.normalMinUsd) {
    return {
      tier: "LOW",
      stockStatus: "LOW",
      detail: "Eligible pool depth " + eligible + " USD is in the low-liquidity band. The buy or sell stays inside the low-tier cap and needs a separate confirmation."
    };
  }
  return { tier: "NORMAL", stockStatus: "PASS", detail: "Eligible pool depth " + eligible + " USD meets the normal tier." };
}

export function appendLiquidityTierChecks(check, {
  liquidity, amountUsd, slippageBps, buyAmount, minBuyAmount, acknowledged, expiresAt, now = Date.now()
} = {}) {
  const classified = classifyLiquidity(liquidity);
  const policy = readLiquidityPolicy(liquidity);
  const hard = classified?.tier === "BLOCKED" && classified.stockStatus !== "FAIL";
  if (hard) check("liquidity_hard_stop", "UNKNOWN", classified.detail);
  else check("liquidity_hard_stop", "PASS", "No hard liquidity, decimal, RPC, quote-divergence or price-ratio failure was reported.");

  const expiry = typeof expiresAt === "string" ? Date.parse(expiresAt) : NaN;
  if (typeof expiresAt === "string") {
    if (!Number.isFinite(expiry) || expiry <= now) check("quote_expiry", "FAIL", "The quote has expired. Fetch a new one.");
    else check("quote_expiry", "PASS", "The quote expiry is still in the future.");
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
