import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../public/stockshield.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../public/assets/js/stockshield.js", import.meta.url), "utf8");
const theme = readFileSync(new URL("../public/assets/css/afterbook-stockshield.css", import.meta.url), "utf8");
const shell = readFileSync(new URL("../public/assets/js/dashboard-shell.js", import.meta.url), "utf8");

test("Market keeps URL Analysis and StockShield route integrations while presenting a Market page", () => {
  assert.match(html, /<h1 id="page-title">Market<\/h1>/);
  assert.match(html, /id="stock-directory"/);
  assert.match(html, /id="contract-investigation"/);
  assert.match(html, /Reported liquidity/);
  assert.match(html, /class="ss-section-nav"/);
  assert.match(shell, /<span>Market<\/span>/);
  assert.doesNotMatch(html, /price-comparison|aggregator-comparison|Binance/i);
});

test("Market directory shows available price and liquidity without filtering missing observations", () => {
  assert.match(html, /id="discovery-rows"/);
  assert.match(html, /id="discovery-pager"/);
  assert.match(script, /className = "ss-stock-card"/);
  assert.match(script, /market\.price_usd/);
  assert.match(script, /reported_total_liquidity_usd/);
  assert.match(script, /DISCOVERY_PAGE_SIZE = 20/);
  assert.match(script, /No provider value reported/);
  assert.match(script, /No publishable price reported/);
  assert.doesNotMatch(script, /eligibleStocks/);
  assert.match(theme, /grid-template-areas:"identity metrics actions"/);
  assert.match(theme, /\.ss-discovery-pager/);
});

test("Market shows only real reported observations and does not add trading or comparison features", () => {
  assert.doesNotMatch(html, /price-comparison|aggregator-comparison|Binance|Trade now/i);
  assert.doesNotMatch(script, /appendOracle|appendAggregatorComparison|binance_price_comparison|executeTrade|eth_sendTransaction/i);
  assert.match(html, /Missing prices and liquidity are never estimated/);
});
