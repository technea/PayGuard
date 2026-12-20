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
      blockedBy: [...errors],
      quote: null,
      approval: { required: false },
      transaction: null,
      signingEnabled: false,
      approvalGranted: false,
      transactionBroadcast: false,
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

  const evidence = inspected.body.evidence && typeof inspected.body.evidence === "object" ? inspected.body.evidence : {};
  const authenticity = evidence.authenticity && typeof evidence.authenticity === "object" ? evidence.authenticity : {};
  const registered = authenticity.registered_asset && typeof authenticity.registered_asset === "object"
    ? authenticity.registered_asset
    : {};
  if (authenticity.status !== "VERIFIED" || normalizeAddress(registered.address) !== stockAddress) {
    return blocked("The exact stock contract is not currently VERIFIED by the StockShield issuer reference. Selling is blocked.", 200,
      ["STOCK_IDENTITY_NOT_VERIFIED"]);
  }

  const decimals = registered.decimals;
  const symbol = registered.symbol;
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

  check("stock_identity", "PASS", "Exact Base stock contract matched the current Coinbase issuer reference.");
  const cleanStatuses = {
    liquidity: new Set(["VERIFIED", "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS"]),
    oracle: new Set(["VERIFIED", "NO_DIVERGENCE_DETECTED"]),
    market_manipulation: new Set(["VERIFIED", "NO_ABNORMAL_MARKET_SIGNAL"])
  };
  const riskStatuses = new Set([
    "LOW_LIQUIDITY", "ZERO_LIQUIDITY_REPORTED", "LIQUIDITY_CONCENTRATION_RISK",
    "PRICE_ORACLE_RISK", "ORACLE_STALE", "POSSIBLE_MANIPULATION_SIGNAL", "RISK_DETECTED"
  ]);
  for (const [id, label] of [["liquidity", "liquidity"], ["oracle", "NAV/price"], ["market_manipulation", "market-manipulation"]]) {
    const status = evidence[id]?.status;
    if (cleanStatuses[id].has(status)) check("stock_" + id, "PASS", "StockShield " + label + " evidence is clean under its backend allow-list.");
    else if (riskStatuses.has(status)) check("stock_" + id, "FAIL", "StockShield detected risk in " + label + " evidence: " + status + ".");
    else check("stock_" + id, "UNKNOWN", "StockShield " + label + " evidence is " + (status || "missing") + ". Unknown evidence blocks selling.");
  }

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
    decoded?.operation === "ZEROEX_ALLOWANCE_HOLDER_EXEC" && outer ? "PASS" : "FAIL",
    "The unsigned quote must target the canonical Base 0x AllowanceHolder exec envelope.");
  check("transaction_value", String(normalized.transaction?.value ?? "") === "0" ? "PASS" : "FAIL",
    "A stock-for-USDC sale must not send native ETH.");
  check("transaction_decoded", outer?.operator === taker && outer?.token === stockAddress &&
    String(outer?.amount) === sellAmount ? "PASS" : "FAIL",
    "AllowanceHolder.exec operator, stock token and atomic amount must match the connected wallet and request.");
  const registryMatches = settlerRegistry?.status === "VERIFIED" && normalizeAddress(settlerRegistry?.target) === settlerTarget;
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

  const failed = checks.filter(item => item.status === "FAIL");
  const unknown = checks.filter(item => item.status === "UNKNOWN");
  const quoteReady = failed.length === 0 && unknown.length === 0;
  const approvalRequired = quoteReady && Boolean(normalized.issues?.allowance);
  return {
    statusCode: 200,
    body: {
      service: "payguard-sell-quote",
      phase: "quote-and-risk-preflight",
      chainId: 8453,
      decision: quoteReady ? "QUOTE_READY_FOR_SEPARATE_WALLET_REVIEW" : "BLOCKED",
      quoteReady,
      blockedBy: [...failed, ...unknown].map(item => item.id),
      checks,
      stock: { address: stockAddress, symbol: symbol.trim(), decimals, quantity: String(input.stockAmount).trim() },
      quote: quoteReady ? {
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
      transaction: null,
      executionEnabled: false,
      signingEnabled: false,
      approvalGranted: false,
      transactionBroadcast: false,
      safetyProof: false,
      readOnly: true,
      advisoryOnly: true,
      settlerRegistry,
      limitations: [
        "This is quote and risk preflight only. PayGuard MCP never connects to a wallet, signs, approves, submits or broadcasts.",
        "No executable transaction calldata is returned by this sell-quote tool.",
        "Any stock-token approval must be separately prepared by a future user-controlled sell workflow and limited to the exact amount.",
        "The 0x Settler inner DEX action payload is not fully decoded; safetyProof remains false.",
        "External holdings, transfers, tax basis and realized P&L are not reconciled by this quote."
      ]
    }
  };
}
