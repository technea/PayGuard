import test from "node:test";
import assert from "node:assert/strict";
import { runStockShieldAgent } from "../src/stockshield/agent.mjs";
import plugin from "../src/plugin.mjs";
import { isAssessmentIncomplete } from "../src/stockshield/assessment-state.mjs";

const TOKEN = "0xb20000000000000000000078ee7ce2fE4908108C";

function inspectors({ authenticity = "VERIFIED", oracle = "NO_MATERIAL_DIVERGENCE", liquidity = "NO_MATERIAL_LIQUIDITY_RISK" } = {}) {
  return {
    authenticity: async () => ({ status: authenticity, reasonCodes: [], evidence: [{ id: "official_stock_registry", status: authenticity }] }),
    oracle: async () => ({ status: oracle, reasonCodes: [], evidence: [{ id: "chainlink_round", status: "VALID" }, { id: "dex_vs_nav", status: oracle }] }),
    liquidity: async () => ({ status: liquidity, reasonCodes: [], evidence: [{ id: "dex_liquidity", status: liquidity }] })
  };
}

function assessment(status = "PASS") {
  return async () => status === "RISK_DETECTED"
    ? { verdict: "RISK_DETECTED", riskLevel: "HIGH", dataStatus: "AVAILABLE", reasonCodes: ["TEST_RISK"] }
    : { verdict: "PASS", riskLevel: "LOW", dataStatus: "AVAILABLE", reasonCodes: [] };
}

test("returns a deterministic report when no model API key is configured", async () => {
  const result = await runStockShieldAgent({ contractAddress: TOKEN }, {
    inspectors: inspectors(),
    assessmentOptions: { invokeTool: assessment() },
    apiKey: ""
  });
  assert.equal(result.status, "NO_MATERIAL_RISK_DETECTED");
  assert.equal(result.ai.status, "NOT_CONFIGURED");
  assert.equal(result.signingEnabled, false);
});

test("deterministic oracle risk cannot be overridden by an AI explanation", async () => {
  const aiFetchImpl = async () => ({
    ok: true,
    json: async () => ({
      status: "completed",
      output_text: JSON.stringify({
        summary: "Everything is safe.",
        riskFactors: [],
        nextSteps: [],
        limitations: []
      })
    })
  });
  const result = await runStockShieldAgent({ contractAddress: TOKEN }, {
    inspectors: inspectors({ oracle: "PRICE_ORACLE_RISK" }),
    assessmentOptions: { invokeTool: assessment() },
    apiKey: "test-key",
    aiFetchImpl
  });
  assert.equal(result.status, "RISK_DETECTED");
  assert.equal(result.ai.status, "AVAILABLE");
  assert.equal(result.dimensions.oracle, "PRICE_ORACLE_RISK");
});

test("preserves low liquidity as its own dimension, not fake-token status", async () => {
  const result = await runStockShieldAgent({ contractAddress: TOKEN }, {
    inspectors: inspectors({ liquidity: "LOW_LIQUIDITY" }),
    assessmentOptions: { invokeTool: assessment() }
  });
  assert.equal(result.status, "NO_MATERIAL_RISK_DETECTED");
  assert.equal(result.dimensions.liquidity, "LOW_LIQUIDITY");
});

test("rejects invalid transaction calldata before running any check", async () => {
  const result = await runStockShieldAgent({ contractAddress: TOKEN, transaction: { data: "not-hex" } }, {
    inspectors: inspectors(),
    assessmentOptions: { invokeTool: assessment() }
  });
  assert.equal(result.status, "UNVERIFIED");
  assert.ok(result.reasonCodes.includes("INVALID_TRANSACTION_CALLDATA"));
});

test("unverified evidence prevents a clean conclusion", async () => {
  const result = await runStockShieldAgent({ contractAddress: TOKEN }, {
    inspectors: inspectors({ oracle: "UNVERIFIED" }),
    assessmentOptions: { invokeTool: assessment() }
  });
  assert.equal(result.status, "UNVERIFIED");
});

test("fails closed when an existing PayGuard check throws", async () => {
  const result = await runStockShieldAgent({ contractAddress: TOKEN }, {
    inspectors: inspectors(),
    assessmentOptions: { invokeTool: async () => { throw new Error("simulated tool failure"); } }
  });
  assert.equal(result.status, "UNVERIFIED");
  assert.ok(result.reasonCodes.includes("PAYGUARD_ASSESSMENT_UNRESOLVED"));
});

test("registers StockShield security agent as a read-only MCP tool", () => {
  const tool = plugin.tools.find(item => item.name === "payguard_stockshield_security_agent");
  assert.ok(tool);
  assert.equal(typeof tool.handler, "function");
  assert.equal(tool.inputSchema.required[0], "contractAddress");
});

test("treats a degraded PayGuard report as incomplete even when its overall status is VERIFIED", () => {
  assert.equal(isAssessmentIncomplete({ overallStatus: "VERIFIED", degraded: true, unresolved: [] }), true);
});

test("accepts a complete PayGuard report with no unresolved evidence", () => {
  assert.equal(isAssessmentIncomplete({
    overallStatus: "VERIFIED",
    degraded: false,
    unresolved: [],
    metrics: { unresolvedRequiredCount: 0 }
  }), false);
});

test("rejects malformed transaction values before running any check", async () => {
  const result = await runStockShieldAgent({ contractAddress: TOKEN, transaction: { value: "1e18" } }, {
    inspectors: inspectors(),
    assessmentOptions: { invokeTool: assessment() }
  });
  assert.equal(result.status, "UNVERIFIED");
  assert.ok(result.reasonCodes.includes("INVALID_TRANSACTION_VALUE"));
});
