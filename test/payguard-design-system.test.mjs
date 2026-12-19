import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const css = read("public/assets/css/payguard-design-system.css");

const pagePaths = [
  "public/index.html",
  "public/workspace.html",
  "public/security-workspace.html",
  "public/stockshield.html",
  "public/stock-url-analysis.html",
  "public/assets/url-analysis.html",
  "public/assets/stockshield-agent.html",
  "public/calculators.html",
  "public/agentic.html",
  "public/stockshield-workstation.html",
  "public/landing.html",
  "public/docs.html"
];

test("every first-party product route loads the shared PayGuard design system", () => {
  for (const path of pagePaths) {
    const html = read(path);
    assert.match(html, /payguard-design-system\.css\?v=[a-z0-9-]+/, path + " must load the shared design system with a versioned URL");
    assert.ok(html.indexOf("payguard-design-system.css") < html.toLowerCase().lastIndexOf("</head>"), path + " must load it in the document head");
  }
});

test("light and dark modes share one canvas and typography palette", () => {
  assert.match(css, /--pg-design-canvas:#f5f7fb/);
  assert.match(css, /--pg-design-canvas:#080c14/);
  assert.match(css, /--pg-design-font:"Inter"/);
  assert.match(css, /--pg-design-mono:"JetBrains Mono"/);
  assert.match(css, /html,body\s*\{[^}]*background-color:var\(--pg-design-canvas\) !important/s);
  assert.match(css, /background-image:none !important/);
  assert.match(css, /:root\[data-theme="dark"\]/);
});

test("legacy page tokens resolve to shared theme aliases", () => {
  for (const alias of [
    "--bg-black:var(--pg-design-canvas)",
    "--canvas:var(--pg-design-canvas)",
    "--bg:var(--pg-design-canvas)",
    "--ss-canvas:var(--pg-design-canvas)",
    "--pg-canvas:var(--pg-design-canvas)"
  ]) {
    assert.ok(css.includes(alias), "Missing shared token alias " + alias);
  }
});

test("dashboard theme updates are mirrored to both embedded analysis workspaces", () => {
  const shell = read("public/assets/js/dashboard-shell.js");
  const urlPage = read("public/assets/url-analysis.html");
  const stockUrlPage = read("public/stock-url-analysis.html");
  assert.match(shell, /\.pg-stockshield-frame, #urlAnalysisPrototypeFrame/);
  assert.match(shell, /urlAnalysisFrame\?\.addEventListener\("load"/);
  assert.match(urlPage, /event\.data\.type === "payguard-theme"/);
  assert.match(stockUrlPage, /event\.data\.type==="payguard-theme"/);
});

test("standalone StockShield workstation keeps the shared root theme in sync", () => {
  const page = read("public/stockshield-workstation.html");
  assert.match(page, /document\.documentElement\.dataset\.theme = next/);
});

test("Calculator stays standalone and does not gain dashboard navigation", () => {
  const page = read("public/calculators.html");
  const shell = read("public/assets/js/dashboard-shell.js");
  assert.doesNotMatch(page, /pg-workspace-sidebar|calc-sidebar/);
  assert.doesNotMatch(shell, /href="\/calculators"/);
});

test("the four dashboard workspaces use the Base light palette without changing other routes", () => {
  for (const routeSelector of [
    ':has(.workspace-shell)',
    ':has(.ss-shell)',
    ':has(.app .layout)',
    ':has(.workstation-sidebar)',
    ':has(#p-url)'
  ]) {
    assert.ok(css.includes(routeSelector), "Missing dashboard palette scope " + routeSelector);
  }
  for (const swatch of [
    '--pg-design-canvas:#FFFFFF',
    '--pg-design-surface:#FFFFFF',
    '--pg-design-raised:#EEF0F3',
    '--pg-design-border:#DEE1E7',
    '--pg-design-border-strong:#B1B7C3',
    '--pg-design-ink:#0A0B0D',
    '--pg-design-body:#32353D',
    '--pg-design-muted:#5B616E',
    '--pg-design-accent:#0000FF'
  ]) {
    assert.ok(css.includes(swatch), "Missing Base light palette swatch " + swatch);
  }
  assert.ok(css.includes('body[data-theme="light"]:has(.workstation-sidebar)'));
  assert.ok(css.includes('.ss-button-primary'));
  assert.ok(css.includes('#p-url #go'));
  assert.ok(css.includes('--pg-design-canvas:#080c14'));
  assert.ok(css.includes('--pg-design-canvas:#f5f7fb'));
});

test("PayGuard logo uses the Base Blue mark and resolves to white in dark mode", () => {
  const logo = read("public/assets/payguard-mark.svg");
  assert.match(logo, /stroke="#0000FF"/);
  assert.match(logo, /fill="#0000FF"/);
  assert.doesNotMatch(logo, /linearGradient|stop-color/);
  assert.ok(css.includes(':root[data-theme="dark"] img[src*="payguard-mark.svg"]'));
});

test("Calculator defaults to the shared light theme and uses the Base palette", () => {
  const page = read("public/calculators.html");
  const script = read("public/assets/js/calculators-ui.js");
  assert.match(page, /<html lang="en" data-theme="light">/);
  assert.match(page, /theme-color" content="#FFFFFF"/);
  assert.ok(script.includes('savedTheme === "dark" || savedTheme === "light" ? savedTheme : "light"'));
  assert.ok(css.includes(':has(.calc-app)'));
  for (const swatch of [
    '--pg-design-canvas:#FFFFFF',
    '--pg-design-ink:#0A0B0D',
    '--pg-design-body:#32353D',
    '--pg-design-accent:#0000FF'
  ]) assert.ok(css.includes(swatch), "Missing Calculator Base swatch " + swatch);
  assert.ok(css.includes('.calc-app :is(h1,h2,h3,h4,h5,h6)'));
  assert.ok(css.includes('font-weight:650 !important'));
});

test("Calculator copy uses product-specific analysis language", () => {
  const page = read("public/calculators.html");
  const script = read("public/assets/js/calculators-ui.js");
  assert.ok(page.includes('Portfolio Risk &amp; Scenario Analysis'));
  assert.ok(page.includes('Liquidity pool returns'));
  assert.ok(page.includes('Funding &amp; basis analysis'));
  assert.ok(page.includes('Funding &amp; Basis</button>'));
  assert.ok(page.includes('Portfolio Risk &amp; Scenario Analysis | PayGuard</title>'));
  assert.ok(page.includes('Calculation methodology'));
  for (const genericPhrase of [
    'Risk &amp; Position Planner',
    'ASSUMPTION-DRIVEN',
    'VARIABLE FUNDING',
    'Manual values only',
    'No exact issuer-directory match was selected'
  ]) {
    assert.ok(!page.includes(genericPhrase) && !script.includes(genericPhrase), "Generic copy remains: " + genericPhrase);
  }
});

test("Calculator header uses the shared PayGuard brand identity and compact dashboard theme control", () => {
  const page = read("public/calculators.html");
  const styles = read("public/assets/css/calculators.css");
  const script = read("public/assets/js/calculators-ui.js");
  assert.match(page, /class="topbar-brand-mark" src="\/assets\/payguard-mark\.svg/);
  assert.match(page, /topbar-brand-line"><strong>PAYGUARD<\/strong><span class="topbar-base-tag">BASE/);
  assert.match(page, /pg-theme-icon-sun/);
  assert.doesNotMatch(page, /PAYGUARD • FINANCIAL RISK ANALYSIS/);
  assert.match(styles, /\.calc-app \.topbar-title h1 \{[\s\S]*?font-size: clamp\(1\.08rem,1\.45vw,1\.28rem\)/);
  assert.match(read("public/assets/css/payguard-design-system.css"), /calculator-topbar \.topbar-title h1[\s\S]*?font-size:clamp\(1\.08rem,1\.45vw,1\.28rem\) !important/);
  assert.doesNotMatch(page, /theme-toggle-label|(?:Light|Dark) mode/);
  assert.match(script, /pg-theme-icon-moon/);
  assert.match(script, /button\.innerHTML = icon;/);
  assert.match(read("public/assets/css/payguard-design-system.css"), /width:40px !important/);
});
