import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildStockWalletHandoff } from "../src/stockshield-wallet-handoff.mjs";

const stockAddress = "0xb200000000000000000000C2e324d24d7eEcd1fb";

test("builds a prefill-only link without the wallet address", () => {
  const handoff = buildStockWalletHandoff("BUY", { stockAddress, usdcAmount: "1.5", taker: "0x" + "1".repeat(40) });
  const url = new URL(handoff.url);
  assert.equal(url.pathname, "/stock-pnl");
  assert.deepEqual(Object.fromEntries(url.searchParams), { side: "BUY", stock: stockAddress, amount: "1.5" });
  assert.equal(handoff.prefillOnly, true);
});

test("returns no link for invalid input", () => {
  for (const amount of ["0", "-1", "1e9", "", "abc"]) {
    assert.equal(buildStockWalletHandoff("SELL", { stockAddress, stockAmount: amount }), null);
  }
  assert.equal(buildStockWalletHandoff("BUY", { stockAddress: "0x12", usdcAmount: "1" }), null);
});

test("the page prefill never touches the wallet or requests a quote", () => {
  const page = readFileSync(new URL("../public/assets/js/stock-pnl.js", import.meta.url), "utf8");
  const body = page.slice(page.indexOf("function applyWalletHandoff"), page.indexOf("async function loadTokenizedStockDirectory"));
  assert.ok(body.length > 100);
  assert.doesNotMatch(body, /provider|\.request\(|\.click\(|fetch\(|requestBuyQuote|executeStock|requestX402/);
});
