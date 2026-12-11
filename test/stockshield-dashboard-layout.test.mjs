import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../public/stockshield.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../public/assets/js/stockshield.js", import.meta.url), "utf8");
const theme = readFileSync(new URL("../public/assets/css/afterbook-stockshield.css", import.meta.url), "utf8");

test("StockShield separates directory, price comparison and contract investigation", () => {
  assert.match(html, /id="stock-directory"/);
  assert.match(html, /id="price-comparison"/);
  assert.match(html, /id="contract-investigation"/);
  assert.match(html, /class="ss-section-nav"/);
});

test("StockShield discovery uses compact stock cards instead of the wide 13-column table", () => {
  assert.match(html, /id="discovery-rows"/);
  assert.match(script, /className = "ss-stock-card"/);
  assert.match(script, /\$\("comparison-rows"\)/);
  assert.doesNotMatch(html, /ss-discovery-table/);
});

test("StockShield renders compatible DEX aggregator comparisons without mixing Binance CEX prices", () => {
  assert.match(html, /id="aggregator-comparison"/);
  assert.match(html, /id="aggregator-rows"/);
  assert.match(script, /appendAggregatorComparison/);
  assert.match(script, /Excluded from DEX median/);
  assert.match(theme, /\.ss-stock-grid-inner/);
  assert.match(theme, /\.ss-section-nav/);
});
