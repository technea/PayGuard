/**
 * Read-only Base Mainnet stock-sell quote preparation.
 *
 * It reuses the existing StockShield inspect endpoint, generic 0x quote adapter,
 * and live Settler registry verifier. It never constructs an approval transaction,
 * exposes executable calldata, signs, submits, or broadcasts.
 */
import { proxyStockShieldRequest } from "./stockshield-proxy.mjs";
import {
  inspectZeroExQuote,
  parseDecimalAmount,
  BASE_USDC_ADDRESS,
  BUY_MAX_SLIPPAGE_BPS
} from "./zeroex-swap.mjs";
import { verifyZeroExSettlerTarget } from "./zeroex-settler-registry.mjs";
import { isVerifiedZeroExSettlerRegistryEvidence } from "./zeroex-swap.mjs";
import { evaluateStockShieldSecurityGate } from "./stockshield-security-gate.mjs";
import { verifyLiquidityEvidenceOnChain } from "./onchain-liquidity.mjs";
import { fetchDexScreenerLiquidity } from "./liquidity-aggregator.mjs";
import { identityError } from "./stockshield-buy-preparation.mjs";
import { appendLiquidityTierChecks, quoteSlippageBps, readLiquidityPolicy } from "./stockshield-liquidity-policy.mjs";
import { getStockShieldFeatureFlags } from "./stockshield-feature-flags.mjs";

export const SELL_MAX_USDC_NOTIONAL = 1000;
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const POSITIVE_INTEGER_RE = /^[1-9]\d*$/;

function normalizeAddress(value) {
  return typeof value === "string" && ADDRESS_RE.test(value.trim()) ? value.trim().toLowerCase() : null;
}

function formatUnits(value, decimals) {
  const amount = BigInt(value);
  const scale = 10n ** BigInt(decimals);
  const whole = amount / scale;
  const remainder = (amount % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return remainder ? String(whole) + "." + remainder : String(whole);
}

function blocked(message, statusCode = 400, errors = []) {
  return {
    statusCode,
    body: {
      service: "payguard-sell-quote",
      phase: "quote-and-risk-preflight",
      chainId: 8453,
      decision: "BLOCKED",
      quoteReady: false,
      error: message,
      blockedBy: [...errors],
      quote: null,
      approval: { required: false },
      transaction: null,
      signingEnabled: false,
      approvalGranted: false,
      transactionBroadcast: false,
      safetyProof: false,
      readOnly: true,
      errors: [...errors, message]
    }
  };
}

export async function prepareStockSellQuote(input = {}, options = {}) {
  const proxy = typeof options.proxy === "function" ? options.proxy : proxyStockShieldRequest;
  const quoteInspector = typeof options.quoteInspector === "function" ? options.quoteInspector : inspectZeroExQuote;
  const settlerVerifier = typeof options.settlerVerifier === "function" ? options.settlerVerifier : verifyZeroExSettlerTarget;
  const clientIp = typeof options.clientIp === "string" ? options.clientIp : undefined;
  const featureFlags = options.featureFlags && typeof options.featureFlags === "object"
    ? options.featureFlags
    : getStockShieldFeatureFlags(options.env || process.env);
  const executionEnabled = options.includeExecution === true && featureFlags.sellExecutionEnabled === true;
  const expiresAt = new Date(Date.now() + 30_000).toISOString();
  const stockAddress = normalizeAddress(input?.stockAddress);
  const taker = normalizeAddress(input?.taker);
  const slippageBps = input?.slippageBps === undefined ? 100 : input.slippageBps;

  if (!stockAddress || stockAddress === BASE_USDC_ADDRESS || !taker ||
      !Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > BUY_MAX_SLIPPAGE_BPS) {
    return blocked("stockAddress and taker must be valid distinct Base addresses, and slippageBps must be from 0 to " + BUY_MAX_SLIPPAGE_BPS + ".");
  }

  const inspectArgs = { operation: "inspect", address: stockAddress };
  if (clientIp) inspectArgs.clientIp = clientIp;
  let inspected;
  try {
    inspected = await proxy(inspectArgs);
  } catch {
    return blocked("StockShield inspection is unavailable. No sell quote was prepared.", 503);
  }
  if (inspected?.status !== 200 || !inspected?.body || typeof inspected.body !== "object") {
    return blocked("StockShield inspection is unavailable. No sell quote was prepared.", 503);
  }
  let inspection = inspected.body;
  if (proxy === proxyStockShieldRequest && inspection?.evidence?.liquidity) {
    const evidence = inspection.evidence;
    let liquidityInput = evidence.liquidity;
    try {
      const indexed = await fetchDexScreenerLiquidity(stockAddress, { fetchImpl: options.onChainFetchImpl || fetch });
      if (indexed) {
        const existing = Array.isArray(liquidityInput.pool_evidence) ? liquidityInput.pool_evidence : [];
        const bstocksPools = Array.isArray(evidence.bstocks?.pools) ? evidence.bstocks.pools : [];
        const pool_evidence = [...existing,
          ...bstocksPools.map(pool => ({ pair_address: pool.address, dex_id: pool.dex, liquidity_usd: pool.liquidityUsd, source: "BStocks public API" })),
          ...indexed.pools.map(pool => ({ pair_address: pool.pool_address, dex_id: pool.dex, liquidity_usd: pool.liquidity_usd }))
        ];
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
    } catch { /* keep backend pool evidence and provider fallback */ }
    const liquidity = await verifyLiquidityEvidenceOnChain(
      stockAddress,
      liquidityInput,
      evidence.oracle?.reference_price_usd ?? evidence.authenticity?.registered_asset?.nav_price,
      { ...(options.onChainOptions || {}), ...(options.onChainLiquidityReader ? { reader: options.onChainLiquidityReader } : {}) }
    );
    inspection = { ...inspection, evidence: { ...evidence, liquidity } };
  }

  const contractAuditArgs = { operation: "contractSecurity", address: stockAddress };
  if (clientIp) contractAuditArgs.clientIp = clientIp;
  let contractSecurity;
  try {
    contractSecurity = await proxy(contractAuditArgs);
  } catch {
    contractSecurity = null;
  }
  const stockSecurity = evaluateStockShieldSecurityGate({
    stockAddress,
    inspection,
    contractSecurity
  });
  const liquidityCheck = stockSecurity.checks.find(item => item.id === "stock_liquidity");
  const liquidityIntegrityFailure = liquidityCheck?.status === "UNKNOWN" &&
    /hard quote-integrity check failed/i.test(liquidityCheck.detail || "");
  const blockingIds = stockSecurity.blockedBy.filter(id =>
    id !== "stock_liquidity" || liquidityIntegrityFailure
  );
  const normalizedSecurity = {
    ...stockSecurity,
    blockedBy: blockingIds,
    checks: stockSecurity.checks.map(item =>
      item.id === "stock_liquidity" && item.status === "UNKNOWN" && !liquidityIntegrityFailure
        ? { ...item, status: "WARNING", detail: item.detail + " Liquidity uncertainty is warning-only; a firm executable 0x quote is still required." }
        : item
    )
  };
  if (blockingIds.length > 0) {
    const result = blocked(
      identityError(stockSecurity, inspection) ||
        "The central StockShield security gate did not pass. Contract, identity and quote-integrity failures remain blocking.",
      200,
      blockingIds
    );
    result.body.securityGate = normalizedSecurity;
    result.body.checks = stockSecurity.checks;
    return result;
  }

  const decimals = stockSecurity.identity.decimals;
  const symbol = stockSecurity.identity.symbol;
  if (typeof decimals !== "number" || !Number.isInteger(decimals) || decimals < 0 || decimals > 36 ||
      typeof symbol !== "string" || !symbol.trim()) {
    return blocked("Verified issuer metadata does not contain a usable stock symbol and token precision. Selling is blocked.", 200,
      ["VERIFIED_STOCK_METADATA_INCOMPLETE"]);
  }

  let sellAmount;
  try {
    sellAmount = parseDecimalAmount(input?.stockAmount, decimals);
  } catch (error) {
    return blocked(error?.message || "A positive decimal stock amount is required.");
  }

  if (BigInt(sellAmount) > (2n ** 256n) - 1n) return blocked("Stock amount exceeds the supported uint256 range.");

  const slippage = slippageBps;
  let quote;
  try {
    quote = await quoteInspector({
      chainId: "8453",
      sellToken: stockAddress,
      buyToken: BASE_USDC_ADDRESS,
      sellAmount,
      taker,
      slippageBps: slippage
    });
  } catch {
    return blocked("The 0x Base Mainnet sell quote service is unavailable.", 503);
  }

  const decoded = quote?.decodedTransaction && typeof quote.decodedTransaction === "object"
    ? quote.decodedTransaction
    : null;
  const outer = decoded?.decoded && typeof decoded.decoded === "object" ? decoded.decoded : null;
  const settler = outer?.settlerExecute && typeof outer.settlerExecute === "object" ? outer.settlerExecute : null;
  const settlerTarget = normalizeAddress(outer?.target);
  let settlerRegistry = { status: "UNKNOWN", verified: false, target: settlerTarget, reason: "Settler target is unavailable." };
  if (settlerTarget) {
    try { settlerRegistry = await settlerVerifier(settlerTarget); } catch { /* fail closed below */ }
  }

  const normalized = quote?.normalized && typeof quote.normalized === "object" ? quote.normalized : {};
  const checks = [];
  const check = (id, status, detail) => checks.push({ id, status, detail });

  const riskWarningIds = normalizedSecurity.checks.filter(item => item.status === "WARNING").map(item => item.id);
  checks.push(...normalizedSecurity.checks.map(item => item.status === "WARNING" && input?.riskWarningsAcknowledged === true
    ? { ...item, acknowledged: true, detail: item.detail + " User acknowledgement received." }
    : item));
  if (riskWarningIds.length) check("risk_evidence_confirmation", input?.riskWarningsAcknowledged === true ? "PASS" : "WARNING",
    input?.riskWarningsAcknowledged === true
      ? "The user acknowledged every displayed StockShield incomplete/caution evidence item."
      : "Review each StockShield check-not-completed or caution warning and explicitly acknowledge before wallet review.");

  check("quote_data", quote?.dataStatus === "AVAILABLE" && quote?.provider === "0x-v2" ? "PASS" : "FAIL",
    "A complete 0x Base Mainnet quote is required.");
  check("quote_liquidity", normalized.liquidityAvailable === true ? "PASS" : "FAIL",
    "0x must report liquidityAvailable = true.");
  const blockingCodes = new Set(["QUOTE_PARAM_MISMATCH", "ALLOWANCE_TARGET_SPENDER_MISMATCH", "NON_CANONICAL_ALLOWANCE_HOLDER", "SETTLER_EXECUTION_ENVELOPE_UNVERIFIED"]);
  const badCodes = (quote?.reasonCodes || []).filter(code => blockingCodes.has(code));
  check("quote_consistency", quote?.verdict !== "BLOCK" && quote?.verdict !== "REVIEW" && badCodes.length === 0 ? "PASS" : "FAIL",
    badCodes.length ? "Quote flagged: " + badCodes.join(", ") : "0x quote verdict must not be BLOCK or REVIEW.");
  check("quote_tokens", normalized.sellToken === stockAddress && normalized.buyToken === BASE_USDC_ADDRESS &&
    String(normalized.sellAmount) === sellAmount ? "PASS" : "FAIL",
    "Quote must sell exactly the verified stock token and requested amount for native Base USDC.");
  check("min_usdc_output", POSITIVE_INTEGER_RE.test(String(normalized.minBuyAmount || "")) &&
    POSITIVE_INTEGER_RE.test(String(normalized.buyAmount || "")) ? "PASS" : "FAIL",
    "The quote must provide positive expected and minimum USDC output.");

  const amountCap = BigInt(SELL_MAX_USDC_NOTIONAL) * 1000000n;
  const outputWithinCap = POSITIVE_INTEGER_RE.test(String(normalized.buyAmount || "")) &&
    BigInt(normalized.buyAmount) <= amountCap &&
    POSITIVE_INTEGER_RE.test(String(normalized.minBuyAmount || "")) &&
    BigInt(normalized.minBuyAmount) <= amountCap;
  check("max_usdc_notional", outputWithinCap ? "PASS" : "FAIL",
    "Estimated and minimum sell proceeds must not exceed the 1000 USDC per-order notional cap.");

  check("transaction_target", normalized.transaction?.to === "0x0000000000001ff3684f28c67538d4d072c22734" &&
    typeof normalized.transaction?.data === "string" && /^0x[0-9a-f]+$/i.test(normalized.transaction.data) &&
    decoded?.operation === "ZEROEX_ALLOWANCE_HOLDER_EXEC" && outer ? "PASS" : "FAIL",
    "The unsigned quote must target the canonical Base 0x AllowanceHolder exec envelope.");
  check("transaction_value", String(normalized.transaction?.value ?? "") === "0" ? "PASS" : "FAIL",
    "A stock-for-USDC sale must not send native ETH.");
  check("transaction_decoded", outer?.operator === settlerTarget && outer?.target === settlerTarget &&
    outer?.token === stockAddress && String(outer?.amount) === sellAmount ? "PASS" : "FAIL",
    "AllowanceHolder.exec operator and target must both match the quoted Settler; stock token and atomic amount must match the request.");
  const registryMatches = isVerifiedZeroExSettlerRegistryEvidence(settlerRegistry, settlerTarget);
  check("settler_registry", registryMatches ? "PASS" : settlerRegistry?.status === "BLOCKED" ? "FAIL" : "UNKNOWN",
    "The quoted Settler must match the current or previous Base feature-2 registry address.");
  check("settler_output", settler?.recipient === taker && settler?.buyToken === BASE_USDC_ADDRESS &&
    POSITIVE_INTEGER_RE.test(String(settler?.minAmountOut || "")) &&
    BigInt(settler.minAmountOut) >= BigInt(normalized.minBuyAmount || "0") ? "PASS" : "FAIL",
    "Settler output must deliver native Base USDC to the connected wallet and enforce at least the 0x minimum output.");
  check("allowance_target", normalized.allowanceTarget === "0x0000000000001ff3684f28c67538d4d072c22734" &&
    (!normalized.allowanceIssueSpender || normalized.allowanceIssueSpender === "0x0000000000001ff3684f28c67538d4d072c22734") ? "PASS" : "FAIL",
    "Any stock-token allowance must use the canonical 0x AllowanceHolder only.");
  check("taker_balance", normalized.issues?.present && normalized.issues.balance === null ? "PASS" :
    (normalized.issues?.present ? "FAIL" : "UNKNOWN"),
    "0x preflight must not report an insufficient stock-token balance.");
  check("simulation", normalized.issues?.present && normalized.issues.simulationIncomplete === false ? "PASS" : "UNKNOWN",
    "0x preflight simulation must be complete.");

  const liquidity = inspected.body?.evidence?.liquidity;
  const proceedsUsd = POSITIVE_INTEGER_RE.test(String(normalized.buyAmount || "")) ? Number(normalized.buyAmount) / 1e6 : NaN;
  const tier = appendLiquidityTierChecks(check, {
    liquidity,
    amountUsd: proceedsUsd,
    slippageBps: slippage,
    buyAmount: normalized.buyAmount,
    minBuyAmount: normalized.minBuyAmount,
    acknowledged: input?.lowLiquidityAcknowledged === true,
    riskAcknowledged: input?.riskWarningsAcknowledged === true,
    expiresAt: typeof quote?.expiresAt === "string" ? quote.expiresAt : undefined
  });
  const policy = readLiquidityPolicy(liquidity);
  const lowLiquidity = tier && tier.tier !== "LOW_RISK" && tier.tier !== "BLOCKED" ? {
    tier: tier.tier,
    riskLabel: ({ MEDIUM_RISK: "Medium Risk", HIGH_RISK: "High Risk", VERY_HIGH_RISK: "Very High Risk", UNVERIFIED: "Liquidity Unverified" })[tier.tier] || "Liquidity Unverified",
    warning: "Liquidity tier is a risk disclosure, not a sell-gate rejection. The actual 0x quote and its normal slippage limit still apply. Acknowledge the displayed liquidity evidence before wallet review.",
    eligibleUsd: typeof liquidity?.eligible_total_liquidity_usd === "number" ? liquidity.eligible_total_liquidity_usd : null,
    source: liquidity?.source || null,
    verificationStatus: liquidity?.verification_status || "UNVERIFIED",
    slippageBps: quoteSlippageBps(normalized.buyAmount, normalized.minBuyAmount),
    requestedSlippageBps: slippage,
    maxSlippageBps: policy?.normalMaxSlippageBps ?? 300,
    minAmountOut: normalized.minBuyAmount || null,
    acknowledged: input?.lowLiquidityAcknowledged === true
  } : tier ? { tier: tier.tier } : { tier: "UNVERIFIED", riskLabel: "Liquidity Unverified", eligibleUsd: null, acknowledged: input?.lowLiquidityAcknowledged === true };

  const failed = checks.filter(item => item.status === "FAIL");
  const unknown = checks.filter(item => item.status === "UNKNOWN");
  const warnings = checks.filter(item => item.status === "WARNING" && item.acknowledged !== true);
  const quoteReady = failed.length === 0 && unknown.length === 0 && warnings.length === 0;
  const acknowledgementOnly = !quoteReady && failed.length === 0 && unknown.length === 0 && warnings.length > 0
    && warnings.every(item => ["low_liquidity_confirmation", "risk_evidence_confirmation", "stock_liquidity", "stock_oracle", "stock_market_manipulation", "stock_contract_security", "token_restrictions", "stock_executable_exit", "liquidity_price_gap"].includes(item.id));
  const showQuote = quoteReady || acknowledgementOnly;
  const requiredAcknowledgements = [];
  if (warnings.some(item => item.id === "low_liquidity_confirmation")) requiredAcknowledgements.push("LOW_LIQUIDITY_WARNING");
  if (warnings.some(item => ["risk_evidence_confirmation", "liquidity_price_gap"].includes(item.id))) requiredAcknowledgements.push("STOCKSHIELD_RISK_WARNINGS");
  const approvalRequired = quoteReady && Boolean(normalized.issues?.allowance);
  return {
    statusCode: 200,
    body: {
      service: "payguard-sell-quote",
      phase: "quote-and-risk-preflight",
      chainId: 8453,
      decision: quoteReady ? (executionEnabled ? "READY_FOR_USER_WALLET_REVIEW" : "QUOTE_READY_FOR_SEPARATE_WALLET_REVIEW") : (acknowledgementOnly ? "WARNING" : "BLOCKED"),
      quoteReady,
      blockedBy: [...failed, ...unknown, ...warnings].map(item => item.id),
      riskReview: {
        warningIds: [...new Set([...riskWarningIds, ...checks.filter(item => item.id === "liquidity_price_gap").map(item => item.id)])],
        priceDifferencePct: null
      },
      securityGate: normalizedSecurity,
      checks,
      requiredAcknowledgements,
      lowLiquidity,
      stock: { address: stockAddress, symbol: symbol.trim(), decimals, quantity: String(input.stockAmount).trim() },
      quote: showQuote ? {
        sellToken: stockAddress,
        buyToken: BASE_USDC_ADDRESS,
        sellAmount,
        buyAmount: normalized.buyAmount,
        minBuyAmount: normalized.minBuyAmount,
        buyAmountUsdc: formatUnits(normalized.buyAmount, 6),
        minBuyAmountUsdc: formatUnits(normalized.minBuyAmount, 6),
        slippageBps: slippage
      } : null,
      approval: {
        required: approvalRequired,
        ...(approvalRequired ? {
          token: stockAddress,
          spender: "0x0000000000001ff3684f28c67538d4d072c22734",
          amount: sellAmount,
          note: "A separate exact stock-token approval would be required; no approval transaction is constructed here."
        } : {})
      },
      transaction: quoteReady && executionEnabled ? {
        to: normalized.transaction.to,
        data: normalized.transaction.data,
        value: "0",
        ...(normalized.transaction.gas ? { gas: normalized.transaction.gas } : {})
      } : null,
      executionEnabled,
      executionPrepared: quoteReady && executionEnabled,
      expiresAt,
      signingEnabled: false,
      approvalGranted: false,
      transactionBroadcast: false,
      safetyProof: false,
      readOnly: true,
      userWalletOnly: true,
      advisoryOnly: true,
      settlerRegistry,
      limitations: [
        "MCP callers remain read-only and never receive transaction calldata; only the browser-only sell route can expose an unsigned transaction when STOCKSHIELD_SELL_EXECUTION_ENABLED is explicitly true.",
        "PayGuard never holds keys or signs, approves, submits or broadcasts on behalf of a wallet; the connected user's EIP-1193 wallet handles every signature and transaction.",
        "No approval transaction is returned by the API. The browser prepares a separate exact-amount stock-token approval only after explicit user review.",
        "The 0x Settler inner DEX action payload is not fully decoded; safetyProof remains false.",
        "External holdings, transfers, tax basis and realized P&L are not reconciled by this quote."
      ]
    }
  };
}
