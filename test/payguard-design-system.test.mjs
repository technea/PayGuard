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
    assert.match(html, /payguard-design-system\.css\?v=design-system-20261219/, path + " must load the shared design system");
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
