import { loadBaseAccountProvider } from "./wallet-connect.mjs";
import { BASE_CHAIN_ID, readBuyRequest, canConnect, buyOnce, followBuy } from "./stock-buy-flow.mjs";

const $ = id => document.getElementById(id);
const request = readBuyRequest(location.search);
const connectButtons = [$("connect-base"), $("connect-browser")];
const announced = new Set();
let preview = null;
let shown = null;
let provider = null;
let account = null;
let busy = false;

const say = (text, kind = "") => { $("status").textContent = text; $("status").className = kind; };
const boxes = () => [...document.querySelectorAll("[data-flag]")];
// Read the user's own ticks. This code never sets a confirmation box.
const ticks = () => Object.fromEntries(boxes().map(box => [box.dataset.flag, box.checked]));
function update() {
  for (const button of connectButtons) button.disabled = busy || !canConnect(preview, ticks());
}
function ask(flags) {
  for (const box of boxes()) {
    box.checked = false;
    box.closest("label").hidden = !flags.includes(box.dataset.flag);
  }
}
const units = atomic => atomic && preview.decimals !== null
  ? (Number(atomic) / 10 ** preview.decimals).toPrecision(8) + " " + (preview.symbol || "tokens")
  : "-";
const lines = checks => checks.map(check => check.status + " " + check.id + ": " + (check.detail || "")).join("\n");

function showPrice(price) {
  shown = price?.navPriceUsd ? price : null;
  $("nav").hidden = $("nav-label").hidden = !shown;
  if (shown) {
    $("nav").textContent = "$" + price.navPriceUsd.toFixed(4) + " / $" + price.quotePriceUsd.toFixed(4) +
      " / " + price.priceDifferencePct.toFixed(3) + "%";
  }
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
  say("Preparing a fresh quote. Approve in your wallet within 30 seconds.");
  const result = await buyOnce({ provider, account, request, ticked: ticks(), shown });
  const quote = result.quote;
  if (quote) {
    $("details").textContent = lines((quote.checks || []).filter(check => check.status !== "PASS"));
    if (quote.quote?.minBuyAmount) $("minimum").textContent = units(quote.quote.minBuyAmount);
    if (quote.marketClosedPriceCheck) showPrice(quote.marketClosedPriceCheck);
  }
  if (result.state === "NEEDS_CONFIRMATION") {
    if (quote.lowLiquidity?.warning) $("details").textContent = quote.lowLiquidity.warning;
    ask(result.required);
    preview = { ...preview, marketClosed: result.required.includes("marketClosedPriceAcknowledged"), priceCheck: quote.marketClosedPriceCheck };
    return say(result.message, "warn");
  }
  if (result.state !== "SENT") return say(result.message, "bad");
  say("Sent to Base. Waiting for confirmation. This is not yet a successful buy.");
  const status = await followBuy({ provider, id: result.id, account, stockAddress: request.stockAddress });
  if (status.status === "CONFIRMED") say("Buy confirmed on Base.", "good");
  else say("Not confirmed. Status: " + status.status + ". Check your wallet activity before trying again.", "bad");
  $("tx").hidden = !status.transactionHash;
  if (status.transactionHash) $("tx").href = "https://basescan.org/tx/" + status.transactionHash;
}

async function connectAndBuy(loadProvider) {
  if (busy || !canConnect(preview, ticks())) return;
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
$("disconnect").addEventListener("click", () => {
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
