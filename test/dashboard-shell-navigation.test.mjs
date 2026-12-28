import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";

const shell = readFileSync(new URL("../public/assets/js/dashboard-shell.js", import.meta.url), "utf8");

test("shared dashboard shell parses and can initialize navigation", () => {
  assert.doesNotThrow(
    () => new Script(shell, { filename: "public/assets/js/dashboard-shell.js" }),
    "A syntax error in this shared script prevents every workspace menu from mounting."
  );
  assert.equal([...shell.matchAll(/^\s*const addThemeButton\s*=/gm)].length, 1);
  assert.match(shell, /const createWorkspaceSidebar = \(activePath\)/);
  assert.match(shell, /makeDashboardShell\(\); makeStockShieldShell\(\); makeStockUrlAnalysisShell\(\); makeAgentShell\(\); makeStockPnlShell\(\)/);
});

test("shared workspace navigation contains every supported module destination", () => {
  for (const [path, label] of [
    ["/dashboard", "URL Analysis"],
    ["/stockshield", "StockShield"],
    ["/stock-url-analysis", "Stock URL Analysis"],
    ["/agent", "Agent"],
    ["/stock-pnl", "Stock P&L"]
  ]) {
    assert.ok(shell.includes(path), "Missing workspace destination " + path);
    assert.ok(shell.includes(label), "Missing workspace label " + label);
  }
});

test("analysis workspaces use clear route-specific brand descriptions", () => {
  assert.match(shell, /"\/dashboard": "PHISHING & URL INTELLIGENCE"/);
  assert.match(shell, /"\/stock-url-analysis": "ISSUER DOMAIN VERIFICATION"/);
  assert.match(shell, /applySidebarBrandSubtitle\(aside, "\/dashboard"\)/);
  assert.match(shell, /applySidebarBrandSubtitle\(sidebar, "\/stock-url-analysis"\)/);
  assert.ok(dashboard.includes("<small>PHISHING &amp; URL INTELLIGENCE</small>"));
  assert.match(stockUrlPage, /<h1>Stock URL Analysis<\/h1>/);
  assert.match(stockUrlPage, /ISSUER DOMAIN VERIFICATION/);
  assert.match(shell, /"\/agent"|\["\/agent"/);
  assert.match(shell, /WEB3 SECURITY CHECKS/);
});




test("mobile workspace selector is shared, closed by default, and available on every workspace", () => {
  assert.ok(shell.includes("const addMobileWorkspaceSwitcher = (sidebar) =>"));
  assert.ok(shell.includes('document.createElement("details")'));
  assert.ok(shell.includes('selector.className = "pg-mobile-workspace-switcher"'));
  assert.ok(shell.includes("selector.innerHTML = '<summary aria-label=\"Switch workspace\""));
  assert.ok(shell.includes("sidebar.appendChild(selector)"));
  assert.ok(shell.includes("addMobileWorkspaceSwitcher(sidebar)"));
  assert.doesNotMatch(shell, /selector\.open\s*=/);
  for (const [path, label] of [["/dashboard", "URL Analysis"], ["/stockshield", "StockShield"], ["/stock-url-analysis", "Stock URL Analysis"], ["/agent", "Agent"], ["/stock-pnl", "Stock P&L"]]) {
    assert.ok(shell.includes(path), "Mobile selector is missing " + path);
    assert.ok(shell.includes(label), "Mobile selector is missing " + label);
  }
  assert.ok(navigationCss.includes("Mobile workspace navigation: one compact selector"));
  assert.ok(navigationCss.includes(".pg-workspace-sidebar .pg-sidebar-route-links.pg-workspace-nav {\n    display:none !important;"));
  assert.ok(navigationCss.includes(".pg-workspace-sidebar .pg-mobile-workspace-switcher {\n    display:block !important;"));
  for (const page of [dashboard, stockShieldPage, stockUrlPage, agentPage, stockPnlPage]) {
    assert.ok(page.includes("dashboard-shell.js?v=workspace-mobile-switcher-20261228"));
    assert.ok(page.includes("payguard-workspace-nav.css?v=workspace-mobile-switcher-20261228"));
  }
});

const dashboard = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const navigationCss = readFileSync(new URL("../public/assets/css/payguard-workspace-nav.css", import.meta.url), "utf8");
const stockShieldPage = readFileSync(new URL("../public/stockshield.html", import.meta.url), "utf8");
const stockUrlPage = readFileSync(new URL("../public/stock-url-analysis.html", import.meta.url), "utf8");
const agentPage = readFileSync(new URL("../public/assets/stockshield-agent.html", import.meta.url), "utf8");
const stockPnlPage = readFileSync(new URL("../public/stock-pnl.html", import.meta.url), "utf8");
const securityWorkspace = readFileSync(new URL("../public/security-workspace.html", import.meta.url), "utf8");
const designSystemCss = readFileSync(new URL("../public/assets/css/payguard-design-system.css", import.meta.url), "utf8");
const cssUnified = designSystemCss;

test("dashboard menu and global theme control are present in server-rendered HTML", () => {
  assert.match(dashboard, /<aside class="pg-sidebar agent-sidebar pg-workspace-sidebar"/);
  assert.match(dashboard, /id="payguard-theme-toggle"[^>]*>[\s\S]*pg-theme-icon-sun[\s\S]*<\/button>/);
  assert.doesNotMatch(dashboard, /pg-theme-label|>Dark mode<\/span>/);
  assert.equal([...dashboard.matchAll(/class="pg-theme-toggle"/g)].length, 1);
  assert.match(dashboard, /<main class="pg-main-column">/);
  assert.match(dashboard, /dashboard-shell\.js\?v=workspace-mobile-switcher-20261228/);
  assert.match(dashboard, /payguard-workspace-nav\.css\?v=workspace-mobile-switcher-20261228/);
  for (const path of ["/dashboard", "/stockshield", "/stock-url-analysis", "/agent", "/stock-pnl"]) {
    assert.ok(dashboard.includes('href="' + path + '"'), "Dashboard HTML is missing " + path);
  }
  assert.match(navigationCss, /\.workspace-shell \.pg-theme-toggle\s*\{/);
  assert.match(navigationCss, /@media\(max-width:620px\)/);
  assert.match(navigationCss, /\.pg-theme-toggle \.pg-theme-icon/);
  assert.match(designSystemCss, /width:40px !important/);
  assert.match(designSystemCss, /height:40px !important/);
  assert.match(designSystemCss, /width:18px !important/);
  assert.match(shell, /pg-theme-icon-moon/);
  assert.match(shell, /pg-theme-icon-sun/);
  assert.match(shell, /button\.innerHTML = icon;/);
  assert.doesNotMatch(shell, /pg-theme-label|const label = theme/);
});

test("dashboard shell enhances pre-rendered controls without duplicating or skipping them", () => {
  assert.match(shell, /let aside = shell\.querySelector\(":scope > \.pg-sidebar"\)/);
  assert.match(shell, /let main = shell\.querySelector\(":scope > \.pg-main-column"\)/);
  assert.match(shell, /button\.dataset\.themeToggleBound = "true"/);
  assert.doesNotMatch(shell, /!matrix \|\| shell\.querySelector\("\.pg-sidebar"\)/);
});


function initializeShellAt(pathname) {
  const bodyClasses = new Set();
  const insertedSidebars = [];
  const workspaceShell = { querySelector: () => null, prepend: (node) => insertedSidebars.push(node) };
  const stockShieldShell = {
    querySelector(selector) { return selector === ".ss-main" ? {} : null; },
    insertBefore(node) { insertedSidebars.push(node); }
  };
  const topbar = {
    querySelector: () => ({ remove() {}, querySelector: () => null, appendChild() {} }),
    after: (node) => insertedSidebars.push(node)
  };
  const pageWrap = {};
  const document = {
    readyState: "complete",
    documentElement: { dataset: { theme: "light" }, classList: { toggle() {} } },
    body: { classList: { add: (...names) => names.forEach((name) => bodyClasses.add(name)) } },
    querySelector(selector) {
      if (selector === ".workspace-shell" || selector === "body > .workspace-shell") {
        return pathname === "/dashboard" ? workspaceShell : null;
      }
      if (selector === ".ss-shell") return pathname === "/stockshield" ? stockShieldShell : null;
      if (selector === "body > .topbar") return pathname === "/agent" || pathname === "/stock-pnl" ? topbar : null;
      if (selector === "body > .page-wrap") return pathname === "/agent" || pathname === "/stock-pnl" ? pageWrap : null;
      return null;
    },
    querySelectorAll: () => [],
    createElement: (tag) => ({ classList: { add() {} }, dataset: {}, setAttribute() {}, addEventListener() {}, querySelector: () => null, appendChild() {} })
  };
  const window = { addEventListener() {} };
  const location = { pathname, search: "", origin: "https://pay-guard-orcin.vercel.app" };
  const localStorage = { getItem: () => "light", setItem() {} };
  new Script(shell, { filename: "public/assets/js/dashboard-shell.js" })
    .runInNewContext({ document, window, location, localStorage, URLSearchParams });
  return { bodyClasses, insertedSidebars };
}

test("Agent shell is route-scoped and cannot constrain or relabel the URL dashboard", () => {
  const dashboard = initializeShellAt("/dashboard");
  assert.equal(dashboard.bodyClasses.has("pg-agent-workspace"), false);
  assert.equal(dashboard.insertedSidebars.length, 0);

  const agent = initializeShellAt("/agent");
  assert.equal(agent.bodyClasses.has("pg-unified-workspace"), true);
  assert.equal(agent.bodyClasses.has("pg-agent-workspace"), true);
  assert.equal(agent.insertedSidebars.length, 1);

  const stockPnl = initializeShellAt("/stock-pnl");
  assert.equal(stockPnl.bodyClasses.has("pg-agent-workspace"), true);
  assert.equal(stockPnl.insertedSidebars.length, 1);

  const stockShield = initializeShellAt("/stockshield");
  assert.equal(stockShield.insertedSidebars.length, 1,
    "StockShield must mount the shared menu when .ss-topbar is absent.");
  assert.equal(stockShield.bodyClasses.has("pg-stockshield-workspace"), true);
  assert.match(stockShield.insertedSidebars[0].innerHTML, /href="\/dashboard"/);
  assert.match(stockShield.insertedSidebars[0].innerHTML, /href="\/stockshield"/);
  assert.match(stockShield.insertedSidebars[0].innerHTML, /aria-current="page"/);
});


test("each dashboard section uses one shared left menu and an icon-only theme switch", () => {
  for (const page of [dashboard, stockShieldPage, stockUrlPage, agentPage, stockPnlPage]) {
    assert.ok(page.includes("dashboard-shell.js?v=workspace-mobile-switcher-20261228"));
    assert.ok(page.includes("payguard-design-system.css?v=workspace-unified-20261228"));
  }
  assert.ok(shell.includes("pg-sidebar-brand-actions"));
  assert.ok(shell.includes('src="/assets/payguard-mark.svg?v=base-blue-20261219"'));
  assert.ok(shell.includes("const addSidebarThemeButton = (sidebar) =>"));
  assert.ok(shell.includes('document.body.classList.add("pg-unified-workspace"'));
  assert.ok(cssUnified.includes("body.pg-unified-workspace .brand-header"));
  assert.ok(cssUnified.includes("body.pg-unified-workspace .ss-topbar"));
  assert.ok(cssUnified.includes("body.pg-unified-workspace > .topbar"));
  assert.ok(cssUnified.includes("pg-sidebar-theme-toggle"));
  assert.ok(cssUnified.includes("font-size: 0 !important"));
  assert.ok(stockUrlPage.includes('id="stock-url-theme-toggle"'));
});
test("all five workspaces load the same route-invariant sidebar stylesheet", () => {
  for (const page of [dashboard, stockShieldPage, stockUrlPage, agentPage, stockPnlPage]) {
    assert.match(page, /payguard-workspace-nav\.css\?v=workspace-mobile-switcher-20261228/);
  }
  assert.match(navigationCss, /\.pg-workspace-sidebar \.pg-sidebar-route-links\.pg-workspace-nav/);
  assert.ok(navigationCss.includes(".ss-shell:has(>.pg-workspace-sidebar){display:grid;grid-template-columns:252px minmax(0,1fr);column-gap:22px"));
  assert.ok(navigationCss.includes(".ss-shell:has(>.pg-workspace-sidebar)>.pg-workspace-sidebar{grid-column:1;position:sticky"));
  assert.ok(navigationCss.includes(".ss-shell:has(>.pg-workspace-sidebar)>.ss-main{grid-column:2;min-width:0"));
  assert.ok(navigationCss.includes("body.pg-stockshield-workspace .pg-site-nav .nav-links"));
  assert.ok(navigationCss.includes("body.pg-stockshield-workspace .pg-site-nav .nav-actions"));
  assert.ok(navigationCss.includes("body.pg-agent-workspace{grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto minmax(0,1fr);row-gap:10px"));

  assert.match(navigationCss, /grid-template-columns:\s*minmax\(0,\s*1fr\)\s*!important/);
  assert.match(navigationCss, /min-height:\s*48px\s*!important/);
  assert.match(navigationCss, /background:\s*var\(--pg-nav-item-bg\)\s*!important/);
  assert.match(navigationCss, /--pg-nav-item-bg:\s*#17212d/);
  assert.match(navigationCss, /background:\s*var\(--pg-nav-item-bg\)\s*!important;[\s\S]*border-color:\s*var\(--pg-nav-accent\)\s*!important/);
});

 
test("Stock URL Analysis workspace uses the Calculator icon-only theme control", () => {
  const themeButton = securityWorkspace.match(/<button class="theme-toggle pg-theme-toggle" id="agent-theme-toggle"[^>]*>([\s\S]*?)<\/button>/);
  assert.ok(themeButton, "Stock URL Analysis workspace theme control must remain present.");
  assert.match(themeButton[1], /pg-theme-icon-sun/);
  assert.match(themeButton[1], /M4\.93 19\.07l1\.42-1\.42m11\.3-11\.3 1\.42-1\.42/);
  assert.doesNotMatch(themeButton[1], /(?:Light|Dark) mode/);
  assert.match(securityWorkspace, /#agent-theme-toggle\{width:40px;min-width:40px;padding:8px;gap:0\}/);
  assert.match(securityWorkspace, /themeButton\.setAttribute\('aria-label'/);
  assert.doesNotMatch(securityWorkspace, /themeButton\.textContent\s*=/);
});
