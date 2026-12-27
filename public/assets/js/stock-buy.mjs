import { loadBaseAccountProvider } from "./wallet-connect.mjs";
import { BASE_CHAIN_ID, readBuyRequest, buyOnce, followBuy } from "./stock-buy-flow.mjs";

const $ = id => document.getElementById(id);
const request = readBuyRequest(location.search);
let provider = null;
let account = null;
let shown = null;

const say = (text, kind = "") => { $("status").textContent = text; $("status").className = kind; };
const boxes = () => [...document.querySelectorAll("[data-flag]")];
function resetConfirmations() {
  shown = null;
  for (const box of boxes()) { box.checked = false; box.closest("label").hidden = true; }
}

if (request) {
  $("stock").textContent = request.stockAddress;
  $("amount").textContent = request.usdcAmount + " USDC";
} else {
  say("This link is missing a valid stock address or amount.", "bad");
  for (const button of document.querySelectorAll("button")) button.disabled = true;
}

async function connect(load) {
  try {
    provider = await load();
    [account] = await provider.request({ method: "eth_requestAccounts" });
    if (String(await provider.request({ method: "eth_chainId" })).toLowerCase() !== BASE_CHAIN_ID) {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: BASE_CHAIN_ID }] });
    }
    resetConfirmations();
    $("account").textContent = account;
    $("buy").disabled = false;
    say("Connected. Nothing is prepared until you tap Buy.");
  } catch {
    account = null;
    $("buy").disabled = true;
    say("The wallet did not connect. Nothing was sent.", "bad");
  }
}

$("connect-base").addEventListener("click", () => connect(loadBaseAccountProvider));
$("connect-browser").hidden = !window.ethereum;
$("connect-browser").addEventListener("click", () => connect(async () => window.ethereum));
$("disconnect").addEventListener("click", () => {
  provider?.disconnect?.();
  provider = account = null;
  resetConfirmations();
  $("account").textContent = "Not connected";
  $("buy").disabled = true;
  say("Disconnected.");
});

function showQuote(quote) {
  const price = quote?.marketClosedPriceCheck;
  const lines = [];
  if (price?.navPriceUsd) {
    lines.push("Market closed. Official NAV: $" + price.navPriceUsd.toFixed(4),
      "Quote price: $" + price.quotePriceUsd.toFixed(4),
      "Difference: " + price.priceDifferencePct.toFixed(3) + "%");
  }
  if (quote?.lowLiquidity?.warning) lines.push(quote.lowLiquidity.warning);
  if (quote?.quote?.minBuyAmount) lines.push("Minimum received (token base units): " + quote.quote.minBuyAmount);
  for (const check of (quote?.checks || []).filter(item => item.status !== "PASS")) {
    lines.push(check.status + " " + check.id + ": " + (check.detail || ""));
  }
  $("details").textContent = lines.join("\n");
}

$("buy").addEventListener("click", async () => {
  $("buy").disabled = true;
  // Read the user's own ticks. This code never sets a confirmation box.
  const ticked = Object.fromEntries(boxes().map(box => [box.dataset.flag, box.checked]));
  say("Preparing a fresh quote. Approve in your wallet within 30 seconds.");
  try {
    const result = await buyOnce({ provider, account, request, ticked, shown });
    showQuote(result.quote);
    if (result.state === "NEEDS_CONFIRMATION") {
      resetConfirmations();
      shown = result.quote.marketClosedPriceCheck || null;
      for (const box of boxes()) box.closest("label").hidden = !result.required.includes(box.dataset.flag);
      say(result.message, "warn");
    } else if (result.state === "SENT") {
      resetConfirmations();
      say("Sent to Base. Waiting for confirmation. This is not yet a successful buy.");
      const status = await followBuy({ provider, id: result.id, account, stockAddress: request.stockAddress });
      if (status.status === "CONFIRMED") say("Buy confirmed on Base.", "good");
      else say("Not confirmed (" + status.status + "). Check your wallet activity before trying again.", "bad");
      $("tx").hidden = !status.transactionHash;
      if (status.transactionHash) $("tx").href = "https://basescan.org/tx/" + status.transactionHash;
    } else {
      resetConfirmations();
      say(result.message, "bad");
    }
  } catch {
    say("The wallet request was rejected or failed. Check your wallet activity before trying again.", "bad");
  } finally {
    $("buy").disabled = !account;
  }
});
