import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { markdownToHtml } from "../scripts/render-docs.mjs";

const dashboard = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const urlAnalysis = readFileSync(new URL("../public/assets/url-analysis.html", import.meta.url), "utf8");
const stockUrl = readFileSync(new URL("../public/stock-url-analysis.html", import.meta.url), "utf8");
const stockShield = readFileSync(new URL("../public/stockshield.html", import.meta.url), "utf8");
const stockAgent = readFileSync(new URL("../public/assets/stockshield-agent.html", import.meta.url), "utf8");
const agentic = readFileSync(new URL("../public/agentic.html", import.meta.url), "utf8");
const dashboardShell = readFileSync(new URL("../public/assets/js/dashboard-shell.js", import.meta.url), "utf8");
const baseCss = readFileSync(new URL("../public/assets/css/base-product-ui.css", import.meta.url), "utf8");
const docsTemplate = readFileSync(new URL("../public/docs.html", import.meta.url), "utf8");
const whitepaper = readFileSync(new URL("../docs/whitepaper.md", import.meta.url), "utf8");

test("Base typography is shared by URL Analysis and Stock URL Analysis only", () => {
  for (const page of [dashboard, urlAnalysis, stockUrl]) {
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
  assert.doesNotMatch(baseCss, /\.ss-[a-z0-9_-]+|--ss-[a-z0-9_-]+|StockShield|market-table/i);
});

test("the actual StockShield and Agent pages do not load the analysis-only styles", () => {
  for (const [name, page] of [["StockShield", stockShield], ["StockShield Agent", stockAgent], ["Agentic", agentic]]) {
    assert.doesNotMatch(page, /base-product-ui\.css/, name + " must remain outside this visual refresh");
  }
  assert.doesNotMatch(dashboardShell, /pg-header-switcher|Primary workspaces/);
});

test("URL Analysis uses the requested evidence-first phishing analysis wording", () => {
  assert.match(dashboard, /Check a website before you open it/);
  assert.match(dashboard, /URL ANALYSIS/);
  assert.match(dashboard, /URL Phishing Analysis\./);
  assert.match(urlAnalysis, /URL <span class="g">Phishing Analysis\.<\/span>/);
  assert.match(urlAnalysis, /Missing or unavailable evidence is never treated as safe/);
});

test("Stock URL Analysis uses clear issuer-domain verification wording", () => {
  assert.match(stockUrl, /ISSUER DOMAIN VERIFICATION/);
  assert.match(stockUrl, /<h1>Stock URL Analysis<\/h1>/);
  assert.match(stockUrl, /official-domain matches and lookalike signals/);
  assert.match(stockUrl, /does not authenticate a Base token/);
  assert.match(stockUrl, /StockShield/);
  assert.match(stockUrl, /Agent/);
});

test("the supplied visual sample's simulated scores, RPC latencies and prices are not imported", () => {
  const targetPages = dashboard + urlAnalysis + stockUrl;
  for (const demo of [
    "14,892", "1,284", "99.2%", "34ms · OK", "29ms · OK", "47ms · OK",
    "$5,894.12", "$5,891.80", "100.2% Attested", "Spearbit &amp; OpenZeppelin",
    "4/4 Synced", "Verified Safe", "ML Classifier v4.2"
  ]) {
    assert.ok(!targetPages.includes(demo), "Found sample-only dashboard value: " + demo);
  }
});

test("Dashboard URL Analysis is a single-purpose URL scanner; Stock URL Analysis stays on its own workspace route", () => {
  assert.match(urlAnalysis, /fetch\("\/api\/analyze-url"/);
  assert.match(stockUrl, /fetch\("\/api\/stock-url-analysis"/);
  assert.match(urlAnalysis, /id="url"/);
  assert.doesNotMatch(urlAnalysis, /tab-stock|p-stock|stockUrlAnalysisFrame|stock-analysis-frame/);
  assert.match(dashboardShell, /href="\/stock-url-analysis"/);
  assert.match(stockUrl, /payguard-theme/);
});

test("the scoped product stylesheet has balanced rules and honours reduced motion", () => {
  assert.match(baseCss, /^\/\* PayGuard Base-inspired product interface/);
  assert.match(baseCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(baseCss, /#p-url \.scan/);
  assert.match(baseCss, /\.hero h1/);
  assert.equal((baseCss.match(/\{/g) || []).length, (baseCss.match(/\}/g) || []).length);
});

test("the whitepaper uses the scoped Base editorial design system", () => {
  assert.match(docsTemplate, /family=Inter\+Tight/);
  assert.match(docsTemplate, /family=Roboto\+Mono/);
  assert.match(docsTemplate, /body\.whitepaper-page/);
  assert.match(docsTemplate, /--wp-blue:#0000ff/);
  assert.match(docsTemplate, /--wp-line:#dee1e7/);
  assert.match(docsTemplate, /whitepaper-page \.doc-content h2/);
  assert.match(docsTemplate, /@media\(max-width:600px\)/);
});

test("light and dark themes are available only on the Whitepaper route", () => {
  assert.match(docsTemplate, /id="whitepaper-theme-toggle"/);
  assert.match(docsTemplate, /\.whitepaper-page \.whitepaper-theme-toggle/);
  assert.match(docsTemplate, /body\.whitepaper-page\[data-theme="dark"\]/);
  assert.match(docsTemplate, /payguard-whitepaper-theme/);
  assert.match(docsTemplate, /themeToggle\?\.addEventListener\('click'/);
  assert.match(docsTemplate, /document\.body\.classList\.add\('whitepaper-page'\)/);
  assert.match(docsTemplate, /aria-pressed/);
  assert.doesNotMatch(agentic, /whitepaper-theme-toggle|payguard-whitepaper-theme/);
  assert.doesNotMatch(dashboard, /whitepaper-theme-toggle|payguard-whitepaper-theme/);
});

test("the whitepaper describes only shipped features and states its limits", () => {
  assert.match(whitepaper, /Version 2\.0/);
  assert.match(whitepaper, /cannot sign a transaction/);
  assert.match(whitepaper, /reported as unverified, never as safe/);
  assert.match(whitepaper, /has not had an independent security audit/);
  assert.doesNotMatch(whitepaper, /Roadmap|grant|PR #\d+|tests passed/i);
});

test("Markdown horizontal rules receive the whitepaper-scoped divider class", () => {
  assert.match(markdownToHtml("---"), /<hr class="doc-divider">/);
});

test("whitepaper feature cards are limited to tablet and mobile; desktop keeps the original table", () => {
  const featureStart = docsTemplate.indexOf("/* Whitepaper feature table:");
  const mobileMediaStart = docsTemplate.lastIndexOf("@media(max-width:900px)", featureStart);
  const footerStart = docsTemplate.indexOf("/* Match the landing page footer", featureStart);
  assert.ok(featureStart >= 0 && mobileMediaStart >= 0 && footerStart > featureStart, "whitepaper feature-table rules must remain scoped");
  const featureStyles = docsTemplate.slice(mobileMediaStart, footerStart);
  assert.match(featureStyles, /^\\s*@media\\s*\\(max-width:\\s*900px\\)\\s*\\{/);
  assert.match(featureStyles, /table thead \\{ display:none!important; \\}/);
  assert.match(featureStyles, /table tbody \\{[\\s\\S]*?grid-template-columns:repeat\\(2,minmax\\(0,1fr\\)\\)/);
  assert.match(docsTemplate, /@media\\(max-width:600px\\)\\s*\\{[\\s\\S]*?doc-content table tbody \\{ grid-template-columns:minmax\\(0,1fr\\)!important; \\}/);
  assert.match(docsTemplate, /\\.doc-content table \\{[\\s\\S]*?overflow-x:\\s*auto/);
  assert.match(docsTemplate, /\\.doc-content \\.table-scroll table \\{[\\s\\S]*?display:\\s*table/);
});;
