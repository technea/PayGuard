import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../public/stockshield.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../public/assets/js/stockshield.js", import.meta.url), "utf8");
const theme = readFileSync(new URL("../public/assets/css/afterbook-stockshield.css", import.meta.url), "utf8");

test("StockShield separates stock discovery, contract investigation and liquidity evidence", () => {
  assert.match(html, /id="stock-directory"/);
  assert.match(html, /id="contract-investigation"/);
  assert.match(html, /Reported liquidity/);
  assert.match(html, /class="ss-section-nav"/);
  assert.doesNotMatch(html, /price-comparison|aggregator-comparison|Binance|\\bNAV\\b/i);
});

test("StockShield discovery uses compact stock cards and provider liquidity only", () => {
  assert.match(html, /id="discovery-rows"/);
  assert.match(script, /className = "ss-stock-card"/);
  assert.match(script, /reported_total_liquidity_usd/);
  assert.match(script, /\.slice\(0, 10\)/);
  assert.doesNotMatch(script, /price_usd|reference_price_usd|comparison-rows|binance_price_comparison/i);
  assert.doesNotMatch(html, /ss-discovery-table/);
});

test("StockShield does not render price or NAV comparisons", () => {
  assert.doesNotMatch(html, /price|\\bNAV\\b|Binance|aggregator-comparison/i);
  assert.doesNotMatch(script, /appendOracle|appendAggregatorComparison|reference_price_usd|Excluded from DEX median/i);
  assert.match(theme, /\.ss-stock-grid-inner/);
  assert.match(theme, /\.ss-section-nav/);
});
