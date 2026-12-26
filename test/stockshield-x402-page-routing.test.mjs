import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const stockShieldPage = readFileSync(new URL("../public/stockshield-workstation.html", import.meta.url), "utf8");
const stockPnlPage = readFileSync(new URL("../public/assets/js/stock-pnl.js", import.meta.url), "utf8");

test("only the StockShield workstation forwards x402 payment proof, and only for sells", () => {
  assert.match(stockShieldPage, /stockAmount: amount[^\n]*x402Proof/);
  assert.match(stockShieldPage, /\/api\/stockshield\/buy-quote/);
  assert.match(stockShieldPage, /\/api\/stockshield\/sell-quote/);
  assert.doesNotMatch(stockPnlPage, /x402Proof/i);
  assert.doesNotMatch(stockPnlPage, /\/api\/stockshield\/buy-quote[\s\S]{0,700}x402Proof/i);
  assert.doesNotMatch(stockPnlPage, /\/api\/stockshield\/sell-quote[\s\S]{0,700}x402Proof/i);
});

test("Stock P&L keeps its separate paid-quote display flow and does not attach proof to server quote bodies", () => {
  assert.match(stockPnlPage, /requestZeroExX402PriceAndQuote/);
  assert.match(stockPnlPage, /async function fetchFreshBuyGate/);
  assert.match(stockPnlPage, /async function fetchFreshSellGate/);
  const buyRequest = stockPnlPage.slice(
    stockPnlPage.indexOf("async function fetchFreshBuyGate"),
    stockPnlPage.indexOf("async function fetchFreshSellGate")
  );
  assert.doesNotMatch(buyRequest, /x402Proof/i);
  assert.match(buyRequest, /slippageBps: 100/);
});
