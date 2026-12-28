import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [workspace, pnl, pnlScript, urlPage, mobileCss] = await Promise.all([
  readFile(new URL("../security-workspace.html", import.meta.url), "utf8"),
  readFile(new URL("../public/stock-pnl.html", import.meta.url), "utf8"),
  readFile(new URL("../public/assets/js/stock-pnl.js", import.meta.url), "utf8"),
  readFile(new URL("../public/assets/url-analysis.html", import.meta.url), "utf8"),
  readFile(new URL("../public/assets/css/url-analysis-mobile-final.css", import.meta.url), "utf8")
]);

test("StockShield module link opens the StockShield dashboard, not Stock URL Analysis", () => {
  assert.match(workspace, /id="tabStockUrl" href="\/stockshield"/);
  assert.match(workspace, /<span>StockShield<\/span>/);
  assert.doesNotMatch(workspace, /id="tabStockUrl" href="\/stock-url-analysis"/);
});

test("USDC wallet funding stays hidden and does not auto-load Onramp", () => {
  assert.match(pnl, /aria-labelledby="fund-usdc-title"[^>]*\shidden/);
  assert.match(pnlScript, /Promise\.all\(\[loadFeatureFlags\(\), loadTokenizedStockDirectory\(\)\]\)/);
  assert.doesNotMatch(pnlScript, /Promise\.all\(\[loadFeatureFlags\(\), loadTokenizedStockDirectory\(\), loadCoinbaseOnrampConfig\(\)\]\)/);
});

test("URL Analysis loads narrow-screen overrides that prevent horizontal overflow", () => {
  assert.match(urlPage, /url-analysis-mobile-final\.css/);
  assert.match(mobileCss, /@media \(max-width: 640px\)/);
  assert.match(mobileCss, /overflow-x:clip/);
  assert.match(mobileCss, /grid-template-columns:minmax\(0,1fr\)/);
});
