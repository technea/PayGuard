import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const baseProductCss = readFileSync(new URL("../public/assets/css/base-product-ui.css", import.meta.url), "utf8");
const stockShieldCss = readFileSync(new URL("../public/assets/css/stockshield-responsive-final.css", import.meta.url), "utf8");
const stockShieldJs = readFileSync(new URL("../public/assets/js/stockshield.js", import.meta.url), "utf8");
const agent = readFileSync(new URL("../public/assets/stockshield-agent.html", import.meta.url), "utf8");

test("URL Analysis and Stock URL Analysis primary actions use blue in light and dark themes", () => {
  assert.match(baseProductCss, /\.go,\s*\.run-btn\s*\{[^}]*background:\s*var\(--pg-action-blue\)/s);
  assert.match(baseProductCss, /--pg-action-blue:\s*#0000ff/);
  assert.match(baseProductCss, /--pg-action-blue:\s*#3d70f5/);
  assert.match(baseProductCss, /\.go:hover:not\(:disabled\),\s*\.run-btn:hover:not\(:disabled\)/);
});

test("StockShield market and calculator primary actions use the same blue family", () => {
  assert.match(stockShieldCss, /\.ss-button-primary\s*\{[^}]*background:\s*#0000ff/s);
  assert.match(stockShieldCss, /\.market-calculator-link,\s*\.market-stock-card-calculator/);
  assert.match(stockShieldCss, /background:\s*#0000ff/);
});

test("StockShield directory uses Coinbase stock icons first with explicit brand and fallback handling", () => {
  assert.match(stockShieldJs, /api\.coinbase\.com\/v1\/tokenized-stocks\/images\//);
  assert.match(stockShieldJs, /STOCK_LOGO_BRANDS/);
  assert.match(stockShieldJs, /market-stock-logo-fallback/);
  assert.match(stockShieldJs, /image\.addEventListener\("error"/);
  assert.match(stockShieldJs, /referrerPolicy\s*=\s*"no-referrer"/);
});

test("dedicated Agent primary actions use blue for both themes and have no fabricated sample dossier", () => {
  assert.match(agent, /--blue:#0000ff/);
  assert.match(agent, /--blue:#60a5fa/);
  assert.match(agent, /\.primary-button,.formrow button,.chatrow button/);
  assert.doesNotMatch(agent, /TOKEN_DB|Verified Safe|96 \/ 100|38ms/);
});
