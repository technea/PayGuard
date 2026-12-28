import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";

const html = readFileSync(new URL("../public/stockshield-workstation.html", import.meta.url), "utf8");
const inlineScript = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)?.[1] || "";

test("StockShield workstation routes both directions through dedicated risk gates", () => {
  assert.match(html, /Swap approved Base tokenized stocks/);
  assert.match(html, /fetchFreshBuyGate/);
  assert.match(html, /fetchFreshSellGate/);
  assert.match(html, /\/api\/stockshield\/buy-quote/);
  assert.match(html, /\/api\/stockshield\/sell-quote/);
  assert.doesNotMatch(html, /Sell quotes remain preview-only/);
  assert.doesNotMatch(html, /\/api\/zeroex-quote/);
  const sellGate = html.slice(html.indexOf("async function fetchFreshSellGate"), html.indexOf("function renderBuyGate"));
  assert.doesNotMatch(sellGate, /x402|paid|0\.02/i);
  assert.doesNotMatch(html, /requestPaidZeroExX402Quote|0\.02 USDC x402/i);
});

test("StockShield workstation wires the existing fail-closed sell wallet helper", () => {
  for (const source of [
    "getStockSellWalletHelpers",
    "assertReadySellGate",
    "buildExactStockApprovalTransaction",
    "simulateExactStockApproval",
    "readExactStockAllowance",
    "buildSellTransaction",
    "simulateBaseSellTransaction",
    "createWalletSellTransactionRecord",
    "extractVerifiedSellFill"
  ]) assert.ok(html.includes(source), "missing sell wallet integration: " + source);
  assert.match(html, /STOCKSHIELD_SELL_EXECUTION_ENABLED/);
  assert.match(html, /reconcilePendingWalletSwapReceipts/);
  assert.match(html, /PayGuard sell ·/);
});

test("StockShield workstation inline script parses after swap integration", () => {
  assert.ok(inlineScript.length > 1000, "workstation inline script not found");
  assert.doesNotThrow(() => new Script(inlineScript, { filename: "stockshield-workstation.inline.js" }));
});
