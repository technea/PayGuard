/**
 * Stock pool liquidity for the Market list, read from DexScreener for every listed stock.
 * Display data only: the buy and sell gates keep reading their own liquidity evidence.
 */
import { classifyLiquidityDexTier, VERIFICATION_STATUS } from "./liquidity-aggregator.mjs";
import { primaryVenue, readOnChainLiquidity } from "./onchain-liquidity.mjs";

const API = "https://api.dexscreener.com";
const SOURCE = "DexScreener Base pools";
const ADDRESS_RE = /^0x[a-f0-9]{40}$/;
// Pools against anything else (meme tokens quoted in a stock) are not counted.
const COUNTER_TOKENS = new Set([
  "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", // USDC
  "0x4200000000000000000000000000000000000006", // WETH
  "0x0000000000000000000000000000000000000000" // ETH
]);
const PAIR_CAP = 30;
const BATCH = PAIR_CAP - 1;
const TTL_MS = 300_000;
const cache = new Map(); // address -> { at, value }

const lower = value => String(value || "").toLowerCase();

// A current StockShield response carries the shared DexScreener + Aerodrome
// assessment here. Do not replace it with the older display-only DexScreener
// estimate, even when Aerodrome itself was unavailable for this observation.
function hasBackendMultiSourceLiquidity(stock) {
  const liquidity = stock?.market?.liquidity;
  const sources = liquidity?.sources_checked;
  return Boolean(
    liquidity &&
    sources &&
    typeof sources === "object" &&
    typeof sources.dexscreener === "string" &&
    typeof sources.aerodrome === "string"
  );
}

function summarize(pairs, address) {
  let total = 0, top = 0, count = 0;
  let bestTier = null;
  let tierLabel = null;
  const poolAddresses = [];
  let referencePriceUsd = null, referenceDepth = 0;
  for (const pair of pairs) {
    const base = lower(pair?.baseToken?.address);
    const quote = lower(pair?.quoteToken?.address);
    const other = base === address ? quote : quote === address ? base : null;
    const usd = Number(pair?.liquidity?.usd);
    if (pair?.chainId !== "base" || !COUNTER_TOKENS.has(other) || !(usd > 0)) continue;
    total += usd;
    top = Math.max(top, usd);
    count += 1;
    poolAddresses.push(pair?.pairAddress);
    if (base === address && Number(pair?.priceUsd) > 0 && usd > referenceDepth) {
      referencePriceUsd = Number(pair.priceUsd);
      referenceDepth = usd;
    }
    const tierInfo = classifyLiquidityDexTier(pair?.dexId, pair?.labels);
    if (tierInfo && (bestTier === null || tierInfo.tier < bestTier)) {
      bestTier = tierInfo.tier;
      tierLabel = tierInfo.label;
    }
  }
  if (!count) return null;
  return {
    totalUsd: Math.round(total * 100) / 100,
    topUsd: top,
    pools: count,
    poolAddresses,
    referencePriceUsd,
    ...(bestTier !== null ? { primaryDexTier: bestTier, primaryDexLabel: tierLabel } : {})
  };
}

async function getPairs(path, fetchImpl, signal) {
  const response = await fetchImpl(API + path, { headers: { accept: "application/json" }, signal, redirect: "error" });
  if (!response.ok) throw new Error("DexScreener " + response.status);
  const body = await response.json();
  if (!Array.isArray(body)) throw new Error("DexScreener returned an invalid list.");
  return body;
}

async function inParallel(items, limit, task) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await task(items[next++]);
  }));
}

/** Map of lowercase address -> pool summary, or null when no counted pool exists. Failed reads are absent. */
export async function readDexLiquidity(addresses, { fetchImpl = fetch, now = () => Date.now(), timeoutMs = 8000, store = cache } = {}) {
  const wanted = [...new Set(addresses.map(lower).filter(address => ADDRESS_RE.test(address)))];
  const stale = wanted.filter(address => !(now() - store.get(address)?.at < TTL_MS));
  const signal = AbortSignal.timeout(timeoutMs);
  const listed = [];

  // Batched pass: which stocks have any pool at all. A full response may be cut off, so it is split.
  const probe = async batch => {
    try {
      const pairs = await getPairs("/tokens/v1/base/" + batch.join(","), fetchImpl, signal);
      if (pairs.length >= PAIR_CAP && batch.length > 1) {
        const half = Math.ceil(batch.length / 2);
        await probe(batch.slice(0, half));
        await probe(batch.slice(half));
        return;
      }
      for (const address of batch) {
        const seen = pairs.some(pair => lower(pair?.baseToken?.address) === address || lower(pair?.quoteToken?.address) === address);
        if (seen) listed.push(address);
        else store.set(address, { at: now(), value: null });
      }
    } catch {
      // Unread stocks keep whatever the list already said.
    }
  };
  const batches = [];
  for (let i = 0; i < stale.length; i += BATCH) batches.push(stale.slice(i, i + BATCH));
  await inParallel(batches, 3, probe);

  // Per-stock pass: add up every counted pool.
  await inParallel(listed, 8, async address => {
    try {
      const pairs = await getPairs("/token-pairs/v1/base/" + address, fetchImpl, signal);
      store.set(address, { at: now(), value: summarize(pairs, address) });
    } catch {
      // Not cached, so it is read again next time.
    }
  });

  return new Map(wanted.filter(address => store.has(address)).map(address => [address, store.get(address).value]));
}

/** Returns a copy of the discovery payload with pool liquidity filled in. Never mixes BStocks with DEX liquidity. */
export async function withDexLiquidity(payload, options = {}) {
  if (!Array.isArray(payload?.stocks)) return payload;
  const fallbackStocks = payload.stocks.filter(stock => !hasBackendMultiSourceLiquidity(stock));
  if (fallbackStocks.length === 0) return payload;

  let found;
  try {
    found = await readDexLiquidity(fallbackStocks.map(stock => stock?.contract_address), options);
  } catch {
    return payload;
  }
  const observedAt = new Date(options.now ? options.now() : Date.now()).toISOString();
  // Injected fetches (tests) stay offline unless they also inject the chain reader.
  const chainReader = options.onChainReader ?? (options.fetchImpl ? null : readOnChainLiquidity);
  let chain = new Map();
  try {
    if (chainReader) chain = await chainReader([...found].filter(([, value]) => value)
      .map(([address, value]) => ({ address, pools: value.poolAddresses, referencePriceUsd: value.referencePriceUsd })));
  } catch {
    // Without the chain read the indexed figures stay, labelled as such.
  }
  const stocks = payload.stocks.map(stock => {
    if (hasBackendMultiSourceLiquidity(stock)) return stock;
    const value = found.get(lower(stock?.contract_address));
    if (!value) return stock;
    const market = stock.market || {};
    const existingLiquidity = market.liquidity || {};
    // Replace BStocks fallback liquidity cleanly instead of merging fields from it.
    const existingIsBStocks = lower(existingLiquidity.source).includes("bstocks") ||
      existingLiquidity.verification_status === VERIFICATION_STATUS.BSTOCKS_FALLBACK_UNVERIFIED;
    const baseLiquidity = existingIsBStocks ? {} : existingLiquidity;
    const sourceLabel = value.primaryDexLabel ? `${SOURCE} (${value.primaryDexLabel})` : SOURCE;
    const venue = primaryVenue(chain.get(lower(stock?.contract_address)), value.totalUsd);
    return {
      ...stock,
      market: {
        ...market,
        status: market.price_usd != null ? market.status : "LIQUIDITY_AVAILABLE",
        liquidity: {
          ...baseLiquidity,
          status: "LIQUIDITY_REPORTED",
          reported_total_liquidity_usd: value.totalUsd,
          reported_top_pool_liquidity_usd: value.topUsd,
          eligible_total_liquidity_usd: baseLiquidity.eligible_total_liquidity_usd ?? null,
          pool_count: value.pools,
          currency: "USD",
          source: sourceLabel,
          source_tier: value.primaryDexTier ?? 4,
          verification_status: VERIFICATION_STATUS.AGGREGATOR_REPORTED,
          observation_timestamp: observedAt,
          provider_claim_only: true,
          ...(venue ? {
            reported_total_liquidity_usd: venue.liquidity_usd,
            reported_top_pool_liquidity_usd: Math.max(...venue.pools.map(pool => pool.liquidity_usd)),
            pool_count: venue.pool_count,
            source: venue.source,
            source_tier: venue.dex === "aerodrome" ? 1 : 2,
            verification_status: VERIFICATION_STATUS.ON_CHAIN_VERIFIED,
            provider_claim_only: false
          } : {})
        }
      }
    };
  });
  const withLiquidity = stocks.filter(stock => stock.market?.liquidity?.reported_total_liquidity_usd > 0).length;
  const unverified = stocks.filter(stock => stock.market?.price_usd == null && !(stock.market?.liquidity?.reported_total_liquidity_usd > 0)).length;
  return {
    ...payload,
    stocks,
    market_data_summary: {
      ...payload.market_data_summary,
      total: stocks.length,
      liquidity_available: withLiquidity,
      unverified
    }
  };
}
