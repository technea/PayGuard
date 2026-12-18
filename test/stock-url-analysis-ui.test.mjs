import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../public/stock-url-analysis.html", import.meta.url), "utf8");
const parent = readFileSync(new URL("../public/assets/url-analysis.html", import.meta.url), "utf8");

test("StockShield removes the technical banner and uses Base-aligned typography", () => {
  assert.match(page, /family=Inter\+Tight/);
  assert.match(page, /family=Inter:wght/);
  assert.match(page, /family=Roboto\+Mono/);
  assert.match(page, /--display:"Inter Tight"/);
  assert.match(parent, /family=Inter\+Tight/);
  assert.match(parent, /family=Roboto\+Mono/);
  assert.match(parent, /--pg-font-display:"Inter Tight"/);
  assert.doesNotMatch(page, /class="topbar"|SECURITY CHECKS|NETWORK:\s*<strong>|ACCESS:\s*<strong>|MODULE:\s*<strong>|TOKENIZED ASSETS · BASE MAINNET · B20|class="rail-brand"/);
  assert.match(page, /grid-template-columns:230px minmax\(0,1fr\)/);
  assert.match(page, /@media\(max-width:1050px\)/);
  assert.match(page, /@media\(max-width:760px\)/);
  assert.match(page, /@media\(max-width:480px\)/);
  assert.match(page, /@media\(max-width:350px\)/);
  assert.match(page, /\.embedded \.layout\{display:block;max-width:none/);
  assert.match(page, /prefers-reduced-motion:reduce/);
  assert.doesNotMatch(page, /cdn\.tailwindcss\.com|three\.min\.js/i);
  assert.match(parent, /\.wrap\s*\{[^}]*padding-inline:0/s);
  assert.match(parent, /\.stock-analysis-frame\s*\{[^}]*width:100%/s);
});

test("Stock URL Analysis preserves the live issuer-domain API and its real response fields", () => {
  assert.ok(page.includes('fetch("/api/stock-url-analysis"'));
  assert.ok(page.includes("checkReputation:true,checkDomainIntelligence:true"));
  assert.match(page, /DNS and DNSSEC evidence/);
  assert.match(page, /Candidate domain only; independent issuer evidence is not yet recorded/);
  for (const field of ["domain_verification","threat_intelligence","lookalike_warnings","structural_flags","verification_source","investor_relations_url","matched_official_domain","domain_intelligence","certificate_transparency","record_counts","dnssec_authenticated_data"]) assert.ok(page.includes(field), "Missing " + field);
  for (const label of ["Matched official domain","Verification source","Investor Relations","Lookalike warnings","Threat intelligence (supplementary)"]) assert.ok(page.includes(label), "Missing evidence label " + label);
});

test("Examples only populate the input and never fabricate verdicts or market prices", () => {
  assert.match(page, /Example loaded\. Select RUN AUDIT/);
  assert.doesNotMatch(page, /AUDIT_PRESETS|134\.82|206\.40|782\.10|SECURITY_PROFILES|98\/100/);
  assert.doesNotMatch(page, /GOOGLE_WEB_RISK_API_KEY|Web Risk/);
});

test("B20 contract, custody, reserves, pool and pricing remain NOT CHECKED by URL-only analysis", () => {
  assert.match(page, /B20 contract, custody and pool checks/);
  assert.match(page, /NOT CHECKED/);
  assert.match(page, /A domain match is not token verification/);
  assert.match(page, /separate StockShield checks/);
  assert.match(page, /No verdict was fabricated/);
});

test("Embedded page keeps parent theme and dynamic iframe-height synchronization", () => {
  assert.match(parent, /id="stockUrlAnalysisFrame"[^>]+src="\/stock-url-analysis\?embedded=1"/);
  assert.match(page, /payguard-stock-frame-height/);
  assert.match(page, /payguard-theme/);
  assert.match(page, /new URLSearchParams\(location.search\).has\("embedded"\)/);
  assert.match(parent, /Math\.max\(520,height\+12\)/);
});

test("Website addresses accept only public HTTP(S) targets and reject contract addresses", () => {
  assert.match(page, /0x\[a-f0-9\]\{40\}/i);
  assert.match(page, /separate contract inspection for a B20 address/);
  assert.match(page, /\/api\/stock-url-analysis/);
});
