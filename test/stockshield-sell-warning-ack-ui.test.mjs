import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const pnl = readFileSync(new URL("../public/assets/js/stock-pnl.js", import.meta.url), "utf8");
const workstation = readFileSync(new URL("../public/stockshield-workstation.html", import.meta.url), "utf8");

test("Stock P&L sell flow exposes warning-only quotes for explicit review", () => {
  const start = pnl.indexOf("async function requestSellQuote()");
  const end = pnl.indexOf("async function executeStockSell()", start);
  assert.ok(start >= 0 && end > start, "sell quote and execution functions must exist");
  const quoteFlow = pnl.slice(start, end);
  assert.match(quoteFlow, /riskWarningsReviewable/);
  assert.match(quoteFlow, /gate\.quoteReady \|\| lowSellReviewable \|\| riskWarningsReviewable/);
  assert.match(quoteFlow, /reviewable && gate\.executionEnabled/);
});

test("Stock P&L sell execution posts risk acknowledgement and preserves it on fresh quotes", () => {
  const start = pnl.indexOf("async function executeStockSell()");
  const end = pnl.indexOf('$connect.addEventListener("click"', start);
  assert.ok(start >= 0 && end > start, "sell execution function must exist");
  const sellFlow = pnl.slice(start, end);
  assert.match(sellFlow, /riskWarningsAcknowledged = true/);
  assert.match(sellFlow, /riskWarningsAcknowledged\s*[,}]/);
  assert.match(sellFlow, /STOCKSHIELD RISK \/ INCOMPLETE-EVIDENCE WARNING/);
});

test("StockShield workstation exposes warning-only sells without bypassing hard blocks", () => {
  const start = workstation.indexOf("function renderSellGate(");
  const end = workstation.indexOf("async function requestStockSwapQuote()", start);
  assert.ok(start >= 0 && end > start, "sell gate renderer must exist");
  const renderFlow = workstation.slice(start, end);
  assert.match(renderFlow, /hardBlocked/);
  assert.match(renderFlow, /riskNeedsConfirmation/);
  assert.match(renderFlow, /quoteReady \|\| lowNeedsConfirmation \|\| riskNeedsConfirmation/);
});

test("StockShield workstation posts and preserves sell risk acknowledgement", () => {
  const start = workstation.indexOf("async function executeStockSell()");
  const end = workstation.indexOf("async function", start + 20);
  assert.ok(start >= 0 && end > start, "sell execution function must exist");
  const sellFlow = workstation.slice(start, end);
  assert.match(sellFlow, /riskWarningsAcknowledged = true/);
  assert.match(sellFlow, /riskWarningsAcknowledged\s*[,}]/);
  assert.match(sellFlow, /STOCKSHIELD RISK \/ INCOMPLETE-EVIDENCE WARNING/);
});
