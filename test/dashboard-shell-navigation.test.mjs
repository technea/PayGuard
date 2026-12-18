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
  assert.equal([...shell.matchAll(/^\\s*const addThemeButton\\s*=/gm)].length, 1);
  assert.match(shell, /const createWorkspaceSidebar = \\(activePath\\)/);
  assert.match(shell, /makeDashboardShell\\(\\); makeStockShieldShell\\(\\); makeStockUrlAnalysisShell\\(\\); makeAgentShell\\(\\)/);
});

test("shared workspace navigation contains every supported module destination", () => {
  for (const [path, label] of [
    ["/dashboard", "URL Analysis"],
    ["/stockshield", "StockShield"],
    ["/stock-url-analysis", "Stock URL Analysis"],
    ["/agent", "Agent"]
  ]) {
    assert.ok(shell.includes(path), `Missing workspace destination ${path}`);
    assert.ok(shell.includes(label), `Missing workspace label ${label}`);
  }
});
