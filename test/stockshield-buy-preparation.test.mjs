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
      proxy: async args => {
        calls.push({ type: args.operation, args });
        if (args.operation === "contractSecurity") {
          return { status: 200, body: { paused: false, buy_tax_pct: 0, sell_tax_pct: 0, status: "NO_CONTRACT_RISK_SIGNAL_DETECTED", token_address: STOCK, chain_id: 8453, evidence: ["TEST_AUDIT"] } };
        }
        return {
          status: 200,
          body: { evidence: {
            authenticity: { status: "VERIFIED", chain_id: 8453, token_address: STOCK, registered_asset: { address: STOCK, symbol: "AAPLc" } },
            liquidity: {"status":"LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS","eligible_total_liquidity_usd":250000,"source":"Aerodrome Base on-chain","verification_status":"ON_CHAIN_VERIFIED","policy":{"normal_min_usd":200000,"low_min_usd":0,"low_tier_max_usdc":100,"normal_max_slippage_bps":300,"low_tier_max_slippage_bps":50}},
            oracle: { status: "NO_DIVERGENCE_DETECTED" },
            market_manipulation: { status: "NO_ABNORMAL_MARKET_SIGNAL" },
            executable_exit: { status: "QUOTED", evidence: ["QUOTE_RETURNED_BY_ETH_CALL"] }
          } }
        };
      },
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
  assert.equal(calls[1].args.operation, "contractSecurity");
  assert.equal(calls[1].args.address, STOCK);
  assert.equal(calls[2].args.chainId, "8453");
  assert.equal(calls[2].args.sellAmount, "10000");
  assert.equal(calls[2].args.sellToken, "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913");
  assert.equal(calls[2].args.buyToken, STOCK);
  assert.equal(calls[2].args.taker, TAKER);
  assert.equal(calls[3].target, SETTLER);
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

test("unknown or unverified issuer identity returns the exact verified-list rejection", async () => {
  let quoteCalled = false;
  const result = await prepareStockBuyQuote(
    { stockAddress: STOCK, taker: TAKER, usdcAmount: "5" },
    {
      proxy: async args => args.operation === "contractSecurity"
        ? { status: 503, body: null }
        : { status: 200, body: { evidence: {
            authenticity: { status: "UNVERIFIED", chain_id: 8453, token_address: STOCK, registered_asset: null },
            liquidity: { status: "UNVERIFIED" },
            oracle: { status: "UNVERIFIED" },
            market_manipulation: { status: "UNVERIFIED" }
          } } },
      quoteInspector: async () => { quoteCalled = true; return { provider: "0x-v2", dataStatus: "AVAILABLE" }; },
      settlerVerifier: async () => ({ status: "VERIFIED", verified: true }),
      featureFlags: { buyExecutionEnabled: false }
    }
  );
  assert.equal(result.body.decision, "BLOCKED");
  assert.equal(result.body.error, "This token is not in the verified list");
  assert.equal(result.body.transaction, null);
  assert.equal(quoteCalled, false);
});

test("buy quote preparation blocks before the 0x quote when contract audit is missing or mismatched", async () => {
  let quoteCalled = false;
  const result = await prepareStockBuyQuote(
    { stockAddress: STOCK, taker: TAKER, usdcAmount: "5" },
    {
      proxy: async args => args.operation === "contractSecurity"
        ? { status: 200, body: { paused: false, buy_tax_pct: 0, sell_tax_pct: 0, status: "NO_CONTRACT_RISK_SIGNAL_DETECTED", token_address: "0x9999999999999999999999999999999999999999", chain_id: 8453, evidence: ["WRONG_ADDRESS"] } }
        : { status: 200, body: { evidence: {
            authenticity: { status: "VERIFIED", chain_id: 8453, token_address: STOCK, registered_asset: { address: STOCK, symbol: "AAPLc" } },
            liquidity: {"status":"LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS","eligible_total_liquidity_usd":250000,"source":"Aerodrome Base on-chain","verification_status":"ON_CHAIN_VERIFIED","policy":{"normal_min_usd":200000,"low_min_usd":0,"low_tier_max_usdc":100,"normal_max_slippage_bps":300,"low_tier_max_slippage_bps":50}},
            oracle: { status: "NO_DIVERGENCE_DETECTED" },
            market_manipulation: { status: "NO_ABNORMAL_MARKET_SIGNAL" },
            executable_exit: { status: "QUOTED", evidence: ["QUOTE_RETURNED_BY_ETH_CALL"] }
          } } },
      quoteInspector: async () => { quoteCalled = true; return { provider: "0x-v2", dataStatus: "AVAILABLE" }; },
      settlerVerifier: async () => ({ status: "VERIFIED", verified: true }),
      featureFlags: { buyExecutionEnabled: false }
    }
  );
  assert.equal(result.body.executable, false);
  assert.equal(result.body.securityGate.status, "BLOCKED");
  assert.ok(result.body.blockedBy.includes("stock_contract_security"));
  assert.equal(result.body.transaction, null);
  assert.equal(quoteCalled, false);
});
