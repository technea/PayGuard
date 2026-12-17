import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../public/stock-url-analysis.html", import.meta.url), "utf8");
const parent = readFileSync(new URL("../public/assets/url-analysis.html", import.meta.url), "utf8");

test("Stock URL Analysis uses the current PayGuard typography and a self-contained workbench UI", () => {
  assert.match(page, /family=Inter/);
  assert.match(page, /family=JetBrains\+Mono/);
  assert.match(page, /--font-ui:"Inter"/);
  assert.match(page, /--font-data:"JetBrains Mono"/);
  assert.match(page, /class="security-header"/);
  assert.match(page, /class="workbench"/);
  assert.match(page, /class="scanner-viewport"/);
  assert.match(page, /@media\(max-width:680px\)/);
  assert.match(page, /prefers-reduced-motion:reduce/);
  assert.doesNotMatch(page, /cdn\.tailwindcss\.com|three\.min\.js/i);
});

test("Stock URL Analysis continues to use the real issuer-domain API and response schema", () => {
  assert.ok(page.includes('fetch("/api/stock-url-analysis"'));
  assert.match(page, /data\.domain_verification/);
  assert.match(page, /data\.threat_intelligence/);
  assert.match(page, /data\.lookalike_warnings/);
  assert.match(page, /Verification source/);
  assert.match(page, /Investor Relations/);
  assert.match(page, /Matched official domain/);
  assert.match(page, /Lookalike warnings/);
  assert.match(page, /Threat intelligence \(supplementary\)/);
});

test("B20 contract, custody, pool and pricing states are not fabricated by URL-only UI", () => {
  assert.match(page, /B20 contract, custody and pool checks/);
  assert.match(page, /NOT_CHECKED/);
  assert.match(page, /outside the current Stock URL Analysis endpoint/);
  assert.match(page, /No verdict was fabricated/);
  assert.doesNotMatch(page, /BASE_B20_ASSETS|SECURITY_PROFILES|ADGM\s*\/\s*ALPACA|134\.82|210\.45|98\/100|09\/100/);
  assert.doesNotMatch(page, /executeSecurityAudit|simulated|DRAG TO ROTATE.*ALL VERIFIED/i);
});

test("Stock URL Analysis stays embedded in the Stock URL tab without a duplicate hero", () => {
  assert.match(parent, /id="stockUrlAnalysisFrame"[^>]+src="\/stock-url-analysis\?embedded=1"/);
  const stockTab = parent.split('<section id="p-stock"')[1].split("</section>")[0];
  assert.doesNotMatch(stockTab, /<div class="hero">/);
  assert.match(page, /body\.embedded \.security-header/);
  assert.match(page, /payguard-stock-frame-height/);
  assert.match(page, /new URLSearchParams\(window.location.search\).has\("embedded"\)/);
});

test("Stock URL workbench input rejects contract addresses rather than sending them to the URL endpoint", () => {
  assert.match(page, /0x\[a-f0-9\]\{40\}/i);
  assert.match(page, /Use StockShield's separate contract inspection/);
  assert.match(page, /RUN AUDIT/);
});


test("Stock URL workbench reflows across phone, tablet, and embedded iframe widths", () => {
  for (const breakpoint of ["@media(max-width:900px)", "@media(max-width:680px)", "@media(max-width:420px)", "@media(max-width:350px)"]) {
    assert.ok(page.includes(breakpoint), "Missing responsive breakpoint: " + breakpoint);
  }
  assert.ok(page.includes("grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr))"));
  assert.ok(page.includes("#sec-url-input{display:block;width:100%;min-height:46px"));
  assert.ok(page.includes(".ledger-row{grid-template-columns:24px minmax(0,1fr)"));
  assert.ok(page.includes(".scanner-telemetry{flex-direction:column"));
  assert.ok(page.includes(".detail-grid{grid-template-columns:minmax(0,1fr)}"));
  assert.ok(page.includes("body.embedded .security-shell{padding:14px 12px 18px}"));
  assert.ok(parent.includes("max-width:100%;min-width:0;height:980px"));
  assert.ok(parent.includes("event.origin === location.origin"));
  assert.ok(parent.includes("Math.max(520,height+12)"));
  assert.ok(!parent.includes("Math.min(height+8,2200)"));
});
