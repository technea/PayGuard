import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const stockshieldHtml = readFileSync(new URL("../public/stockshield.html", import.meta.url), "utf8");
const dialogScript = readFileSync(new URL("../public/assets/js/market-calculator-dialog.js", import.meta.url), "utf8");
const calculatorHtml = readFileSync(new URL("../public/calculators.html", import.meta.url), "utf8");
const calculatorScript = readFileSync(new URL("../public/assets/js/calculators-ui.js", import.meta.url), "utf8");
const calculatorCss = readFileSync(new URL("../public/assets/css/calculators.css", import.meta.url), "utf8");

test("StockShield Calculate opens a focused calculator dialog inside the existing page", () => {
  assert.match(stockshieldHtml, /id="market-calculator-dialog"/);
  assert.match(stockshieldHtml, /id="market-calculator-frame"/);
  assert.match(stockshieldHtml, /market-calculator-dialog\.js/);
  assert.match(dialogScript, /a\.market-calculator-link/);
  assert.match(dialogScript, /event\.preventDefault\(\)/);
  assert.match(dialogScript, /url\.searchParams\.set\("embed", "1"\)/);
  assert.match(dialogScript, /dialog\.showModal\(\)/);
  assert.match(dialogScript, /frame\.src = "about:blank"/);
});

test("Embedded calculator hides its second dashboard shell but keeps the calculator controls", () => {
  assert.match(calculatorHtml, /dashboard-refinements\.css[\s\S]*calculators\.css/);
  assert.match(calculatorScript, /query\.get\("embed"\) !== "1"/);
  assert.match(calculatorScript, /calculator-embedded/);
  assert.match(calculatorCss, /html\.calculator-embedded \.calc-sidebar/);
  assert.match(calculatorCss, /html\.calculator-embedded \.calc-main/);
  assert.match(calculatorCss, /\.calc-app \.calc-main\s*\{\s*display:\s*block\s*!important/s);
  assert.match(calculatorCss, /html\.calculator-embedded \.calculator-tabs/);
});

test("Desktop calculator content is not promoted into the outer dashboard grid", () => {
  const cssOrder = [
    calculatorHtml.indexOf('href="/assets/css/dashboard-polish.css"'),
    calculatorHtml.indexOf('href="/assets/css/dashboard-refinements.css"'),
    calculatorHtml.indexOf('href="/assets/css/calculators.css"')
  ];
  assert.ok(cssOrder.every((position) => position >= 0));
  assert.deepEqual(cssOrder, [...cssOrder].sort((a, b) => a - b));
});
