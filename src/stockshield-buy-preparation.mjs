/**
 * Shared Base Mainnet stock-buy quote preparation for the dashboard API and MCP.
 *
 * This module only gathers evidence, requests a 0x quote, and evaluates the
 * existing fail-closed policy gate. It never signs, approves, submits, or
 * broadcasts a transaction. Wallet authorization remains outside PayGuard.
 */
import { proxyStockShieldRequest } from "./stockshield-proxy.mjs";
import {
  inspectZeroExQuote,
  evaluateBuyExecutability,
  parseDecimalAmount,
  BASE_USDC_ADDRESS,
  BUY_MAX_SLIPPAGE_BPS
} from "./zeroex-swap.mjs";
import { verifyZeroExSettlerTarget } from "./zeroex-settler-registry.mjs";
import { evaluateStockShieldSecurityGate } from "./stockshield-security-gate.mjs";
import { isHeldMarketClosedNav } from "./stockshield-market-closed-buy.mjs";
import { verifyLiquidityEvidenceOnChain } from "./onchain-liquidity.mjs";
import { fetchDexScreenerLiquidity } from "./liquidity-aggregator.mjs";
import {
  getStockShieldFeatureFlags,
  gateBuyExecutionByFeatureFlag
} from "./stockshield-feature-flags.mjs";

export const BUY_MAX_USDC = 1000;
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

function invalid(message, statusCode = 400) {
  return {
    statusCode,
    body: {
      service: "payguard-buy-gate",
      phase: "quote-and-risk-gate",
      chainId: 8453,
      decision: "BLOCKED",
      executable: false,
      transaction: null,
      approval: { required: false },
      readOnly: true,
      error: message
    }
  };
}

/** Why an identity check failed: an unlisted token and an unavailable service are different answers. */
export function identityError(securityGate, inspection) {
  if (!securityGate.checks.some(item => item.id === "stock_identity" && item.status === "FAIL")) return null;
  const authenticity = inspection?.evidence?.authenticity;
  const evidence = Array.isArray(authenticity?.evidence) ? authenticity.evidence : [];
  if (!authenticity || evidence.some(code => /UNAVAILABLE|STALE|SUPPLY_INVALID/.test(code))) {
    return "Stock verification is unavailable right now. Nothing was prepared; try again.";
  }
  if (evidence.includes("OFFICIAL_RECORD_HAS_ZERO_TOTAL_SUPPLY")) {
    return "Coinbase lists this stock, but no tokens have been issued yet.";
  }
  return "This token is not in the verified list";
}

function blockedBySecurityGate(securityGate, featureFlags, inspection) {
  return {
    statusCode: 200,
    body: {
      service: "payguard-buy-gate",
      phase: "security-preflight",
      chainId: 8453,
      decision: "BLOCKED",
      executable: false,
      blockedBy: securityGate.blockedBy,
      securityGate,
      checks: securityGate.checks,
      quote: null,
      transaction: null,
      approval: { required: false },
      requiredAcknowledgements: [],
      executionEnabled: featureFlags?.buyExecutionEnabled === true,
      signingEnabled: false,
      approvalGranted: false,
      transactionBroadcast: false,
      readOnly: true,
      safetyProof: false,
      error: identityError(securityGate, inspection) || "The central StockShield security gate did not pass. No 0x quote or transaction was prepared."
    }
  };
}

/**
 * Prepare a route-specific USDC -> Base tokenized-stock quote.
 *
 * Dependencies are injectable for deterministic tests. Production callers
 * use the existing StockShield proxy, 0x API wrapper, Settler registry check,
 * and server-side execution feature flag.
 */
export async function prepareStockBuyQuote(input = {}, options = {}) {
  const proxy = typeof options.proxy === "function" ? options.proxy : proxyStockShieldRequest;
  const quoteInspector = typeof options.quoteInspector === "function" ? options.quoteInspector : inspectZeroExQuote;
  const settlerVerifier = typeof options.settlerVerifier === "function" ? options.settlerVerifier : verifyZeroExSettlerTarget;
  const clientIp = typeof options.clientIp === "string" ? options.clientIp : undefined;
  const featureFlags = options.featureFlags && typeof options.featureFlags === "object"
    ? options.featureFlags
    : getStockShieldFeatureFlags(options.env || process.env);
  const slippageBps = input?.slippageBps === undefined ? 100 : input.slippageBps;

  let sellAmount;
  try {
    sellAmount = parseDecimalAmount(input?.usdcAmount, 6);
  } catch (error) {
    return invalid(error?.message || "A positive USDC amount is required.");
  }

  if (BigInt(sellAmount) > BigInt(BUY_MAX_USDC) * 1000000n) {
    return invalid("usdcAmount exceeds the " + BUY_MAX_USDC + " USDC per-order limit.");
  }

  const stockAddress = typeof input?.stockAddress === "string" ? input.stockAddress.trim() : "";
  const taker = typeof input?.taker === "string" ? input.taker.trim() : "";
  if (!ADDRESS_RE.test(stockAddress) || !ADDRESS_RE.test(taker) ||
      !Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > BUY_MAX_SLIPPAGE_BPS) {
    return invalid(
      "stockAddress and taker must be 20-byte EVM addresses and slippageBps an integer from 0 to " +
      BUY_MAX_SLIPPAGE_BPS + "."
    );
  }

  const inspectArgs = { operation: "inspect", address: stockAddress };
  const contractAuditArgs = { operation: "contractSecurity", address: stockAddress };
  if (clientIp) {
    inspectArgs.clientIp = clientIp;
    contractAuditArgs.clientIp = clientIp;
  }
  const [inspected, contractSecurity] = await Promise.all([
    Promise.resolve().then(() => proxy(inspectArgs)).catch(() => null),
    Promise.resolve().then(() => proxy(contractAuditArgs)).catch(() => null)
  ]);
  let inspection = inspected?.status === 200 ? inspected.body : null;
  if (proxy === proxyStockShieldRequest && inspection?.evidence?.liquidity) {
    const evidence = inspection.evidence;
    let liquidityInput = evidence.liquidity;
    try {
      const indexed = await fetchDexScreenerLiquidity(stockAddress, { fetchImpl: options.onChainFetchImpl || fetch });
      if (indexed) {
        const existing = Array.isArray(liquidityInput.pool_evidence) ? liquidityInput.pool_evidence : [];
        const bstocksPools = Array.isArray(evidence.bstocks?.pools) ? evidence.bstocks.pools : [];
        const pool_evidence = [...existing, ...bstocksPools.map(pool => ({ pair_address: pool.address, dex_id: pool.dex, liquidity_usd: pool.liquidityUsd, source: "BStocks public API" })), ...indexed.pools.map(pool => ({
          pair_address: pool.pool_address, dex_id: pool.dex, liquidity_usd: pool.liquidity_usd
        }))];
        liquidityInput = {
          ...liquidityInput,
          source: liquidityInput.source || indexed.source,
          reported_total_liquidity_usd: Number(liquidityInput.reported_total_liquidity_usd) > 0
            ? liquidityInput.reported_total_liquidity_usd : indexed.liquidity_usd,
          eligible_total_liquidity_usd: Number(liquidityInput.eligible_total_liquidity_usd) > 0
            ? liquidityInput.eligible_total_liquidity_usd : null,
          pool_evidence
        };
      }
    } catch { /* keep backend pool evidence and its provider fallback */ }
    const liquidity = await verifyLiquidityEvidenceOnChain(
      stockAddress,
      liquidityInput,
      evidence.oracle?.reference_price_usd ?? evidence.authenticity?.registered_asset?.nav_price,
      { ...(options.onChainOptions || {}), ...(options.onChainLiquidityReader ? { reader: options.onChainLiquidityReader } : {}) }
    );
    inspection = { ...inspection, evidence: { ...evidence, liquidity } };
  }
  const stockSecurity = evaluateStockShieldSecurityGate({ stockAddress, inspection, contractSecurity });
  // A held market-closed NAV may proceed to quote preparation (so the NAV comparison and
  // explicit user acknowledgement can run) when the oracle is UNKNOWN only for that held
  // state and every other security check passes, except that stock liquidity may remain
  // UNKNOWN. Liquidity UNKNOWN is surfaced as an explicit warning and acknowledgement;
  // only hard quote-integrity failures and unrelated security gates block before 0x.
  const liquidityCheck = stockSecurity.checks.find(item => item.id === "stock_liquidity");
  const liquidityIntegrityFailure = liquidityCheck?.status === "UNKNOWN" &&
    /hard quote-integrity check failed/i.test(liquidityCheck.detail || "");
  const heldMarketClosedOracleReviewable = isHeldMarketClosedNav(inspection) &&
    stockSecurity.checks.some(item => item.id === "stock_oracle" && ["UNKNOWN", "WARNING"].includes(item.status));
  const blockingIds = stockSecurity.blockedBy.filter(id => {
    if (id === "stock_liquidity" && !liquidityIntegrityFailure) return false;
    if (id === "stock_oracle" && heldMarketClosedOracleReviewable) return false;
    return true;
  });
  if (blockingIds.length > 0) {
    return blockedBySecurityGate({ ...stockSecurity, blockedBy: blockingIds }, featureFlags, inspection);
  }

  const quote = await quoteInspector({
    chainId: "8453",
    sellToken: BASE_USDC_ADDRESS,
    buyToken: stockAddress,
    sellAmount,
    taker,
    slippageBps
  });
  const settlerTarget = quote?.decodedTransaction?.decoded?.target || null;
  const settlerRegistry = await settlerVerifier(settlerTarget);
  const decision = evaluateBuyExecutability({
    stockAddress,
    sellAmount,
    taker,
    slippageBps,
    inspection,
    contractSecurity,
    quote,
    settlerRegistry,
    marketClosedPriceAcknowledged: input?.marketClosedPriceAcknowledged === true,
    lowLiquidityAcknowledged: input?.lowLiquidityAcknowledged === true,
    marketClosedPriceEnv: options.env || process.env,
    riskWarningsAcknowledged: input?.riskWarningsAcknowledged === true
  });
  const gatedDecision = gateBuyExecutionByFeatureFlag(decision, featureFlags);

  return {
    statusCode: 200,
    body: {
      service: "payguard-buy-gate",
      phase: "quote-and-risk-gate",
      chainId: 8453,
      ...gatedDecision,
      executionEnabled: featureFlags?.buyExecutionEnabled === true,
      signingEnabled: false,
      approvalGranted: false,
      transactionBroadcast: false
    }
  };
}
