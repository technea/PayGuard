/**
 * Integration tests for POST /api/assess
 * Uses the Node test runner with mocked invokeTool (no live HTTP).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { runSecurityAssessment } from "../src/agent/index.mjs";

const CONTRACT = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const WALLET   = "0x2222222222222222222222222222222222222222";

// Minimal mock invokeTool that returns valid PASS output for all tools
function mockInvokeTool(toolName) {
  if (toolName === "payguard_analyze_url") {
    return Promise.resolve({ verdict: "UNVERIFIED", riskLevel: "UNKNOWN" });
  }
  if (toolName === "payguard_check_token_security") {
    return Promise.resolve({ verdict: "PASS", dataStatus: "AVAILABLE", reasonCodes: [] });
  }
  if (toolName === "payguard_check_address_security") {
    return Promise.resolve({ verdict: "PASS", dataStatus: "AVAILABLE" });
  }
  if (toolName === "payguard_scan_wallet_tokens") {
    return Promise.resolve({
      status: "SUCCESS",
      scanCompletionStatus: "COMPLETE",
      discoveryMode: "ALCHEMY_INDEXER",
      summary: { totalTokensScanned: 0, highRiskCount: 0, suspiciousCount: 0, cleanCount: 0, unverifiedCount: 0 },
      tokens: []
    });
  }
  if (toolName === "payguard_inspect_calldata") {
    return Promise.resolve({ verdict: "PASS", riskLevel: "LOW", operation: "NATIVE_TRANSFER", reasons: [] });
  }
  if (toolName === "payguard_check_payment_intent") {
    return Promise.resolve({ verdict: "PASS", riskLevel: "LOW" });
  }
  return Promise.resolve({ verdict: "PASS" });
}

// ── Basic assessment with contractAddress ─────────────────────────────────
test("1. POST /api/assess with contractAddress returns report with dimensions and normalizedFindings", async () => {
  const result = await runSecurityAssessment(
    { contractAddress: CONTRACT, chainId: 8453 },
    { invokeTool: mockInvokeTool, totalTimeoutMs: 5_000 }
  );
  assert.ok(result, "result must exist");
  assert.ok(result.report, "result.report must exist");
  assert.ok(result.plan, "result.plan must exist");
  assert.ok(Array.isArray(result.plan), "plan must be array");

  const report = result.report;
  assert.ok("overallStatus" in report, "report must have overallStatus");
  assert.ok("dimensions" in report, "report must have dimensions");
  assert.ok("normalizedFindings" in report, "report must have normalizedFindings");
  assert.ok(Array.isArray(report.normalizedFindings), "normalizedFindings must be array");
  assert.ok("assessmentSchemaVersion" in report, "report must have assessmentSchemaVersion");

  // dimensions must have all 4 fields
  const { dimensions } = report;
  assert.ok("securityVerdict" in dimensions);
  assert.ok("verificationStatus" in dimensions);
  assert.ok("dataStatus" in dimensions);
  assert.ok("liquidityStatus" in dimensions);
});

// ── Assessment with URL subject ───────────────────────────────────────────
test("2. Assessment with url subject works and returns dimensions", async () => {
  const result = await runSecurityAssessment(
    { url: "https://base.org" },
    { invokeTool: mockInvokeTool, totalTimeoutMs: 5_000 }
  );
  assert.ok(result.report.dimensions);
  assert.ok("securityVerdict" in result.report.dimensions);
  assert.equal(result.report.overallStatus, "UNVERIFIED");
  assert.ok(result.report.evidence.some(item => item.source === "payguard_analyze_url" && item.status === "UNVERIFIED"));
});

// ── Assessment with walletAddress subject ────────────────────────────────
test("3. Assessment with walletAddress subject works", async () => {
  const result = await runSecurityAssessment(
    { walletAddress: WALLET },
    { invokeTool: mockInvokeTool, totalTimeoutMs: 5_000 }
  );
  assert.ok(result.report.dimensions);
});

// ── Empty object throws ───────────────────────────────────────────────────
test("4. Empty assessment input rejects with at least one supported subject error", async () => {
  await assert.rejects(
    () => runSecurityAssessment({}, { invokeTool: mockInvokeTool }),
    /at least one supported subject/i
  );
});

// ── Circular reference rejects ────────────────────────────────────────────
test("5. Circular reference in input rejects with JSON-serializable error", async () => {
  const circular = {};
  circular.self = circular;
  await assert.rejects(
    () => runSecurityAssessment({ url: "https://base.org", extra: circular }, { invokeTool: mockInvokeTool }),
    /JSON-serializable/i
  );
});

// ── Tool failure → ERROR status, never VERIFIED ──────────────────────────
test("6. Tool failure produces ERROR status, never VERIFIED", async () => {
  const result = await runSecurityAssessment(
    { contractAddress: CONTRACT },
    {
      invokeTool: async () => { throw new Error("Provider offline"); },
      perToolTimeoutMs: 500,
      totalTimeoutMs: 2_000
    }
  );
  assert.notEqual(result.report.overallStatus, "VERIFIED",
    "A failed tool must NOT yield VERIFIED status");
});

// ── verifyContract: true triggers optional contract verification task ─────
test("7. verifyContract:true adds payguard_verify_contract task to plan", async () => {
  const result = await runSecurityAssessment(
    { contractAddress: CONTRACT, verifyContract: true },
    { invokeTool: mockInvokeTool, totalTimeoutMs: 5_000 }
  );
  const hasVerifyTask = result.plan.some(t => t.toolName === "payguard_verify_contract");
  assert.ok(hasVerifyTask,
    `Expected payguard_verify_contract in plan tasks: ${result.plan.map(t => t.toolName).join(", ")}`);
});

// ── normalizedFindings are advisory, never execution instructions ─────────
test("8. normalizedFindings never contain executable instructions or private data", async () => {
  const result = await runSecurityAssessment(
    { contractAddress: CONTRACT },
    { invokeTool: mockInvokeTool, totalTimeoutMs: 5_000 }
  );
  for (const finding of result.report.normalizedFindings) {
    // No finding should claim to be a confirmed "safe" guarantee
    assert.ok(!finding.description?.includes("guaranteed safe"),
      `Finding description must not claim safe: ${finding.description}`);
    // No private key patterns
    assert.ok(!finding.description?.match(/private.?key/i),
      `Finding must not mention private key: ${finding.description}`);
  }
});

// ── derivedChecks is present ──────────────────────────────────────────────
test("9. result includes derivedChecks array", async () => {
  const result = await runSecurityAssessment(
    { url: "https://base.org" },
    { invokeTool: mockInvokeTool, totalTimeoutMs: 5_000 }
  );
  assert.ok("derivedChecks" in result, "derivedChecks must be in result");
  assert.ok(Array.isArray(result.derivedChecks), "derivedChecks must be array");
});

// ── evidenceSources is present in report ──────────────────────────────────
test("10. report includes evidenceSources array", async () => {
  const result = await runSecurityAssessment(
    { contractAddress: CONTRACT },
    { invokeTool: mockInvokeTool, totalTimeoutMs: 5_000 }
  );
  assert.ok(Array.isArray(result.report.evidenceSources),
    "report.evidenceSources must be an array");
});

// ── 0x Swap v2 HTTP /api/assess integration ────────────────────────────────
test("11. POST /api/assess with zeroexPrice and zeroexQuote runs 0x checks and fails closed when disabled", async () => {
  const http = await import("node:http");
  const { requestHandler } = await import("../server.mjs");
  const server = http.createServer(requestHandler);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/assess`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        zeroexPrice: {
          chainId: "8453",
          sellToken: CONTRACT,
          buyToken: "0x4200000000000000000000000000000000000006",
          sellAmount: "1000000"
        },
        zeroexQuote: {
          chainId: "8453",
          sellToken: CONTRACT,
          buyToken: "0x4200000000000000000000000000000000000006",
          sellAmount: "1000000",
          taker: WALLET
        }
      })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    const planTools = body.plan.map(p => p.toolName);
    assert.ok(planTools.includes("payguard_inspect_zeroex_price"));
    assert.ok(planTools.includes("payguard_inspect_zeroex_quote"));
    assert.ok(body.derivedChecks.some(c => c.source === "payguard_agent_zeroex_swap_correlation"));
    assert.notEqual(body.overallStatus, "VERIFIED");
    assert.notEqual(body.dimensions.securityVerdict, "PASS");
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test("12. runSecurityAssessment correlates 0x quote mismatch, token risk, and timeout without false PASS", async () => {
  const result = await runSecurityAssessment(
    {
      contractAddress: CONTRACT,
      address: WALLET,
      zeroexQuote: {
        chainId: "8453",
        sellToken: CONTRACT,
        buyToken: "0x4200000000000000000000000000000000000006",
        sellAmount: "1000000",
        taker: WALLET
      }
    },
    {
      invokeTool: async (name) => {
        if (name === "payguard_inspect_zeroex_quote") {
          return {
            verdict: "REVIEW",
            riskLevel: "HIGH",
            dataStatus: "AVAILABLE",
            allowanceTarget: "0x0000000000001ff3684f28c67538d4d072c22734",
            issues: { allowance: { spender: "0x9999999999999999999999999999999999999999" } },
            decodedTransaction: {
              operation: "ZEROEX_ALLOWANCE_HOLDER_EXEC",
              isCanonicalAllowanceHolder: false,
              decoded: { sellToken: CONTRACT, sellAmount: "1000000", recipient: WALLET }
            },
            findings: [{ code: "ALLOWANCE_TARGET_MISMATCH", severity: "high", message: "Spender mismatch" }],
            reasonCodes: ["ALLOWANCE_TARGET_MISMATCH"]
          };
        }
        if (name === "payguard_check_token_security") {
          return {
            verdict: "REVIEW",
            riskLevel: "HIGH",
            dataStatus: "AVAILABLE",
            findings: [{ code: "HIGH_TAX", severity: "high", message: "High sell tax" }]
          };
        }
        if (name === "payguard_check_address_security") {
          const e = new Error("Request timed out");
          e.name = "AbortError";
          throw e;
        }
        return { verdict: "UNVERIFIED", dataStatus: "UNAVAILABLE", findings: [] };
      },
      totalTimeoutMs: 5_000
    }
  );
  assert.equal(result.report.overallStatus, "RISK_DETECTED");
  assert.notEqual(result.report.dimensions.securityVerdict, "PASS");
  assert.ok(result.derivedChecks.some(c => c.source === "payguard_agent_zeroex_swap_correlation" && c.status === "RISK_DETECTED"));
});



test("Base EOA preflight prevents GoPlus token security invocation", async () => {
  const calls = [];
  const result = await runSecurityAssessment(
    { contractAddress: CONTRACT, chainId: 8453 },
    {
      invokeTool: async (name) => {
        calls.push(name);
        if (name === "payguard_verify_contract") {
          return { status: "UNVERIFIED", addressType: "EOA", reasonCodes: ["ADDRESS_HAS_NO_CONTRACT_BYTECODE"] };
        }
        throw new Error("GoPlus must not run for an EOA");
      },
      totalTimeoutMs: 5_000
    }
  );
  assert.equal(calls.includes("payguard_check_token_security"), false);
  assert.ok(result.report.evidence.some(item => item.source === "payguard_check_token_security" && item.status === "NOT_CHECKED"));
  assert.ok(result.report.evidence.some(item => item.source === "payguard_verify_contract"));
});

test("Base eth_getCode RPC unavailable prevents GoPlus token security invocation", async () => {
  const calls = [];
  const result = await runSecurityAssessment(
    { contractAddress: CONTRACT, chainId: 8453 },
    {
      invokeTool: async (name) => {
        calls.push(name);
        if (name === "payguard_verify_contract") {
          return { status: "UNVERIFIED", addressType: "RPC_UNAVAILABLE", reasonCodes: ["BASE_ETH_GET_CODE_UNAVAILABLE"] };
        }
        throw new Error("GoPlus must not run when contract existence is unknown");
      },
      totalTimeoutMs: 5_000
    }
  );
  assert.equal(calls.includes("payguard_check_token_security"), false);
  assert.ok(result.report.evidence.some(item => item.source === "payguard_check_token_security" && item.status === "NOT_CHECKED"));
});

test("Confirmed Base contract bytecode allows GoPlus token security invocation", async () => {
  const calls = [];
  await runSecurityAssessment(
    { contractAddress: CONTRACT, chainId: 8453 },
    {
      invokeTool: async (name) => {
        calls.push(name);
        if (name === "payguard_verify_contract") return { status: "UNVERIFIED", addressType: "CONTRACT", reasonCodes: ["CONTRACT_SOURCE_UNVERIFIED"] };
        if (name === "payguard_check_token_security") return { verdict: "UNVERIFIED", dataStatus: "UNAVAILABLE", reasonCodes: ["PROVIDER_UNAVAILABLE"] };
        return { verdict: "PASS" };
      },
      totalTimeoutMs: 5_000
    }
  );
  assert.ok(calls.includes("payguard_check_token_security"));
});
