/**
 * @module agent/orchestrator
 * @section Public deterministic security assessment
 * Coordinates explicit checks, adds intent-to-transfer correlation when possible,
 * preserves evidence, and returns a fixed-template report.
 * This library does not expose an HTTP route or register an MCP tool.
 */

import { buildAssessmentPlan } from "./plan.mjs";
import { executeAssessmentPlan, validateAssessmentInput } from "./execution.mjs";
import { buildEvidenceReport } from "./report.mjs";
import { createDerivedEvidence, createNotCheckedEvidence } from "./evidence-record.mjs";
import { normalizeToolResult } from "./normalize-result.mjs";
import { checkContractVerification } from "../contract-verification.mjs";
import {
  correlatePaymentAndTransaction,
  CORRELATION_SOURCE,
  correlateZeroExSwapEvidence,
  ZEROEX_CORRELATION_SOURCE
} from "./correlation.mjs";

export async function runSecurityAssessment(input, options = {}) {
  const safeInput = validateAssessmentInput(input, options.maxInputChars);
  const plan = buildAssessmentPlan(safeInput);
  let preflightRecord = null;
  let tokenGateReason = null;
  const tokenTask = plan.tasks.find(item => item.toolName === "payguard_check_token_security");

  // Base contract existence is established before any GoPlus token-level request.
  // The StockShield B20 identity/precompile flow is separate and is not routed here.
  if (tokenTask) {
    const verifyInput = {
      contractAddress: tokenTask.input.contractAddress,
      ...(Object.hasOwn(tokenTask.input, "chainId") ? { chainId: tokenTask.input.chainId } : {})
    };
    const startedAt = new Date().toISOString();
    try {
      const verifyResult = typeof options.invokeTool === "function"
        ? await options.invokeTool("payguard_verify_contract", verifyInput)
        : await checkContractVerification(verifyInput);
      preflightRecord = normalizeToolResult("payguard_verify_contract", verifyResult, {
        startedAt, completedAt: new Date().toISOString(), durationMs: 0, required: false
      });
      const reasons = Array.isArray(verifyResult?.reasonCodes) ? verifyResult.reasonCodes : [];
      if (verifyResult?.addressType === "EOA" || reasons.includes("ADDRESS_HAS_NO_CONTRACT_BYTECODE")) {
        tokenGateReason = "Address has no Base contract bytecode (EOA); GoPlus token checks were not run.";
      } else if (verifyResult?.addressType === "RPC_UNAVAILABLE" || reasons.includes("BASE_ETH_GET_CODE_UNAVAILABLE")) {
        tokenGateReason = "Base eth_getCode could not establish contract bytecode; GoPlus token checks were not run.";
      } else if (reasons.includes("INVALID_CONTRACT_ADDRESS") || reasons.includes("UNSUPPORTED_CHAIN")) {
        tokenGateReason = "Contract address or chain is not eligible for Base token checks; GoPlus was not called.";
      }
    } catch {
      tokenGateReason = "Base contract preflight failed; GoPlus token checks were not run.";
      preflightRecord = createNotCheckedEvidence("payguard_verify_contract", { reason: tokenGateReason });
    }
  }

  const executablePlan = {
    ...plan,
    tasks: plan.tasks.filter(item => item.toolName !== "payguard_verify_contract" &&
      !(tokenGateReason && item.toolName === "payguard_check_token_security"))
  };
  const records = await executeAssessmentPlan(executablePlan, options);
  if (preflightRecord) records.push(preflightRecord);
  if (tokenGateReason) records.push(createNotCheckedEvidence("payguard_check_token_security", { reason: tokenGateReason }));

  const hasPaymentContext = Object.hasOwn(safeInput, "intent") ||
    Object.hasOwn(safeInput, "paymentRequirements");
  if (Object.hasOwn(safeInput, "transaction") && hasPaymentContext) {
    const paymentEvidence = records.find(item => item.source === "payguard_check_payment_intent");
    const calldataEvidence = records.find(item => item.source === "payguard_inspect_calldata");
    const correlation = correlatePaymentAndTransaction({
      input: safeInput,
      paymentEvidence,
      calldataEvidence
    });
    records.push(createDerivedEvidence(CORRELATION_SOURCE, correlation, {
      status: correlation.status,
      reason: correlation.reason
    }));
  }

  if (Object.hasOwn(safeInput, "zeroexQuote") || Object.hasOwn(safeInput, "zeroexPrice")) {
    const zeroexQuoteEvidence = records.find(item => item.source === "payguard_inspect_zeroex_quote");
    const zeroexPriceEvidence = records.find(item => item.source === "payguard_inspect_zeroex_price");
    const tokenEvidence = records.find(item => item.source === "payguard_check_token_security");
    const addressEvidence = records.find(item => item.source === "payguard_check_address_security");
    const contractEvidence = records.find(item => item.source === "payguard_verify_contract");
    const zeroexCorrelation = correlateZeroExSwapEvidence({
      zeroexQuoteEvidence,
      zeroexPriceEvidence,
      tokenEvidence,
      addressEvidence,
      contractEvidence
    });
    records.push(createDerivedEvidence(ZEROEX_CORRELATION_SOURCE, zeroexCorrelation, {
      status: zeroexCorrelation.status,
      reason: zeroexCorrelation.reason
    }));
  }

  const report = buildEvidenceReport(plan.subject, records, {
    investigationId: options.investigationId || null
  });

  return {
    plan: plan.tasks.map(item => ({
      toolName: item.toolName,
      required: item.required,
      skipped: Boolean(item.skipReason)
    })),
    derivedChecks: records
      .filter(item => item.source === CORRELATION_SOURCE || item.source === ZEROEX_CORRELATION_SOURCE)
      .map(item => ({
        source: item.source,
        status: item.status
      })),
    report
  };
}
