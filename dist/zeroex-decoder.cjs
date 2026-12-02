/**
 * PayGuard 0x Swap API v2 Transaction Decoder (Read-Only)
 *
 * Pure, deterministic ABI decoder for verified 0x AllowanceHolder transactions
 * on Base Mainnet (Chain ID 8453).
 *
 * Security & Architecture Boundaries:
 * - Zero network requests, zero private keys, zero signing or execution.
 * - Does NOT replace or weaken PayGuard's existing ERC-20 calldata inspector.
 * - Never guesses unknown selectors or inner Settler ABI structures.
 * - Unknown, unsupported, or malformed transaction data always produces UNVERIFIED.
 * - Valid structural decoding never establishes transaction or token safety (never returns PASS).
 */

const { inspectCalldata, SELECTORS: ERC20_SELECTORS } = require('./calldata-inspector.cjs');
const { extractERC8021Suffix } = require('./core/erc8021-decoder.mjs');

const SUPPORTED_CHAIN_ID = "8453";
const ZEROEX_ALLOWANCE_HOLDER_BASE = "0x0000000000001ff3684f28c67538d4d072c22734";

// Verified 4-byte selectors from 0xProject/0x-settler AllowanceHolder.sol
const ZEROEX_SELECTORS = Object.freeze({
  // exec(address operator, address token, uint256 amount, address payable target, bytes data)
  ALLOWANCE_HOLDER_EXEC: "0x2213bc0b"
});

const ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;
const HEX_DATA_REGEX = /^0x([0-9a-fA-F]{2})*$/;
const ERC20_SELECTOR_SET = new Set(Object.values(ERC20_SELECTORS));

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeAddress(value) {
  if (typeof value !== "string" || !ADDRESS_REGEX.test(value)) return null;
  return value.toLowerCase();
}

function sliceStrictAddress(wordHex) {
  if (typeof wordHex !== "string" || wordHex.length !== 64) return null;
  const padding = wordHex.slice(0, 24);
  if (!/^0+$/.test(padding)) return null;
  return ("0x" + wordHex.slice(24)).toLowerCase();
}

function parseUint256Word(wordHex) {
  if (typeof wordHex !== "string" || wordHex.length !== 64 || !/^[0-9a-fA-F]{64}$/.test(wordHex)) {
    return null;
  }
  try {
    return BigInt("0x" + wordHex);
  } catch {
    return null;
  }
}

function parseNonNegativeValue(value) {
  if (value === undefined || value === null || value === "") return { valid: true, value: "0" };
  if (typeof value === "bigint") {
    return value >= 0n ? { valid: true, value: value.toString() } : { valid: false, value: null };
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) return { valid: false, value: null };
    return { valid: true, value: String(value) };
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return { valid: true, value: "0" };
    try {
      const parsed = BigInt(trimmed);
      return parsed >= 0n ? { valid: true, value: parsed.toString() } : { valid: false, value: null };
    } catch {
      return { valid: false, value: null };
    }
  }
  return { valid: false, value: null };
}

/**
 * Decodes AllowanceHolder.exec(address operator, address token, uint256 amount, address payable target, bytes data)
 * Selector: 0x2213bc0b
 */
function decodeAllowanceHolderExec(paramsHex) {
  // 5 static head words * 64 hex chars = 320 hex chars minimum, plus at least 1 length word (64 chars) = 384
  if (paramsHex.length < 384 || paramsHex.length % 2 !== 0) {
    return { ok: false, code: "MALFORMED_EXEC_CALLDATA", message: "AllowanceHolder.exec calldata is shorter than minimum ABI head+length." };
  }

  const operator = sliceStrictAddress(paramsHex.slice(0, 64));
  const token = sliceStrictAddress(paramsHex.slice(64, 128));
  const amount = parseUint256Word(paramsHex.slice(128, 192));
  const target = sliceStrictAddress(paramsHex.slice(192, 256));
  const dataOffsetBytes = parseUint256Word(paramsHex.slice(256, 320));

  if (!operator || !token || amount === null || !target || dataOffsetBytes === null) {
    return { ok: false, code: "MALFORMED_EXEC_PARAMETERS", message: "AllowanceHolder.exec contains non-canonical address padding or invalid uint256 fields." };
  }

  // Dynamic bytes offset must be >= 160 (5 * 32 bytes), 32-byte aligned, and fit within paramsHex
  const totalParamBytes = BigInt(paramsHex.length / 2);
  if (dataOffsetBytes < 160n || dataOffsetBytes % 32n !== 0n || dataOffsetBytes + 32n > totalParamBytes) {
    return { ok: false, code: "INVALID_DYNAMIC_OFFSET", message: "AllowanceHolder.exec dynamic bytes offset is misaligned or out of bounds." };
  }

  const lengthStartHex = Number(dataOffsetBytes) * 2;
  const dataLengthBytes = parseUint256Word(paramsHex.slice(lengthStartHex, lengthStartHex + 64));
  if (dataLengthBytes === null) {
    return { ok: false, code: "INVALID_DYNAMIC_LENGTH", message: "AllowanceHolder.exec dynamic bytes length word is invalid." };
  }

  const dataEndByte = dataOffsetBytes + 32n + dataLengthBytes;
  if (dataEndByte > totalParamBytes) {
    return { ok: false, code: "TRUNCATED_DYNAMIC_BYTES", message: "AllowanceHolder.exec inner bytes payload is truncated or exceeds calldata length." };
  }

  const innerStartHex = lengthStartHex + 64;
  const innerEndHex = innerStartHex + Number(dataLengthBytes) * 2;
  const paddedInnerEndHex = innerStartHex + Math.ceil(Number(dataLengthBytes) / 32) * 64;
  const hasTrailingBytes = paramsHex.length > paddedInnerEndHex;
  const innerData = "0x" + paramsHex.slice(innerStartHex, innerEndHex).toLowerCase();
  const innerSelector = innerData.length >= 10 ? innerData.slice(0, 10) : null;

  return {
    ok: true,
    hasTrailingBytes,
    trailingBytesLength: hasTrailingBytes ? (paramsHex.length - paddedInnerEndHex) / 2 : 0,
    decoded: {
      functionName: "exec",
      signature: "exec(address,address,uint256,address,bytes)",
      operator,
      token,
      amount: amount.toString(),
      target,
      innerDataLengthBytes: Number(dataLengthBytes),
      innerSelector,
      innerDataDecoded: false
    }
  };
}

/**
 * Decodes and validates a proposed 0x Swap API v2 transaction object.
 * Never signs, submits, or executes transactions.
 *
 * @param {object} tx
 * @param {string} tx.to
 * @param {string} tx.data
 * @param {string|number|bigint} [tx.value="0"]
 * @param {object} [options={}]
 * @param {string} [options.expectedAllowanceHolder]
 * @param {object} [options.policy]
 * @returns {object}
 */
function decodeZeroExTransaction(tx, options = {}) {
  const findings = [];
  const reasonCodes = [];
  const addFinding = (code, severity, message) => {
    findings.push({ code, severity, message });
    if (!reasonCodes.includes(code)) reasonCodes.push(code);
  };

  if (!isRecord(tx)) {
    addFinding("MALFORMED_TRANSACTION_OBJECT", "medium", "Transaction payload must be a non-null object.");
    return {
      verdict: "UNVERIFIED",
      riskLevel: "UNKNOWN",
      dataStatus: "MALFORMED_INPUT",
      supported: false,
      operation: "MALFORMED_INPUT",
      target: null,
      isCanonicalAllowanceHolder: false,
      selector: null,
      valueWei: null,
      decoded: null,
      erc20Inspection: null,
      findings,
      reasonCodes,
      safetyProof: false,
      readOnly: true
    };
  }

  const target = normalizeAddress(tx.to);
  if (!target) {
    addFinding("INVALID_TRANSACTION_TARGET", "medium", "Transaction 'to' address is missing or not a valid 20-byte EVM address.");
    return {
      verdict: "UNVERIFIED",
      riskLevel: "UNKNOWN",
      dataStatus: "MALFORMED_INPUT",
      supported: false,
      operation: "INVALID_TARGET",
      target: null,
      isCanonicalAllowanceHolder: false,
      selector: null,
      valueWei: null,
      decoded: null,
      erc20Inspection: null,
      findings,
      reasonCodes,
      safetyProof: false,
      readOnly: true
    };
  }

  const parsedValue = parseNonNegativeValue(tx.value);
  if (!parsedValue.valid) {
    addFinding("INVALID_TRANSACTION_VALUE", "medium", "Transaction 'value' must be a non-negative integer or hex wei string.");
    return {
      verdict: "UNVERIFIED",
      riskLevel: "UNKNOWN",
      dataStatus: "MALFORMED_INPUT",
      supported: false,
      operation: "INVALID_VALUE",
      target,
      isCanonicalAllowanceHolder: false,
      selector: null,
      valueWei: null,
      decoded: null,
      erc20Inspection: null,
      findings,
      reasonCodes,
      safetyProof: false,
      readOnly: true
    };
  }

  if (typeof tx.data !== "string" || !HEX_DATA_REGEX.test(tx.data)) {
    addFinding("MALFORMED_CALLDATA_HEX", "medium", "Transaction 'data' must be an even-length 0x-prefixed hex string.");
    return {
      verdict: "UNVERIFIED",
      riskLevel: "UNKNOWN",
      dataStatus: "MALFORMED_INPUT",
      supported: false,
      operation: "MALFORMED_CALLDATA",
      target,
      isCanonicalAllowanceHolder: false,
      selector: null,
      valueWei: parsedValue.value,
      decoded: null,
      erc20Inspection: null,
      findings,
      reasonCodes,
      safetyProof: false,
      readOnly: true
    };
  }

  const expectedAllowanceHolder = normalizeAddress(options.expectedAllowanceHolder) || ZEROEX_ALLOWANCE_HOLDER_BASE;
  const isCanonicalAllowanceHolder = target === expectedAllowanceHolder;

  if (tx.data.length < 10) {
    addFinding("MISSING_FUNCTION_SELECTOR", "medium", "Transaction calldata does not contain a 4-byte function selector.");
    return {
      verdict: "UNVERIFIED",
      riskLevel: "UNKNOWN",
      dataStatus: "INCOMPLETE",
      supported: false,
      operation: "MISSING_SELECTOR",
      target,
      isCanonicalAllowanceHolder,
      selector: null,
      valueWei: parsedValue.value,
      decoded: null,
      erc20Inspection: null,
      findings,
      reasonCodes,
      safetyProof: false,
      readOnly: true
    };
  }

  const selector = tx.data.slice(0, 10).toLowerCase();
  const paramsHex = tx.data.slice(10);

  // Preserve and delegate to PayGuard's existing ERC-20 calldata inspector when an ERC-20 selector is passed
  if (ERC20_SELECTOR_SET.has(selector)) {
    const erc20Inspection = inspectCalldata(tx, options.policy || {});
    addFinding("ERC20_SELECTOR_DELEGATED", "info", `Standard ERC-20 selector ${selector} delegated to PayGuard ERC-20 calldata inspector.`);
    const erc20Verdict = erc20Inspection.verdict === "BLOCK"
      ? "BLOCK"
      : (erc20Inspection.verdict === "REVIEW" ? "REVIEW" : "UNVERIFIED");
    return {
      verdict: erc20Verdict,
      riskLevel: (erc20Verdict === "BLOCK" || erc20Verdict === "REVIEW") ? erc20Inspection.riskLevel : "UNKNOWN",
      dataStatus: "AVAILABLE",
      supported: true,
      operation: erc20Inspection.operation,
      target,
      isCanonicalAllowanceHolder,
      selector,
      valueWei: parsedValue.value,
      decoded: erc20Inspection.details || null,
      erc20Inspection,
      findings,
      reasonCodes,
      safetyProof: false,
      readOnly: true
    };
  }

  if (selector === ZEROEX_SELECTORS.ALLOWANCE_HOLDER_EXEC) {
    const execResult = decodeAllowanceHolderExec(paramsHex);
    if (!execResult.ok) {
      addFinding(execResult.code, "medium", execResult.message);
      return {
        verdict: "UNVERIFIED",
        riskLevel: "UNKNOWN",
        dataStatus: "MALFORMED_INPUT",
        supported: false,
        operation: "MALFORMED_ZEROEX_EXEC",
        target,
        isCanonicalAllowanceHolder,
        selector,
        valueWei: parsedValue.value,
        decoded: null,
        erc20Inspection: null,
        findings,
        reasonCodes,
        safetyProof: false,
        readOnly: true
      };
    }

    if (!isCanonicalAllowanceHolder) {
      addFinding(
        "NON_CANONICAL_ALLOWANCE_HOLDER",
        "high",
        `Transaction target ${target} does not match canonical Base AllowanceHolder ${expectedAllowanceHolder}.`
      );
    }

    if (execResult.hasTrailingBytes) {
      const erc8021 = extractERC8021Suffix(tx.data);
      const suffixBytes = erc8021?.attribution?.rawSuffix
        ? (erc8021.attribution.rawSuffix.length - 2) / 2
        : 0;
      const isPureErc8021Suffix = Boolean(
        erc8021?.attribution?.formatValid && suffixBytes === execResult.trailingBytesLength
      );
      if (!isPureErc8021Suffix) {
        addFinding(
          "TRAILING_CALLDATA_BYTES",
          "medium",
          `AllowanceHolder.exec contains ${execResult.trailingBytesLength} unexpected trailing calldata bytes after ABI-encoded payload.`
        );
      }
    }

    addFinding(
      "ALLOWANCE_HOLDER_EXEC_DECODED",
      "info",
      "Decoded AllowanceHolder.exec parameters. Inner Settler execution bytes and token contract safety are not verified by ABI decoding alone."
    );

    return {
      verdict: isCanonicalAllowanceHolder ? "UNVERIFIED" : "REVIEW",
      riskLevel: isCanonicalAllowanceHolder ? "UNKNOWN" : "HIGH",
      dataStatus: "AVAILABLE",
      supported: true,
      operation: "ZEROEX_ALLOWANCE_HOLDER_EXEC",
      target,
      isCanonicalAllowanceHolder,
      selector,
      valueWei: parsedValue.value,
      decoded: execResult.decoded,
      erc20Inspection: null,
      findings,
      reasonCodes,
      safetyProof: false,
      readOnly: true
    };
  }

  // Unknown or unsupported selector: never guess
  addFinding(
    "UNKNOWN_ZEROEX_SELECTOR",
    "medium",
    `Selector ${selector} is not a verified 0x AllowanceHolder selector; refusing to guess ABI structure.`
  );

  return {
    verdict: "UNVERIFIED",
    riskLevel: "UNKNOWN",
    dataStatus: "UNSUPPORTED",
    supported: false,
    operation: "UNKNOWN_ZEROEX_SELECTOR",
    target,
    isCanonicalAllowanceHolder,
    selector,
    valueWei: parsedValue.value,
    decoded: null,
    erc20Inspection: null,
    findings,
    reasonCodes,
    safetyProof: false,
    readOnly: true
  };
}




module.exports = { SUPPORTED_CHAIN_ID, ZEROEX_ALLOWANCE_HOLDER_BASE, ZEROEX_SELECTORS, decodeZeroExTransaction, default: decodeZeroExTransaction };
