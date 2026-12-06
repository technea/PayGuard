/**
 * StockShield liquidity and route-availability monitor for Base Mainnet.
 * Read-only DEX Screener market observations + KyberSwap quote-only probes.
 * Never requests encoded calldata or submits transactions.
 */
import { getOfficialBaseStockByAddress, STOCKSHIELD_CHAIN_ID } from "./registry.mjs";

const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const BASE_RPC = "https://mainnet.base.org";
const DEX_PAIRS_URL = "https://api.dexscreener.com/token-pairs/v1/base/";
const KYBER_ROUTES_URL = "https://aggregator-api.kyberswap.com/base/api/v1/routes";

function isAddress(value) {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value);
}

function word(value) {
  return BigInt(value).toString(16).padStart(64, "0");
}

function decodeUint(data) {
  if (typeof data !== "string" || !/^0x[0-9a-fA-F]{64,}$/.test(data)) throw new Error("Malformed ABI uint response.");
  return BigInt("0x" + data.slice(2, 66));
}

async function fetchJson(url, init, fetchImpl, timeoutMs) {
  const response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  let payload = null;
  try { payload = await response.json(); } catch { }
  return { ok: response.ok, status: response.status, payload };
}

function parsePairs(payload, tokenAddress) {
  const items = Array.isArray(payload) ? payload : payload?.pairs;
  if (!Array.isArray(items)) throw new Error("DEX Screener returned an invalid pair-list schema.");
  const seen = new Set();
  return items
    .filter(pair => pair?.baseToken?.address?.toLowerCase() === tokenAddress.toLowerCase())
    .map(pair => {
      const address = isAddress(pair.pairAddress) ? pair.pairAddress.toLowerCase() : null;
      return {
        pairAddress: address,
        dexId: typeof pair.dexId === "string" ? pair.dexId : "unknown",
        priceUsd: Number(pair.priceUsd),
        liquidityUsd: Number(pair.liquidity?.usd),
        volume24hUsd: Number(pair.volume?.h24),
        buys24h: Number(pair.txns?.h24?.buys),
        sells24h: Number(pair.txns?.h24?.sells)
      };
    })
    .filter(pair => {
      if (pair.pairAddress && seen.has(pair.pairAddress)) return false;
      if (pair.pairAddress) seen.add(pair.pairAddress);
      return Number.isFinite(pair.liquidityUsd) && pair.liquidityUsd >= 0;
    })
    .sort((a, b) => b.liquidityUsd - a.liquidityUsd);
}

async function getRoute({ tokenIn, tokenOut, amountIn }, fetchImpl, timeoutMs, clientId) {
  const url = new URL(KYBER_ROUTES_URL);
  url.searchParams.set("tokenIn", tokenIn);
  url.searchParams.set("tokenOut", tokenOut);
  url.searchParams.set("amountIn", amountIn);
  const result = await fetchJson(url.toString(), {
    method: "GET",
    headers: { accept: "application/json", "x-client-id": clientId }
  }, fetchImpl, timeoutMs);

  if (!result.ok) {
    if ([404, 422].includes(result.status)) {
      return { status: "NO_ROUTE", httpStatus: result.status, impactPct: null, amountOutUsd: null };
    }
    return { status: "UNAVAILABLE", httpStatus: result.status, impactPct: null, amountOutUsd: null };
  }
  const summary = result.payload?.data?.routeSummary;
  if (!summary || result.payload?.code !== 0) {
    return { status: "NO_ROUTE", httpStatus: result.status, impactPct: null, amountOutUsd: null };
  }
  const amountInUsd = Number(summary.amountInUsd);
  const amountOutUsd = Number(summary.amountOutUsd);
  const impactPct = Number.isFinite(amountInUsd) && amountInUsd > 0 && Number.isFinite(amountOutUsd)
    ? Math.max(0, (amountInUsd - amountOutUsd) / amountInUsd * 100)
    : null;
  return {
    status: "AVAILABLE",
    httpStatus: result.status,
    amountInUsd: Number.isFinite(amountInUsd) ? amountInUsd : null,
    amountOutUsd: Number.isFinite(amountOutUsd) ? amountOutUsd : null,
    amountOut: typeof summary.amountOut === "string" ? summary.amountOut : null,
    impactPct: impactPct === null ? null : Number(impactPct.toFixed(4)),
    routePathCount: Array.isArray(summary.swaps) ? summary.swaps.length : null
  };
}

/**
 * Probe both directions at fixed reference sizes: 100 USDC -> stock, and
 * one whole stock token -> USDC. This is route availability, not a promise
 * that a larger order will fill at the same price.
 */
export async function inspectStockLiquidityRisk(input = {}, options = {}) {
  const tokenAddress = input.contractAddress;
  if (!isAddress(tokenAddress)) {
    return { status: "UNVERIFIED", reasonCodes: ["INVALID_CONTRACT_ADDRESS"], message: "A valid token contract address is required.", evidence: [] };
  }
  const officialStock = getOfficialBaseStockByAddress(tokenAddress);
  if (!officialStock) {
    return { status: "UNVERIFIED", chainId: STOCKSHIELD_CHAIN_ID, reasonCodes: ["TOKEN_NOT_IN_OFFICIAL_REGISTRY"], message: "Liquidity checks are currently enabled only for official StockShield registry addresses.", officialStock: null, evidence: [] };
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const rpcUrl = options.rpcUrl || process.env.STOCKSHIELD_BASE_RPC_URL || process.env.BASE_RPC_URL || BASE_RPC;
  let parsedRpc;
  try {
    parsedRpc = new URL(rpcUrl);
    if (parsedRpc.protocol !== "https:") throw new Error("HTTPS required.");
  } catch {
    return { status: "UNVERIFIED", chainId: STOCKSHIELD_CHAIN_ID, reasonCodes: ["RPC_CONFIGURATION_INVALID"], message: "Base RPC configuration is invalid.", officialStock, evidence: [] };
  }
  const timeoutMs = Math.min(Math.max(Number(options.timeoutMs) || 5000, 500), 10000);
  const minimumTotalLiquidityUsd = Number(options.minimumTotalLiquidityUsd) > 0 ? Number(options.minimumTotalLiquidityUsd) : 50000;
  const minimumPoolLiquidityUsd = Number(options.minimumPoolLiquidityUsd) > 0 ? Number(options.minimumPoolLiquidityUsd) : 25000;
  const maxImpactPct = Number(options.maxImpactPct) > 0 ? Number(options.maxImpactPct) : 3;
  const clientId = options.clientId || "PayGuard-StockShield";

  let chainId;
  let decimals;
  try {
    const chain = await fetchJson(parsedRpc.toString(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] })
    }, fetchImpl, timeoutMs);
    if (!chain.ok || chain.payload?.error) throw new Error(chain.payload?.error?.message || "Chain ID RPC failed.");
    chainId = String(BigInt(chain.payload.result));
    if (chainId !== STOCKSHIELD_CHAIN_ID) {
      return { status: "UNVERIFIED", chainId, reasonCodes: ["UNSUPPORTED_CHAIN"], message: "Liquidity checks require Base Mainnet (8453).", officialStock, evidence: [{ id: "chain_id", status: "FAIL", value: chainId }] };
    }
    const decimalRead = await fetchJson(parsedRpc.toString(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "eth_call", params: [{ to: tokenAddress, data: "0x313ce567" }, "latest"] })
    }, fetchImpl, timeoutMs);
    if (!decimalRead.ok || decimalRead.payload?.error) throw new Error(decimalRead.payload?.error?.message || "Token decimals RPC failed.");
    decimals = Number(decodeUint(decimalRead.payload.result));
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new Error("Token decimals are invalid.");
  } catch (error) {
    return { status: "UNVERIFIED", chainId: chainId || null, reasonCodes: ["BASE_RPC_UNAVAILABLE"], message: "Base RPC could not confirm chain and token decimals.", officialStock, evidence: [{ id: "base_rpc", status: "UNAVAILABLE", detail: String(error?.message || error).slice(0, 160) }] };
  }

  let pools;
  try {
    const dex = await fetchJson(DEX_PAIRS_URL + encodeURIComponent(tokenAddress), { method: "GET", headers: { accept: "application/json" } }, fetchImpl, timeoutMs);
    if (!dex.ok) throw new Error(`DEX Screener returned HTTP ${dex.status}.`);
    pools = parsePairs(dex.payload, tokenAddress);
  } catch (error) {
    return { status: "UNVERIFIED", chainId, reasonCodes: ["DEX_MARKET_DATA_UNAVAILABLE"], message: "DEX pool data is unavailable; liquidity could not be assessed.", officialStock, evidence: [{ id: "dex_pools", status: "UNAVAILABLE", detail: String(error?.message || error).slice(0, 160) }] };
  }

  const totalLiquidityUsd = pools.reduce((sum, pool) => sum + pool.liquidityUsd, 0);
  const totalVolume24hUsd = pools.reduce((sum, pool) => sum + (Number.isFinite(pool.volume24hUsd) ? pool.volume24hUsd : 0), 0);
  const topPool = pools[0] || null;
  const topPoolSharePct = totalLiquidityUsd > 0 && topPool ? topPool.liquidityUsd / totalLiquidityUsd * 100 : null;
  const evidence = [{
    id: "dex_liquidity",
    status: totalLiquidityUsd >= minimumTotalLiquidityUsd ? "AVAILABLE" : "LOW_LIQUIDITY",
    poolCount: pools.length,
    totalLiquidityUsd: Number(totalLiquidityUsd.toFixed(2)),
    totalVolume24hUsd: Number(totalVolume24hUsd.toFixed(2)),
    topPoolSharePct: topPoolSharePct === null ? null : Number(topPoolSharePct.toFixed(2))
  }];

  const oneStockTokenRaw = word(10n ** BigInt(decimals));
  const [buyRoute, sellRoute] = await Promise.all([
    getRoute({ tokenIn: USDC_BASE, tokenOut: tokenAddress, amountIn: "100000000" }, fetchImpl, timeoutMs, clientId),
    getRoute({ tokenIn: tokenAddress, tokenOut: USDC_BASE, amountIn: BigInt("0x" + oneStockTokenRaw).toString() }, fetchImpl, timeoutMs, clientId)
  ]);
  evidence.push({ id: "buy_route_probe", ...buyRoute, probe: "100 USDC -> stock" });
  evidence.push({ id: "sell_route_probe", ...sellRoute, probe: "1 stock token -> USDC" });

  const routeUnavailable = [buyRoute, sellRoute].some(route => route.status === "UNAVAILABLE");
  const noRoute = [buyRoute, sellRoute].some(route => route.status === "NO_ROUTE");
  const impacts = [buyRoute.impactPct, sellRoute.impactPct].filter(value => Number.isFinite(value));
  const maxObservedImpactPct = impacts.length ? Math.max(...impacts) : null;
  const concentrated = topPoolSharePct !== null && topPoolSharePct > 90 && totalLiquidityUsd < minimumTotalLiquidityUsd * 2;
  const lowLiquidity = totalLiquidityUsd < minimumTotalLiquidityUsd || !topPool || topPool.liquidityUsd < minimumPoolLiquidityUsd;
  const highImpact = maxObservedImpactPct !== null && maxObservedImpactPct > maxImpactPct;

  let status = "NO_MATERIAL_LIQUIDITY_RISK";
  const reasonCodes = [];
  if (lowLiquidity) {
    status = "LOW_LIQUIDITY";
    reasonCodes.push("INSUFFICIENT_POOL_DEPTH");
  }
  if (concentrated) {
    status = "LOW_LIQUIDITY";
    reasonCodes.push("LIQUIDITY_CONCENTRATED_IN_ONE_POOL");
  }
  if (highImpact) {
    status = "LOW_LIQUIDITY";
    reasonCodes.push("HIGH_ROUTE_PRICE_IMPACT");
  }
  if (!lowLiquidity && !highImpact && (routeUnavailable || noRoute)) {
    status = "UNVERIFIED";
    reasonCodes.push(routeUnavailable ? "ROUTE_PROVIDER_UNAVAILABLE" : "ROUTE_NOT_FOUND_AT_PROBE_SIZE");
  }

  return {
    status,
    chainId,
    reasonCodes,
    message: status === "LOW_LIQUIDITY"
      ? "Observed Base DEX depth or route price impact indicates liquidity risk at the tested sizes."
      : status === "UNVERIFIED"
        ? "The liquidity snapshot is available, but one or more route probes could not establish two-way execution availability."
        : "Both buy and sell route probes returned, with no material liquidity risk detected at the tested sizes. This is not a guarantee for larger orders.",
    officialStock,
    liquidity: {
      poolCount: pools.length,
      totalLiquidityUsd: Number(totalLiquidityUsd.toFixed(2)),
      totalVolume24hUsd: Number(totalVolume24hUsd.toFixed(2)),
      topPool,
      topPoolSharePct: topPoolSharePct === null ? null : Number(topPoolSharePct.toFixed(2)),
      pools: pools.slice(0, 10)
    },
    routes: { buy: buyRoute, sell: sellRoute, probeSizes: { buyUsdc: 100, sellStockTokens: 1 } },
    maxObservedImpactPct: maxObservedImpactPct === null ? null : Number(maxObservedImpactPct.toFixed(4)),
    thresholds: { minimumTotalLiquidityUsd, minimumPoolLiquidityUsd, maxImpactPct },
    evidence,
    readOnly: true
  };
}

export const STOCKSHIELD_LIQUIDITY_TOOL = Object.freeze({
  name: "payguard_inspect_stock_liquidity",
  description: "Inspect Base DEX pool depth and quote-only buy/sell route availability for an official tokenized stock. Read-only; never builds or submits a transaction.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["contractAddress"],
    properties: { contractAddress: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$" } }
  }
});
