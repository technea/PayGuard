/**
 * StockShield oracle/market-price risk monitor.
 *
 * Discovers Coinbase tokenized-stock Chainlink NAV feeds, reads them with
 * AggregatorV3Interface, and compares them with liquid Base DEX pools.
 * All external endpoints are fixed allowlisted hosts; callers cannot supply URLs.
 */
import { getOfficialBaseStockByAddress, STOCKSHIELD_CHAIN_ID } from "./registry.mjs";

const COINBASE_NAV_FEEDS_URL = "https://api.coinbase.com/v1/tokenized-stocks/nav-feeds";
const DEXSCREENER_TOKEN_PAIRS = "https://api.dexscreener.com/token-pairs/v1/base/";
const BASE_RPC_URL = "https://mainnet.base.org";
export const STOCKSHIELD_ORACLE_REGISTRY = "0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD";
const SELECTOR = Object.freeze({
  latestRoundData: "0xfeaf968c",
  decimals: "0x313ce567",
  multiplier: "0x1b3ed722",
  getOracleParams: "0xd4197e82"
});

function isAddress(value) {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value);
}

function decodeWord(data, index = 0) {
  if (typeof data !== "string" || !/^0x[0-9a-fA-F]+$/.test(data)) throw new Error("Malformed ABI return data.");
  const chunk = data.slice(2 + index * 64, 2 + (index + 1) * 64);
  if (chunk.length !== 64) throw new Error("Incomplete ABI return data.");
  return BigInt("0x" + chunk);
}

function decodeSignedWord(data, index = 0) {
  const value = decodeWord(data, index);
  return value >= (1n << 255n) ? value - (1n << 256n) : value;
}

function word(value) {
  return BigInt(value).toString(16).padStart(64, "0");
}

async function fetchJson(url, fetchImpl, timeoutMs) {
  const response = await fetchImpl(url, {
    method: "GET",
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error(`External data provider returned HTTP ${response.status}.`);
  return response.json();
}

async function rpcRequest(rpcUrl, method, params, fetchImpl, timeoutMs) {
  const response = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error(`Base RPC returned HTTP ${response.status}.`);
  const payload = await response.json();
  if (payload?.error) throw new Error(payload.error.message || "Base RPC error.");
  if (!Object.hasOwn(payload || {}, "result")) throw new Error("Base RPC response omitted result.");
  return payload.result;
}

function normalizeFeedList(payload) {
  const entries = Array.isArray(payload) ? payload : payload?.nav_feeds;
  if (!Array.isArray(entries)) throw new Error("Coinbase NAV feed response has an invalid schema.");
  return entries.filter(item =>
    item && isAddress(item.contract_address) && isAddress(item.nav_feed_address)
  );
}

function normalizeDexPairs(payload, tokenAddress) {
  const entries = Array.isArray(payload) ? payload : payload?.pairs;
  if (!Array.isArray(entries)) throw new Error("DEX Screener response has an invalid schema.");
  return entries
    .filter(pair => pair?.baseToken?.address?.toLowerCase() === tokenAddress.toLowerCase())
    .map(pair => ({
      pairAddress: isAddress(pair.pairAddress) ? pair.pairAddress : null,
      dexId: typeof pair.dexId === "string" ? pair.dexId : "unknown",
      priceUsd: Number(pair.priceUsd),
      liquidityUsd: Number(pair.liquidity?.usd),
      pairCreatedAt: Number.isFinite(Number(pair.pairCreatedAt)) ? Number(pair.pairCreatedAt) : null
    }))
    .filter(pair => Number.isFinite(pair.priceUsd) && pair.priceUsd > 0 && Number.isFinite(pair.liquidityUsd) && pair.liquidityUsd >= 0)
    .sort((a, b) => b.liquidityUsd - a.liquidityUsd);
}

/**
 * Assess a tokenized stock's onchain NAV against liquid DEX spot markets.
 * A stale/frozen oracle is not compared against live DEX prices because that
 * would create false divergence alerts during weekends or corporate actions.
 */
export async function inspectStockOracleRisk(input = {}, options = {}) {
  const tokenAddress = input.contractAddress;
  if (!isAddress(tokenAddress)) {
    return { status: "UNVERIFIED", reasonCodes: ["INVALID_CONTRACT_ADDRESS"], message: "A valid token contract address is required.", evidence: [] };
  }

  const officialStock = getOfficialBaseStockByAddress(tokenAddress);
  if (!officialStock) {
    return {
      status: "UNVERIFIED",
      chainId: STOCKSHIELD_CHAIN_ID,
      reasonCodes: ["TOKEN_NOT_IN_OFFICIAL_REGISTRY"],
      message: "Oracle risk checks are currently enabled only for addresses in the official StockShield registry.",
      officialStock: null,
      evidence: []
    };
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const rpcUrl = options.rpcUrl || process.env.STOCKSHIELD_BASE_RPC_URL || process.env.BASE_RPC_URL || BASE_RPC_URL;
  let parsedRpc;
  try {
    parsedRpc = new URL(rpcUrl);
    if (parsedRpc.protocol !== "https:") throw new Error("HTTPS required.");
  } catch {
    return { status: "UNVERIFIED", chainId: STOCKSHIELD_CHAIN_ID, reasonCodes: ["RPC_CONFIGURATION_INVALID"], message: "Base RPC configuration is invalid.", officialStock, evidence: [] };
  }

  const timeoutMs = Math.min(Math.max(Number(options.timeoutMs) || 5000, 500), 10000);
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const evidence = [{ id: "official_stock_identity", status: "VERIFIED", contractAddress: officialStock.contractAddress }];

  let chainId;
  try {
    chainId = String(BigInt(await rpcRequest(parsedRpc.toString(), "eth_chainId", [], fetchImpl, timeoutMs)));
  } catch (error) {
    return { status: "UNVERIFIED", chainId: null, reasonCodes: ["BASE_RPC_UNAVAILABLE"], message: "Base RPC is unavailable; oracle status was not assessed.", officialStock, evidence: [{ id: "base_rpc", status: "UNAVAILABLE", detail: String(error?.message || error).slice(0, 160) }] };
  }
  if (chainId !== STOCKSHIELD_CHAIN_ID) {
    return { status: "UNVERIFIED", chainId, reasonCodes: ["UNSUPPORTED_CHAIN"], message: "Oracle checks require Base Mainnet (8453).", officialStock, evidence: [{ id: "chain_id", status: "FAIL", value: chainId }] };
  }

  let feedAddress;
  try {
    const feedPayload = await fetchJson(COINBASE_NAV_FEEDS_URL, fetchImpl, timeoutMs);
    const feed = normalizeFeedList(feedPayload).find(item => item.contract_address.toLowerCase() === tokenAddress.toLowerCase());
    if (!feed) {
      return { status: "UNVERIFIED", chainId, reasonCodes: ["NAV_FEED_NOT_LISTED"], message: "Coinbase's NAV feed directory does not list a feed for this official token.", officialStock, evidence: [...evidence, { id: "coinbase_nav_feed_directory", status: "NOT_FOUND" }] };
    }
    feedAddress = feed.nav_feed_address;
    evidence.push({ id: "coinbase_nav_feed_directory", status: "MATCH", feedAddress });
  } catch (error) {
    return { status: "UNVERIFIED", chainId, reasonCodes: ["NAV_FEED_DIRECTORY_UNAVAILABLE"], message: "Coinbase NAV feed mapping could not be retrieved.", officialStock, evidence: [...evidence, { id: "coinbase_nav_feed_directory", status: "UNAVAILABLE", detail: String(error?.message || error).slice(0, 160) }] };
  }

  let oracleRegistry;
  try {
    const [rawParams, rawTokenMultiplier] = await Promise.all([
      rpcRequest(parsedRpc.toString(), "eth_call", [{
        to: STOCKSHIELD_ORACLE_REGISTRY,
        data: SELECTOR.getOracleParams + tokenAddress.slice(2).toLowerCase().padStart(64, "0")
      }, "latest"], fetchImpl, timeoutMs),
      rpcRequest(parsedRpc.toString(), "eth_call", [{
        to: tokenAddress,
        data: SELECTOR.multiplier
      }, "latest"], fetchImpl, timeoutMs)
    ]);
    oracleRegistry = {
      multiplierRaw: decodeWord(rawParams, 0).toString(),
      paused: decodeWord(rawParams, 1) !== 0n,
      tokenMultiplierRaw: decodeWord(rawTokenMultiplier, 0).toString()
    };
  } catch (error) {
    return {
      status: "UNVERIFIED",
      chainId,
      reasonCodes: ["ORACLE_REGISTRY_READ_FAILED"],
      message: "The Coinbase OracleRegistry multiplier/pause state could not be read.",
      officialStock,
      feedAddress,
      evidence: [...evidence, { id: "coinbase_oracle_registry", status: "UNAVAILABLE", detail: String(error?.message || error).slice(0, 160) }]
    };
  }
  evidence.push({ id: "coinbase_oracle_registry", status: "AVAILABLE", ...oracleRegistry });
  if (oracleRegistry.paused) {
    return {
      status: "UNVERIFIED",
      chainId,
      reasonCodes: ["ORACLE_PAUSED_CORPORATE_ACTION"],
      message: "The issuer's OracleRegistry pause flag is active. Price comparison is suspended to avoid false manipulation alerts during a corporate action.",
      officialStock,
      feedAddress,
      oracleRegistry,
      oracle: null,
      market: null,
      divergencePct: null,
      evidence,
      readOnly: true
    };
  }
  if (oracleRegistry.multiplierRaw === "0" || oracleRegistry.tokenMultiplierRaw === "0") {
    return {
      status: "UNVERIFIED",
      chainId,
      reasonCodes: ["INVALID_ORACLE_MULTIPLIER"],
      message: "The B20 token or OracleRegistry returned a zero multiplier.",
      officialStock,
      feedAddress,
      oracleRegistry,
      evidence,
      readOnly: true
    };
  }
  if (oracleRegistry.multiplierRaw !== oracleRegistry.tokenMultiplierRaw) {
    return {
      status: "PRICE_ORACLE_RISK",
      chainId,
      reasonCodes: ["MULTIPLIER_MISMATCH"],
      message: "The Coinbase OracleRegistry multiplier does not match the B20 token multiplier.",
      officialStock,
      feedAddress,
      oracleRegistry,
      evidence,
      readOnly: true
    };
  }

  let roundData;
  let decimals;
  try {
    const [rawRound, rawDecimals] = await Promise.all([
      rpcRequest(parsedRpc.toString(), "eth_call", [{ to: feedAddress, data: SELECTOR.latestRoundData }, "latest"], fetchImpl, timeoutMs),
      rpcRequest(parsedRpc.toString(), "eth_call", [{ to: feedAddress, data: SELECTOR.decimals }, "latest"], fetchImpl, timeoutMs)
    ]);
    roundData = {
      roundId: decodeWord(rawRound, 0),
      answer: decodeSignedWord(rawRound, 1),
      startedAt: decodeWord(rawRound, 2),
      updatedAt: decodeWord(rawRound, 3),
      answeredInRound: decodeWord(rawRound, 4)
    };
    decimals = Number(decodeWord(rawDecimals));
  } catch (error) {
    return { status: "UNVERIFIED", chainId, reasonCodes: ["CHAINLINK_FEED_READ_FAILED"], message: "Chainlink NAV feed could not be read or decoded.", officialStock, feedAddress, oracleRegistry, evidence: [...evidence, { id: "chainlink_feed", status: "UNAVAILABLE", detail: String(error?.message || error).slice(0, 160) }] };
  }

  const updatedAtSeconds = Number(roundData.updatedAt);
  const ageSeconds = Math.floor(nowMs / 1000) - updatedAtSeconds;
  const navPrice = Number(roundData.answer) / (10 ** decimals);
  const roundValid = roundData.roundId > 0n && roundData.answeredInRound >= roundData.roundId;
  const answerValid = roundData.answer > 0n && Number.isFinite(navPrice);
  const timestampValid = updatedAtSeconds > 0 && ageSeconds >= 0;
  if (!roundValid || !answerValid || !timestampValid || decimals < 0 || decimals > 18) {
    return {
      status: "PRICE_ORACLE_RISK",
      chainId,
      reasonCodes: ["INVALID_ORACLE_ROUND"],
      message: "Chainlink returned an invalid, incomplete, non-positive, or future-dated price round.",
      officialStock,
      feedAddress,
      oracleRegistry,
      oracle: { navPrice: answerValid ? navPrice : null, decimals, updatedAt: updatedAtSeconds, ageSeconds },
      evidence: [...evidence, { id: "chainlink_round", status: "FAIL", roundValid, answerValid, timestampValid }]
    };
  }

  // Equity feeds can intentionally hold their last close through weekends,
  // holidays and corporate-action pauses. Without a verified market calendar,
  // age > 24h is a candidate only, not proof of a stale oracle.
  const freshness = ageSeconds <= 26 * 60 * 60
    ? "RECENT"
    : ageSeconds <= 96 * 60 * 60
      ? "AGE_REQUIRES_MARKET_CONTEXT"
      : "STALE_CANDIDATE";
  const oracle = {
    feedAddress,
    navPrice,
    decimals,
    roundId: roundData.roundId.toString(),
    updatedAt: new Date(updatedAtSeconds * 1000).toISOString(),
    ageSeconds,
    freshness
  };
  evidence.push({ id: "chainlink_round", status: "VALID", ...oracle });

  if (freshness !== "RECENT") {
    return {
      status: "UNVERIFIED",
      chainId,
      reasonCodes: ["ORACLE_FRESHNESS_REQUIRES_MARKET_CONTEXT"],
      message: "The feed is older than the normal update window. Market hours, holidays, or a corporate-action pause must be checked before judging the price.",
      officialStock,
      oracleRegistry,
      oracle,
      market: null,
      divergencePct: null,
      evidence,
      readOnly: true
    };
  }

  let pairs;
  try {
    const dexPayload = await fetchJson(DEXSCREENER_TOKEN_PAIRS + encodeURIComponent(tokenAddress), fetchImpl, timeoutMs);
    pairs = normalizeDexPairs(dexPayload, tokenAddress);
  } catch (error) {
    return {
      status: "UNVERIFIED",
      chainId,
      reasonCodes: ["DEX_MARKET_DATA_UNAVAILABLE"],
      message: "The DEX market-price source is unavailable; no price divergence conclusion was made.",
      officialStock,
      oracleRegistry,
      oracle,
      market: null,
      divergencePct: null,
      evidence: [...evidence, { id: "dex_market_data", status: "UNAVAILABLE", detail: String(error?.message || error).slice(0, 160) }],
      readOnly: true
    };
  }

  const bestPool = pairs[0] || null;
  if (!bestPool || bestPool.liquidityUsd < (Number(options.minimumLiquidityUsd) || 25000)) {
    return {
      status: "LOW_LIQUIDITY",
      chainId,
      reasonCodes: ["NO_QUALIFYING_LIQUIDITY_POOL"],
      message: "No Base DEX pool met the minimum liquidity threshold. Low liquidity is not proof of a fake token or manipulated oracle.",
      officialStock,
      oracleRegistry,
      oracle,
      market: bestPool,
      divergencePct: null,
      evidence: [...evidence, { id: "dex_market_data", status: "LOW_LIQUIDITY", poolCount: pairs.length, minimumLiquidityUsd: Number(options.minimumLiquidityUsd) || 25000 }],
      readOnly: true
    };
  }

  const divergencePct = Math.abs(bestPool.priceUsd - navPrice) / navPrice * 100;
  const thresholdPct = Number(options.maxDivergencePct) > 0 ? Number(options.maxDivergencePct) : 3;
  const divergentPools = pairs.filter(pair =>
    pair.liquidityUsd >= Math.max(5000, (Number(options.minimumLiquidityUsd) || 25000) / 5)
    && Math.abs(pair.priceUsd - navPrice) / navPrice * 100 > thresholdPct
  );
  const status = divergencePct > thresholdPct || divergentPools.length > 0 ? "PRICE_ORACLE_RISK" : "NO_MATERIAL_DIVERGENCE";
  const reasonCodes = [];
  if (divergencePct > thresholdPct) reasonCodes.push("TOP_POOL_NAV_DIVERGENCE");
  if (divergentPools.length > 0) reasonCodes.push("MULTI_POOL_NAV_DIVERGENCE");

  return {
    status,
    chainId,
    reasonCodes,
    message: status === "PRICE_ORACLE_RISK"
      ? "Liquid Base DEX pricing diverges from the Chainlink total-return NAV reference beyond the configured threshold."
      : "No material divergence was detected between the Chainlink NAV reference and the highest-liquidity Base DEX pool. This is not a guarantee of safety.",
    officialStock,
    oracleRegistry,
    oracle,
    market: { ...bestPool, qualifyingPoolCount: pairs.length, divergentPoolCount: divergentPools.length },
    divergencePct: Number(divergencePct.toFixed(4)),
    thresholdPct,
    evidence: [...evidence, { id: "dex_vs_nav", status: status === "PRICE_ORACLE_RISK" ? "RISK_DETECTED" : "NO_MATERIAL_DIVERGENCE", divergencePct, thresholdPct, poolCount: pairs.length }],
    readOnly: true
  };
}

export const STOCKSHIELD_ORACLE_RISK_TOOL = Object.freeze({
  name: "payguard_inspect_stock_oracle_risk",
  description: "Compare an official Base tokenized stock's Chainlink total-return NAV feed with liquid Base DEX prices. Read-only and advisory.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["contractAddress"],
    properties: { contractAddress: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$" } }
  }
});
