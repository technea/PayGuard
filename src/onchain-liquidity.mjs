/**
 * Aerodrome and Uniswap v3 pool balances read directly from Base. Display data only:
 * the buy and sell gates keep reading their own liquidity evidence.
 *
 * Candidate pool addresses come from an index; nothing else is taken from it. A pool
 * counts only when its official factory returns that same address for its pair, so a
 * contract that merely claims a factory is rejected. Uniswap v4 and other DEXs are
 * not read here.
 */
const ADDRESS_RE = /^0x[a-f0-9]{40}$/;
export const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11";
export const ETH_USD_FEED = "0x71041dddad3595f9ced3dccfbe3d1f4b0a16bb70";
export const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
export const WETH = "0x4200000000000000000000000000000000000006";

export const FACTORIES = Object.freeze({
  "0x33128a8fc17869897dce68ed026d694621f6fdfd": { dex: "uniswap", label: "Uniswap v3", kind: "v3" },
  "0x420dd381b31aef6683db6b902084cb0ffece40da": { dex: "aerodrome", label: "Aerodrome", kind: "classic" },
  "0x9cb220581b91b0c83223012fe69688b92ad07a76": { dex: "aerodrome", label: "Aero Slipstream", kind: "cl" },
  "0x5e7bb104d84c7cb9b682aac2f3d509f5f406809a": { dex: "aerodrome", label: "Aerodrome Slipstream", kind: "cl" },
  "0xade65c38cd4849adba595a4323a8c7ddfe89716a": { dex: "aerodrome", label: "Aerodrome Slipstream", kind: "cl" },
  "0xf8f2eb4940cfe7d13603dddd87f123820fc061ef": { dex: "aerodrome", label: "Aerodrome Slipstream", kind: "cl" }
});

const CALL = {
  token0: "0x0dfe1681", token1: "0xd21220a7", factory: "0xc45a0155", fee: "0xddca3f43",
  tickSpacing: "0xd0c93a7c", stable: "0x22be3de1", getPoolFee: "0x1698ee82",
  getPoolSpacing: "0x28af8d0b", getPoolStable: "0x79bc57d5", balanceOf: "0x70a08231",
  decimals: "0x313ce567", slot0: "0x3850c7bd", getReserves: "0x0902f1ac",
  latestRoundData: "0xfeaf968c", aggregate3: "0x82ad56cb"
};
const BATCH = 150;
const MAX_POOLS_PER_STOCK = 12;
const MAX_PRICE_GAP = 0.2;
const MAX_FEED_AGE_SECONDS = 3600;

const lower = value => String(value ?? "").trim().toLowerCase();
const word = value => BigInt(value).toString(16).padStart(64, "0");
const wordAt = (hex, index) => {
  const part = String(hex || "").slice(2 + index * 64, 2 + (index + 1) * 64);
  return part.length === 64 ? BigInt("0x" + part) : null;
};
const addressAt = hex => {
  const value = wordAt(hex, 0);
  return value === null ? null : "0x" + value.toString(16).padStart(64, "0").slice(24);
};
const roundUsd = value => Math.round(value * 100) / 100;

export function encodeAggregate3(calls) {
  const tuples = calls.map(({ to, data }) => {
    const bytes = data.slice(2);
    return word(to) + word(1) + word(96) + word(bytes.length / 2) + bytes.padEnd(Math.ceil(bytes.length / 64) * 64, "0");
  });
  let offset = calls.length * 32;
  const offsets = tuples.map(tuple => { const at = word(offset); offset += tuple.length / 2; return at; });
  return CALL.aggregate3 + word(32) + word(calls.length) + offsets.join("") + tuples.join("");
}

export function decodeAggregate3(hex) {
  const body = String(hex).slice(2);
  const at = byte => Number(BigInt("0x" + body.slice(byte * 2, byte * 2 + 64)));
  const array = at(0);
  return Array.from({ length: at(array) }, (_, index) => {
    const tuple = array + 32 + at(array + 32 + index * 32);
    const data = tuple + at(tuple + 32);
    const length = at(data);
    return at(tuple) ? "0x" + body.slice((data + 32) * 2, (data + 32 + length) * 2) : null;
  });
}

async function multicall(calls, { rpcUrl, fetchImpl, signal }) {
  const results = [];
  for (let start = 0; start < calls.length; start += BATCH) {
    const batch = calls.slice(start, start + BATCH);
    const response = await fetchImpl(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: MULTICALL3, data: encodeAggregate3(batch) }, "latest"] }),
      signal
    });
    if (!response.ok) throw new Error(`Base RPC ${response.status}`);
    const body = await response.json();
    if (typeof body?.result !== "string") throw new Error("Base RPC returned no result.");
    const decoded = decodeAggregate3(body.result);
    if (decoded.length !== batch.length) throw new Error("Base RPC returned an incomplete result.");
    results.push(...decoded);
  }
  return results;
}

/**
 * @param stocks [{ address, pools: [poolAddress], referencePriceUsd }]
 * @returns Map address -> { aerodrome, uniswap } for stocks with a verified pool.
 */
export async function readOnChainLiquidity(stocks, {
  fetchImpl = fetch,
  rpcUrl = process.env.BASE_RPC_URL || process.env.STOCKSHIELD_BASE_RPC_URL || "https://mainnet.base.org",
  now = () => Date.now(),
  timeoutMs = 8000
} = {}) {
  const context = { rpcUrl, fetchImpl, signal: AbortSignal.timeout(timeoutMs) };
  let pools = [];
  for (const stock of stocks) {
    const address = lower(stock?.address);
    if (!ADDRESS_RE.test(address)) continue;
    const listed = [...new Set((stock.pools || []).map(lower).filter(pool => ADDRESS_RE.test(pool)))];
    for (const pool of listed.slice(0, MAX_POOLS_PER_STOCK)) pools.push({ pool, stock: address, reference: Number(stock.referencePriceUsd) });
  }
  if (!pools.length) return new Map();

  const identity = await multicall(pools.flatMap(({ pool }) => [CALL.token0, CALL.token1, CALL.factory].map(data => ({ to: pool, data }))), context);
  pools = pools.map((entry, i) => ({ ...entry, token0: addressAt(identity[i * 3]), token1: addressAt(identity[i * 3 + 1]), factory: addressAt(identity[i * 3 + 2]) }))
    .filter(entry => {
      entry.quote = entry.token0 === entry.stock ? entry.token1 : entry.token1 === entry.stock ? entry.token0 : null;
      entry.venue = FACTORIES[entry.factory];
      return entry.venue && (entry.quote === USDC || entry.quote === WETH);
    });
  if (!pools.length) return new Map();

  const addresses = [...new Set(pools.map(entry => entry.stock))];
  const parameter = { v3: CALL.fee, cl: CALL.tickSpacing, classic: CALL.stable };
  const extra = await multicall([
    ...pools.map(entry => ({ to: entry.pool, data: parameter[entry.venue.kind] })),
    ...addresses.map(to => ({ to, data: CALL.decimals })),
    { to: ETH_USD_FEED, data: CALL.latestRoundData }
  ], context);
  const decimals = new Map(addresses.map((address, i) => [address, wordAt(extra[pools.length + i], 0)]));
  const round = extra[extra.length - 1];
  const answer = wordAt(round, 1), updatedAt = wordAt(round, 3);
  const ethUsd = answer !== null && updatedAt !== null && now() / 1000 - Number(updatedAt) <= MAX_FEED_AGE_SECONDS
    ? Number(answer) / 1e8 : null;
  pools = pools.map((entry, i) => ({ ...entry, parameter: wordAt(extra[i], 0) }))
    // Stable-curve pools are skipped: their price is not the reserve ratio.
    .filter(entry => entry.parameter !== null && decimals.get(entry.stock) !== null && !(entry.venue.kind === "classic" && entry.parameter !== 0n));
  if (!pools.length) return new Map();

  const lookup = { v3: CALL.getPoolFee, cl: CALL.getPoolSpacing, classic: CALL.getPoolStable };
  const state = await multicall(pools.flatMap(entry => [
    { to: entry.factory, data: lookup[entry.venue.kind] + word(entry.token0) + word(entry.token1) + word(entry.parameter) },
    { to: entry.token0, data: CALL.balanceOf + word(entry.pool) },
    { to: entry.token1, data: CALL.balanceOf + word(entry.pool) },
    { to: entry.pool, data: entry.venue.kind === "classic" ? CALL.getReserves : CALL.slot0 }
  ]), context);

  const valued = [];
  pools.forEach((entry, i) => {
    const [registered, balance0, balance1, priceData] = state.slice(i * 4, i * 4 + 4);
    if (addressAt(registered) !== entry.pool) return;
    const amounts = [wordAt(balance0, 0), wordAt(balance1, 0)];
    const stockIs0 = entry.token0 === entry.stock;
    const stockDecimals = Number(decimals.get(entry.stock));
    const quoteDecimals = entry.quote === USDC ? 6 : 18;
    const quoteUsd = entry.quote === USDC ? 1 : ethUsd;
    const d0 = stockIs0 ? stockDecimals : quoteDecimals, d1 = stockIs0 ? quoteDecimals : stockDecimals;
    let raw = null; // token1 base units per token0 base unit
    if (entry.venue.kind === "classic") {
      const r0 = wordAt(priceData, 0), r1 = wordAt(priceData, 1);
      if (r0 > 0n && r1 !== null) raw = Number(r1) / Number(r0);
    } else {
      const sqrt = wordAt(priceData, 0);
      if (sqrt > 0n) raw = (Number(sqrt) / 2 ** 96) ** 2;
    }
    if (amounts.includes(null) || !raw || !quoteUsd) return;
    const price1Per0 = raw * 10 ** (d0 - d1);
    const stockPrice = (stockIs0 ? price1Per0 : 1 / price1Per0) * quoteUsd;
    const stockUsd = Number(amounts[stockIs0 ? 0 : 1]) / 10 ** stockDecimals * stockPrice;
    const quoteValue = Number(amounts[stockIs0 ? 1 : 0]) / 10 ** quoteDecimals * quoteUsd;
    if (!(quoteValue > 0) || !Number.isFinite(stockUsd + quoteValue)) return;
    valued.push({ ...entry, stockPrice, quoteValue, usd: stockUsd + quoteValue });
  });

  const out = new Map();
  const checkedAt = new Date(now()).toISOString();
  for (const address of addresses) {
    const own = valued.filter(entry => entry.stock === address);
    if (!own.length) continue;
    // A mispriced thin pool would inflate its own value, so prices must agree.
    const reference = own[0].reference > 0 ? own[0].reference : [...own].sort((a, b) => b.quoteValue - a.quoteValue)[0].stockPrice;
    const agreeing = own.filter(entry => Math.abs(entry.stockPrice / reference - 1) <= MAX_PRICE_GAP);
    if (!agreeing.length) continue;
    const result = {};
    for (const dex of ["aerodrome", "uniswap"]) {
      const found = agreeing.filter(entry => entry.venue.dex === dex);
      if (!found.length) continue;
      result[dex] = {
        dex,
        source: dex === "aerodrome" ? "Aerodrome Base on-chain" : "Uniswap v3 Base on-chain",
        liquidity_usd: roundUsd(found.reduce((sum, entry) => sum + entry.usd, 0)),
        pool_count: found.length,
        pools: found.map(entry => ({ pool_address: entry.pool, dex: entry.venue.label, quote_token: entry.quote, liquidity_usd: roundUsd(entry.usd), on_chain_verified: true })),
        checked_at: checkedAt
      };
    }
    out.set(address, result);
  }
  return out;
}

/**
 * A verified figure replaces an indexed total only when it covers most of it; otherwise a
 * small verified pool would hide liquidity held in v4 or other DEXs.
 */
export const coversMostLiquidity = (verifiedUsd, indexedUsd) =>
  verifiedUsd > 0 && (!(indexedUsd > 0) || verifiedUsd >= indexedUsd * 0.5);

/** Aerodrome first, then Uniswap v3; null when neither covers most of the indexed depth. */
export const primaryVenue = (chain, indexedUsd) =>
  [chain?.aerodrome, chain?.uniswap].find(venue => venue && coversMostLiquidity(venue.liquidity_usd, indexedUsd)) || null;

/**
 * Combine verified Aerodrome and Uniswap v3 pools (deduplicated by pool address)
 * so multi-venue depth is never under-reported.
 */
export function aggregateVerifiedVenues(chain, indexedUsd) {
  const venues = [chain?.aerodrome, chain?.uniswap].filter(Boolean);
  if (!venues.length) return null;
  const seenPools = new Set();
  const pools = [];
  const usedDexes = [];
  let latestCheckedAt = null;
  for (const venue of venues) {
    let addedForVenue = false;
    for (const pool of Array.isArray(venue.pools) ? venue.pools : []) {
      const addr = lower(pool?.pool_address);
      if (!ADDRESS_RE.test(addr) || seenPools.has(addr)) continue;
      seenPools.add(addr);
      pools.push(pool);
      addedForVenue = true;
    }
    if (addedForVenue) {
      usedDexes.push(venue.dex);
      if (venue.checked_at && (!latestCheckedAt || venue.checked_at > latestCheckedAt)) {
        latestCheckedAt = venue.checked_at;
      }
    }
  }
  if (!pools.length) return null;
  const liquidityUsd = roundUsd(pools.reduce((sum, pool) => sum + (Number(pool.liquidity_usd) || 0), 0));
  if (!coversMostLiquidity(liquidityUsd, indexedUsd)) return null;
  const hasAerodrome = usedDexes.includes("aerodrome");
  const hasUniswap = usedDexes.includes("uniswap");
  const source = hasAerodrome && hasUniswap
    ? "Aerodrome & Uniswap v3 Base on-chain"
    : hasAerodrome ? "Aerodrome Base on-chain" : "Uniswap v3 Base on-chain";
  return {
    dex: hasAerodrome ? "aerodrome" : "uniswap",
    source,
    liquidity_usd: liquidityUsd,
    pool_count: pools.length,
    pools,
    checked_at: latestCheckedAt
  };
}

/**
 * Prefer independently verified Base reserves when they cover most of the indexed
 * eligible depth. Otherwise preserve the provider observation as a labelled fallback.
 * This normalizer is shared by the directory and transaction preflight.
 */
export async function verifyLiquidityEvidenceOnChain(tokenAddress, liquidity, referencePriceUsd, options = {}) {
  const address = lower(tokenAddress);
  const source = liquidity && typeof liquidity === "object" ? liquidity : {};
  const evidence = Array.isArray(source.pool_evidence) ? source.pool_evidence : [];
  const pools = [...new Set(evidence.map(item => lower(item?.pair_address)).filter(pool => ADDRESS_RE.test(pool)))];
  const providerDepth = Number(source.eligible_total_liquidity_usd);
  const providerSource = typeof source.source === "string" && /(aerodrome|dexscreener|uniswap|dexpaprika)/i.test(source.source);
  const providerFallback = reason => ({
    ...source,
    ...(providerDepth > 0 && providerSource
      ? { eligible_total_liquidity_usd: Number(source.eligible_total_liquidity_usd) > 0 ? source.eligible_total_liquidity_usd : providerDepth, verification_status: "AGGREGATOR_REPORTED", provider_claim_only: true }
      : source.verification_status === "ON_CHAIN_VERIFIED"
        ? { verification_status: "UNVERIFIED", provider_claim_only: true }
        : {}),
    onchain_verification: { status: "UNVERIFIED", reason }
  });
  if (!ADDRESS_RE.test(address) || pools.length === 0) {
    return providerFallback("NO_INDEXED_POOL_CANDIDATES");
  }
  try {
    const reader = typeof options.reader === "function" ? options.reader : readOnChainLiquidity;
    const readOptions = { ...options };
    delete readOptions.reader;
    const chain = await reader([{ address, pools, referencePriceUsd: Number(referencePriceUsd) }], readOptions);
    const eligibleIndexedUsd = Number(source.eligible_total_liquidity_usd);
    const reportedIndexedUsd = Number(source.reported_total_liquidity_usd);
    const indexedUsd = eligibleIndexedUsd > 0 ? eligibleIndexedUsd : reportedIndexedUsd > 0 ? reportedIndexedUsd : 0;
    const venue = aggregateVerifiedVenues(chain.get(address), indexedUsd);
    if (!venue || !(venue.liquidity_usd > 0)) {
      return { ...providerFallback("NO_VERIFIED_VENUE_COVERS_MOST_INDEXED_DEPTH"), onchain_verification: { status: "UNVERIFIED", reason: "NO_VERIFIED_VENUE_COVERS_MOST_INDEXED_DEPTH", checked_at: new Date(options.now ? options.now() : Date.now()).toISOString() } };
    }
    const normalMinUsd = Number(source.policy?.normal_min_usd ?? 200_000);
    const mediumMinUsd = Number(source.policy?.medium_min_usd ?? 100_000);
    const highMinUsd = Number(source.policy?.high_min_usd ?? 10_000);
    const tier = !Number.isFinite(venue.liquidity_usd) || venue.liquidity_usd < 0 ? "UNVERIFIED" :
      venue.liquidity_usd >= normalMinUsd ? "LOW_RISK" :
      venue.liquidity_usd >= mediumMinUsd ? "MEDIUM_RISK" :
      venue.liquidity_usd >= highMinUsd ? "HIGH_RISK" : "VERY_HIGH_RISK";
    return {
      ...source,
      status: tier === "LOW_RISK" ? "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS" :
        tier === "UNVERIFIED" ? "UNVERIFIED" :
        venue.liquidity_usd === 0 ? "ZERO_LIQUIDITY_REPORTED" : "LOW_LIQUIDITY",
      liquidity_tier: tier,
      reported_total_liquidity_usd: venue.liquidity_usd,
      eligible_total_liquidity_usd: venue.liquidity_usd,
      reported_top_pool_liquidity_usd: Math.max(...venue.pools.map(pool => pool.liquidity_usd)),
      pool_count: venue.pool_count,
      pools_total: venue.pool_count,
      pools_with_liquidity: venue.pool_count,
      pool_evidence: venue.pools.map(pool => ({
        pair_address: pool.pool_address,
        dex_id: pool.dex,
        liquidity_usd: pool.liquidity_usd,
        eligible_for_aggregate: true,
        on_chain_verified: true,
        quote_address: pool.quote_token
      })),
      source: venue.source,
      verification_status: "ON_CHAIN_VERIFIED",
      source_tier: venue.dex === "aerodrome" ? 1 : 2,
      provider_claim_only: false,
      observation_timestamp: venue.checked_at,
      failure_code: null,
      failure_codes: [],
      evidence: [...new Set([...(source.evidence || []), "ON_CHAIN_FACTORY_AND_RESERVE_BALANCES_VERIFIED"])],
      onchain_verification: {
        status: "VERIFIED",
        source: venue.source,
        liquidity_usd: venue.liquidity_usd,
        pool_count: venue.pool_count,
        checked_at: venue.checked_at
      }
    };
  } catch (error) {
    return providerFallback(error?.name === "AbortError" ? "BASE_RPC_TIMEOUT" : "BASE_RPC_UNAVAILABLE");
  }
}
