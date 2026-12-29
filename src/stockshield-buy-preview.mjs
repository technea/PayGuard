/**
 * What the approval page shows before a wallet is connected: an indicative 0x price (no taker,
 * no calldata), the NAV comparison and the gate's blocking checks. It prepares nothing to send.
 */
import { proxyStockShieldRequest } from "./stockshield-proxy.mjs";
import { inspectZeroExPrice, parseDecimalAmount, BASE_USDC_ADDRESS } from "./zeroex-swap.mjs";
import { evaluateStockShieldSecurityGate } from "./stockshield-security-gate.mjs";
import { verifyLiquidityEvidenceOnChain } from "./onchain-liquidity.mjs";
import { fetchDexScreenerLiquidity } from "./liquidity-aggregator.mjs";
import { evaluateMarketClosedBuyPrice, isHeldMarketClosedNav } from "./stockshield-market-closed-buy.mjs";

export async function previewStockBuy({ stockAddress, usdcAmount } = {}, options = {}) {
  const proxy = options.proxy || proxyStockShieldRequest;
  const priceInspector = options.priceInspector || inspectZeroExPrice;
  const clientIp = options.clientIp;
  let sellAmount;
  try { sellAmount = parseDecimalAmount(usdcAmount, 6); } catch { sellAmount = null; }
  if (!/^0x[a-fA-F0-9]{40}$/.test(String(stockAddress)) || !sellAmount || BigInt(sellAmount) > 1_000_000_000n) {
    return { statusCode: 400, body: { error: "A stock contract and an amount up to 1000 USDC are required." } };
  }

  const read = operation => Promise.resolve()
    .then(() => proxy({ operation, address: stockAddress, ...(clientIp ? { clientIp } : {}) }))
    .catch(() => null);
  const [inspected, contractSecurity] = await Promise.all([read("inspect"), read("contractSecurity")]);
  let inspection = inspected?.status === 200 ? inspected.body : null;
  if (proxy === proxyStockShieldRequest && inspection?.evidence?.liquidity) {
    const evidence = inspection.evidence;
    let liquidityInput = evidence.liquidity;
    try {
      const indexed = await fetchDexScreenerLiquidity(stockAddress, { fetchImpl: options.onChainFetchImpl || fetch });
      if (indexed) {
        const existing = Array.isArray(liquidityInput.pool_evidence) ? liquidityInput.pool_evidence : [];
        const bstocksPools = Array.isArray(evidence.bstocks?.pools) ? evidence.bstocks.pools : [];
        liquidityInput = {
          ...liquidityInput,
          source: liquidityInput.source || indexed.source,
          reported_total_liquidity_usd: Number(liquidityInput.reported_total_liquidity_usd) > 0
            ? liquidityInput.reported_total_liquidity_usd : indexed.liquidity_usd,
          eligible_total_liquidity_usd: Number(liquidityInput.eligible_total_liquidity_usd) > 0
            ? liquidityInput.eligible_total_liquidity_usd : null,
          pool_evidence: [
            ...existing,
            ...bstocksPools.map(pool => ({
              pair_address: pool.address, dex_id: pool.dex, liquidity_usd: pool.liquidityUsd, source: "BStocks public API"
            })),
            ...indexed.pools.map(pool => ({ pair_address: pool.pool_address, dex_id: pool.dex, liquidity_usd: pool.liquidity_usd }))
          ]
        };
      }
    } catch { /* preserve backend evidence; missing provider data stays unverified */ }
    const liquidity = await verifyLiquidityEvidenceOnChain(
      stockAddress,
      liquidityInput,
      evidence.oracle?.reference_price_usd ?? evidence.authenticity?.registered_asset?.nav_price,
      { ...(options.onChainOptions || {}), ...(options.onChainLiquidityReader ? { reader: options.onChainLiquidityReader } : {}) }
    );
    inspection = { ...inspection, evidence: { ...evidence, liquidity } };
  }
  const gate = evaluateStockShieldSecurityGate({ stockAddress, inspection, contractSecurity });
  const heldClosed = isHeldMarketClosedNav(inspection);
  const blocking = gate.checks.filter(check => check.status !== "PASS" && check.status !== "LOW" && check.status !== "WARNING" &&
    !(heldClosed && check.id === "stock_oracle" && check.status === "UNKNOWN"));

  const asset = inspection?.evidence?.authenticity?.registered_asset || {};
  const body = {
    stockAddress, usdcAmount,
    symbol: typeof asset.symbol === "string" ? asset.symbol : null,
    decimals: Number.isInteger(asset.decimals) ? asset.decimals : null,
    marketClosed: heldClosed,
    priceCheck: null,
    estimatedReceiveAtomic: null,
    minimumReceiveAtomic: null,
    blockingChecks: blocking
  };
  if (blocking.length) return { statusCode: 200, body };

  const price = await Promise.resolve()
    .then(() => priceInspector({ chainId: "8453", sellToken: BASE_USDC_ADDRESS, buyToken: stockAddress, sellAmount, slippageBps: 100 }))
    .catch(() => null);
  body.estimatedReceiveAtomic = price?.normalized?.buyAmount || null;
  body.minimumReceiveAtomic = price?.normalized?.minBuyAmount || null;
  if (heldClosed) {
    body.priceCheck = evaluateMarketClosedBuyPrice({ inspection, quote: price, stockAddress, expectedSellAmount: sellAmount });
  }
  if (!body.minimumReceiveAtomic) {
    body.blockingChecks = [{ id: "price_preview", status: "UNKNOWN", detail: "No price is available right now." }];
  }
  return { statusCode: 200, body };
}
