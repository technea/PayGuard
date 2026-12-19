import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const stockshieldHtml = readFileSync(new URL("../public/stockshield.html", import.meta.url), "utf8");
const stockshieldScript = readFileSync(new URL("../public/assets/js/stockshield.js", import.meta.url), "utf8");
const calculatorHtml = readFileSync(new URL("../public/calculators.html", import.meta.url), "utf8");
const calculatorScript = readFileSync(new URL("../public/assets/js/calculators-ui.js", import.meta.url), "utf8");
const calculatorCss = readFileSync(new URL("../public/assets/css/calculators.css", import.meta.url), "utf8");
const dashboardShellScript = readFileSync(new URL("../public/assets/js/dashboard-shell.js", import.meta.url), "utf8");

test("StockShield Calculate opens the standalone calculator in a new tab", () => {
  assert.doesNotMatch(stockshieldHtml, /market-calculator-dialog|market-calculator-dialog\.js/);
  assert.match(stockshieldScript, /calculatorLink\.target = "_blank"/);
  assert.match(stockshieldScript, /calculatorLink\.rel = "noopener noreferrer"/);
  assert.match(stockshieldScript, /calculatorUrl\(stock, ticker, price, market\)/);
});

test("Calculator keeps its standalone content and mounts the shared workspace sidebar", () => {
  assert.match(calculatorHtml, /href="\/assets\/css\/calculators\.css"/);
  assert.doesNotMatch(calculatorHtml, /dashboard-polish\.css|dashboard-refinements\.css/);
  assert.match(calculatorHtml, /payguard-workspace-nav\.css\?v=workspace-nav-v4/);
  assert.match(calculatorHtml, /dashboard-shell\.js\?v=nav-v4/);
  assert.doesNotMatch(calculatorHtml, /<aside class="calc-sidebar"/);
  assert.match(dashboardShellScript, /const makeCalculatorShell = \(\) =>/);
  assert.match(dashboardShellScript, /createWorkspaceSidebar\("\/calculators"\)/);
  assert.match(dashboardShellScript, /app\.insertBefore\(sidebar, main\)/);
  assert.match(calculatorScript, /function applyEmbeddedMode\(\)/);
  assert.match(calculatorHtml, /id="calculator-main"/);
  assert.match(calculatorHtml, /id="stockshield-order-impact-chart"/);
});

test("Standalone calculator uses full-width responsive Grid layout", () => {
  assert.match(calculatorCss, /\.calc-app\s*\{[^}]*width:\s*100%/s);
  assert.match(calculatorCss, /grid-template-columns:\s*minmax\(320px,\s*0\.38fr\)\s+minmax\(0,\s*0\.62fr\)/);
  assert.match(calculatorCss, /@media\s*\(max-width:\s*1050px\)/);
  assert.match(calculatorCss, /@media\s*\(max-width:\s*760px\)/);
  assert.match(calculatorCss, /@media\s*\(max-width:\s*520px\)/);
});

test("Dashboard links to StockShield as a separate page", () => {
  assert.match(dashboardShellScript, /href="\/stockshield"/);
  assert.doesNotMatch(dashboardShellScript, /pg-stockshield-view|frame\.src = "\/stockshield\?embed=1"/);
  assert.doesNotMatch(dashboardShellScript, /href="\/calculators"/);
});
