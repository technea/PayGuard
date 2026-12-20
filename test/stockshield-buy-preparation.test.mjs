import test from "node:test";
import assert from "node:assert/strict";
import { prepareStockBuyQuote, BUY_MAX_USDC } from "../src/stockshield-buy-preparation.mjs";

const STOCK = "0x1111111111111111111111111111111111111111";
const TAKER = "0x2222222222222222222222222222222222222222";
const SETTLER = "0x3333333333333333333333333333333333333333";

test("quote preparation fixes Base Mainnet and accepts small real USDC amounts", async () => {
  const calls = [];
  const result = await prepareStockBuyQuote(
    { stockAddress: STOCK, taker: TAKER, usdcAmount: "0.01" },
    {
      proxy: async args => { calls.push({ type: "inspection", args }); return { status: 503, body: null }; },
      quoteInspector: async args => {
        calls.push({ type: "quote", args });
        return { provider: "0x-v2", dataStatus: "UNAVAILABLE", decodedTransaction: { decoded: { target: SETTLER } } };
      },
      settlerVerifier: async target => { calls.push({ type: "settler", target }); return { status: "UNKNOWN", verified: false, target }; },
      featureFlags: { buyExecutionEnabled: false }
    }
  );
  assert.equal(result.statusCode, 200);
  assert.equal(calls[0].args.operation, "inspect");
  assert.equal(calls[0].args.address, STOCK);
  assert.equal(calls[1].args.chainId, "8453");
  assert.equal(calls[1].args.sellAmount, "10000");
  assert.equal(calls[1].args.sellToken, "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913");
  assert.equal(calls[1].args.buyToken, STOCK);
  assert.equal(calls[1].args.taker, TAKER);
  assert.equal(calls[2].target, SETTLER);
  assert.equal(result.body.executable, false);
  assert.equal(result.body.transaction, null);
  assert.equal(result.body.signingEnabled, false);
  assert.equal(result.body.approvalGranted, false);
  assert.equal(result.body.transactionBroadcast, false);
});

test("quote preparation rejects malformed input before calling providers", async () => {
  let called = false;
  const deps = { proxy: async () => { called = true; }, quoteInspector: async () => { called = true; }, settlerVerifier: async () => { called = true; } };
  const invalidAddress = await prepareStockBuyQuote({ stockAddress: "AAPL", taker: TAKER, usdcAmount: "1" }, deps);
  assert.equal(invalidAddress.statusCode, 400);
  assert.equal(invalidAddress.body.executable, false);
  assert.equal(invalidAddress.body.transaction, null);
  const invalidAmount = await prepareStockBuyQuote({ stockAddress: STOCK, taker: TAKER, usdcAmount: "0" }, deps);
  assert.equal(invalidAmount.statusCode, 400);
  const excessiveAmount = await prepareStockBuyQuote({ stockAddress: STOCK, taker: TAKER, usdcAmount: String(BUY_MAX_USDC + 0.01) }, deps);
  assert.equal(excessiveAmount.statusCode, 400);
  assert.equal(called, false);
});

test("quote preparation never enables execution when the server feature flag is off", async () => {
  const result = await prepareStockBuyQuote(
    { stockAddress: STOCK, taker: TAKER, usdcAmount: "0.05", slippageBps: 100 },
    {
      proxy: async () => ({ status: 200, body: { evidence: {} } }),
      quoteInspector: async () => ({ provider: "0x-v2", dataStatus: "UNAVAILABLE" }),
      settlerVerifier: async () => ({ status: "UNKNOWN", verified: false }),
      featureFlags: { buyExecutionEnabled: false }
    }
  );
  assert.equal(result.body.executable, false);
  assert.equal(result.body.transaction, null);
  assert.equal(result.body.executionEnabled, false);
});
