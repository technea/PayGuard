import { listBaseTokenizedStocks } from "./tokenized-stock-directory.mjs";

const GECKO = "https://api.geckoterminal.com/api/v2";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const HOUR_MS = 60 * 60 * 1000;
const WINDOWS = Object.freeze({ "24h": 24 * HOUR_MS, "7d": 7 * 24 * HOUR_MS, "1m": 30 * 24 * HOUR_MS });
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

export class StockShieldHistoryError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "StockShieldHistoryError";
    this.status = status;
  }
}

const finite = value => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const timestampMs = value => {
  const numeric = finite(value);
  if (numeric !== null) return numeric < 1e12 ? numeric * 1000 : numeric;
  if (typeof value !== "string") return NaN;
  return Date.parse(value);
};

async function getJson(url, { fetchImpl, signal }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const response = await fetchImpl(url, {
      headers: { accept: "application/json;version=20230203" },
      signal: controller.signal,
      redirect: "error",
    });
    if (!response.ok) {
      const status = response.status === 404 ? 404 : response.status === 429 ? 503 : 502;
      throw new StockShieldHistoryError(`Market history provider returned HTTP ${response.status}.`, status);
    }
    const data = await response.json();
    if (!data || typeof data !== "object") throw new StockShieldHistoryError("Market history provider returned invalid JSON.");
    return data;
  } catch (error) {
    if (error instanceof StockShieldHistoryError) throw error;
    if (error?.name === "AbortError") throw new StockShieldHistoryError("Market history request timed out.", 504);
    throw new StockShieldHistoryError("Market history provider is unavailable.", 502);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
  }
}

function poolAddress(pool) {
  const address = pool?.attributes?.address || String(pool?.id || "").replace(/^base_/, "");
  return ADDRESS_RE.test(address) ? address : null;
}

function poolLiquidity(pool) {
  return finite(pool?.attributes?.reserve_in_usd) ?? -1;
}

function isUsdcPool(pool) {
  const ids = [pool?.relationships?.base_token?.data?.id, pool?.relationships?.quote_token?.data?.id]
    .filter(value => typeof value === "string")
    .map(value => value.split("_").at(-1).toLowerCase());
  return ids.includes(USDC);
}

function candlesFrom(data, sinceMs) {
  const list = data?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) throw new StockShieldHistoryError("GeckoTerminal returned no OHLCV series.");
  return list.map(row => {
    if (!Array.isArray(row) || row.length < 6) return null;
    const [time, open, high, low, close, volume] = row.map(finite);
    if (time === null || [open, high, low, close, volume].some(value => value === null)) return null;
    const timestamp = time * 1000;
    if (timestamp < sinceMs || close <= 0 || volume < 0) return null;
    return { timestamp, open, high, low, close, volume_usd: volume };
  }).filter(Boolean).sort((a, b) => a.timestamp - b.timestamp);
}

function summarize(candles) {
  const volumeUsd = candles.reduce((sum, candle) => sum + candle.volume_usd, 0);
  const closes = candles.map(candle => candle.close);
  return {
    volume_usd: candles.length ? volumeUsd : null,
    latest_price_usd: candles.length ? candles.at(-1).close : null,
    high_usd: candles.length ? Math.max(...candles.map(candle => candle.high)) : null,
    low_usd: candles.length ? Math.min(...candles.map(candle => candle.low)) : null,
    average_close_usd: closes.length ? closes.reduce((sum, value) => sum + value, 0) / closes.length : null,
    sample_count: candles.length,
  };
}

export async function getStockShieldHistory({ symbol, fetchImpl = fetch, now = Date.now(), signal } = {}) {
  if (typeof symbol !== "string" || !/^[A-Za-z0-9.-]{1,16}$/.test(symbol)) {
    throw new StockShieldHistoryError("A valid Coinbase stock ticker is required.", 400);
  }
  const normalized = symbol.toUpperCase();
  let directory;
  try {
    directory = await listBaseTokenizedStocks({ fetchImpl, signal });
  } catch {
    throw new StockShieldHistoryError("Coinbase tokenized-stock data is unavailable.", 503);
  }
  const token = directory.tokens.find(item => item.symbol.toUpperCase() === normalized);
  if (!token) throw new StockShieldHistoryError("Ticker is not present in Coinbase's tokenized-stock directory.", 404);
  const address = token.contract_address;
  if (!ADDRESS_RE.test(address || "")) throw new StockShieldHistoryError("Coinbase returned an invalid token address.");

  const poolsUrl = new URL(`${GECKO}/networks/base/tokens/${address}/pools`);
  poolsUrl.searchParams.set("page", "1");
  let poolsData;
  try {
    poolsData = await getJson(poolsUrl, { fetchImpl, signal });
  } catch (error) {
    if (error instanceof StockShieldHistoryError && error.status === 404) {
      return noData(token, "No Base pool was found for this token.");
    }
    throw error;
  }
  const pools = Array.isArray(poolsData?.data) ? poolsData.data : [];
  const pool = pools.filter(item => isUsdcPool(item) && poolAddress(item))
    .sort((a, b) => poolLiquidity(b) - poolLiquidity(a))[0];
  if (!pool) return noData(token, "No Base/USDC pool with real observations was returned.");

  const baseToken = pool?.relationships?.base_token?.data?.id?.split("_").at(-1)?.toLowerCase();
  const quoteToken = pool?.relationships?.quote_token?.data?.id?.split("_").at(-1)?.toLowerCase();
  const chartTokenSide = baseToken === address.toLowerCase() ? "base" : quoteToken === address.toLowerCase() ? "quote" : null;
  if (!chartTokenSide) return noData(token, "GeckoTerminal did not identify the stock token side of its pool.");
  const candlesUrl = new URL(`${GECKO}/networks/base/pools/${poolAddress(pool)}/ohlcv/hour`);
  candlesUrl.searchParams.set("aggregate", "1");
  candlesUrl.searchParams.set("limit", "720");
  candlesUrl.searchParams.set("currency", "usd");
  candlesUrl.searchParams.set("token", chartTokenSide);
  let ohlcv;
  try {
    ohlcv = await getJson(candlesUrl, { fetchImpl, signal });
  } catch (error) {
    if (error instanceof StockShieldHistoryError && error.status === 404) return noData(token, "No real OHLCV history is available for this pool.");
    throw error;
  }
  const allCandles = candlesFrom(ohlcv, now - WINDOWS["1m"]);
  const series = Object.fromEntries(Object.entries(WINDOWS).map(([period, windowMs]) => [
    period,
    allCandles.filter(candle => candle.timestamp >= now - windowMs),
  ]));
  const metrics = Object.fromEntries(Object.entries(series).map(([period, points]) => [period, summarize(points)]));
  const multiplier = finite(token.multiplier);
  const navPrice = finite(token.nav_price);
  const navTime = timestampMs(token.nav_price_updated_at);
  const navIsFresh = Number.isFinite(navPrice) && navPrice > 0 && Number.isFinite(navTime) && navTime <= now && now - navTime <= 24 * HOUR_MS;
  const validMultiplier = multiplier !== null && multiplier > 0 ? multiplier : null;
  const navStatus = navPrice === null || navPrice <= 0 || !Number.isFinite(navTime)
    ? "UNAVAILABLE"
    : navIsFresh ? "FRESH" : "STALE";
  const hasSamples = Object.values(series).some(points => points.length > 0);
  return {
    status: hasSamples ? "AVAILABLE" : "NO_REAL_DATA",
    source: "GeckoTerminal Base pool OHLCV",
    checked_at: new Date(now).toISOString(),
    symbol: token.symbol,
    name: token.name,
    contract_address: address,
    icon_url: typeof token.icon_url === "string" ? token.icon_url : null,
    multiplier: validMultiplier,
    reference: {
      nav_price_usd: navIsFresh ? navPrice : null,
      nav_price_updated_at: typeof token.nav_price_updated_at === "string" ? token.nav_price_updated_at : null,
      nav_status: navStatus,
      effective_nav_usd: navIsFresh && validMultiplier !== null ? navPrice * validMultiplier : null,
    },
    pool: {
      address: poolAddress(pool),
      dex: pool?.relationships?.dex?.data?.id || null,
      liquidity_usd: poolLiquidity(pool) >= 0 ? poolLiquidity(pool) : null,
    },
    intervals: series,
    metrics,
    reason: hasSamples ? null : "No real OHLCV observations were returned for the selected time range.",
  };
}

function noData(token, reason) {
  return {
    status: "NO_REAL_DATA",
    source: "GeckoTerminal Base pool OHLCV",
    symbol: token.symbol,
    name: token.name,
    contract_address: token.contract_address,
    icon_url: typeof token.icon_url === "string" ? token.icon_url : null,
    multiplier: finite(token.multiplier),
    reference: { nav_price_usd: null, nav_price_updated_at: token.nav_price_updated_at || null, nav_status: "UNAVAILABLE", effective_nav_usd: null },
    pool: null,
    intervals: { "24h": [], "7d": [], "1m": [] },
    metrics: Object.fromEntries(Object.keys(WINDOWS).map(period => [period, summarize([])])),
    reason,
  };
}
