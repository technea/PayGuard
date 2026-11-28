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
import { createDerivedEvidence } from "./evidence-record.mjs";
import {
  correlatePaymentAndTransaction,
  CORRELATION_SOURCE,
  correlateZeroExSwapEvidence,
  ZEROEX_CORRELATION_SOURCE
} from "./correlation.mjs";

export async function runSecurityAssessment(input, options = {}) {
  const safeInput = validateAssessmentInput(input, options.maxInputChars);
  const plan = buildAssessmentPlan(safeInput);
  const records = await executeAssessmentPlan(plan, options);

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
