import test from "node:test";
import assert from "node:assert/strict";
import { inspectConnectedStockToken } from "../src/stockshield/connected-inspector.mjs";

const TOKEN = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function nodeEvidence(status = "VERIFIED") {
  return {
    status,
    reasonCodes: [],
    evidence: [{ id: "b20_factory_recognition", status: "PASS" }],
    readOnly: true
  };
}

function fastApiEvidence(status = "NO_RISK_SIGNAL_DETECTED") {
  return {
    status,
    findings: [],
    data_quality: [],
    recommendation: "Advisory only.",
    evidence: {
      authenticity: { status: "VERIFIED" },
      oracle: { status: "NO_DIVERGENCE_DETECTED" },
      liquidity: { status: "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS" },
      market_manipulation: { status: "NO_ABNORMAL_MARKET_SIGNAL" }
    }
  };
}

test("combined inspection is clean only when both independent services complete cleanly", async () => {
  const result = await inspectConnectedStockToken(
    { contractAddress: TOKEN, chainId: 8453 },
    {
      protocolInspector: async () => nodeEvidence(),
      fastApiInspector: async () => fastApiEvidence()
    }
  );
  assert.equal(result.status, "NO_RISK_SIGNAL_DETECTED");
  assert.equal(result.dimensions.nodeB20Protocol, "VERIFIED");
  assert.equal(result.dimensions.fastApiSecurityEngine, "NO_RISK_SIGNAL_DETECTED");
  assert.equal(result.readOnly, true);
  assert.equal(result.signingEnabled, false);
  assert.equal(result.transactionExecutionEnabled, false);
});

test("a FastAPI risk finding takes precedence over an unavailable Node protocol read", async () => {
  const result = await inspectConnectedStockToken(
    { contractAddress: TOKEN },
    {
      protocolInspector: async () => nodeEvidence("UNVERIFIED"),
      fastApiInspector: async () => fastApiEvidence("RISK_DETECTED")
    }
  );
  assert.equal(result.status, "RISK_DETECTED");
});

test("a FastAPI outage never falls back to a clean Node-only verdict", async () => {
  const result = await inspectConnectedStockToken(
    { contractAddress: TOKEN },
    {
      protocolInspector: async () => nodeEvidence("VERIFIED"),
      fastApiInspector: async () => { throw new Error("upstream unavailable"); }
    }
  );
  assert.equal(result.status, "UNVERIFIED");
  assert.equal(result.dimensions.fastApiConnection, "UNAVAILABLE");
});

test("a suspicious B20 protocol result takes precedence over clean FastAPI findings", async () => {
  const result = await inspectConnectedStockToken(
    { contractAddress: TOKEN },
    {
      protocolInspector: async () => nodeEvidence("SUSPICIOUS"),
      fastApiInspector: async () => fastApiEvidence()
    }
  );
  assert.equal(result.status, "RISK_DETECTED");
});

test("invalid address does not invoke either service", async () => {
  let calls = 0;
  const result = await inspectConnectedStockToken(
    { contractAddress: "invalid" },
    {
      protocolInspector: async () => { calls++; return nodeEvidence(); },
      fastApiInspector: async () => { calls++; return fastApiEvidence(); }
    }
  );
  assert.equal(result.status, "UNVERIFIED");
  assert.equal(calls, 0);
});

test("clean FastAPI result is still unverified when Node B20 evidence is incomplete", async () => {
  const result = await inspectConnectedStockToken(
    { contractAddress: TOKEN },
    {
      protocolInspector: async () => nodeEvidence("UNVERIFIED"),
      fastApiInspector: async () => fastApiEvidence()
    }
  );
  assert.equal(result.status, "UNVERIFIED");
});
