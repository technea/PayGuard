/**
 * @module agent/status
 * @section Status normalization and precedence
 * Maps current PayGuard tool result conventions into the five-state evidence vocabulary.
 */
import { EVIDENCE_STATUSES, STATUS_PRECEDENCE } from "./constants.mjs";

const RISK_VERDICTS = new Set(["BLOCK", "SUSPICIOUS", "KNOWN_MALICIOUS", "RISK_DETECTED"]);
const UNKNOWN_VERDICTS = new Set(["REVIEW", "UNVERIFIED", "UNKNOWN", "NO_KNOWN_THREAT", "CAUTION"]);

function walletHasRisk(result) {
  if (Number(result.summary?.highRiskCount || 0) > 0 || Number(result.summary?.suspiciousCount || 0) > 0) return true;
  return Array.isArray(result.tokens) && result.tokens.some(token =>
    token?.isImpersonation === true ||
    RISK_VERDICTS.has(String(token?.verdict || "").toUpperCase()) ||
    ["HIGH", "CRITICAL"].includes(String(token?.riskLevel || "").toUpperCase()) ||
    ["HIGH RISK", "SUSPICIOUS"].includes(String(token?.securityStatus || "").toUpperCase())
  );
}

const CALLDATA_RISK_CODES = new Set([
  "UNLIMITED_ALLOWANCE_UINT256_MAX",
  "UNUSUALLY_LARGE_ALLOWANCE",
  "TARGET_NOT_IN_ALLOWLIST",
  "SPENDER_NOT_IN_ALLOWLIST",
  "ALLOWANCE_EXCEEDS_POLICY_MAX",
  "RECIPIENT_NOT_IN_ALLOWLIST",
  "TRANSFER_EXCEEDS_POLICY_MAX",
  "NATIVE_VALUE_EXCEEDS_POLICY"
]);

function calldataHasRisk(result) {
  if (result.verdict === "BLOCK") return true;
  if (Array.isArray(result.reasons) && result.reasons.some(code => CALLDATA_RISK_CODES.has(String(code)))) return true;
  return Array.isArray(result.checks) && result.checks.some(check =>
    ["FAIL", "FAILED", "fail", "failed"].includes(String(check?.status || ""))
  );
}

export function normalizeToolStatus(toolName, result) {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return { status: "UNVERIFIED", reason: "Tool returned no structured result." };
  }

  const explicit = String(result.status || "").toUpperCase();
  const data = String(result.dataStatus || "").toUpperCase();
  const verdict = String(result.verdict || "").toUpperCase();

  if (["ERROR", "TIMEOUT", "FAILED"].includes(explicit)) {
    return { status: "ERROR", reason: "The tool reported an execution failure." };
  }
  if (RISK_VERDICTS.has(explicit) || RISK_VERDICTS.has(verdict)) {
    return { status: "RISK_DETECTED", reason: "The tool returned an explicit risk verdict." };
  }
  if ((toolName === "payguard_inspect_zeroex_price" || toolName === "payguard_inspect_zeroex_quote") && verdict === "REVIEW") {
    return { status: "RISK_DETECTED", reason: "0x swap inspection flagged elevated tax, target mismatch, or structural risk." };
  }
  if (data === "ERROR") {
    return { status: "ERROR", reason: "The tool reported a provider or data-processing error." };
  }
  if (["UNAVAILABLE", "NOT_CONFIGURED", "DISABLED", "UNSUPPORTED", "MALFORMED_INPUT", "INCOMPLETE"].includes(data)) {
    return { status: "UNVERIFIED", reason: "Tool data is unavailable, disabled, unsupported, or incomplete." };
  }

  if (toolName === "payguard_scan_wallet_tokens") {
    if (walletHasRisk(result)) return { status: "RISK_DETECTED", reason: "One or more wallet holdings contain explicit risk findings." };
    if (Number(result.summary?.unverifiedCount || 0) > 0) return { status: "UNVERIFIED", reason: "One or more wallet holdings could not be verified." };
    const completeIndexer = result.scanCompletionStatus === "COMPLETE" &&
      ["ALCHEMY_INDEXER", "BLOCKSCOUT_INDEXER"].includes(result.discoveryMode);
    if (!completeIndexer) {
      return { status: "UNVERIFIED", reason: "Wallet discovery was partial or did not use a confirmed complete indexer; undiscovered holdings may remain unchecked." };
    }
    if (["SUCCESS", "COMPLETED", "PASS"].includes(explicit)) {
      return { status: "VERIFIED", reason: "The discovered wallet holdings passed implemented checks; this is not a safety guarantee." };
    }
  }

  if (toolName === "payguard_analyze_url" || toolName === "payguard_prepare_threat_report") {
    if (verdict === "CAUTION" || RISK_VERDICTS.has(verdict)) return { status: "RISK_DETECTED", reason: "URL analysis returned an explicit risk signal." };
    if (verdict === "EXPECTED_DOMAIN_MATCH") return { status: "UNVERIFIED", reason: "The hostname matched a separately supplied expected-domain reference. This is contextual evidence only; it does not verify domain ownership, website legitimacy, page content, or safety." };
    if (UNKNOWN_VERDICTS.has(verdict)) return { status: "UNVERIFIED", reason: "The URL result is inconclusive; no known threat is not proof of legitimacy." };
  }

  if (toolName === "payguard_inspect_calldata") {
    if (calldataHasRisk(result)) return { status: "RISK_DETECTED", reason: "Calldata inspection identified an explicit failing check or risk reason." };
    if (verdict === "PASS") return { status: "VERIFIED", reason: "Supported calldata checks passed; unsupported selectors and execution effects are not covered." };
    if (UNKNOWN_VERDICTS.has(verdict)) return { status: "UNVERIFIED", reason: "Calldata inspection could not fully verify the proposed operation." };
  }

  if (toolName === "payguard_check_token_security" || toolName === "payguard_check_address_security") {
    if (verdict === "REVIEW") return { status: "RISK_DETECTED", reason: "The provider returned review-level risk findings; this is not a claim that the asset is malicious." };
    if (verdict === "PASS" && data === "AVAILABLE") {
      return { status: "VERIFIED", reason: "The provider returned data and implemented checks found no flagged issue; this is not a safety guarantee." };
    }
    return { status: "UNVERIFIED", reason: "Provider data or supported coverage was insufficient or not explicitly confirmed." };
  }

  if (toolName === "payguard_check_payment_intent") {
    const hasFailedPolicyCheck = Array.isArray(result.checks) && result.checks.some(check =>
      ["FAIL", "FAILED", "BLOCK"].includes(String(check?.status || "").toUpperCase())
    );
    if (hasFailedPolicyCheck) {
      return { status: "RISK_DETECTED", reason: "One or more offered payment options violate explicit payment policy." };
    }
    if (explicit === "PASS" || verdict === "PASS") {
      return { status: "VERIFIED", reason: "Supplied payment fields matched explicit policy; merchant legitimacy and chain execution were not verified." };
    }
    if (explicit === "REVIEW" || UNKNOWN_VERDICTS.has(verdict)) {
      return { status: "UNVERIFIED", reason: "Payment policy checks were incomplete or inconclusive." };
    }
  }

  if (toolName === "payguard_inspect_zeroex_price" || toolName === "payguard_inspect_zeroex_quote") {
    if (verdict === "REVIEW") return { status: "RISK_DETECTED", reason: "0x swap inspection flagged elevated tax, target mismatch, or structural risk." };
    return { status: "UNVERIFIED", reason: "0x swap telemetry is advisory only and does not verify token or execution safety." };
  }

  if (toolName === "payguard_decode_zeroex_tx") {
    if (verdict === "BLOCK" || verdict === "REVIEW") {
      return { status: "RISK_DETECTED", reason: "0x AllowanceHolder decoder flagged a non-canonical target or ERC-20 calldata risk." };
    }
    return { status: "UNVERIFIED", reason: "0x calldata decoding is structural only and does not verify inner Settler actions or execution safety." };
  }

  if (explicit === "ERROR" || explicit === "TIMEOUT" || explicit === "FAILED") {
    return { status: "ERROR", reason: "The tool reported an execution failure." };
  }
  return { status: EVIDENCE_STATUSES.includes(explicit) && explicit !== "VERIFIED"
    ? explicit
    : "UNVERIFIED", reason: "Tool-specific verification requirements were not satisfied." };
}

export function resolveStatus(statuses) {
  if (!Array.isArray(statuses) || statuses.length === 0) return "NOT_CHECKED";
  return statuses.reduce((highest, current) => {
    const normalized = EVIDENCE_STATUSES.includes(current) ? current : "UNVERIFIED";
    return STATUS_PRECEDENCE[normalized] > STATUS_PRECEDENCE[highest] ? normalized : highest;
  }, "VERIFIED");
}
