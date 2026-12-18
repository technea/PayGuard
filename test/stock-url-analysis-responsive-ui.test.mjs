import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../public/stock-url-analysis.html", import.meta.url), "utf8");
const parent = readFileSync(new URL("../public/assets/url-analysis.html", import.meta.url), "utf8");

test("Stock URL Analysis is a full-width responsive PayGuard workbench", () => {
  assert.match(page, /family=Inter/);
  assert.match(page, /family=Roboto\+Mono/);
  assert.match(page, /family=Inter\+Tight/);
  assert.match(page, /grid-template-columns:230px minmax\(0,1fr\)/);
  assert.match(page, /@media\(max-width:760px\)/);
  assert.match(page, /@media\(max-width:480px\)/);
  assert.match(page, /@media\(max-width:350px\)/);
  assert.match(page, /\.embedded \.layout\{display:block;max-width:none/);
  assert.match(page, /prefers-reduced-motion:reduce/);
  assert.doesNotMatch(page, /cdn\.tailwindcss\.com|three\.min\.js/i);
});

test("Stock URL Analysis keeps the real issuer-domain API and response evidence", () => {
  assert.ok(page.includes('fetch("/api/stock-url-analysis"'));
  for (const field of ["domain_verification","threat_intelligence","lookalike_warnings","structural_flags","verification_source","investor_relations_url","matched_official_domain","domain_intelligence","certificate_transparency","record_counts","dnssec_authenticated_data"]) {
    assert.ok(page.includes(field), "Missing API field " + field);
  }
  assert.match(page, /No verdict was fabricated/);
  assert.match(page, /NOT CHECKED/);
  assert.match(page, /checkDomainIntelligence:true/);
  assert.match(page, /DNS and DNSSEC evidence/);
});

test("UI examples only populate the input and never create preset verdicts or prices", () => {
  assert.match(page, /Example loaded\. Select RUN AUDIT/);
  assert.doesNotMatch(page, /AUDIT_PRESETS|134\.82|206\.40|782\.10|VERIFIED DOMAIN.*NVIDIA Corporation/);
  assert.doesNotMatch(page, /GOOGLE_WEB_RISK_API_KEY|Web Risk/);
});

test("B20 contract, custody, reserves, pool and price remain outside URL-only checks", () => {
  assert.match(page, /B20 contract, custody and pool checks/);
  assert.match(page, /NOT CHECKED/);
  assert.match(page, /A domain match is not token verification/);
  assert.match(page, /separate StockShield checks/);
});

test("embedded workbench communicates height and honors the parent theme", () => {
  assert.match(parent, /id="stockUrlAnalysisFrame"[^>]+src="\/stock-url-analysis\?embedded=1"/);
  assert.match(page, /payguard-stock-frame-height/);
  assert.match(page, /payguard-theme/);
  assert.match(page, /new URLSearchParams\(location.search\).has\("embedded"\)/);
  assert.match(parent, /width:100%;max-width:100%;min-width:0/);
  assert.match(parent, /Math\.max\(520,height\+12\)/);
});

test("Stock URL Analysis mobile viewport keeps headings, evidence rows and footer readable", () => {
  assert.match(page, /id="stock-url-mobile-viewport-fix"/);
  assert.match(page, /id="stock-url-embedded-width-fix"/);
  assert.match(page, /\.embedded \.layout[\s\S]*?max-width: 100%/);
  assert.match(page, /\.panel-head\s*\{[^}]*flex-wrap:\s*wrap/s);
  assert.match(page, /\.panel-head > div\s*\{[^}]*min-width:\s*0/s);
  assert.match(page, /\.ledger-summary\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/s);
  assert.match(page, /\.ledger-row\s*\{[^}]*grid-template-columns:\s*28px minmax\(0,\s*1fr\)/s);
  assert.match(page, /\.bottom\s*\{[^}]*position:\s*static/s);
  assert.match(page, /\.bottom-inner\s*\{[^}]*white-space:\s*normal/s);
  assert.match(page, /\.embedded \.app\s*\{[^}]*padding-bottom:\s*0/s);
});


test("Stock URL Analysis uses the full available mobile width in its parent tab and embedded page", () => {
  assert.match(parent, /#p-stock\s*\{[^}]*width:100%[^}]*max-width:none/s);
  assert.match(parent, /\.stock-analysis-frame\s*\{[^}]*width:100%[^}]*max-width:100%/s);
  assert.match(parent, /@media \(max-width:720px\)[\s\S]*?\.wrap\s*\{[^}]*max-width:none/);
  assert.match(parent, /height:calc\(100dvh - 170px\)/);
  assert.match(page, /Full-width embedded presentation on narrow phones/);
  assert.match(page, /\.embedded \.layout\s*\{[^}]*padding:10px 6px 18px/s);
});
