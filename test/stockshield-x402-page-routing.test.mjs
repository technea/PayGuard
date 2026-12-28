import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const stockShieldPage = readFileSync(new URL("../public/stockshield-workstation.html", import.meta.url), "utf8");
const stockPnlPage = readFileSync(new URL("../public/assets/js/stock-pnl.js", import.meta.url), "utf8");

test("StockShield workstation and Stock P&L use server-side quotes without paid x402 proof", () => {
  assert.match(stockShieldPage, /async function fetchFreshBuyGate/);
  assert.match(stockShieldPage, /async function fetchFreshSellGate/);
  assert.match(stockShieldPage, /\/api\/stockshield\/buy-quote/);
  assert.match(stockShieldPage, /\/api\/stockshield\/sell-quote/);
  assert.doesNotMatch(stockShieldPage, /requestPaidZeroExX402Quote|x402Proof|0\.02 USDC/i);
  assert.doesNotMatch(stockPnlPage, /requestZeroExX402PriceAndQuote|x402PaidContextMatches|x402Proof|0\.02 USDC/i);
});

test("both Stock P&L quote requests preserve the server-side slippage and wallet intent fields", () => {
  assert.match(stockPnlPage, /async function fetchFreshBuyGate/);
  assert.match(stockPnlPage, /async function fetchFreshSellGate/);
  const buyRequest = stockPnlPage.slice(
    stockPnlPage.indexOf("async function fetchFreshBuyGate"),
    stockPnlPage.indexOf("async function fetchFreshSellGate")
  );
  const sellRequest = stockPnlPage.slice(
    stockPnlPage.indexOf("async function fetchFreshSellGate"),
    stockPnlPage.indexOf("function selectedStock")
  );
  assert.match(buyRequest, /slippageBps: 100/);
  assert.match(sellRequest, /slippageBps: 100/);
  assert.doesNotMatch(buyRequest + sellRequest, /x402Proof/i);
});
