import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(new URL(path, `file://${root}/`), "utf8");
const html = read("public/calculators.html");
const ui = read("public/assets/js/calculators-ui.js");
const market = read("public/assets/js/stockshield.js");
const shell = read("public/assets/js/dashboard-shell.js");
const styles = read("public/assets/css/calculators.css");

test("workspace navigation links Stock Market and Calculators from both shells", () => {
  assert.match(html, /href="\/stockshield"[^>]*>[\s\S]*?Stock Market/);
  assert.match(html, /href="\/calculators"[^>]*>[\s\S]*?Calculators/);
  assert.match(shell, /href="\/calculators"[^>]*>[\s\S]*?Calculators/);
  assert.match(market, /return `\/calculators\?\$\{params\.toString\(\)\}`/);
  assert.match(market, /mobileCalculatorLink = calculatorLink\.cloneNode/);
});

test("calculator tabs expose accessible panels and keyboard selection behavior", () => {
  const tabs = [...html.matchAll(/role="tab"[^>]*data-tab="([^"]+)"/g)].map((match) => match[1]);
  const panels = [...html.matchAll(/role="tabpanel"[^>]*data-panel="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(tabs, ["trade", "liquidity", "carry"]);
  assert.deepEqual(panels, tabs);
  assert.match(ui, /tab\.setAttribute\("aria-selected", String\(selected\)\)/);
  assert.match(ui, /panel\.hidden = panel\.dataset\.panel !== name/);
  assert.match(ui, /\["ArrowLeft", "ArrowRight", "Home", "End"\]/);
  assert.match(ui, /Estimated realized P&L at exit/);
  assert.match(ui, /Entry fees & slippage/);
  assert.match(ui, /Estimated exit fees & slippage/);
});

test("Market prefill remains editable and carries only reported price source and time", () => {
  for (const field of ["asset", "name", "address", "price", "source", "updated"]) {
    assert.match(market, new RegExp(`params\\.set\\("${field}"`));
  }
  assert.match(ui, /query\.get\("source"\)/);
  assert.match(ui, /query\.get\("updated"\)/);
  assert.match(ui, /if \(currentCanUpdate\) current\.value = valueText/);
  assert.match(ui, /Your manually edited current price was left unchanged/);\n  assert.match(ui, /refreshStockMarket/);
  assert.match(ui, /Observation time not reported/);
  const prefillBuilder = market.slice(market.indexOf("const calculatorUrl"), market.indexOf("const renderDiscovery"));
  assert.doesNotMatch(prefillBuilder, /reference_price_source|reference_price_updated_at/);
});

test("workspace includes responsive breakpoints and light/dark theme variables", () => {
  assert.match(styles, /:root\[data-theme="dark"\]/);
  assert.match(styles, /@media \(max-width: 1120px\)/);
  assert.match(styles, /@media \(max-width: 760px\)/);
  assert.match(styles, /@media \(max-width: 480px\)/);
  assert.match(styles, /min-width: 320px/);
  assert.doesNotMatch(html, /https?:\/\//);
  assert.match(styles, /--display: ui-sans-serif, system-ui/);
  assert.match(styles, /--mono: ui-monospace/);
});
