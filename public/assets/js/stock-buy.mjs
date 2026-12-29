import { loadBaseAccountProvider } from "./wallet-connect.mjs";
import { BASE_CHAIN_ID, readBuyRequest, canConnect, buyOnce, sendPreparedBuy, followBuy } from "./stock-buy-flow.mjs";

const $ = id => document.getElementById(id);
const request = readBuyRequest(location.search);
const connectButtons = [$("connect-base"), $("connect-browser")];
const announced = new Set();
let preview = null;
let shown = null;
let provider = null;
let account = null;
let busy = false;
let pendingBuy = null;

const say = (text, kind = "") => { $("status").textContent = text; $("status").className = kind; };
const boxes = () => [...document.querySelectorAll("[data-flag]")];
// Read the user's own ticks. This code never sets a confirmation box.
const ticks = () => Object.fromEntries(boxes().map(box => [box.dataset.flag, box.checked]));
function update() {
  for (const button of connectButtons) button.disabled = busy || Boolean(pendingBuy) || !canConnect(preview, ticks());
  $("sign-buy").disabled = busy || !pendingBuy;
}
function ask(flags) {
  for (const box of boxes()) {
    box.checked = false;
    box.closest("label").hidden = !flags.includes(box.dataset.flag);
  }
}
const units = atomic => atomic && preview.decimals !== null
  ? formatAtomic(atomic, preview.decimals) + " " + (preview.symbol || "tokens")
  : "-";
const lines = checks => checks.map(check => check.status + " " + check.id + ": " + (check.detail || "")).join("\n");

function showPrice(price) {
  const hasQuotePrice = typeof price?.quotePriceUsd === "number" && Number.isFinite(price.quotePriceUsd) && price.quotePriceUsd > 0;
  shown = hasQuotePrice ? price : null;
  $("nav").hidden = $("nav-label").hidden = !shown;
  if (shown) {
    const navText = typeof price.navPriceUsd === "number" && Number.isFinite(price.navPriceUsd)
      ? "$" + price.navPriceUsd.toFixed(4) : "NAV unavailable";
    const differenceText = typeof price.priceDifferencePct === "number" && Number.isFinite(price.priceDifferencePct)
      ? price.priceDifferencePct.toFixed(3) + "%" : "difference unavailable";
    $("nav").textContent = navText + " / $" + price.quotePriceUsd.toFixed(4) + " / " + differenceText;
  }
}
function formatAtomic(value, decimals) {
  try {
    const raw = BigInt(value);
    const scale = 10n ** BigInt(decimals);
    const whole = raw / scale;
    const fraction = (raw % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
    return whole.toString() + (fraction ? "." + fraction : "");
  } catch {
    return "-";
  }
}

function showQuoteSummary(quote, handoff) {
  const tx = quote?.transaction || {};
  const slippageBps = quote?.quote?.slippageBps;
  $("amount").textContent = quote?.quote?.sellAmount
    ? formatAtomic(quote.quote.sellAmount, 6) + " USDC"
    : request.usdcAmount + " USDC";
  $("minimum").textContent = units(quote?.quote?.minBuyAmount);
  $("slippage").textContent = Number.isInteger(slippageBps)
    ? slippageBps + " bps (" + (slippageBps / 100).toFixed(2) + "%)"
    : "Unavailable";
  try {
    if (!tx.gas) throw new Error("gas unavailable");
    const gasUnits = BigInt(tx.gas);
    if (!tx.gasPrice) {
      $("gas").textContent = gasUnits.toLocaleString() + " gas units; gas price not supplied by quote";
    } else {
      const gasPriceWei = BigInt(tx.gasPrice);
      const feeWei = gasUnits * gasPriceWei;
      $("gas").textContent = gasUnits.toLocaleString() + " units; " +
        formatAtomic(gasPriceWei, 9) + " Gwei; estimated " + formatAtomic(feeWei, 18) + " ETH";
    }
  } catch {
    $("gas").textContent = "Gas estimate unavailable in the 0x quote";
  }
  const expiry = handoff?.expiresAt || quote?.expiresAt;
  $("expiry").textContent = expiry && Number.isFinite(Date.parse(expiry))
    ? new Date(expiry).toISOString()
    : "Unavailable";
}


async function load() {
  if (!request) return say("This link is missing a valid stock address or amount.", "bad");
  $("stock").textContent = request.stockAddress;
  $("amount").textContent = request.usdcAmount + " USDC";
  try {
    const query = new URLSearchParams({ stock: request.stockAddress, amount: request.usdcAmount });
    const response = await fetch("/api/stockshield/buy-preview?" + query);
    if (!response.ok) throw new Error("preview");
    preview = await response.json();
    if (preview.symbol) $("stock").textContent = preview.symbol + " " + request.stockAddress;
    $("minimum").textContent = units(preview.minimumReceiveAtomic);
    showPrice(preview.priceCheck);
    ask(preview.priceCheck?.status === "WARNING" ? ["marketClosedPriceAcknowledged"] : []);
    if (preview.blockingChecks.length) {
      $("details").textContent = lines(preview.blockingChecks);
      say("PayGuard blocked this buy. Nothing can be sent.", "bad");
    } else if (preview.marketClosed && preview.priceCheck?.status !== "WARNING") {
      say(preview.priceCheck?.reason || "The market-closed price could not be verified. Nothing can be sent.", "bad");
    } else {
      say(preview.marketClosed ? "Market closed. Check the prices and tick the box, then connect." : "Connect your wallet to continue.");
    }
  } catch {
    preview = null;
    say("The price could not be loaded. Reload the page.", "bad");
  }
  update();
}

async function buy() {
  say("Preparing a fresh quote. Nothing will be sent until you review and confirm it.");
  const result = await buyOnce({ provider, account, request, ticked: ticks(), shown });
  const quote = result.quote;
  if (quote) {
    $("details").textContent = lines((quote.checks || []).filter(check => check.status !== "PASS"));
    if (quote.marketClosedPriceCheck) showPrice(quote.marketClosedPriceCheck);
  }
  if (result.state === "NEEDS_CONFIRMATION") {
    pendingBuy = null;
    $("sign-buy").hidden = true;
    if (quote?.lowLiquidity?.warning) {
      const existing = $("details").textContent;
      if (!existing) {
        $("details").textContent = quote.lowLiquidity.warning;
      } else if (!existing.includes(quote.lowLiquidity.warning)) {
        $("details").textContent = existing + "\n" + quote.lowLiquidity.warning;
      }
    }
    ask(result.required);
    preview = { ...preview, marketClosed: result.required.includes("marketClosedPriceAcknowledged"), priceCheck: quote?.marketClosedPriceCheck };
    return say(result.message, "warn");
  }
  if (result.state !== "READY_TO_SIGN") return say(result.message, "bad");
  pendingBuy = { handoff: result.handoff, quote };
  showQuoteSummary(quote, result.handoff);
  ask([]);
  $("sign-buy").hidden = false;
  update();
  say("Review the exact amount, minimum received, slippage, gas and expiry above. Nothing has been sent. Tap Review & sign to continue.", "warn");
}

async function signBuy() {
  if (!pendingBuy || busy) return;
  busy = true;
  update();
  const pending = pendingBuy;
  try {
    const result = await sendPreparedBuy({ provider, account, handoff: pending.handoff, quote: pending.quote });
    pendingBuy = null;
    $("sign-buy").hidden = true;
    update();
    if (result.state !== "SENT") return say(result.message, "bad");
    say("Sent to Base. Waiting for confirmation. This is not yet a successful buy.");
    const status = await followBuy({ provider, id: result.id, account, stockAddress: request.stockAddress });
    if (status.status === "CONFIRMED") say("Buy confirmed on Base.", "good");
    else say("Not confirmed. Status: " + status.status + ". Check your wallet activity before trying again.", "bad");
    $("tx").hidden = !status.transactionHash;
    if (status.transactionHash) $("tx").href = "https://basescan.org/tx/" + status.transactionHash;
  } catch {
    pendingBuy = null;
    $("sign-buy").hidden = true;
    update();
    say("The wallet request failed. Check your wallet activity before trying again.", "bad");
  } finally {
    busy = false;
    update();
  }
}

async function connectAndBuy(loadProvider) {
  if (busy || pendingBuy || !canConnect(preview, ticks())) return;
  busy = true;
  update();
  try {
    provider = await loadProvider();
    [account] = await provider.request({ method: "eth_requestAccounts" });
    if (String(await provider.request({ method: "eth_chainId" })).toLowerCase() !== BASE_CHAIN_ID) {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: BASE_CHAIN_ID }] });
    }
    $("account").textContent = account;
    await buy();
  } catch {
    say("The wallet request was rejected or failed. Check your wallet activity before trying again.", "bad");
  } finally {
    busy = false;
    update();
  }
}

for (const box of boxes()) box.addEventListener("change", update);
$("connect-base").addEventListener("click", () => connectAndBuy(loadBaseAccountProvider));
$("connect-browser").hidden = !window.ethereum;
$("connect-browser").addEventListener("click", () => connectAndBuy(async () => window.ethereum));
$("sign-buy").addEventListener("click", signBuy);
$("disconnect").addEventListener("click", () => {
  pendingBuy = null;
  $("sign-buy").hidden = true;
  provider?.disconnect?.();
  provider = account = null;
  $("account").textContent = "Not connected";
  say("Disconnected.");
});
// EIP-6963: every installed wallet announces itself and gets its own button.
// Each one still has to support an all-or-nothing batch before anything is sent.
window.addEventListener("eip6963:announceProvider", event => {
  const { info, provider: wallet } = event.detail || {};
  if (!info?.uuid || !wallet?.request || announced.has(info.uuid)) return;
  announced.add(info.uuid);
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Connect " + String(info.name || "browser wallet").slice(0, 40);
  button.addEventListener("click", () => connectAndBuy(async () => wallet));
  connectButtons.push(button);
  $("wallets").append(button);
  $("connect-browser").hidden = true;
  update();
});
window.dispatchEvent(new Event("eip6963:requestProvider"));
load();
