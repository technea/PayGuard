import test from "node:test";
import assert from "node:assert/strict";
import { createStockShieldTools, STOCKSHIELD_TOOL_NAMES } from "../src/mcp/stockshield-tools.mjs";
import { runWithClientIp } from "../src/mcp/request-context.mjs";
import { interpretResult, SERVER_INSTRUCTIONS } from "../src/mcp/stockshield-interpret.mjs";

const STOCK = "0x1111111111111111111111111111111111111111";
const WALLET = "0x2222222222222222222222222222222222222222";

test("prepare_stock_sell_quote is a read-only quote-only MCP tool", async () => {
  let received;
  const definitions = createStockShieldTools({
    now: () => new Date("2026-12-20T08:00:00.000Z"),
    sellQuotePreparer: async (input, options) => {
      received = { input, hasProxy: typeof options.proxy === "function", clientIp: options.clientIp };
      return {
        statusCode: 200,
        body: {
          chainId: 8453,
          decision: "QUOTE_READY_FOR_SEPARATE_WALLET_REVIEW",
          quoteReady: true,
          stock: { address: STOCK, symbol: "AAPLc", decimals: 8 },
          quote: { sellToken: STOCK, buyToken: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", sellAmount: "125000000", buyAmount: "50000000", minBuyAmount: "49000000" },
          approval: { required: true, token: STOCK, spender: "0x0000000000001ff3684f28c67538d4d072c22734", amount: "125000000" },
          transaction: null,
          signingEnabled: false,
          approvalGranted: false,
          transactionBroadcast: false,
          safetyProof: true
        }
      };
    }
  });
  const tool = definitions.find(item => item.name === "prepare_stock_sell_quote");
  assert.ok(tool);
  assert.ok(STOCKSHIELD_TOOL_NAMES.includes("prepare_stock_sell_quote"));
  assert.deepEqual(tool.inputSchema.required, ["stockAddress", "taker", "stockAmount"]);
  assert.equal(tool.annotations.readOnlyHint, false);
  assert.equal(tool.annotations.idempotentHint, false);
  assert.equal(tool.annotations.destructiveHint, false);

  const result = await runWithClientIp("203.0.113.51", () => tool.run({ stockAddress: STOCK, taker: WALLET, stockAmount: "1.25" }));
  assert.equal(received.input.stockAmount, "1.25");
  assert.equal(received.hasProxy, true);
  assert.equal(received.clientIp, "203.0.113.51");
  assert.equal(result.status, "OK");
  assert.equal(result.data.chainId, 8453);
  assert.equal(result.data.quoteReady, true);
  assert.equal(result.data.transaction, null);
  assert.equal(result.data.safetyProof, false, "MCP must override an upstream positive proof");
  assert.equal(result.safetyProof, false);
  assert.equal(result.quote_ready, true);
  assert.equal(result.signing_enabled, false);
  assert.equal(result.approval_granted, false);
  assert.equal(result.transaction_broadcast, false);
  assert.equal(result.read_only, true);
  assert.equal(result.advisory_only, true);
  assert.match(result.interpretation.headline, /quote only, not a sale/i);
  assert.match(result.interpretation.not_confirmed.join(" "), /No sell transaction calldata was returned/i);
});

test("prepare_stock_sell_quote reports blocked preflight and never implies a sale", async () => {
  const definitions = createStockShieldTools({
    sellQuotePreparer: async () => ({
      statusCode: 200,
      body: { chainId: 8453, decision: "BLOCKED", quoteReady: false, quote: null, transaction: null, blockedBy: ["stock_liquidity"] }
    })
  });
  const tool = definitions.find(item => item.name === "prepare_stock_sell_quote");
  const result = await tool.run({ stockAddress: STOCK, taker: WALLET, stockAmount: "1" });
  assert.equal(result.status, "OK");
  assert.equal(result.data.quoteReady, false);
  assert.equal(result.data.safetyProof, false);
  assert.equal(result.safetyProof, false);
  assert.equal(result.transaction_broadcast, false);
  assert.match(result.interpretation.headline, /sell quote is blocked/i);
  assert.match(result.interpretation.not_confirmed.join(" "), /No stock was sold/i);
});

test("prepare_stock_sell_quote passes the explicit server sell flag and returns only an unsigned wallet intent", async () => {
  let receivedOptions;
  const definitions = createStockShieldTools({
    featureFlagsProvider: () => ({ sellExecutionEnabled: true }),
    sellQuotePreparer: async (_input, options) => {
      receivedOptions = options;
      return {
        statusCode: 200,
        body: {
          chainId: 8453,
          decision: "READY_FOR_USER_WALLET_REVIEW",
          quoteReady: true,
          executionEnabled: true,
          executionPrepared: true,
          stock: { address: STOCK, symbol: "AAPLc", decimals: 8, quantity: "1.25" },
          quote: {
            sellToken: STOCK,
            buyToken: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
            sellAmount: "125000000",
            buyAmount: "50000000",
            minBuyAmount: "49000000",
            buyAmountUsdc: "50",
            minBuyAmountUsdc: "49"
          },
          approval: { required: true, token: STOCK, spender: "0x0000000000001ff3684f28c67538d4d072c22734", amount: "125000000" },
          transaction: { to: "0x0000000000001ff3684f28c67538d4d072c22734", data: "0x1234", value: "0", gas: "200000" },
          signingEnabled: false,
          approvalGranted: false,
          transactionBroadcast: false,
          safetyProof: false,
          settlerRegistry: { status: "VERIFIED" }
        }
      };
    }
  });
  const tool = definitions.find(item => item.name === "prepare_stock_sell_quote");
  const result = await tool.run({ stockAddress: STOCK, taker: WALLET, stockAmount: "1.25" });
  assert.equal(receivedOptions.includeExecution, true);
  assert.equal(receivedOptions.featureFlags.sellExecutionEnabled, true);
  assert.equal(result.status, "OK");
  assert.equal(result.data.executionPrepared, true);
  assert.deepEqual(result.data.transaction, {
    to: "0x0000000000001ff3684f28c67538d4d072c22734",
    data: "0x1234",
    value: "0",
    gas: "200000"
  });
  assert.equal(result.execution_prepared, true);
  assert.equal(result.wallet_review_required, true);
  assert.equal(result.signing_enabled, false);
  assert.equal(result.approval_granted, false);
  assert.equal(result.transaction_broadcast, false);
  assert.equal(result.safetyProof, false);
  assert.match(result.interpretation.headline, /unsigned sell transaction is ready.*not a sale/i);
  assert.match(result.interpretation.not_confirmed.join(" "), /No sale occurred/i);
});

test("prepare_stock_sell_quote stays quote-only when the server sell execution flag is disabled", async () => {
  let receivedOptions;
  const definitions = createStockShieldTools({
    featureFlagsProvider: () => ({ sellExecutionEnabled: false }),
    sellQuotePreparer: async (_input, options) => {
      receivedOptions = options;
      return {
        statusCode: 200,
        body: {
          chainId: 8453,
          decision: "QUOTE_READY_FOR_SEPARATE_WALLET_REVIEW",
          quoteReady: true,
          executionEnabled: false,
          executionPrepared: false,
          quote: { buyAmount: "50000000", minBuyAmount: "49000000" },
          transaction: null,
          signingEnabled: false,
          approvalGranted: false,
          transactionBroadcast: false,
          safetyProof: false
        }
      };
    }
  });
  const tool = definitions.find(item => item.name === "prepare_stock_sell_quote");
  const result = await tool.run({ stockAddress: STOCK, taker: WALLET, stockAmount: "1" });
  assert.equal(receivedOptions.includeExecution, false);
  assert.equal(result.data.transaction, null);
  assert.equal(result.execution_prepared, false);
  assert.equal(result.wallet_review_required, false);
  assert.match(result.interpretation.headline, /quote only, not a sale/i);
});

test("prepare_stock_sell_quote pins safetyProof false when the preparer throws", async () => {
  const definitions = createStockShieldTools({
    sellQuotePreparer: async () => { throw new Error("provider unavailable"); }
  });
  const tool = definitions.find(item => item.name === "prepare_stock_sell_quote");
  const result = await tool.run({ stockAddress: STOCK, taker: WALLET, stockAmount: "1" });
  assert.equal(result.status, "UNAVAILABLE");
  assert.equal(result.safetyProof, false);
  assert.equal(result.data, null);
});

test("Claude instructions route sell estimates to quote-only tool and prohibit execution claims", () => {
  assert.match(SERVER_INSTRUCTIONS, /prepare_stock_sell_quote/);
  assert.match(SERVER_INSTRUCTIONS, /unsigned transaction intent/i);
  const reading = interpretResult("prepare_stock_sell_quote", {
    status: "OK",
    data: { quoteReady: true, quote: { buyAmount: "50000000", minBuyAmount: "49000000", sellAmount: "125000000" }, approval: { required: true } }
  });
  assert.match(reading.headline, /quote only, not a sale/i);
  assert.match(reading.not_confirmed.join(" "), /No sale, approval, signing or broadcast occurred/i);
});
