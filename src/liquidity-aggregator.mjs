/**
 * Base tokenized-stock liquidity aggregation with strict fallback ordering,
 * source labeling, and separation from stock identity / contract metadata.
 *
 * Fallback order:
 *   1. Aerodrome (including Slipstream)
 *   2. Uniswap v3 and v4
 *   3. Other supported Base DEXs
 *   4. DexScreener and CoinMarketCap (discovery and cross-checking)
 *   5. BStocks (final fallback only when tiers 1-4 yield no reliable data)
 *
 * Rules:
 *   - Never silently mix BStocks-reported liquidity with on-chain verified DEX liquidity.
 *   - Label every figure with its source and verification_status.
 *   - If no source provides a reliable figure, return UNKNOWN (amount: null), never 0.
 *   - Stock identity and contract metadata stay separate from liquidity sourcing.
 *   - Advisory/read-only; never weakens existing PayGuard security checks or trade gates.
 */
import { listBaseStocksMarket } from "./bstocks-market-directory.mjs";
import { primaryVenue, readOnChainLiquidity } from "./onchain-liquidity.mjs";

const ADDRESS_RE = /^0x[a-f0-9]{40}$/;
const DEXSCREENER_API = "https://api.dexscreener.com";
const COINMARKETCAP_API = "https://pro-api.coinmarketcap.com";

export const BASE_CHAIN_ID = 8453;

export const LIQUIDITY_FALLBACK_ORDER = Object.freeze([
  "aerodrome",
  "uniswap",
  "other_base_dexs",
  "aggregators",
  "bstocks"
]);

export const VERIFICATION_STATUS = Object.freeze({
  ON_CHAIN_VERIFIED: "ON_CHAIN_VERIFIED",
  CROSS_CHECKED_AGGREGATOR: "CROSS_CHECKED_AGGREGATOR",
  AGGREGATOR_REPORTED: "AGGREGATOR_REPORTED",
  BSTOCKS_FALLBACK_UNVERIFIED: "BSTOCKS_FALLBACK_UNVERIFIED",
  UNKNOWN: "UNKNOWN"
});

export const LIQUIDITY_COUNTER_TOKENS = new Set([
  "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", // USDC
  "0x4200000000000000000000000000000000000006", // WETH
  "0x0000000000000000000000000000000000000000"  // ETH
]);

const SUPPORTED_OTHER_BASE_DEX_RE = /(?:baseswap|sushiswap|pancakeswap|alienbase|curve|balancer|maverick|velodrome|camelot|swapbased|rocket-swap|ramses|dackieswap|synthswap)/i;

const lower = value => String(value ?? "").trim().toLowerCase();
const isPositiveFinite = value => typeof value === "number" && Number.isFinite(value) && value > 0;
const roundUsd = value => Math.round(value * 100) / 100;

/**
 * Classify a Base DEX identifier (and optional version labels) into the
 * canonical fallback tier order.
 *
 * Returns:
 *   { tier: 1, key: "aerodrome", label: "Aerodrome (Slipstream)" | "Aerodrome" }
 *   { tier: 2, key: "uniswap", label: "Uniswap v4" | "Uniswap v3" }
 *   { tier: 3, key: "other_base_dexs", label: string }
 *   or null when not a supported Base DEX.
 */
export function classifyLiquidityDexTier(dexId, labels = []) {
  const id = lower(dexId);
  const labelText = (Array.isArray(labels) ? labels : []).map(lower).join(" ");
  const combined = `${id} ${labelText}`;

  if (id.includes("aerodrome") || id.includes("slipstream")) {
    const isSlipstream = combined.includes("slipstream") || combined.includes("cl");
    return {
      tier: 1,
      key: "aerodrome",
      label: isSlipstream ? "Aerodrome Slipstream" : "Aerodrome"
    };
  }
  if (id.includes("uniswap")) {
    if (combined.includes("v4") || id.includes("v4")) {
      return { tier: 2, key: "uniswap", label: "Uniswap v4" };
    }
    if (combined.includes("v3") || id.includes("v3")) {
      return { tier: 2, key: "uniswap", label: "Uniswap v3" };
    }
    return null;
  }
  if (SUPPORTED_OTHER_BASE_DEX_RE.test(id)) {
    return { tier: 3, key: "other_base_dexs", label: String(dexId).trim() };
  }
  return null;
}

/**
 * Infer a verification status from a source label or backend liquidity payload.
 * BStocks is never labelled as on-chain verified, and unknown/missing stays UNKNOWN.
 */
export function inferVerificationStatus(liquidity) {
  if (!liquidity || typeof liquidity !== "object") return VERIFICATION_STATUS.UNKNOWN;

  const explicit = String(liquidity.verification_status || "").trim().toUpperCase();
  if (Object.values(VERIFICATION_STATUS).includes(explicit)) {
    // Guardrail: never allow BStocks to masquerade as ON_CHAIN_VERIFIED.
    const src = lower(liquidity.source || liquidity.market_source || liquidity.provider);
    if (src.includes("bstocks") || src.includes("basestocks")) {
      return VERIFICATION_STATUS.BSTOCKS_FALLBACK_UNVERIFIED;
    }
    return explicit;
  }

  const src = lower(liquidity.source || liquidity.market_source || liquidity.provider);
  const status = String(liquidity.status || "").trim().toUpperCase();
  const sourceStatus = String(liquidity.source_status || "").trim().toUpperCase();

  if (status === "UNKNOWN" || sourceStatus === "NO_POOLS_RETURNED" || sourceStatus === "SERVICE_ERROR") {
    return VERIFICATION_STATUS.UNKNOWN;
  }

  if (src.includes("bstocks") || src.includes("basestocks")) {
    const amount = readReliableAmount(liquidity);
    return amount !== null ? VERIFICATION_STATUS.BSTOCKS_FALLBACK_UNVERIFIED : VERIFICATION_STATUS.UNKNOWN;
  }

  if (liquidity.on_chain_verified === true && !src.includes("bstocks") && !src.includes("basestocks")) {
    const amount = readReliableAmount(liquidity);
    return amount !== null ? VERIFICATION_STATUS.ON_CHAIN_VERIFIED : VERIFICATION_STATUS.UNKNOWN;
  }

  if (src.includes("dexscreener") && src.includes("coinmarketcap")) {
    const amount = readReliableAmount(liquidity);
    return amount !== null ? VERIFICATION_STATUS.CROSS_CHECKED_AGGREGATOR : VERIFICATION_STATUS.UNKNOWN;
  }

  if (src.includes("dexscreener") || src.includes("coinmarketcap")) {
    const amount = readReliableAmount(liquidity);
    return amount !== null ? VERIFICATION_STATUS.AGGREGATOR_REPORTED : VERIFICATION_STATUS.UNKNOWN;
  }

  if (src.includes("aerodrome") || src.includes("slipstream") || src.includes("uniswap")) {
    const amount = readReliableAmount(liquidity);
    if (amount === null) return VERIFICATION_STATUS.UNKNOWN;
    // A DEX name in the label says where the pool is, not that we read it on-chain
    // (the Aerodrome figures come from the DexPaprika index). on_chain_verified is handled above.
    return VERIFICATION_STATUS.AGGREGATOR_REPORTED;
  }

  return VERIFICATION_STATUS.UNKNOWN;
}

function readReliableAmount(liquidity) {
  if (!liquidity || typeof liquidity !== "object") return null;
  const status = String(liquidity.status || "").trim().toUpperCase();
  const sourceStatus = String(liquidity.source_status || "").trim().toUpperCase();
  if (status === "UNKNOWN" || sourceStatus === "NO_POOLS_RETURNED" || sourceStatus === "SERVICE_ERROR") {
    return null;
  }

  const counted = Number.isInteger(liquidity.pool_count) ? liquidity.pool_count
    : Number.isInteger(liquidity.pools_with_liquidity) ? liquidity.pools_with_liquidity : null;

  // Backend responses explicitly reporting 0 countable pools must stay UNKNOWN, not 0.
  if (counted === 0 && (status === "UNVERIFIED" || sourceStatus === "POOL_RECORDS_WITHOUT_VALID_LIQUIDITY")) {
    return null;
  }

  if (isPositiveFinite(liquidity.eligible_total_liquidity_usd)) {
    return roundUsd(liquidity.eligible_total_liquidity_usd);
  }
  if (isPositiveFinite(liquidity.amount)) {
    return roundUsd(liquidity.amount);
  }
  if (isPositiveFinite(liquidity.reported_total_liquidity_usd)) {
    // Only return reported_total if there is no explicit eligible_total === 0 with 0 countable pools.
    if (liquidity.eligible_total_liquidity_usd === 0 && counted === 0) return null;
    return roundUsd(liquidity.reported_total_liquidity_usd);
  }
  return null;
}

function normalizePoolEntry(pool) {
  if (!pool || typeof pool !== "object") return null;
  const liquidityUsd = isPositiveFinite(pool.liquidity_usd) ? roundUsd(pool.liquidity_usd)
    : isPositiveFinite(pool.liquidityUsd) ? roundUsd(pool.liquidityUsd)
    : isPositiveFinite(pool?.liquidity?.usd) ? roundUsd(pool.liquidity.usd)
    : null;
  const address = typeof pool.pool_address === "string" ? pool.pool_address
    : typeof pool.pair_address === "string" ? pool.pair_address
    : typeof pool.pairAddress === "string" ? pool.pairAddress
    : typeof pool.address === "string" ? pool.address
    : null;
  return {
    pool_address: address,
    dex: pool.dex || pool.dex_id || pool.dexId || null,
    protocol_version: pool.protocol_version || pool.version || null,
    base_token: pool.base_token || pool.baseToken?.address || null,
    quote_token: pool.quote_token || pool.quoteToken?.address || null,
    liquidity_usd: liquidityUsd,
    reserves: pool.reserves ?? null,
    on_chain_verified: pool.on_chain_verified === true
  };
}

function normalizeTierResult(raw, { source, verificationStatus, tier, key }) {
  if (!raw || typeof raw !== "object") return null;
  const pools = Array.isArray(raw.pools) ? raw.pools.map(normalizePoolEntry).filter(Boolean) : [];
  const positivePools = pools.filter(p => isPositiveFinite(p.liquidity_usd));
  const poolSum = positivePools.length ? roundUsd(positivePools.reduce((sum, p) => sum + p.liquidity_usd, 0)) : null;
  const amount = isPositiveFinite(raw.amount) ? roundUsd(raw.amount)
    : isPositiveFinite(raw.liquidity_usd) ? roundUsd(raw.liquidity_usd)
    : isPositiveFinite(raw.total_usd) ? roundUsd(raw.total_usd)
    : isPositiveFinite(raw.reported_total_liquidity_usd) ? roundUsd(raw.reported_total_liquidity_usd)
    : poolSum;

  if (!isPositiveFinite(amount)) return null;

  return {
    tier,
    key,
    amount,
    currency: "USD",
    source: typeof raw.source === "string" && raw.source.trim() ? raw.source.trim() : source,
    verification_status: verificationStatus,
    on_chain_verified: verificationStatus === VERIFICATION_STATUS.ON_CHAIN_VERIFIED,
    provider_claim_only: verificationStatus !== VERIFICATION_STATUS.ON_CHAIN_VERIFIED,
    pool_count: Number.isInteger(raw.pool_count) ? raw.pool_count : positivePools.length || null,
    pools: positivePools.length ? positivePools : pools,
    excluded_pools: Array.isArray(raw.excluded_pools) ? raw.excluded_pools : [],
    checked_at: typeof raw.checked_at === "string" ? raw.checked_at : null
  };
}

/**
 * Default DexScreener pair discovery for a single Base token address.
 */
export async function fetchDexScreenerLiquidity(address, { fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  const normalized = lower(address);
  if (!ADDRESS_RE.test(normalized)) return null;
  const response = await fetchImpl(`${DEXSCREENER_API}/token-pairs/v1/base/${normalized}`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
    redirect: "error"
  });
  if (!response.ok) throw new Error(`DexScreener ${response.status}`);
  const body = await response.json();
  if (!Array.isArray(body)) throw new Error("DexScreener returned an invalid list.");

  const countedPools = [];
  for (const pair of body) {
    const base = lower(pair?.baseToken?.address);
    const quote = lower(pair?.quoteToken?.address);
    const other = base === normalized ? quote : quote === normalized ? base : null;
    const usd = Number(pair?.liquidity?.usd);
    if (pair?.chainId !== "base" || !LIQUIDITY_COUNTER_TOKENS.has(other) || !isPositiveFinite(usd)) continue;
    const tierInfo = classifyLiquidityDexTier(pair?.dexId, pair?.labels);
    countedPools.push({
      pool_address: pair?.pairAddress || null,
      dex: tierInfo?.label || pair?.dexId || "Unknown Base DEX",
      dex_tier: tierInfo?.tier ?? 4,
      dex_key: tierInfo?.key ?? "unknown",
      base_token: pair?.baseToken?.address || null,
      quote_token: pair?.quoteToken?.address || null,
      liquidity_usd: roundUsd(usd),
      reserves: pair?.liquidity ? {
        base: pair.liquidity.base ?? null,
        quote: pair.liquidity.quote ?? null,
        usd: roundUsd(usd)
      } : null,
      on_chain_verified: false
    });
  }

  if (!countedPools.length) return null;
  const totalUsd = roundUsd(countedPools.reduce((sum, p) => sum + p.liquidity_usd, 0));
  return {
    source: "DexScreener Base pools",
    liquidity_usd: totalUsd,
    pool_count: countedPools.length,
    pools: countedPools,
    checked_at: new Date().toISOString()
  };
}

/**
 * Optional CoinMarketCap discovery/cross-check for Base tokenized-stock liquidity.
 * Runs only when an API key is provided; otherwise skipped cleanly.
 */
export async function fetchCoinMarketCapLiquidity(address, {
  fetchImpl = fetch,
  timeoutMs = 8000,
  apiKey = process.env.COINMARKETCAP_API_KEY
} = {}) {
  if (!apiKey || typeof apiKey !== "string" || !apiKey.trim()) return null;
  const normalized = lower(address);
  if (!ADDRESS_RE.test(normalized)) return null;
  const url = `${COINMARKETCAP_API}/v2/cryptocurrency/info?address=${encodeURIComponent(normalized)}`;
  const response = await fetchImpl(url, {
    headers: { accept: "application/json", "X-CMC_PRO_API_KEY": apiKey.trim() },
    signal: AbortSignal.timeout(timeoutMs),
    redirect: "error"
  });
  if (!response.ok) throw new Error(`CoinMarketCap ${response.status}`);
  const body = await response.json();
  const entry = body?.data && typeof body.data === "object" ? Object.values(body.data)[0] : null;
  const liquidityUsd = Number(entry?.liquidity_usd ?? entry?.quote?.USD?.liquidity ?? entry?.self_reported_liquidity);
  if (!isPositiveFinite(liquidityUsd)) return null;
  return {
    source: "CoinMarketCap Base market discovery",
    liquidity_usd: roundUsd(liquidityUsd),
    pool_count: Array.isArray(entry?.market_pairs) ? entry.market_pairs.length : null,
    pools: [],
    checked_at: new Date().toISOString()
  };
}

function summarizeUnknown(address, sourcesChecked, checkedAt) {
  return {
    token_address: address,
    chain_id: BASE_CHAIN_ID,
    status: "UNKNOWN",
    amount: null,
    currency: "USD",
    source: "UNKNOWN",
    source_tier: null,
    verification_status: VERIFICATION_STATUS.UNKNOWN,
    on_chain_verified: false,
    provider_claim_only: null,
    reported_total_liquidity_usd: null,
    eligible_total_liquidity_usd: null,
    pool_count: null,
    pools: [],
    excluded_pools: [],
    sources_checked: sourcesChecked,
    fallback_order: [...LIQUIDITY_FALLBACK_ORDER],
    cross_check: null,
    checked_at: checkedAt,
    evidence: ["NO_RELIABLE_LIQUIDITY_SOURCE"],
    advisory_only: true
  };
}

/**
 * Aggregate Base tokenized-stock liquidity strictly in the required fallback order:
 *   1. Aerodrome (including Slipstream)
 *   2. Uniswap v3 and v4
 *   3. Other supported Base DEXs
 *   4. DexScreener and CoinMarketCap (discovery & cross-checking)
 *   5. BStocks (final fallback only)
 *
 * BStocks-reported liquidity is NEVER mixed with on-chain verified DEX liquidity.
 * If no source yields a reliable positive figure, returns status: "UNKNOWN" and amount: null.
 */
export async function aggregateBaseStockLiquidity(address, {
  aerodromeReader = null,
  uniswapReader = null,
  otherBaseDexReader = null,
  dexScreenerReader = null,
  coinMarketCapReader = null,
  bstocksReader = null,
  fetchImpl = fetch,
  coinmarketcapApiKey = process.env.COINMARKETCAP_API_KEY,
  now = () => new Date()
} = {}) {
  const normalized = lower(address);
  const checkedAt = now().toISOString();
  const sourcesChecked = {
    aerodrome: "UNAVAILABLE",
    uniswap: "UNAVAILABLE",
    other_base_dexs: "UNAVAILABLE",
    dexscreener: "UNAVAILABLE",
    coinmarketcap: "UNAVAILABLE",
    bstocks: "UNAVAILABLE"
  };

  if (!ADDRESS_RE.test(normalized)) {
    return summarizeUnknown(address, sourcesChecked, checkedAt);
  }

  const runSafe = async (key, fn) => {
    if (typeof fn !== "function") {
      sourcesChecked[key] = "UNCONFIGURED";
      return null;
    }
    try {
      const value = await fn(normalized);
      sourcesChecked[key] = value ? "OK" : "NO_DATA";
      return value;
    } catch {
      sourcesChecked[key] = "ERROR";
      return null;
    }
  };

  // Tiers 1, 2, 3: On-chain DEX sources evaluated in strict priority order.
  const onChainReaders = [
    { key: "aerodrome", tier: 1, source: "Aerodrome (including Slipstream) Base on-chain", reader: aerodromeReader },
    { key: "uniswap", tier: 2, source: "Uniswap v3/v4 Base on-chain", reader: uniswapReader },
    { key: "other_base_dexs", tier: 3, source: "Other supported Base DEXs on-chain", reader: otherBaseDexReader }
  ];

  const onChainResults = [];
  for (const spec of onChainReaders) {
    const raw = await runSafe(spec.key, spec.reader);
    const normalizedResult = normalizeTierResult(raw, {
      source: spec.source,
      verificationStatus: VERIFICATION_STATUS.ON_CHAIN_VERIFIED,
      tier: spec.tier,
      key: spec.key
    });
    if (normalizedResult) {
      onChainResults.push(normalizedResult);
    } else if (sourcesChecked[spec.key] === "OK") {
      sourcesChecked[spec.key] = "NO_RELIABLE_DATA";
    }
  }

  // Tier 4: DexScreener and CoinMarketCap discovery / cross-checking.
  const dsReader = dexScreenerReader ?? (addr => fetchDexScreenerLiquidity(addr, { fetchImpl }));
  const cmcReader = coinMarketCapReader ?? (coinmarketcapApiKey
    ? addr => fetchCoinMarketCapLiquidity(addr, { fetchImpl, apiKey: coinmarketcapApiKey })
    : null);

  const [dsRaw, cmcRaw] = await Promise.all([
    runSafe("dexscreener", dsReader),
    runSafe("coinmarketcap", cmcReader)
  ]);

  const dsResult = normalizeTierResult(dsRaw, {
    source: "DexScreener Base pools",
    verificationStatus: VERIFICATION_STATUS.AGGREGATOR_REPORTED,
    tier: 4,
    key: "dexscreener"
  });
  const cmcResult = normalizeTierResult(cmcRaw, {
    source: "CoinMarketCap Base market discovery",
    verificationStatus: VERIFICATION_STATUS.AGGREGATOR_REPORTED,
    tier: 4,
    key: "coinmarketcap"
  });

  if (dsRaw && !dsResult) sourcesChecked.dexscreener = "NO_RELIABLE_DATA";
  if (cmcRaw && !cmcResult) sourcesChecked.coinmarketcap = "NO_RELIABLE_DATA";

  const crossCheck = (dsResult || cmcResult) ? {
    dexscreener_usd: dsResult?.amount ?? null,
    coinmarketcap_usd: cmcResult?.amount ?? null,
    sources_agree: (dsResult && cmcResult)
      ? Math.abs(dsResult.amount - cmcResult.amount) / Math.max(dsResult.amount, cmcResult.amount) <= 0.2
      : null
  } : null;

  // If any on-chain DEX tier produced verified liquidity, select strictly by
  // priority order (1 -> 2 -> 3). Never mix BStocks into this figure.
  if (onChainResults.length > 0) {
    const primary = onChainResults[0];
    return {
      token_address: address,
      chain_id: BASE_CHAIN_ID,
      status: "VERIFIED",
      amount: primary.amount,
      currency: "USD",
      source: primary.source,
      source_tier: primary.tier,
      verification_status: VERIFICATION_STATUS.ON_CHAIN_VERIFIED,
      on_chain_verified: true,
      provider_claim_only: false,
      reported_total_liquidity_usd: primary.amount,
      eligible_total_liquidity_usd: primary.amount,
      pool_count: primary.pool_count,
      pools: primary.pools,
      excluded_pools: primary.excluded_pools,
      cross_check: crossCheck,
      source_breakdown: onChainResults.map(r => ({
        tier: r.tier,
        source: r.source,
        amount: r.amount,
        currency: "USD",
        verification_status: r.verification_status,
        pool_count: r.pool_count
      })),
      sources_checked: sourcesChecked,
      fallback_order: [...LIQUIDITY_FALLBACK_ORDER],
      checked_at: primary.checked_at || checkedAt,
      evidence: [`ON_CHAIN_${primary.key.toUpperCase()}_LIQUIDITY_VERIFIED`],
      advisory_only: true
    };
  }

  // Otherwise use Tier 4 (DexScreener / CoinMarketCap) if reliable data exists.
  if (dsResult || cmcResult) {
    const primary = dsResult || cmcResult;
    const bothAvailable = Boolean(dsResult && cmcResult);
    const verificationStatus = bothAvailable && crossCheck?.sources_agree
      ? VERIFICATION_STATUS.CROSS_CHECKED_AGGREGATOR
      : VERIFICATION_STATUS.AGGREGATOR_REPORTED;
    const label = bothAvailable && crossCheck?.sources_agree
      ? `${dsResult.source} + ${cmcResult.source}`
      : primary.source;
    return {
      token_address: address,
      chain_id: BASE_CHAIN_ID,
      status: "LIQUIDITY_REPORTED",
      amount: primary.amount,
      currency: "USD",
      source: label,
      source_tier: 4,
      verification_status: verificationStatus,
      on_chain_verified: false,
      provider_claim_only: true,
      reported_total_liquidity_usd: primary.amount,
      eligible_total_liquidity_usd: null,
      pool_count: primary.pool_count,
      pools: primary.pools,
      excluded_pools: primary.excluded_pools,
      cross_check: crossCheck,
      source_breakdown: [dsResult, cmcResult].filter(Boolean).map(r => ({
        tier: r.tier,
        source: r.source,
        amount: r.amount,
        currency: "USD",
        verification_status: r.verification_status,
        pool_count: r.pool_count
      })),
      sources_checked: sourcesChecked,
      fallback_order: [...LIQUIDITY_FALLBACK_ORDER],
      checked_at: primary.checked_at || checkedAt,
      evidence: [bothAvailable ? "AGGREGATOR_DISCOVERY_CROSS_CHECKED" : "AGGREGATOR_DISCOVERY_REPORTED"],
      advisory_only: true
    };
  }

  // Tier 5: BStocks strictly as the final fallback when tiers 1-4 fail or have no reliable data.
  const bsFn = bstocksReader ?? (async addr => {
    const directory = await listBaseStocksMarket({ fetchImpl });
    const match = directory?.stocks?.find(s => lower(s?.address) === addr);
    if (!match || !isPositiveFinite(match.liquidityUsd)) return null;
    return {
      source: "BStocks public market API (final fallback)",
      liquidity_usd: match.liquidityUsd,
      pool_count: Array.isArray(match.pools) ? match.pools.length : null,
      pools: [],
      checked_at: directory.checked_at || null
    };
  });

  const bsRaw = await runSafe("bstocks", bsFn);
  const bsResult = normalizeTierResult(bsRaw, {
    source: "BStocks public market API (final fallback)",
    verificationStatus: VERIFICATION_STATUS.BSTOCKS_FALLBACK_UNVERIFIED,
    tier: 5,
    key: "bstocks"
  });
  if (bsRaw && !bsResult) sourcesChecked.bstocks = "NO_RELIABLE_DATA";

  if (bsResult) {
    return {
      token_address: address,
      chain_id: BASE_CHAIN_ID,
      status: "LIQUIDITY_REPORTED",
      amount: bsResult.amount,
      currency: "USD",
      source: bsResult.source,
      source_tier: 5,
      verification_status: VERIFICATION_STATUS.BSTOCKS_FALLBACK_UNVERIFIED,
      on_chain_verified: false,
      provider_claim_only: true,
      reported_total_liquidity_usd: bsResult.amount,
      eligible_total_liquidity_usd: null,
      pool_count: bsResult.pool_count,
      pools: bsResult.pools,
      excluded_pools: [],
      cross_check: null,
      source_breakdown: [{
        tier: 5,
        source: bsResult.source,
        amount: bsResult.amount,
        currency: "USD",
        verification_status: VERIFICATION_STATUS.BSTOCKS_FALLBACK_UNVERIFIED,
        pool_count: bsResult.pool_count
      }],
      sources_checked: sourcesChecked,
      fallback_order: [...LIQUIDITY_FALLBACK_ORDER],
      checked_at: bsResult.checked_at || checkedAt,
      evidence: ["BSTOCKS_FINAL_FALLBACK_UNVERIFIED"],
      advisory_only: true
    };
  }

  // No source returned a reliable liquidity figure: UNKNOWN, never 0.
  return summarizeUnknown(address, sourcesChecked, checkedAt);
}

/**
 * Format a liquidity observation for MCP responses.
 *
 * Normal MCP requests (includePoolBreakdown !== true) return ONLY:
 *   - amount (number | null)
 *   - currency ("USD")
 *   - source (string)
 *   - verification_status (string)
 *
 * Full pool addresses, reserves, exclusions, and breakdowns are returned ONLY
 * when includePoolBreakdown === true.
 */
export function formatMcpLiquidityResponse(liquidity, { includePoolBreakdown = false } = {}) {
  const verificationStatus = inferVerificationStatus(liquidity);
  const reliableAmount = verificationStatus === VERIFICATION_STATUS.UNKNOWN
    ? null
    : readReliableAmount(liquidity);
  const finalStatus = reliableAmount === null ? VERIFICATION_STATUS.UNKNOWN : verificationStatus;
  const eligibleDepth = typeof liquidity?.eligible_total_liquidity_usd === "number" &&
    Number.isFinite(liquidity.eligible_total_liquidity_usd) && liquidity.eligible_total_liquidity_usd >= 0
    ? liquidity.eligible_total_liquidity_usd : null;
  const riskCategory = finalStatus === VERIFICATION_STATUS.ON_CHAIN_VERIFIED && eligibleDepth !== null
    ? eligibleDepth >= 200000 ? "LOW_RISK"
      : eligibleDepth >= 100000 ? "MEDIUM_RISK"
      : eligibleDepth >= 10000 ? "HIGH_RISK" : "VERY_HIGH_RISK"
    : "UNVERIFIED";
  const rawSource = typeof liquidity?.source === "string" && liquidity.source.trim()
    ? liquidity.source.trim()
    : typeof liquidity?.market_source === "string" && liquidity.market_source.trim()
      ? liquidity.market_source.trim()
      : "UNKNOWN";
  const finalSource = finalStatus === VERIFICATION_STATUS.UNKNOWN ? "UNKNOWN" : rawSource;

  if (!includePoolBreakdown) {
    return {
      amount: reliableAmount,
      currency: "USD",
      source: finalSource,
      verification_status: finalStatus,
      risk_category: riskCategory
    };
  }

  return {
    ...liquidity,
    amount: reliableAmount,
    currency: "USD",
    source: finalSource,
    verification_status: finalStatus,
    risk_category: riskCategory,
    ...(finalStatus === VERIFICATION_STATUS.UNKNOWN ? { status: "UNKNOWN" } : {})
  };
}

/**
 * The full order for one stock: Aerodrome, then Uniswap v3, read on-chain (the first that
 * covers most of the indexed depth), then the backend's figure, then DexScreener and BStocks.
 */
export async function resolveStockLiquidity(address, backendBody, {
  fetchImpl = fetch,
  chainReader = readOnChainLiquidity,
  bstocksReader = null
} = {}) {
  const token = lower(address);
  const backendLiquidity = backendBody?.liquidity && typeof backendBody.liquidity === "object"
    ? backendBody.liquidity
    : backendBody?.data?.liquidity && typeof backendBody.data.liquidity === "object"
      ? backendBody.data.liquidity
      : backendBody || {};
  let indexed = null;
  try { indexed = await fetchDexScreenerLiquidity(token, { fetchImpl }); } catch { /* retain other providers */ }
  const backendPools = Array.isArray(backendLiquidity.pool_evidence)
    ? backendLiquidity.pool_evidence.map(pool => pool?.pair_address || pool?.pool_address)
    : [];
  const dexPools = Array.isArray(indexed?.pools) ? indexed.pools.map(pool => pool.pool_address) : [];
  const pools = [...new Set([...backendPools, ...dexPools].map(lower).filter(pool => ADDRESS_RE.test(pool)))];
  let venue = null;
  if (pools.length) {
    try {
      const chain = await chainReader([{
        address: token,
        pools,
        referencePriceUsd: Number(backendLiquidity.reference_price_usd ?? backendBody?.reference_price_usd)
      }], { fetchImpl });
      const eligible = Number(backendLiquidity.eligible_total_liquidity_usd);
      const reported = Number(backendLiquidity.reported_total_liquidity_usd);
      const indexedUsd = eligible > 0 ? eligible : reported > 0 ? reported : Number(indexed?.liquidity_usd);
      venue = primaryVenue(chain.get(token), indexedUsd);
    } catch { /* fall through to the indexed/provider figures */ }
  }
  if (venue) {
    const verified = {
      ...backendLiquidity,
      amount: venue.liquidity_usd,
      currency: "USD",
      status: venue.liquidity_usd >= 200000 ? "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS" : "LIQUIDITY_LOW_TIER",
      eligible_total_liquidity_usd: venue.liquidity_usd,
      reported_total_liquidity_usd: venue.liquidity_usd,
      pool_count: venue.pool_count,
      pools: venue.pools,
      pool_evidence: venue.pools.map(pool => ({
        pair_address: pool.pool_address, dex_id: pool.dex, liquidity_usd: pool.liquidity_usd,
        quote_address: pool.quote_token, on_chain_verified: true
      })),
      source: venue.source,
      verification_status: VERIFICATION_STATUS.ON_CHAIN_VERIFIED,
      on_chain_verified: true,
      provider_claim_only: false,
      checked_at: venue.checked_at,
      onchain_verification: {
        status: "VERIFIED", source: venue.source, liquidity_usd: venue.liquidity_usd,
        pool_count: venue.pool_count, checked_at: venue.checked_at
      },
      failure_code: null,
      failure_codes: []
    };
    return backendBody?.liquidity
      ? { ...backendBody, liquidity: verified }
      : backendBody?.data?.liquidity
        ? { ...backendBody, data: { ...backendBody.data, liquidity: verified } }
        : verified;
  }

  const formattedBackend = formatMcpLiquidityResponse(backendLiquidity);
  if (formattedBackend.verification_status !== VERIFICATION_STATUS.UNKNOWN) {
    const positive = formattedBackend.amount !== null && formattedBackend.amount > 0;
    const provider = typeof backendLiquidity.source === "string" && /(aerodrome|dexscreener|uniswap|dexpaprika|coinmarketcap)/i.test(backendLiquidity.source);
    if (positive && provider) {
      const normalized = {
        ...backendLiquidity,
        // A reported total is never promoted to eligible depth.
        eligible_total_liquidity_usd: Number(backendLiquidity.eligible_total_liquidity_usd) > 0
          ? backendLiquidity.eligible_total_liquidity_usd : null,
        verification_status: VERIFICATION_STATUS.AGGREGATOR_REPORTED,
        provider_claim_only: true,
        onchain_verification: { status: "UNVERIFIED", reason: "NO_VERIFIED_VENUE_COVERS_MOST_INDEXED_DEPTH" }
      };
      return backendBody?.liquidity
        ? { ...backendBody, liquidity: normalized }
        : backendBody?.data?.liquidity
          ? { ...backendBody, data: { ...backendBody.data, liquidity: normalized } }
          : normalized;
    }
    return backendBody;
  }

  const resolved = await aggregateBaseStockLiquidity(token, {
    fetchImpl,
    bstocksReader,
    aerodromeReader: venue?.dex === "aerodrome" ? async () => venue : null,
    uniswapReader: venue?.dex === "uniswap" ? async () => venue : null,
    dexScreenerReader: async () => indexed
  });
  return resolved.amount === null && backendBody ? backendBody : resolved;
}
