export const MARKET_CLOSED_FALLBACK_MAX_USDC = 100;
export const MARKET_CLOSED_FALLBACK_MAX_SLIPPAGE_BPS = 50;
export const DEEP_POOL_MIN_LIQUIDITY_USD = 50_000;
export const MARKET_CLOSED_FALLBACK_MAX_DEVIATION_PCT = 5;

const finite = value => typeof value === "number" && Number.isFinite(value) ? value : null;
const positive = value => finite(value) > 0 ? finite(value) : null;

export function isHeldMarketClosedReference(inspection) {
  const oracle = inspection?.evidence?.oracle;
  const classification = oracle?.freshness?.classification;
  return classification === "HELD_MARKET_CLOSED" ||
    oracle?.evidence?.includes?.("COINBASE_NAV_HELD_MARKET_CLOSED") ||
    oracle?.freshness?.blocking_reason === "COINBASE_NAV_HELD_MARKET_CLOSED";
}

function readPoolValue(pool, names) {
  for (const name of names) {
    const value = positive(pool?.[name]);
    if (value !== null) return value;
  }
  return null;
}

function readRoutePools(quote) {
  const route = quote?.normalized?.route ||
    quote?.normalized?.rawRoute ||
    quote?.rawResponse?.route ||
    quote?.route ||
    {};
  return Array.isArray(route?.fills) ? route.fills : [];
}

function poolKey(pool) {
  return String(pool?.source || pool?.dex || pool?.dex_id || pool?.pool || pool?.address || pool?.pairAddress || "").trim().toLowerCase();
}

function extractDeepRoutePools(inspection, quote) {
  const liquidity = inspection?.evidence?.liquidity || {};
  const evidencePools = [
    ...(Array.isArray(liquidity.pools) ? liquidity.pools : []),
    ...(Array.isArray(liquidity.pool_evidence) ? liquidity.pool_evidence : []),
    ...(Array.isArray(liquidity.deep_pools) ? liquidity.deep_pools : [])
  ];
  const evidenceByKey = new Map();
  for (const pool of evidencePools) {
    const key = poolKey(pool);
    if (key) evidenceByKey.set(key, pool);
  }

  const pools = [];
  for (const fill of readRoutePools(quote)) {
    if (!fill || typeof fill !== "object") continue;
    const key = poolKey(fill);
    const evidence = evidenceByKey.get(key) || evidenceByKey.get(poolKey(fill.pool)) || null;
    const combined = { ...evidence, ...fill };
    if (combined.verified === false || combined.provider_claim_only === true ||
        /unverified|missing|thin|fake/i.test(String(combined.status || combined.reason || ""))) continue;
    const liquidityUsd = readPoolValue(combined, [
      "liquidityUsd", "liquidity_usd", "tvlUsd", "tvl_usd", "totalLiquidityUsd",
      "reported_liquidity_usd", "deepLiquidityUsd", "deep_liquidity_usd"
    ]);
    const priceUsd = readPoolValue(combined, [
      "priceUsd", "price_usd", "poolPriceUsd", "pool_price_usd",
      "dexPriceUsd", "dex_price_usd"
    ]);
    if (liquidityUsd !== null && liquidityUsd > DEEP_POOL_MIN_LIQUIDITY_USD && priceUsd !== null) {
      pools.push({ key: key || poolKey(combined), liquidityUsd, priceUsd });
    }
  }

  return pools;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function deviationPct(a, b) {
  return positive(b) === null ? null : Math.abs(a - b) / b * 100;
}

export function evaluateMarketClosedFallback({ inspection, quote, sellAmount, slippageBps, fallbackAcknowledged = false } = {}) {
  const oracle = inspection?.evidence?.oracle;
  const referencePrice = positive(oracle?.reference_price_usd);
  const mainPoolPrice = positive(oracle?.dex_price_usd);
  const oneLineUnavailable = "Fallback unavailable: live pool or provider data is unavailable; retry.";
  const providerUnavailable =
    oracle?.provider_error_type ||
    oracle?.source_status === "UNAVAILABLE" ||
    oracle?.status === "UNAVAILABLE" ||
    quote?.dataStatus === "UNAVAILABLE" ||
    quote?.reasonCodes?.includes?.("PROVIDER_REJECTED_REQUEST");

  if (providerUnavailable) {
    return {
      status: "UNAVAILABLE",
      retryable: true,
      fallbackApplicable: true,
      reason: oneLineUnavailable
    };
  }

  if (!referencePrice || !mainPoolPrice) {
    return {
      status: "BLOCKED",
      retryable: false,
      fallbackApplicable: true,
      reason: "Fallback failed: held reference or main-pool price is unavailable."
    };
  }

  const deepPools = extractDeepRoutePools(inspection, quote);
  if (deepPools.length < 2) {
    return {
      status: "BLOCKED",
      retryable: false,
      fallbackApplicable: true,
      reason: "Fallback failed: fewer than two real deep pools in the actual swap route."
    };
  }

  const plausible = deepPools.filter(pool =>
    deviationPct(pool.priceUsd, referencePrice) !== null &&
    deviationPct(pool.priceUsd, referencePrice) <= MARKET_CLOSED_FALLBACK_MAX_DEVIATION_PCT
  );
  if (plausible.length < 2) {
    return {
      status: "BLOCKED",
      retryable: false,
      fallbackApplicable: true,
      reason: "Fallback failed: deep route pools are thin or implausibly priced."
    };
  }

  const deepMedian = median(plausible.map(pool => pool.priceUsd));
  const mainVsReference = deviationPct(mainPoolPrice, referencePrice);
  const mainVsDeep = deviationPct(mainPoolPrice, deepMedian);
  const deepVsReference = deviationPct(deepMedian, referencePrice);
  if (mainVsReference === null || mainVsReference > MARKET_CLOSED_FALLBACK_MAX_DEVIATION_PCT ||
      mainVsDeep === null || mainVsDeep > MARKET_CLOSED_FALLBACK_MAX_DEVIATION_PCT ||
      deepVsReference === null || deepVsReference > MARKET_CLOSED_FALLBACK_MAX_DEVIATION_PCT) {
    return {
      status: "BLOCKED",
      retryable: false,
      fallbackApplicable: true,
      reason: "Fallback failed: the main pool is manipulated or disagrees with deep route pools and the held reference."
    };
  }

  let orderUsd = null;
  if (typeof sellAmount === "string" && /^\d+$/.test(sellAmount)) {
    const units = BigInt(sellAmount);
    orderUsd = units >= 1_000_000n ? Number(units) / 1_000_000 : Number(units);
  } else if (finite(sellAmount) !== null) {
    orderUsd = Number.isInteger(sellAmount) && sellAmount >= 1_000_000
      ? sellAmount / 1_000_000
      : sellAmount;
  }
  if (!fallbackAcknowledged) {
    return {
      status: "CONFIRMATION_REQUIRED",
      retryable: false,
      fallbackApplicable: true,
      reason: "Fallback passed: explicit user confirmation is required in market-closed mode."
    };
  }
  if (orderUsd !== null && orderUsd > MARKET_CLOSED_FALLBACK_MAX_USDC) {
    return {
      status: "BLOCKED",
      retryable: false,
      fallbackApplicable: true,
      reason: "Fallback blocked: order exceeds the 100 USDC market-closed cap."
    };
  }
  if (Number.isInteger(slippageBps) && slippageBps > MARKET_CLOSED_FALLBACK_MAX_SLIPPAGE_BPS) {
    return {
      status: "BLOCKED",
      retryable: false,
      fallbackApplicable: true,
      reason: "Fallback blocked: slippage exceeds the 50 bps market-closed cap."
    };
  }

  return {
    status: "WARNING",
    retryable: false,
    fallbackApplicable: true,
    reason: "Fallback passed: held NAV agrees with deep pools in the actual route; explicit confirmation and capped limits apply.",
    mainPoolPrice,
    referencePrice,
    deepPoolMedianPrice: deepMedian,
    deepPoolCount: plausible.length,
    maxOrderUsd: MARKET_CLOSED_FALLBACK_MAX_USDC,
    maxSlippageBps: MARKET_CLOSED_FALLBACK_MAX_SLIPPAGE_BPS
  };
}
