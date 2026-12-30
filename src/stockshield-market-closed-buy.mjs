/**
 * Buy-only market-closed NAV comparison. This deliberately uses only the
 * independently supplied issuer NAV and the 0x firm quote's sellAmount /
 * buyAmount. 0x route fills are not pool-price or pool-liquidity evidence.
 */
const HELD_MARKET_CLOSED_REASON = "COINBASE_NAV_HELD_MARKET_CLOSED";
const MAX_ALLOWED_PRICE_DIFF_PCT = 5;
const BASE_USDC_DECIMALS = 6;
const BASE_USDC_ADDRESS = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const DEFAULT_NAV_HEARTBEAT_SECONDS = 86400;
const DEFAULT_NAV_GRACE_SECONDS = 300;

export function isHeldMarketClosedNav(inspection) {
  const oracle = inspection?.evidence?.oracle;
  const freshness = oracle?.freshness;
  const evidence = Array.isArray(oracle?.evidence) ? oracle.evidence : [];
  return freshness?.classification === "HELD_MARKET_CLOSED" &&
    (freshness?.blocking_reason === HELD_MARKET_CLOSED_REASON || evidence.includes(HELD_MARKET_CLOSED_REASON));
}

export function getMarketClosedMaxPriceDiffPct(env = process.env) {
  const raw = env?.STOCKSHIELD_MARKET_CLOSED_MAX_PRICE_DIFF_PCT;
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return { valid: true, value: MAX_ALLOWED_PRICE_DIFF_PCT, source: "default" };
  }
  const value = Number(String(raw).trim());
  if (!Number.isFinite(value) || value <= 0 || value > MAX_ALLOWED_PRICE_DIFF_PCT) {
    return {
      valid: false,
      value: null,
      source: "environment",
      error: "STOCKSHIELD_MARKET_CLOSED_MAX_PRICE_DIFF_PCT must be greater than 0 and no greater than 5."
    };
  }
  return { valid: true, value, source: "environment" };
}

function blocked(code, reason, details = {}) {
  return {
    status: "BLOCKED",
    code,
    reason,
    navPriceUsd: null,
    quotePriceUsd: null,
    priceDifferencePct: null,
    absolutePriceDifferencePct: null,
    maxPriceDifferencePct: null,
    ...details
  };
}

/**
 * Derive an implied unit price from actual firm-quote amounts:
 * (USDC atomic / 1e6) / (stock atomic / 10^verified stock decimals).
 * Does not inspect route fills, pool addresses, route prices or liquidity.
 */
export function evaluateMarketClosedBuyPrice({
  inspection,
  quote,
  stockAddress,
  expectedSellAmount,
  env = process.env,
  now = Date.now()
} = {}) {
  if (!isHeldMarketClosedNav(inspection)) return { status: "NOT_APPLICABLE" };

  const oracle = inspection?.evidence?.oracle || {};
  // Market-closed, stale and incomplete NAV evidence is surfaced as a warning.
  // The user can inspect the last official NAV and the firm 0x quote, then explicitly confirm.
  const oracleStatusWarning = oracle.status !== "UNVERIFIED";
  const navPriceUsd = Number(oracle.reference_price_usd);
  const navAvailable = Number.isFinite(navPriceUsd) && navPriceUsd > 0;
  const referenceUpdatedAt = typeof oracle.reference_updated_at === "string"
    ? oracle.reference_updated_at
    : (typeof oracle.referenceUpdatedAt === "string" ? oracle.referenceUpdatedAt : null);
  const referenceEpoch = referenceUpdatedAt ? Date.parse(referenceUpdatedAt) : Number.NaN;
  const timestampWarning = !Number.isFinite(referenceEpoch) || referenceEpoch > now;

  // The held NAV must still be fresh relative to the last trading session. The backend
  // reports open feed-publication seconds since the NAV update; a held value is only
  // acceptable while that is within the feed heartbeat plus grace. Missing session
  // evidence, or a feed window reported open, fails closed.
  const freshness = oracle.freshness && typeof oracle.freshness === "object" ? oracle.freshness : {};
  const openMarketSeconds = freshness.open_market_seconds_since_update;
  const heartbeatSeconds = freshness.heartbeat_seconds === undefined ? DEFAULT_NAV_HEARTBEAT_SECONDS : freshness.heartbeat_seconds;
  const graceSeconds = freshness.grace_seconds === undefined ? DEFAULT_NAV_GRACE_SECONDS : freshness.grace_seconds;
  const sessionFreshnessUnverified = typeof openMarketSeconds !== "number" || !Number.isFinite(openMarketSeconds) || openMarketSeconds < 0 ||
      typeof heartbeatSeconds !== "number" || !Number.isFinite(heartbeatSeconds) || heartbeatSeconds <= 0 ||
      typeof graceSeconds !== "number" || !Number.isFinite(graceSeconds) || graceSeconds < 0;
  const feedWindowInconsistent = freshness.feed_window_open === true;
  const sessionFreshnessLimitSeconds = sessionFreshnessUnverified ? null : heartbeatSeconds + graceSeconds;
  const staleSinceLastSession = !sessionFreshnessUnverified && !feedWindowInconsistent && openMarketSeconds > sessionFreshnessLimitSeconds;

  const registered = inspection?.evidence?.authenticity?.registered_asset;
  const decimals = registered?.decimals;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36 ||
      String(registered?.address || "").toLowerCase() !== String(stockAddress || "").toLowerCase()) {
    return {
      status: "WARNING",
      code: "MARKET_CLOSED_STOCK_PRECISION_UNVERIFIED",
      reason: "NAV comparison not completed: verified stock-token decimals or exact registry binding are unavailable.",
      navPriceUsd,
      quotePriceUsd: null,
      priceDifferencePct: null
    };
  }

  const normalized = quote?.normalized && typeof quote.normalized === "object" ? quote.normalized : {};
  const sellAmount = String(normalized.sellAmount || "");
  const buyAmount = String(normalized.buyAmount || "");
  if (String(normalized.sellToken || "").toLowerCase() !== BASE_USDC_ADDRESS ||
      String(normalized.buyToken || "").toLowerCase() !== String(stockAddress || "").toLowerCase() ||
      !/^[1-9]\d*$/.test(sellAmount) || !/^[1-9]\d*$/.test(buyAmount) ||
      (expectedSellAmount !== undefined && sellAmount !== String(expectedSellAmount))) {
    return blocked("MARKET_CLOSED_FIRM_QUOTE_PRICE_UNAVAILABLE",
      "A complete firm 0x quote with matching Base USDC and verified stock amounts is required.");
  }

  const usdc = Number(sellAmount) / (10 ** BASE_USDC_DECIMALS);
  const stockUnits = Number(buyAmount) / (10 ** decimals);
  const quotePriceUsd = usdc / stockUnits;
  if (!Number.isFinite(usdc) || usdc <= 0 || !Number.isFinite(stockUnits) || stockUnits <= 0 ||
      !Number.isFinite(quotePriceUsd) || quotePriceUsd <= 0) {
    return blocked("MARKET_CLOSED_FIRM_QUOTE_PRICE_INVALID", "The firm 0x quote amounts do not produce a valid unit price.");
  }

  const configured = getMarketClosedMaxPriceDiffPct(env);
  if (!configured.valid) {
    return blocked("MARKET_CLOSED_PRICE_LIMIT_INVALID", configured.error);
  }
  if (!navAvailable) {
    return {
      status: "WARNING",
      code: "MARKET_CLOSED_NAV_PRICE_UNAVAILABLE",
      reason: "Official NAV check not completed: the last issuer NAV price is missing or invalid. The firm 0x quote price is shown, but no NAV or percentage difference is inferred.",
      navPriceUsd: null,
      quotePriceUsd,
      priceDifferencePct: null,
      absolutePriceDifferencePct: null,
      maxPriceDifferencePct: configured.value,
      limitSource: configured.source,
      referenceSource: typeof oracle.reference_source === "string" ? oracle.reference_source : "Coinbase issuer NAV",
      referenceUpdatedAt,
      timestampWarning,
      oracleStatusWarning,
      sessionFreshnessUnverified,
      feedWindowInconsistent,
      staleSinceLastSession,
      openMarketSecondsSinceUpdate: openMarketSeconds,
      sessionFreshnessLimitSeconds,
      stockDecimals: decimals,
      quoteSellAmountAtomic: sellAmount,
      quoteBuyAmountAtomic: buyAmount,
      quoteUsdcAmount: usdc,
      quoteStockAmount: stockUnits,
      comparisonSource: "0x firm quote sellAmount / buyAmount",
      routePoolDataUsed: false
    };
  }
  const priceDifferencePct = ((quotePriceUsd - navPriceUsd) / navPriceUsd) * 100;
  const absolutePriceDifferencePct = Math.abs(priceDifferencePct);
  const details = {
    navPriceUsd,
    quotePriceUsd,
    priceDifferencePct,
    absolutePriceDifferencePct,
    maxPriceDifferencePct: configured.value,
    limitSource: configured.source,
    referenceSource: typeof oracle.reference_source === "string" ? oracle.reference_source : "Coinbase issuer NAV",
    referenceUpdatedAt,
    timestampWarning,
    oracleStatusWarning,
    sessionFreshnessUnverified,
    feedWindowInconsistent,
    staleSinceLastSession,
    openMarketSecondsSinceUpdate: openMarketSeconds,
    sessionFreshnessLimitSeconds,
    stockDecimals: decimals,
    quoteSellAmountAtomic: sellAmount,
    quoteBuyAmountAtomic: buyAmount,
    quoteUsdcAmount: usdc,
    quoteStockAmount: stockUnits,
    comparisonSource: "0x firm quote sellAmount / buyAmount",
    routePoolDataUsed: false
  };
  // Avoid turning a mathematically exact 5.000% boundary into a rejection due
  // only to IEEE-754 rounding; the tolerance is negligible (1e-9 percentage points).
  const exceedsLimit = absolutePriceDifferencePct - configured.value > 1e-9;
  const warningReasons = [
    ...(oracleStatusWarning ? ["Issuer oracle status is " + String(oracle.status) + "."] : []),
    ...(timestampWarning ? ["NAV timestamp is missing, invalid or in the future."] : []),
    ...(sessionFreshnessUnverified ? ["NAV freshness against the last trading session could not be verified."] : []),
    ...(feedWindowInconsistent ? ["NAV feed publication window is reported open despite market-closed state."] : []),
    ...(staleSinceLastSession ? ["NAV is stale relative to the last trading session."] : []),
    ...(exceedsLimit ? ["The 0x quote differs from official NAV by more than the configured " + configured.value + "% limit."] : [])
  ];
  return {
    status: "WARNING",
    code: exceedsLimit ? "MARKET_CLOSED_PRICE_DIFFERENCE_EXCEEDED" :
      staleSinceLastSession ? "MARKET_CLOSED_NAV_STALE_SINCE_LAST_SESSION" :
      sessionFreshnessUnverified || feedWindowInconsistent ? "MARKET_CLOSED_NAV_SESSION_FRESHNESS_UNVERIFIED" :
      timestampWarning ? "MARKET_CLOSED_NAV_TIMESTAMP_UNAVAILABLE" :
      "MARKET_CLOSED_NAV_PRICE_CONFIRMATION_REQUIRED",
    reason: [...warningReasons, "Explicit user confirmation is required before proceeding."].join(" "),
    ...details
  };
}

/**
 * Open-market counterpart: the firm 0x quote's sellAmount / buyAmount price must
 * be within MAX_ALLOWED_PRICE_DIFF_PCT of a fresh issuer NAV. Without this, a
 * bad route passes because minBuyAmount is derived from the same quote. There is
 * no acknowledgement for this check and missing evidence fails it.
 */
export function evaluateOpenMarketBuyPrice({ inspection, quote, stockAddress, now = Date.now() } = {}) {
  const fail = detail => ({ status: "FAIL", detail });
  const warn = detail => ({ status: "WARNING", detail });
  const oracle = inspection?.evidence?.oracle || {};
  const navPriceUsd = Number(oracle.reference_price_usd);
  if (!Number.isFinite(navPriceUsd) || navPriceUsd <= 0) return warn("Issuer NAV check not completed: the official NAV price is missing or invalid. No price is inferred.");
  const updatedAt = typeof oracle.reference_updated_at === "string" ? Date.parse(oracle.reference_updated_at) : Number.NaN;
  if (!Number.isFinite(updatedAt) || updatedAt > now + 300000) return warn("Issuer NAV freshness check not completed: its timestamp is missing, invalid or in the future.");
  // Use the backend's schedule-aware verdict when it gives one; otherwise judge by age.
  const classification = oracle.freshness?.classification;
  const stale = classification !== undefined
    ? classification !== "CURRENT"
    : now - updatedAt > (DEFAULT_NAV_HEARTBEAT_SECONDS + DEFAULT_NAV_GRACE_SECONDS) * 1000;
  if (stale) return warn("Issuer NAV is stale; the price comparison is not current.");

  const registered = inspection?.evidence?.authenticity?.registered_asset;
  const decimals = registered?.decimals;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36 ||
      String(registered?.address || "").toLowerCase() !== String(stockAddress || "").toLowerCase()) {
    return warn("NAV price comparison not completed: verified token decimals are unavailable.");
  }
  const sellAmount = String(quote?.normalized?.sellAmount || "");
  const buyAmount = String(quote?.normalized?.buyAmount || "");
  if (!/^[1-9]\d*$/.test(sellAmount) || !/^[1-9]\d*$/.test(buyAmount)) return fail("The 0x quote amounts are missing or invalid.");

  const quotePriceUsd = (Number(sellAmount) / 10 ** BASE_USDC_DECIMALS) / (Number(buyAmount) / 10 ** decimals);
  const differencePct = ((quotePriceUsd - navPriceUsd) / navPriceUsd) * 100;
  const summary = "0x quote price $" + quotePriceUsd.toFixed(4) + " against NAV $" + navPriceUsd.toFixed(4) +
    " (" + differencePct.toFixed(3) + "%, limit " + MAX_ALLOWED_PRICE_DIFF_PCT + "%).";
  return Math.abs(differencePct) - MAX_ALLOWED_PRICE_DIFF_PCT <= 1e-9
    ? { status: "PASS", detail: summary, priceDifferencePct: differencePct }
    : { ...warn(summary + " Review and acknowledge this price gap before wallet review."), priceDifferencePct: differencePct };
}
