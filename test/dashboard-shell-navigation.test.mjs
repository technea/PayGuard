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
  assert.match(shell, /makeDashboardShell\(\); makeStockShieldShell\(\); makeStockUrlAnalysisShell\(\); makeAgentShell\(\)/);
});

test("shared workspace navigation contains every supported module destination", () => {
  for (const [path, label] of [
    ["/dashboard", "URL Analysis"],
    ["/stockshield", "StockShield"],
    ["/stock-url-analysis", "Stock URL Analysis"],
    ["/agent", "Agent"]
  ]) {
    assert.ok(shell.includes(path), "Missing workspace destination " + path);
    assert.ok(shell.includes(label), "Missing workspace label " + label);
  }
});


const dashboard = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const navigationCss = readFileSync(new URL("../public/assets/css/payguard-workspace-nav.css", import.meta.url), "utf8");

test("dashboard menu and global theme control are present in server-rendered HTML", () => {
  assert.match(dashboard, /<aside class="pg-sidebar agent-sidebar pg-workspace-sidebar"/);
  assert.match(dashboard, /id="payguard-theme-toggle"[^>]*>[\s\S]*pg-theme-icon-sun[\s\S]*pg-theme-label[\s\S]*Dark mode[\s\S]*<\/button>/);
  assert.equal([...dashboard.matchAll(/class="pg-theme-toggle"/g)].length, 1);
  assert.match(dashboard, /<main class="pg-main-column">/);
  assert.match(dashboard, /dashboard-shell\.js\?v=nav-v4/);
  assert.match(dashboard, /payguard-workspace-nav\.css\?v=workspace-nav-v3/);
  for (const path of ["/dashboard", "/stockshield", "/stock-url-analysis", "/agent"]) {
    assert.ok(dashboard.includes('href="' + path + '"'), "Dashboard HTML is missing " + path);
  }
  assert.match(navigationCss, /\.workspace-shell \.pg-theme-toggle\s*\{/);
  assert.match(navigationCss, /@media\(max-width:620px\)/);\n  assert.match(navigationCss, /\\.pg-theme-toggle \\.pg-theme-icon/);\n  assert.match(shell, /pg-theme-icon-moon/);\n  assert.match(shell, /pg-theme-icon-sun/);
});

test("dashboard shell enhances pre-rendered controls without duplicating or skipping them", () => {
  assert.match(shell, /let aside = shell\.querySelector\(":scope > \.pg-sidebar"\)/);
  assert.match(shell, /let main = shell\.querySelector\(":scope > \.pg-main-column"\)/);
  assert.match(shell, /button\.dataset\.themeToggleBound = "true"/);
  assert.doesNotMatch(shell, /!matrix \|\| shell\.querySelector\("\.pg-sidebar"\)/);
});
