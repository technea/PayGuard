/**
 * LOW / MEDIUM / HIGH display label. It is deliberately separate from the
 * liquidity safety tiers in stockshield-liquidity-policy.mjs and never changes
 * a gate decision. Missing data is MEDIUM (uncertainty), never zero.
 */
export const LIQUIDITY_LABEL_LOW_MIN_USD = 100_000;

export function liquidityDisplayLabel(usd) {
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0) return "MEDIUM";
  return usd < LIQUIDITY_LABEL_LOW_MIN_USD ? "HIGH" : "LOW";
}
