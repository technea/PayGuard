import test from "node:test";
import assert from "node:assert/strict";
import { createStockShieldTools, STOCKSHIELD_TOOL_NAMES } from "../src/mcp/stockshield-tools.mjs";
import { interpretResult, SERVER_INSTRUCTIONS } from "../src/mcp/stockshield-interpret.mjs";
import { runWithClientIp } from "../src/mcp/request-context.mjs";

const STOCK = "0x1111111111111111111111111111111111111111";
const WALLET = "0x2222222222222222222222222222222222222222";

test("prepare_stock_buy_intent is a read-only MCP quote-preparation tool", async () => {
  let received;
  const definitions = createStockShieldTools({
    now: () => new Date("2026-12-20T08:00:00.000Z"),
    quotePreparer: async (input, options) => {
      received = { input, hasProxy: typeof options.proxy === "function", clientIp: options.clientIp };
      return {
        statusCode: 200,
        body: {
          chainId: 8453,
          decision: "BLOCKED",
          executable: false,
          transaction: null,
          approval: { required: false },
          signingEnabled: false,
          approvalGranted: false,
          transactionBroadcast: false,
          blockedBy: ["execution_flag"]
        }
      };
    }
  });
  const tool = definitions.find(item => item.name === "prepare_stock_buy_intent");
  assert.ok(tool);
  assert.ok(STOCKSHIELD_TOOL_NAMES.includes("prepare_stock_buy_intent"));
  assert.deepEqual(tool.inputSchema.required, ["stockAddress", "taker", "usdcAmount"]);
  assert.equal(tool.annotations.readOnlyHint, false);
  assert.equal(tool.annotations.idempotentHint, false);
  assert.equal(tool.annotations.destructiveHint, false);

  const result = await runWithClientIp("203.0.113.50", () => tool.run({ stockAddress: STOCK, taker: WALLET, usdcAmount: "0.01" }));
  assert.equal(received.input.usdcAmount, "0.01");
  assert.equal(received.hasProxy, true);
  assert.equal(received.clientIp, "203.0.113.50");
  assert.equal(result.status, "OK");
  assert.equal(result.data.chainId, 8453);
  assert.equal(result.data.decision, "BLOCKED");
  assert.equal(result.data.transaction, null);
  assert.equal(result.signing_enabled, false);
  assert.equal(result.approval_granted, false);
  assert.equal(result.transaction_broadcast, false);
  assert.equal(result.read_only, true);
  assert.equal(result.advisory_only, true);
});

test("prepare_stock_buy_intent reports invalid input without implying execution", async () => {
  const definitions = createStockShieldTools({
    quotePreparer: async () => ({
      statusCode: 400,
      body: { decision: "BLOCKED", executable: false, transaction: null, error: "Invalid amount." }
    })
  });
  const tool = definitions.find(item => item.name === "prepare_stock_buy_intent");
  const result = await tool.run({});
  assert.equal(result.status, "INVALID_INPUT");
  assert.equal(result.executable, false);
  assert.equal(result.data.transaction, null);
  assert.equal(result.signing_enabled, false);
  assert.equal(result.transaction_broadcast, false);
});

test("Claude guidance and interpretation distinguish quote preparation from a completed purchase", () => {
  assert.match(SERVER_INSTRUCTIONS, /prepare_stock_buy_intent/);
  assert.match(SERVER_INSTRUCTIONS, /never sign, approve or broadcast/i);
  const blocked = interpretResult("prepare_stock_buy_intent", {
    status: "OK",
    data: { decision: "BLOCKED", executable: false, executionEnabled: false, blockedBy: ["execution_flag"] }
  });
  assert.match(blocked.headline, /blocked/i);
  assert.match(blocked.not_confirmed.join(" "), /No purchase has occurred/i);
  const ready = interpretResult("prepare_stock_buy_intent", {
    status: "OK",
    data: { decision: "READY_FOR_USER_SIGNATURE", executable: true, executionEnabled: true, transaction: { to: "0x1111111111111111111111111111111111111111" } }
  });
  assert.match(ready.headline, /separate user-wallet review/i);
  assert.match(ready.not_confirmed.join(" "), /No purchase has occurred/i);
});
