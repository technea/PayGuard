import test from "node:test";
import assert from "node:assert/strict";
import { createStockShieldTools } from "../src/mcp/stockshield-tools.mjs";

const STOCK = "0x1111111111111111111111111111111111111111";
const WALLET = "0x2222222222222222222222222222222222222222";
const URL = "https://pay-guard-orcin.vercel.app/stock-pnl?intent_id=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

function fakeIntentCreator(captured) {
  return async input => {
    captured.push(input);
    return { url: URL, expiresAt: "2026-12-26T10:10:00.000Z", ttlSeconds: 600 };
  };
}

test("buy MCP result includes an opaque one-time PayGuard review link without the wallet", async () => {
  const issued = [];
  const tools = createStockShieldTools({
    intentCreator: fakeIntentCreator(issued),
    quotePreparer: async () => ({ statusCode: 200, body: { chainId: 8453, decision: "READY_FOR_USER_SIGNATURE", executable: true, transaction: null } })
  });
  const tool = tools.find(item => item.name === "prepare_stock_buy_intent");
  const result = await tool.run({ stockAddress: STOCK, taker: WALLET, usdcAmount: "10.5" });
  assert.equal(result.trade_review.status, "ISSUED");
  assert.equal(result.trade_review.label, "Review in PayGuard");
  assert.equal(result.trade_review.url, URL);
  assert.equal(result.trade_review.review_only, false);
  assert.deepEqual(issued[0], { direction: "BUY", stockAddress: STOCK, amount: "10.5", walletAddress: WALLET, initialDecision: "READY_FOR_USER_SIGNATURE", reviewOnly: false });
  assert.equal(JSON.stringify(result.trade_review).includes(WALLET), false);
});

test("sell MCP result includes a review link and marks blocked results explanation-only", async () => {
  const issued = [];
  const tools = createStockShieldTools({
    intentCreator: fakeIntentCreator(issued),
    sellQuotePreparer: async () => ({ statusCode: 200, body: { chainId: 8453, decision: "BLOCKED", quoteReady: false, transaction: null } })
  });
  const tool = tools.find(item => item.name === "prepare_stock_sell_quote");
  const result = await tool.run({ stockAddress: STOCK, taker: WALLET, stockAmount: "1.25" });
  assert.equal(result.trade_review.status, "ISSUED");
  assert.equal(result.trade_review.review_only, true);
  assert.deepEqual(issued[0], { direction: "SELL", stockAddress: STOCK, amount: "1.25", walletAddress: WALLET, initialDecision: "BLOCKED", reviewOnly: true });
  assert.equal(JSON.stringify(result.trade_review).includes(WALLET), false);
});

test("trade review storage failure is reported without failing the MCP quote result", async () => {
  const tools = createStockShieldTools({
    intentCreator: async () => { throw new Error("KV unavailable"); },
    quotePreparer: async () => ({ statusCode: 200, body: { chainId: 8453, decision: "BLOCKED", executable: false } })
  });
  const tool = tools.find(item => item.name === "prepare_stock_buy_intent");
  const result = await tool.run({ stockAddress: STOCK, taker: WALLET, usdcAmount: "1" });
  assert.equal(result.status, "OK");
  assert.equal(result.trade_review.status, "UNAVAILABLE");
  assert.equal(result.trade_review.url, null);
});
