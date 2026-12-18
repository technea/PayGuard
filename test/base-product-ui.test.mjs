import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";

const dashboard = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const shell = readFileSync(new URL("../public/assets/js/dashboard-shell.js", import.meta.url), "utf8");
const urlAnalysis = readFileSync(new URL("../public/assets/url-analysis.html", import.meta.url), "utf8");
const stockShield = readFileSync(new URL("../public/stockshield.html", import.meta.url), "utf8");
const stockUrl = readFileSync(new URL("../public/stock-url-analysis.html", import.meta.url), "utf8");
const stockScript = readFileSync(new URL("../public/assets/js/stockshield.js", import.meta.url), "utf8");
const baseCss = readFileSync(new URL("../public/assets/css/base-product-ui.css", import.meta.url), "utf8");

test("the dashboard, URL Sentinel, StockShield and Stock URL pages share the Base product type system", () => {
  for (const page of [dashboard, stockShield, urlAnalysis, stockUrl]) {
    assert.match(page, /base-product-ui\.css/);
    assert.match(page, /family=Inter\+Tight/);
    assert.match(page, /family=Roboto\+Mono/);
  }
  assert.match(baseCss, /--pg-base-blue:\s*#0000ff/i);
  assert.match(baseCss, /--pg-base-canvas:\s*#ffffff/i);
  assert.match(baseCss, /--pg-base-display:\s*"Inter Tight"/);
  assert.match(baseCss, /--pg-base-body-font:\s*"Inter"/);
  assert.match(baseCss, /--pg-base-mono:\s*"Roboto Mono"/);
  assert.match(baseCss, /:root\[data-theme="dark"\]/);
  assert.match(baseCss, /#0a0b0d/i);
  assert.match(baseCss, /#141519/i);
});

test("the product copy distinguishes URL Phishing Analysis, Stock Risk Analysis and Stock URL Analysis", () => {
  assert.match(dashboard, /Web3 Security Intelligence Cockpit/);
  assert.match(dashboard, /URL SENTINEL · EVIDENCE-FIRST SECURITY/);
  assert.match(dashboard, /URL Phishing Analysis\./);
  assert.match(urlAnalysis, /URL <span class="g">Phishing Analysis\.<\/span>/);
  assert.match(stockShield, /STOCKSHIELD · TOKENIZED EQUITIES ON BASE/);
  assert.match(stockShield, /Stock Risk Analysis\./);
  assert.match(stockUrl, /<h1>Stock URL Analysis<\/h1>/);
  assert.match(stockUrl, /ISSUER DOMAIN VERIFICATION/);
});

test("the redesigned workspace navigation links only to existing PayGuard pages", () => {
  assert.match(shell, /URL Analysis/);
  assert.match(shell, /Stock Analysis/);
  assert.match(shell, /Stock URL Analysis/);
  assert.match(shell, /Security Agent/);
  for (const route of ["/dashboard", "/stockshield", "/stock-url-analysis", "/agent"]) {
    assert.ok(shell.includes(route), "Missing route " + route);
  }
  assert.match(shell, /className = "pg-header-switcher"/);
  assert.match(shell, /aria-label", "Primary workspaces"/);
  assert.doesNotMatch(shell, /href="\/rpc"|href="\/calldata"|href="\/history"/);
});

test("the sample-only hardcoded verdicts, market figures and RPC latencies are not promoted to production UI", () => {
  const pages = dashboard + urlAnalysis + stockShield + stockUrl;
  for (const demo of [
    "14,892", "1,284", "99.2%", "34ms · OK", "29ms · OK", "47ms · OK",
    "$5,894.12", "$5,891.80", "100.2% Attested", "Spearbit &amp; OpenZeppelin"
  ]) {
    assert.ok(!pages.includes(demo), "Found demo-only UI value: " + demo);
  }
  assert.doesNotMatch(pages, /ML Classifier v4\.2|4\/4 Synced|Verified Safe/);
});

test("the visual refresh leaves the current live security and market endpoints wired", () => {
  assert.match(urlAnalysis, /fetch\("\/api\/analyze-url"/);
  assert.match(stockUrl, /fetch\("\/api\/stock-url-analysis"/);
  assert.match(stockScript, /\/api\/stockshield\/discovery/);
  assert.match(stockScript, /\/api\/stockshield\/inspect\?address=/);
  assert.match(stockScript, /\/api\/stockshield\/contract-security\?address=/);
  assert.match(stockScript, /\/api\/stockshield\/history\?symbol=/);
  assert.doesNotThrow(() => new Script(shell, { filename: "public/assets/js/dashboard-shell.js" }));
  assert.doesNotThrow(() => new Script(stockScript, { filename: "public/assets/js/stockshield.js" }));
});

test("URL Analysis keeps Stock URL Analysis as the second real analysis tab", () => {
  assert.match(urlAnalysis, /id="tab-url"[^>]*aria-controls="p-url"/);
  assert.match(urlAnalysis, /id="tab-stock"[^>]*aria-controls="p-stock"/);
  assert.match(urlAnalysis, /id="stockUrlAnalysisFrame"[^>]+src="\/stock-url-analysis\?embedded=1"/);
  assert.match(stockUrl, /payguard-theme/);
});
