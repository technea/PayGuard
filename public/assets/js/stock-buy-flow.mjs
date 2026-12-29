// Approval-page buy flow. The user's wallet signs; this code never holds a key and stores nothing.
export const BASE_CHAIN_ID = "0x2105";
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const AMOUNT_RE = /^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/;
// A fresh quote may move. Beyond this many percentage points the user must confirm again.
export const PRICE_DRIFT_TOLERANCE_PCT = 0.5;

export function readBuyRequest(search) {
  const params = new URLSearchParams(search);
  const stockAddress = params.get("stock") || "";
  const usdcAmount = params.get("amount") || "0.01";
  if (!ADDRESS_RE.test(stockAddress) || !AMOUNT_RE.test(usdcAmount) ||
      !(Number(usdcAmount) > 0) || Number(usdcAmount) > 1000) return null;
  return { stockAddress, usdcAmount };
}

/** Whether Connect Wallet may be tapped, given the preview and what the user ticked. */
export function canConnect(preview, ticked = {}) {
  if (!preview || preview.blockingChecks?.length !== 0) return false;
  if (!preview.marketClosed) return true;
  return preview.priceCheck?.status === "WARNING" && ticked.marketClosedPriceAcknowledged === true;
}

export async function supportsAtomicBatch(provider, address) {
  try {
    const all = await provider.request({ method: "wallet_getCapabilities", params: [address, [BASE_CHAIN_ID]] });
    const base = all?.[BASE_CHAIN_ID];
    return ["supported", "ready"].includes(base?.atomic?.status) || base?.atomicBatch?.supported === true;
  } catch {
    return false;
  }
}

const acknowledgements = {
  MARKET_CLOSED_NAV_PRICE_WARNING: "marketClosedPriceAcknowledged",
  LOW_LIQUIDITY_WARNING: "lowLiquidityAcknowledged",
  STOCKSHIELD_RISK_WARNINGS: "riskWarningsAcknowledged"
};

/**
 * After the wallet connects: prepare a fresh quote and return a short-lived handoff.
 * This function never sends calls; the user reviews the quote and explicitly invokes sendPreparedBuy.
 * `ticked` holds only what the user ticked; `shown` is what was on screen when they did.
 */
export async function buyOnce({ provider, account, request, ticked = {}, shown = null, fetchImpl = fetch, now = () => Date.now() }) {
  if (!(await supportsAtomicBatch(provider, account))) {
    return { state: "UNSUPPORTED_WALLET", message: "This wallet cannot send both calls as one all-or-nothing batch. Nothing was sent." };
  }
  const chainId = await provider.request({ method: "eth_chainId" });
  if (String(chainId).toLowerCase() !== BASE_CHAIN_ID) {
    return { state: "WRONG_CHAIN", message: "Switch your wallet to Base and tap Connect Wallet again. Nothing was sent." };
  }

  const body = { stockAddress: request.stockAddress, taker: account, usdcAmount: request.usdcAmount };
  for (const flag of Object.values(acknowledgements)) if (ticked[flag] === true) body[flag] = true;
  if (ticked.marketClosedPriceAcknowledged === true && !shown) delete body.marketClosedPriceAcknowledged;

  const response = await fetchImpl("/api/stockshield/buy-quote", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const quote = await response.json();
  const price = quote.marketClosedPriceCheck || null;

  if (body.marketClosedPriceAcknowledged === true && price && shown) {
    const currentDiff = price.priceDifferencePct;
    const shownDiff = shown.priceDifferencePct;
    const currentHasDiff = typeof currentDiff === "number" && Number.isFinite(currentDiff);
    const shownHasDiff = typeof shownDiff === "number" && Number.isFinite(shownDiff);
    const currentQuote = price.quotePriceUsd;
    const shownQuote = shown.quotePriceUsd;
    const currentHasQuote = typeof currentQuote === "number" && Number.isFinite(currentQuote) && currentQuote > 0;
    const shownHasQuote = typeof shownQuote === "number" && Number.isFinite(shownQuote) && shownQuote > 0;
    const quoteMoved = currentHasQuote && shownHasQuote &&
      Math.abs(currentQuote - shownQuote) / shownQuote * 100 > PRICE_DRIFT_TOLERANCE_PCT;
    const comparisonChanged = currentHasDiff !== shownHasDiff || currentHasQuote !== shownHasQuote ||
      (currentHasDiff && shownHasDiff && Math.abs(currentDiff) > Math.abs(shownDiff) + PRICE_DRIFT_TOLERANCE_PCT) ||
      quoteMoved;
    if (comparisonChanged) {
      return { state: "NEEDS_CONFIRMATION", quote, required: ["marketClosedPriceAcknowledged"],
        message: "The NAV or quote comparison changed since you confirmed. Check the new numbers and tick the box again. Nothing was sent." };
    }
  }
  if (quote.executable !== true) {
    const required = (quote.requiredAcknowledgements || []).map(id => acknowledgements[id]).filter(Boolean);
    if (quote.decision === "WARNING" && required.length) {
      return { state: "NEEDS_CONFIRMATION", quote, required,
        message: "Check the warning, tick the box, then tap Connect Wallet again. Nothing was sent." };
    }
    return { state: "BLOCKED", quote, message: quote.error || "PayGuard blocked this buy. Nothing was sent." };
  }

  const handoff = quote.wallet_handoff;
  if (handoff?.status !== "READY" || !Array.isArray(handoff.calls) || handoff.calls.length < 2) {
    return { state: "BLOCKED", quote, message: (handoff?.reason || "No wallet batch was prepared.") + " Nothing was sent." };
  }
  if (!(Date.parse(handoff.expiresAt) > now())) {
    return { state: "EXPIRED", quote, message: "The quote expired. Tap Connect Wallet again. Nothing was sent." };
  }

  return {
    state: "READY_TO_SIGN",
    quote,
    handoff,
    message: "Review the exact amount, minimum received, slippage, gas and expiry before continuing to your wallet."
  };
}

export async function sendPreparedBuy({ provider, account, handoff, quote = null, now = () => Date.now() }) {
  if (!provider || !account) return { state: "NO_WALLET", message: "Connect your wallet before signing. Nothing was sent." };
  if (!(await supportsAtomicBatch(provider, account))) {
    return { state: "UNSUPPORTED_WALLET", message: "This wallet cannot send both calls as one all-or-nothing batch. Nothing was sent." };
  }
  const chainId = await provider.request({ method: "eth_chainId" });
  if (String(chainId).toLowerCase() !== BASE_CHAIN_ID) {
    return { state: "WRONG_CHAIN", message: "Switch your wallet to Base. Nothing was sent." };
  }
  const accounts = await provider.request({ method: "eth_accounts" });
  if (!Array.isArray(accounts) || !accounts.some(value => String(value).toLowerCase() === String(account).toLowerCase())) {
    return { state: "ACCOUNT_CHANGED", message: "The connected wallet account changed. Prepare a fresh quote. Nothing was sent." };
  }
  if (handoff?.status !== "READY" || !Array.isArray(handoff.calls) || handoff.calls.length < 2) {
    return { state: "BLOCKED", message: handoff?.reason || "No verified wallet batch is available. Nothing was sent." };
  }
  if (!(Date.parse(handoff.expiresAt) > now())) {
    return { state: "EXPIRED", message: "The quote expired. Prepare a fresh quote. Nothing was sent." };
  }
  const sent = await provider.request({
    method: "wallet_sendCalls",
    params: [{ version: "2.0.0", chainId: BASE_CHAIN_ID, from: account, atomicRequired: true, calls: handoff.calls }]
  });
  const id = typeof sent === "string" ? sent : sent?.id;
  if (!id) return { state: "UNKNOWN", quote, message: "The wallet returned no request id. Check your wallet activity before trying again." };
  return { state: "SENT", id, quote };
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Follow the batch to its receipt. Only get_buy_status CONFIRMED counts as success. */
export async function followBuy({ provider, id, account, stockAddress, fetchImpl = fetch, wait = sleep, attempts = 40 }) {
  let transactionHash = null;
  let last = "UNKNOWN";
  for (let i = 0; i < attempts; i += 1) {
    try {
      if (!transactionHash) {
        const calls = await provider.request({ method: "wallet_getCallsStatus", params: [id] });
        transactionHash = calls?.receipts?.[0]?.transactionHash || null;
        if (!transactionHash && Number(calls?.status) >= 400) return { status: "FAILED", transactionHash: null };
      }
      if (transactionHash) {
        const query = new URLSearchParams({ transactionHash, stockAddress, taker: account });
        const result = await (await fetchImpl("/api/stockshield/buy-status?" + query)).json();
        if (["CONFIRMED", "FAILED", "NOT_FILLED"].includes(result.status)) return { ...result, transactionHash };
        last = result.status === "PENDING" ? "PENDING" : "UNKNOWN";
      }
    } catch {
      // A failed read is not a result; try again.
    }
    await wait(3000);
  }
  return { status: last, transactionHash };
}
