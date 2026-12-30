/**
 * PayGuard 0x Swap API v2 Integration Module (Read-Only Security Inspection)
 *
 * Integrates official 0x Swap API v2 AllowanceHolder endpoints for Base Mainnet (8453):
 * - GET /swap/allowance-holder/price
 * - GET /swap/allowance-holder/quote
 *
 * Security & Architecture Boundaries:
 * - Strictly read-only security intelligence; NEVER signs, approves, submits, or executes swaps.
 * - Live requests are disabled by default via PAYGUARD_ZEROX_ENABLED / PRICE_ENABLED / QUOTE_ENABLED.
 * - Requires 0x-api-key and 0x-version: v2 headers; never exposes or logs API keys.
 * - Keeps allowanceTarget and issues.allowance.spender strictly separate.
 * - Incomplete simulation, missing fields, or provider responses alone NEVER return PASS.
 */

import { decodeZeroExTransaction, ZEROEX_ALLOWANCE_HOLDER_BASE } from "./zeroex-decoder.mjs";
import { decodeZeroExSettlerExecute, proveZeroSlippageUniswapV3DirectPayout } from "./zeroex-settler-abi.mjs";
import { evaluateStockShieldSecurityGate } from "./stockshield-security-gate.mjs";
import { verifyZeroExSettlerTarget, ZEROEX_SETTLER_REGISTRY_BASE, ZEROEX_SETTLER_OWNER_OF_SELECTOR, ZEROEX_SETTLER_PREV_SELECTOR } from "./zeroex-settler-registry.mjs";
import { evaluateMarketClosedBuyPrice, evaluateOpenMarketBuyPrice, isHeldMarketClosedNav } from "./stockshield-market-closed-buy.mjs";
import { appendLiquidityTierChecks, quoteSlippageBps, readLiquidityPolicy } from "./stockshield-liquidity-policy.mjs";

export const ZEROEX_API_BASE_URL = "https://api.0x.org";
export const ZEROEX_API_VERSION = "v2";
export const SUPPORTED_CHAIN_ID = "8453";
export const DEFAULT_TIMEOUT_MS = 4000;
export const MAX_RESPONSE_BYTES = 256 * 1024;
export const DEFAULT_MAX_RETRIES = 1;

const ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;
const INTEGER_STRING_REGEX = /^[1-9][0-9]{0,77}$/;
const ZERO_OR_POS_INT_REGEX = /^(0|[1-9][0-9]{0,77})$/;

const ALLOWED_SWAP_INPUT_KEYS = Object.freeze([
  "chainId",
  "sellToken",
  "buyToken",
  "sellAmount",
  "taker",
  "slippageBps"
]);

/**
 * Strips all non-whitelisted fields from untrusted swap request payloads so callers
 * can never inject feature flags, baseUrl overrides, apiKey, or fetchImpl.
 */
export function sanitizeZeroExSwapInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const sanitized = {};
  for (const key of ALLOWED_SWAP_INPUT_KEYS) {
    if (Object.hasOwn(input, key)) {
      sanitized[key] = input[key];
    }
  }
  return sanitized;
}

function readEnvFlag(name, defaultValue = false) {
  if (typeof process === "undefined" || !process.env) return defaultValue;
  const raw = process.env[name];
  if (typeof raw !== "string") return defaultValue;
  return raw.trim().toLowerCase() === "true";
}

export function getZeroExConfigStatus(options = {}) {
  const envEnabled = options.enabled !== undefined ? Boolean(options.enabled) : readEnvFlag("PAYGUARD_ZEROX_ENABLED", false);
  const priceEnabled = options.priceEnabled !== undefined ? Boolean(options.priceEnabled) : readEnvFlag("PAYGUARD_ZEROX_PRICE_ENABLED", false);
  const quoteEnabled = options.quoteEnabled !== undefined ? Boolean(options.quoteEnabled) : readEnvFlag("PAYGUARD_ZEROX_QUOTE_ENABLED", false);
  const rawKey = options.apiKey !== undefined
    ? options.apiKey
    : (typeof process !== "undefined" && process.env ? process.env.ZEROEX_API_KEY : "");
  const hasApiKey = typeof rawKey === "string" && rawKey.trim().length > 0;
  const baseUrl = resolveBaseUrl(options.baseUrl);

  return {
    enabled: envEnabled,
    priceEnabled: envEnabled && priceEnabled,
    quoteEnabled: envEnabled && quoteEnabled,
    hasApiKey,
    baseUrlValid: Boolean(baseUrl),
    apiVersion: ZEROEX_API_VERSION,
    supportedChainId: SUPPORTED_CHAIN_ID
  };
}

function resolveBaseUrl(overrideUrl, allowLocalhostForTests = false) {
  const raw = overrideUrl || (typeof process !== "undefined" && process.env ? process.env.ZEROEX_BASE_URL : "") || ZEROEX_API_BASE_URL;
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    const isOfficialZeroEx = parsed.protocol === "https:" && parsed.hostname === "api.0x.org";
    const isLocalHttp = allowLocalhostForTests === true &&
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
    if (!isOfficialZeroEx && !isLocalHttp) return null;
    return parsed.origin + parsed.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function normalizeChainId(chainId) {
  if (typeof chainId === "number") return Number.isSafeInteger(chainId) ? String(chainId) : "";
  if (typeof chainId === "string") {
    const trimmed = chainId.trim();
    if (trimmed.startsWith("eip155:")) return trimmed.slice(7);
    return trimmed;
  }
  return "";
}

function normalizeAddress(value) {
  if (typeof value !== "string" || !ADDRESS_REGEX.test(value.trim())) return null;
  return value.trim().toLowerCase();
}

export function isVerifiedZeroExSettlerRegistryEvidence(evidence, expectedTarget) {
  const target = normalizeAddress(expectedTarget);
  const matchedBy = evidence?.matchedBy;
  const matchedCheck = matchedBy === "ownerOf" || matchedBy === "prev"
    ? evidence?.registryChecks?.[matchedBy]
    : null;
  const expectedSelector = matchedBy === "ownerOf"
    ? ZEROEX_SETTLER_OWNER_OF_SELECTOR
    : matchedBy === "prev" ? ZEROEX_SETTLER_PREV_SELECTOR : null;
  const ownerOf = evidence?.registryChecks?.ownerOf;
  const prev = evidence?.registryChecks?.prev;
  const validBlock = typeof evidence?.blockNumber === "string" && /^0x[0-9a-f]+$/i.test(evidence.blockNumber);
  const validBaseChain = String(evidence?.chainId || "").toLowerCase() === "0x2105";
  const validOwnerOfMatch = matchedBy === "ownerOf" &&
    ownerOf?.queried === true &&
    String(ownerOf?.selector || "").toLowerCase() === ZEROEX_SETTLER_OWNER_OF_SELECTOR &&
    ownerOf?.matchesTarget === true &&
    normalizeAddress(ownerOf?.result) === target &&
    prev?.queried === false;
  const validPreviousMatch = matchedBy === "prev" &&
    ownerOf?.queried === true &&
    String(ownerOf?.selector || "").toLowerCase() === ZEROEX_SETTLER_OWNER_OF_SELECTOR &&
    normalizeAddress(ownerOf?.result) !== null &&
    normalizeAddress(ownerOf?.result) !== target &&
    ownerOf?.matchesTarget === false &&
    prev?.queried === true &&
    String(prev?.selector || "").toLowerCase() === ZEROEX_SETTLER_PREV_SELECTOR &&
    prev?.matchesTarget === true &&
    normalizeAddress(prev?.result) === target;
  return Boolean(
    target &&
    evidence?.status === "VERIFIED" &&
    evidence?.verified === true &&
    validBaseChain &&
    validBlock &&
    normalizeAddress(evidence?.target) === target &&
    normalizeAddress(evidence?.registryAddress) === ZEROEX_SETTLER_REGISTRY_BASE &&
    Number(evidence?.featureId) === 2 &&
    normalizeAddress(evidence?.registeredSettlerAddress) === target &&
    expectedSelector &&
    String(matchedCheck?.selector || "").toLowerCase() === expectedSelector &&
    matchedCheck?.queried === true &&
    matchedCheck?.matchesTarget === true &&
    normalizeAddress(matchedCheck?.result) === target &&
    (validOwnerOfMatch || validPreviousMatch)
  );
}

function isPositiveIntegerString(value) {
  if (typeof value === "bigint") return value > 0n;
  if (typeof value === "number") return Number.isSafeInteger(value) && value > 0;
  if (typeof value === "string") return INTEGER_STRING_REGEX.test(value.trim());
  return false;
}

function sanitizeErrorMessage(err) {
  const raw = err?.message ? String(err.message) : String(err || "Unknown error");
  // Never leak any API key or Authorization/0x-api-key header fragments
  return raw
    .replace(/0x-api-key\s*[:=]\s*[^\s,;]+/gi, "0x-api-key=[REDACTED]")
    .replace(/bearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
    .replace(/(api[-_ ]?key|authorization|access[_ -]?token)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]")
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, 240);
}

async function readProviderErrorDetails(response) {
  const details = { providerHttpStatus: Number.isInteger(response?.status) ? response.status : null };
  let rawText = "";
  try {
    rawText = await response.text();
  } catch {
    return details;
  }
  if (typeof rawText !== "string" || rawText.length > 32 * 1024) return details;
  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch {
    return details;
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return details;
  const nested = payload.error && typeof payload.error === "object" && !Array.isArray(payload.error)
    ? payload.error : {};
  const rawCode = payload.code ?? payload.errorCode ?? payload.reasonCode ?? nested.code;
  if (typeof rawCode === "string" || (typeof rawCode === "number" && Number.isSafeInteger(rawCode))) {
    const code = String(rawCode);
    if (/^[A-Za-z0-9_.:-]{1,100}$/.test(code)) details.providerErrorCode = code;
  }
  const rawMessage = [
    payload.reason,
    payload.message,
    payload.error_description,
    typeof payload.error === "string" ? payload.error : null,
    nested.message,
    nested.reason
  ].find(value => typeof value === "string" && value.trim());
  if (rawMessage) details.providerMessage = sanitizeErrorMessage(rawMessage);
  return details;
}

function baseFailClosedResult({ endpoint, chainId, reasonCode, severity = "medium", message, dataStatus, providerHttpStatus, providerErrorCode, providerMessage }) {
  return {
    verdict: "UNVERIFIED",
    riskLevel: "UNKNOWN",
    provider: "0x-v2",
    endpoint,
    chainId: chainId || null,
    dataStatus,
    ...(Number.isInteger(providerHttpStatus) ? { providerHttpStatus } : {}),
    ...(providerErrorCode ? { providerErrorCode } : {}),
    ...(providerMessage ? { providerMessage } : {}),
    findings: [{ code: reasonCode, severity, message }],
    reasonCodes: [reasonCode],
    normalized: null,
    decodedTransaction: null,
    rawResponse: null,
    safetyProof: false,
    readOnly: true,
    executionBlocked: true,
    timestamp: Date.now()
  };
}

function validateSwapParams(params, endpoint) {
  const normChain = normalizeChainId(params.chainId ?? SUPPORTED_CHAIN_ID);
  if (normChain !== SUPPORTED_CHAIN_ID) {
    return {
      ok: false,
      errorResult: baseFailClosedResult({
        endpoint,
        chainId: normChain,
        reasonCode: "UNSUPPORTED_CHAIN",
        severity: "high",
        message: `Chain ID '${normChain || "empty"}' is not supported. 0x integration supports Base Mainnet (8453) only.`,
        dataStatus: "UNSUPPORTED"
      })
    };
  }

  const sellToken = normalizeAddress(params.sellToken);
  const buyToken = normalizeAddress(params.buyToken);
  if (!sellToken || !buyToken) {
    return {
      ok: false,
      errorResult: baseFailClosedResult({
        endpoint,
        chainId: normChain,
        reasonCode: "INVALID_TOKEN_ADDRESS",
        severity: "high",
        message: "sellToken and buyToken must be valid 20-byte EVM addresses.",
        dataStatus: "MALFORMED_INPUT"
      })
    };
  }

  if (sellToken === buyToken) {
    return {
      ok: false,
      errorResult: baseFailClosedResult({
        endpoint,
        chainId: normChain,
        reasonCode: "IDENTICAL_SWAP_TOKENS",
        severity: "medium",
        message: "sellToken and buyToken must be distinct token addresses.",
        dataStatus: "MALFORMED_INPUT"
      })
    };
  }

  if (!isPositiveIntegerString(params.sellAmount)) {
    return {
      ok: false,
      errorResult: baseFailClosedResult({
        endpoint,
        chainId: normChain,
        reasonCode: "INVALID_SELL_AMOUNT",
        severity: "high",
        message: "sellAmount must be a positive integer atomic amount string.",
        dataStatus: "MALFORMED_INPUT"
      })
    };
  }

  const takerProvided = params.taker !== undefined && params.taker !== null && String(params.taker).trim() !== "";
  const quoteRequiresTaker = endpoint === "/swap/allowance-holder/quote";
  if (quoteRequiresTaker && !takerProvided) {
    return {
      ok: false,
      errorResult: baseFailClosedResult({
        endpoint,
        chainId: normChain,
        reasonCode: "TAKER_REQUIRED",
        severity: "medium",
        message: "taker is required for 0x firm quote requests. Supply the connected wallet address; quote inspection does not require a signature.",
        dataStatus: "MALFORMED_INPUT"
      })
    };
  }

  let taker = null;
  if (takerProvided) {
    taker = normalizeAddress(params.taker);
    if (!taker) {
      return {
        ok: false,
        errorResult: baseFailClosedResult({
          endpoint,
          chainId: normChain,
          reasonCode: "INVALID_TAKER_ADDRESS",
          severity: "high",
          message: "taker must be a valid 20-byte EVM address.",
          dataStatus: "MALFORMED_INPUT"
        })
      };
    }
  }

  let slippageBps = null;
  if (params.slippageBps !== undefined && params.slippageBps !== null && params.slippageBps !== "") {
    const num = Number(params.slippageBps);
    if (!Number.isSafeInteger(num) || num < 0 || num > 10000) {
      return {
        ok: false,
        errorResult: baseFailClosedResult({
          endpoint,
          chainId: normChain,
          reasonCode: "INVALID_SLIPPAGE_BPS",
          severity: "medium",
          message: "slippageBps must be an integer between 0 and 10000.",
          dataStatus: "MALFORMED_INPUT"
        })
      };
    }
    slippageBps = String(num);
  }

  return {
    ok: true,
    normalized: {
      chainId: normChain,
      sellToken,
      buyToken,
      sellAmount: String(params.sellAmount).trim(),
      taker,
      slippageBps
    }
  };
}

/**
 * Low-level 0x Swap API v2 HTTP client with strict headers, timeout, payload caps, and safe retry rules.
 * Control options (enabled, endpointEnabled, baseUrl, apiKey, fetchImpl) are read ONLY from trustedOptions.
 */
async function requestZeroExEndpoint(endpointPath, input = {}, trustedOptions = {}) {
  const safeInput = sanitizeZeroExSwapInput(input);
  const safeTrusted = trustedOptions && typeof trustedOptions === "object" && !Array.isArray(trustedOptions)
    ? trustedOptions
    : {};
  const endpoint = endpointPath;
  const featureFlagName = endpointPath.includes("quote")
    ? "PAYGUARD_ZEROX_QUOTE_ENABLED"
    : "PAYGUARD_ZEROX_PRICE_ENABLED";

  const globalEnabled = safeTrusted.enabled !== undefined ? Boolean(safeTrusted.enabled) : readEnvFlag("PAYGUARD_ZEROX_ENABLED", false);
  const endpointEnabled = safeTrusted.endpointEnabled !== undefined ? Boolean(safeTrusted.endpointEnabled) : readEnvFlag(featureFlagName, false);

  if (!globalEnabled || !endpointEnabled) {
    return {
      ok: false,
      errorResult: baseFailClosedResult({
        endpoint,
        chainId: normalizeChainId(safeInput.chainId ?? SUPPORTED_CHAIN_ID),
        reasonCode: "ZEROEX_INTEGRATION_DISABLED",
        severity: "info",
        message: "Live 0x API v2 requests are disabled by default (PAYGUARD_ZEROX_ENABLED / endpoint flag is false).",
        dataStatus: "DISABLED"
      })
    };
  }

  const validated = validateSwapParams(safeInput, endpoint);
  if (!validated.ok) return validated;

  const resolvedApiKey = safeTrusted.apiKey !== undefined
    ? safeTrusted.apiKey
    : (typeof process !== "undefined" && process.env ? process.env.ZEROEX_API_KEY : "");
  if (typeof resolvedApiKey !== "string" || !resolvedApiKey.trim()) {
    return {
      ok: false,
      errorResult: baseFailClosedResult({
        endpoint,
        chainId: validated.normalized.chainId,
        reasonCode: "ZEROEX_API_KEY_MISSING",
        severity: "high",
        message: "ZEROEX_API_KEY is not configured. Generate a key at https://dashboard.0x.org/apps.",
        dataStatus: "NOT_CONFIGURED"
      })
    };
  }

  const baseUrl = resolveBaseUrl(safeTrusted.baseUrl, safeTrusted.allowLocalhostForTests === true);
  if (!baseUrl) {
    return {
      ok: false,
      errorResult: baseFailClosedResult({
        endpoint,
        chainId: validated.normalized.chainId,
        reasonCode: "INVALID_ZEROEX_BASE_URL",
        severity: "high",
        message: "Configured 0x API base URL is not permitted; only official https://api.0x.org is allowed.",
        dataStatus: "ERROR"
      })
    };
  }

  const activeFetch = safeTrusted.fetchImpl || (typeof fetch === "function" ? fetch : null);
  if (!activeFetch) {
    return {
      ok: false,
      errorResult: baseFailClosedResult({
        endpoint,
        chainId: validated.normalized.chainId,
        reasonCode: "FETCH_UNAVAILABLE",
        severity: "high",
        message: "No fetch implementation available in current environment.",
        dataStatus: "ERROR"
      })
    };
  }

  const query = new URLSearchParams({
    chainId: validated.normalized.chainId,
    sellToken: validated.normalized.sellToken,
    buyToken: validated.normalized.buyToken,
    sellAmount: validated.normalized.sellAmount
  });
  if (validated.normalized.taker) query.set("taker", validated.normalized.taker);
  if (validated.normalized.slippageBps) query.set("slippageBps", validated.normalized.slippageBps);

  const targetUrl = `${baseUrl}${endpointPath}?${query.toString()}`;
  const timeoutMs = Number.isSafeInteger(safeTrusted.timeoutMs) && safeTrusted.timeoutMs > 0 ? safeTrusted.timeoutMs : DEFAULT_TIMEOUT_MS;
  const maxRetries = Number.isSafeInteger(safeTrusted.maxRetries) && safeTrusted.maxRetries >= 0 && safeTrusted.maxRetries <= 2
    ? safeTrusted.maxRetries
    : DEFAULT_MAX_RETRIES;

  const headers = {
    Accept: "application/json",
    "0x-api-key": resolvedApiKey.trim(),
    "0x-version": ZEROEX_API_VERSION
  };

  let lastErrorResult = null;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    let response;
    try {
      response = await activeFetch(targetUrl, {
        method: "GET",
        headers,
        signal: controller ? controller.signal : undefined
      });
    } catch (err) {
      if (timeoutId) clearTimeout(timeoutId);
      const isTimeout = err?.name === "AbortError" || (err?.message && String(err.message).toLowerCase().includes("abort"));
      lastErrorResult = baseFailClosedResult({
        endpoint,
        chainId: validated.normalized.chainId,
        reasonCode: isTimeout ? "REQUEST_TIMEOUT" : "NETWORK_ERROR",
        severity: "high",
        message: isTimeout
          ? `0x API request exceeded timeout of ${timeoutMs}ms.`
          : `Network error contacting 0x API: ${sanitizeErrorMessage(err)}`,
        dataStatus: "UNAVAILABLE"
      });
      // Do not immediately retry timed-out requests
      if (isTimeout || attempt >= maxRetries) {
        return { ok: false, errorResult: lastErrorResult };
      }
      await sleep(100 * (attempt + 1));
      continue;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }

    if (response.status === 429) {
      return {
        ok: false,
        errorResult: baseFailClosedResult({
          endpoint,
          chainId: validated.normalized.chainId,
          reasonCode: "RATE_LIMITED",
          severity: "high",
          message: "0x API rate limit exceeded (HTTP 429). Do not poll repetitively.",
          dataStatus: "RATE_LIMITED"
        })
      };
    }

    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        errorResult: baseFailClosedResult({
          endpoint,
          chainId: validated.normalized.chainId,
          reasonCode: "AUTH_FAILED",
          severity: "high",
          message: `0x API authentication failed (HTTP ${response.status}). Check ZEROEX_API_KEY configuration.`,
          dataStatus: "ERROR"
        })
      };
    }

    if (response.status === 400 || response.status === 404 || response.status === 422) {
      const providerDetails = await readProviderErrorDetails(response);
      const providerRestricted = response.status === 422 &&
        /not authorized for trade due to legal restrictions|token is restricted/i.test(providerDetails.providerMessage || "");
      const providerContext = [
        providerDetails.providerErrorCode ? `provider code ${providerDetails.providerErrorCode}` : null,
        providerDetails.providerMessage || null
      ].filter(Boolean).join(": ");
      return {
        ok: false,
        errorResult: baseFailClosedResult({
          endpoint,
          chainId: validated.normalized.chainId,
          reasonCode: providerRestricted ? "TOKEN_NOT_AUTHORIZED_BY_PROVIDER" : "PROVIDER_REJECTED_REQUEST",
          severity: providerRestricted ? "info" : "medium",
          message: providerRestricted
            ? "0x provider rejected this token pair under its trading-eligibility restrictions. PayGuard will not bypass provider restrictions."
            : `0x API rejected the request (HTTP ${response.status})${providerContext ? `: ${providerContext}` : "."}`,
          dataStatus: "UNAVAILABLE",
          ...providerDetails
        })
      };
    }

    if (!response.ok) {
      const retryable = response.status === 502 || response.status === 503 || response.status === 504;
      lastErrorResult = baseFailClosedResult({
        endpoint,
        chainId: validated.normalized.chainId,
        reasonCode: "UPSTREAM_ERROR",
        severity: "high",
        message: `0x API returned HTTP ${response.status}.`,
        dataStatus: "UNAVAILABLE"
      });
      if (retryable && attempt < maxRetries) {
        await sleep(100 * (attempt + 1));
        continue;
      }
      return { ok: false, errorResult: lastErrorResult };
    }

    let rawText;
    try {
      rawText = await response.text();
    } catch (err) {
      return {
        ok: false,
        errorResult: baseFailClosedResult({
          endpoint,
          chainId: validated.normalized.chainId,
          reasonCode: "PAYLOAD_READ_ERROR",
          severity: "high",
          message: `Failed to read 0x API response body: ${sanitizeErrorMessage(err)}`,
          dataStatus: "ERROR"
        })
      };
    }

    if (typeof rawText !== "string" || rawText.length > MAX_RESPONSE_BYTES) {
      return {
        ok: false,
        errorResult: baseFailClosedResult({
          endpoint,
          chainId: validated.normalized.chainId,
          reasonCode: "OVERSIZED_RESPONSE",
          severity: "high",
          message: `0x API response exceeded ${MAX_RESPONSE_BYTES} bytes.`,
          dataStatus: "ERROR"
        })
      };
    }

    let payload;
    try {
      payload = JSON.parse(rawText);
    } catch {
      return {
        ok: false,
        errorResult: baseFailClosedResult({
          endpoint,
          chainId: validated.normalized.chainId,
          reasonCode: "MALFORMED_JSON",
          severity: "high",
          message: "0x API returned malformed JSON.",
          dataStatus: "ERROR"
        })
      };
    }

    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return {
        ok: false,
        errorResult: baseFailClosedResult({
          endpoint,
          chainId: validated.normalized.chainId,
          reasonCode: "INVALID_PAYLOAD_STRUCTURE",
          severity: "high",
          message: "0x API response payload is not a JSON object.",
          dataStatus: "ERROR"
        })
      };
    }

    return {
      ok: true,
      requestParams: validated.normalized,
      payload
    };
  }

  return { ok: false, errorResult: lastErrorResult };
}

function normalizeIssues(rawIssues) {
  if (!rawIssues || typeof rawIssues !== "object" || Array.isArray(rawIssues)) {
    return {
      present: false,
      allowancePresent: false,
      allowanceStatus: "MISSING",
      allowance: null,
      balancePresent: false,
      balanceStatus: "MISSING",
      balance: null,
      simulationIncomplete: null,
      invalidSourcesPassed: []
    };
  }

  const toIntegerString = value => {
    if (typeof value === "string" && /^(0|[1-9]\d*)$/.test(value.trim())) return value.trim();
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
    return null;
  };

  const allowancePresent = Object.prototype.hasOwnProperty.call(rawIssues, "allowance");
  const rawAllowance = rawIssues.allowance;
  let allowance = null;
  let allowanceStatus = "MISSING";
  if (allowancePresent && rawAllowance === null) {
    // 0x uses explicit null to mean no allowance issue was reported.
    // This does not independently attest an on-chain allowance amount.
    allowanceStatus = "NO_ISSUE_REPORTED";
  } else if (allowancePresent && rawAllowance && typeof rawAllowance === "object" && !Array.isArray(rawAllowance)) {
    const actual = toIntegerString(rawAllowance.actual);
    const spender = normalizeAddress(rawAllowance.spender);
    allowance = { actual, spender };
    allowanceStatus = actual !== null && spender ? "ISSUE_REPORTED" : "INVALID";
  } else if (allowancePresent) {
    allowanceStatus = "INVALID";
  }

  const balancePresent = Object.prototype.hasOwnProperty.call(rawIssues, "balance");
  const rawBalance = rawIssues.balance;
  let balance = null;
  let balanceStatus = "MISSING";
  if (balancePresent && rawBalance === null) {
    balanceStatus = "NO_ISSUE_REPORTED";
  } else if (balancePresent && rawBalance && typeof rawBalance === "object" && !Array.isArray(rawBalance)) {
    const token = normalizeAddress(rawBalance.token);
    const actual = toIntegerString(rawBalance.actual);
    const expected = toIntegerString(rawBalance.expected);
    balance = { token, actual, expected };
    balanceStatus = actual !== null && expected !== null && (rawBalance.token === undefined || token)
      ? "INSUFFICIENT_BALANCE_REPORTED"
      : "INVALID";
  } else if (balancePresent) {
    balanceStatus = "INVALID";
  }

  return {
    present: true,
    allowancePresent,
    allowanceStatus,
    allowance,
    balancePresent,
    balanceStatus,
    balance,
    simulationIncomplete: typeof rawIssues.simulationIncomplete === "boolean"
      ? rawIssues.simulationIncomplete
      : null,
    invalidSourcesPassed: Array.isArray(rawIssues.invalidSourcesPassed)
      ? rawIssues.invalidSourcesPassed.filter(item => typeof item === "string")
      : []
  };
}

function normalizeTokenMetadata(rawMeta) {
  if (!rawMeta || typeof rawMeta !== "object" || Array.isArray(rawMeta)) return null;
  const parseSide = side => {
    if (!side || typeof side !== "object" || Array.isArray(side)) return null;
    return {
      buyTaxBps: side.buyTaxBps !== undefined && side.buyTaxBps !== null ? String(side.buyTaxBps) : null,
      sellTaxBps: side.sellTaxBps !== undefined && side.sellTaxBps !== null ? String(side.sellTaxBps) : null
    };
  };
  return {
    buyToken: parseSide(rawMeta.buyToken),
    sellToken: parseSide(rawMeta.sellToken)
  };
}

function normalizeFees(rawFees) {
  if (!rawFees || typeof rawFees !== "object" || Array.isArray(rawFees)) return null;
  return {
    zeroExFee: rawFees.zeroExFee && typeof rawFees.zeroExFee === "object" ? { ...rawFees.zeroExFee } : null,
    integratorFee: rawFees.integratorFee && typeof rawFees.integratorFee === "object" ? { ...rawFees.integratorFee } : null,
    gasFee: rawFees.gasFee && typeof rawFees.gasFee === "object" ? { ...rawFees.gasFee } : null
  };
}

function optionalFieldStatus(record, key) {
  if (!record || typeof record !== "object" || Array.isArray(record) || !Object.hasOwn(record, key)) return "NOT_PROVIDED";
  const value = record[key];
  if (value === null) return "EXPLICIT_NULL";
  if ((typeof value === "string" && value.trim()) || (typeof value === "number" && Number.isFinite(value))) return "PROVIDED";
  return value && typeof value === "object" && !Array.isArray(value) ? "PROVIDED" : "INVALID";
}

function inspectTaxSignals(tokenMetadata, findings, reasonCodes) {
  if (!tokenMetadata) return false;
  let hasHighTax = false;
  for (const [sideName, side] of [["buyToken", tokenMetadata.buyToken], ["sellToken", tokenMetadata.sellToken]]) {
    if (!side) continue;
    for (const [taxField, rawBps] of [["buyTaxBps", side.buyTaxBps], ["sellTaxBps", side.sellTaxBps]]) {
      if (rawBps === null || !ZERO_OR_POS_INT_REGEX.test(rawBps)) continue;
      const bps = Number(rawBps);
      if (bps >= 1000) {
        hasHighTax = true;
        const code = "ZEROEX_HIGH_TOKEN_TAX";
        findings.push({
          code,
          severity: "high",
          message: `0x tokenMetadata reports elevated ${sideName}.${taxField} of ${bps} bps (${(bps / 100).toFixed(2)}%).`
        });
        if (!reasonCodes.includes(code)) reasonCodes.push(code);
      }
    }
  }
  return hasHighTax;
}

/**
 * Normalizes a 0x v2 /swap/allowance-holder/price response without treating it as token safety proof.
 */
export function normalizeZeroExPriceResponse(payload, requestParams = {}) {
  const findings = [];
  const reasonCodes = [];
  const addFinding = (code, severity, message) => {
    findings.push({ code, severity, message });
    if (!reasonCodes.includes(code)) reasonCodes.push(code);
  };

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return baseFailClosedResult({
      endpoint: "/swap/allowance-holder/price",
      chainId: requestParams.chainId || SUPPORTED_CHAIN_ID,
      reasonCode: "INVALID_PRICE_PAYLOAD",
      severity: "high",
      message: "0x price payload is not a valid object.",
      dataStatus: "ERROR"
    });
  }

  const liquidityAvailable = typeof payload.liquidityAvailable === "boolean" ? payload.liquidityAvailable : null;
  const sellToken = normalizeAddress(payload.sellToken) || requestParams.sellToken || null;
  const buyToken = normalizeAddress(payload.buyToken) || requestParams.buyToken || null;
  const sellAmount = typeof payload.sellAmount === "string" ? payload.sellAmount : (requestParams.sellAmount || null);
  const buyAmount = typeof payload.buyAmount === "string" ? payload.buyAmount : null;
  const minBuyAmount = typeof payload.minBuyAmount === "string" ? payload.minBuyAmount : null;
  const allowanceTarget = normalizeAddress(payload.allowanceTarget);
  const issues = normalizeIssues(payload.issues);
  const tokenMetadata = normalizeTokenMetadata(payload.tokenMetadata);
  const fees = normalizeFees(payload.fees);

  let incomplete = false;
  if (liquidityAvailable === null) {
    incomplete = true;
    addFinding("MISSING_LIQUIDITY_FLAG", "medium", "0x price response omitted liquidityAvailable boolean.");
  } else if (liquidityAvailable === false) {
    addFinding("NO_ZEROEX_LIQUIDITY", "medium", "0x reports insufficient liquidity for this swap pair/amount.");
  }

  if (liquidityAvailable === true && (!sellToken || !buyToken || !sellAmount || !buyAmount)) {
    incomplete = true;
    addFinding("INCOMPLETE_PRICE_FIELDS", "medium", "0x price response is missing required token or amount fields.");
  }

  if (!issues.present) {
    incomplete = true;
    addFinding("MISSING_ISSUES_METADATA", "medium", "0x price response omitted pre-flight issues metadata.");
  } else if (issues.simulationIncomplete === true || issues.simulationIncomplete === null) {
    incomplete = true;
    addFinding("INCOMPLETE_SIMULATION", "medium", "0x price simulation is incomplete or simulationIncomplete flag is missing.");
  }

  if (issues.present && issues.allowanceStatus === "MISSING" && liquidityAvailable === true) {
    incomplete = true;
    addFinding("MISSING_ALLOWANCE_ISSUE_INFO", "medium", "0x price response omitted the issues.allowance property; explicit null is treated separately.");
  } else if (issues.allowanceStatus === "INVALID") {
    incomplete = true;
    addFinding("INVALID_ALLOWANCE_ISSUE_INFO", "medium", "0x price response supplied malformed issues.allowance data.");
  } else if (issues.allowanceStatus === "ISSUE_REPORTED") {
    addFinding("INSUFFICIENT_TAKER_ALLOWANCE", "medium", "0x reports an allowance issue for the requested sell amount.");
  }

  if (issues.balanceStatus === "MISSING" && issues.present) {
    incomplete = true;
    addFinding("MISSING_BALANCE_ISSUE_INFO", "medium", "0x price response omitted the issues.balance property.");
  } else if (issues.balanceStatus === "INVALID") {
    incomplete = true;
    addFinding("INVALID_BALANCE_ISSUE_INFO", "medium", "0x price response supplied malformed issues.balance data.");
  } else if (issues.balanceStatus === "INSUFFICIENT_BALANCE_REPORTED") {
    addFinding("INSUFFICIENT_TAKER_BALANCE", "medium", "0x price response indicates taker balance is insufficient for the requested sellAmount.");
  }

  if (issues.present && issues.invalidSourcesPassed.length > 0) {
    incomplete = true;
    addFinding(
      "INVALID_SOURCES_PASSED",
      "medium",
      `0x price response flagged invalidSourcesPassed: ${issues.invalidSourcesPassed.join(", ")}.`
    );
  }

  const hasHighTax = inspectTaxSignals(tokenMetadata, findings, reasonCodes);

  if (allowanceTarget && issues.allowance?.spender && allowanceTarget !== issues.allowance.spender) {
    addFinding(
      "ALLOWANCE_TARGET_SPENDER_MISMATCH",
      "high",
      `0x allowanceTarget (${allowanceTarget}) differs from issues.allowance.spender (${issues.allowance.spender}).`
    );
  }

  // A 0x price response alone NEVER proves a token or swap is safe (never returns PASS)
  addFinding(
    "ZEROEX_PRICE_NOT_SAFETY_PROOF",
    "info",
    "0x price telemetry reflects routing availability only and does not verify token or contract safety."
  );

  const hasHighRisk = hasHighTax || reasonCodes.includes("ALLOWANCE_TARGET_SPENDER_MISMATCH");

  return {
    verdict: hasHighRisk ? "REVIEW" : "UNVERIFIED",
    riskLevel: hasHighRisk ? "HIGH" : "UNKNOWN",
    provider: "0x-v2",
    endpoint: "/swap/allowance-holder/price",
    chainId: requestParams.chainId || SUPPORTED_CHAIN_ID,
    dataStatus: incomplete ? "INCOMPLETE" : "AVAILABLE",
    findings,
    reasonCodes,
    normalized: {
      sellToken,
      buyToken,
      sellAmount,
      buyAmount,
      minBuyAmount,
      liquidityAvailable,
      // Kept strictly separate per security invariant
      allowanceTarget,
      allowanceIssueSpender: issues.allowance?.spender || null,
      allowanceIssueActual: issues.allowance?.actual || null,
      issues,
      tokenMetadata,
      fees
    },
    decodedTransaction: null,
    rawResponse: payload,
    safetyProof: false,
    readOnly: true,
    executionBlocked: true,
    timestamp: Date.now()
  };
}

/**
 * Normalizes a 0x v2 /swap/allowance-holder/quote response and decodes its unsigned transaction.
 */
export function normalizeZeroExQuoteResponse(payload, requestParams = {}) {
  const findings = [];
  const reasonCodes = [];
  const addFinding = (code, severity, message) => {
    findings.push({ code, severity, message });
    if (!reasonCodes.includes(code)) reasonCodes.push(code);
  };

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return baseFailClosedResult({
      endpoint: "/swap/allowance-holder/quote",
      chainId: requestParams.chainId || SUPPORTED_CHAIN_ID,
      reasonCode: "INVALID_QUOTE_PAYLOAD",
      severity: "high",
      message: "0x quote payload is not a valid object.",
      dataStatus: "ERROR"
    });
  }

  const liquidityAvailable = typeof payload.liquidityAvailable === "boolean" ? payload.liquidityAvailable : null;
  const sellToken = normalizeAddress(payload.sellToken) || requestParams.sellToken || null;
  const buyToken = normalizeAddress(payload.buyToken) || requestParams.buyToken || null;
  const sellAmount = typeof payload.sellAmount === "string" ? payload.sellAmount : (requestParams.sellAmount || null);
  const buyAmount = typeof payload.buyAmount === "string" ? payload.buyAmount : null;
  const minBuyAmount = typeof payload.minBuyAmount === "string" ? payload.minBuyAmount : null;
  const allowanceTarget = normalizeAddress(payload.allowanceTarget);
  const issues = normalizeIssues(payload.issues);
  const tokenMetadata = normalizeTokenMetadata(payload.tokenMetadata);
  const fees = normalizeFees(payload.fees);
  const feeAvailability = {
    zeroExFee: optionalFieldStatus(payload.fees, "zeroExFee"),
    integratorFee: optionalFieldStatus(payload.fees, "integratorFee"),
    gasFee: optionalFieldStatus(payload.fees, "gasFee")
  };
  const priceImpactStatus = optionalFieldStatus(payload, "priceImpact");
  const route = payload.route && typeof payload.route === "object" && !Array.isArray(payload.route)
    ? {
        fillsCount: Array.isArray(payload.route.fills) ? payload.route.fills.length : 0,
        tokensCount: Array.isArray(payload.route.tokens) ? payload.route.tokens.length : 0
      }
    : null;

  const rawTx = payload.transaction && typeof payload.transaction === "object" && !Array.isArray(payload.transaction)
    ? payload.transaction
    : null;

  let incomplete = false;
  if (liquidityAvailable === null) {
    incomplete = true;
    addFinding("MISSING_LIQUIDITY_FLAG", "medium", "0x quote response omitted liquidityAvailable boolean.");
  } else if (liquidityAvailable === false) {
    addFinding("NO_ZEROEX_LIQUIDITY", "medium", "0x quote reports insufficient liquidity for this swap.");
  }

  if (!issues.present) {
    incomplete = true;
    addFinding("MISSING_ISSUES_METADATA", "medium", "0x quote response omitted pre-flight issues metadata.");
  } else {
    if (issues.simulationIncomplete === true || issues.simulationIncomplete === null) {
      incomplete = true;
      addFinding(
        "INCOMPLETE_SIMULATION",
        "medium",
        "0x quote simulation is incomplete or unconfirmed; treated as incomplete evidence."
      );
    }
    if (issues.allowanceStatus === "MISSING" && liquidityAvailable === true) {
      incomplete = true;
      addFinding("MISSING_ALLOWANCE_ISSUE_INFO", "medium", "0x quote response omitted the issues.allowance property; explicit null means no allowance issue was reported.");
    } else if (issues.allowanceStatus === "INVALID") {
      incomplete = true;
      addFinding("INVALID_ALLOWANCE_ISSUE_INFO", "medium", "0x quote response supplied malformed issues.allowance data.");
    } else if (issues.allowanceStatus === "ISSUE_REPORTED") {
      addFinding("INSUFFICIENT_TAKER_ALLOWANCE", "medium", "0x reports an allowance issue for the requested sell amount.");
    }
    if (issues.balanceStatus === "MISSING") {
      incomplete = true;
      addFinding("MISSING_BALANCE_ISSUE_INFO", "medium", "0x quote response omitted the issues.balance property.");
    } else if (issues.balanceStatus === "INVALID") {
      incomplete = true;
      addFinding("INVALID_BALANCE_ISSUE_INFO", "medium", "0x quote response supplied malformed issues.balance data.");
    } else if (issues.balanceStatus === "INSUFFICIENT_BALANCE_REPORTED") {
      addFinding("INSUFFICIENT_TAKER_BALANCE", "medium", "0x quote response indicates taker balance is insufficient for the requested sellAmount.");
    }
    if (issues.invalidSourcesPassed.length > 0) {
      incomplete = true;
      addFinding(
        "INVALID_SOURCES_PASSED",
        "medium",
        `0x quote response flagged invalidSourcesPassed: ${issues.invalidSourcesPassed.join(", ")}.`
      );
    }
  }

  // Verify quote response tokens/amounts match the original request parameters
  if (requestParams.sellToken && sellToken && sellToken !== requestParams.sellToken) {
    addFinding(
      "QUOTE_PARAM_MISMATCH",
      "high",
      `0x quote sellToken (${sellToken}) does not match requested sellToken (${requestParams.sellToken}).`
    );
  }
  if (requestParams.buyToken && buyToken && buyToken !== requestParams.buyToken) {
    addFinding(
      "QUOTE_PARAM_MISMATCH",
      "high",
      `0x quote buyToken (${buyToken}) does not match requested buyToken (${requestParams.buyToken}).`
    );
  }
  if (requestParams.sellAmount && sellAmount && sellAmount !== String(requestParams.sellAmount)) {
    addFinding(
      "QUOTE_PARAM_MISMATCH",
      "high",
      `0x quote sellAmount (${sellAmount}) does not match requested sellAmount (${requestParams.sellAmount}).`
    );
  }

  if (allowanceTarget && issues.allowance?.spender && allowanceTarget !== issues.allowance.spender) {
    addFinding(
      "ALLOWANCE_TARGET_SPENDER_MISMATCH",
      "high",
      `0x allowanceTarget (${allowanceTarget}) differs from issues.allowance.spender (${issues.allowance.spender}).`
    );
  }

  let decodedTransaction = null;
  if (!rawTx) {
    if (liquidityAvailable !== false) {
      incomplete = true;
      addFinding("MISSING_QUOTE_TRANSACTION", "medium", "0x quote response omitted unsigned transaction object.");
    }
  } else {
    decodedTransaction = decodeZeroExTransaction(rawTx, {
      expectedAllowanceHolder: ZEROEX_ALLOWANCE_HOLDER_BASE
    });
    if (decodedTransaction.operation === "ZEROEX_ALLOWANCE_HOLDER_EXEC" && decodedTransaction.decoded?.innerData) {
      const settlerEnvelope = decodeZeroExSettlerExecute(
        decodedTransaction.decoded.innerData,
        requestParams.taker ? { expectedTaker: requestParams.taker } : undefined
      );
      decodedTransaction.decoded.settlerExecute = settlerEnvelope.ok ? settlerEnvelope.decoded : null;
      if (settlerEnvelope.ok) {
        const directPayout = proveZeroSlippageUniswapV3DirectPayout(
          decodedTransaction.decoded.innerData,
          {
            settler: decodedTransaction.decoded.target,
            taker: requestParams.taker,
            buyToken: requestParams.buyToken || buyToken,
            minBuyAmount
          }
        );
        decodedTransaction.decoded.settlerExecute.directPayout =
          directPayout.reason === "NOT_ZERO_TUPLE" ? null : directPayout;
      }
      if (!settlerEnvelope.ok) {
        const finding = {
          code: "SETTLER_EXECUTION_ENVELOPE_UNVERIFIED",
          severity: "high",
          message: settlerEnvelope.message || "The nested 0x Settler execute() envelope could not be independently verified."
        };
        decodedTransaction.findings = [...(decodedTransaction.findings || []), finding];
        decodedTransaction.reasonCodes = [...new Set([...(decodedTransaction.reasonCodes || []), finding.code])];
        decodedTransaction.verdict = "REVIEW";
        decodedTransaction.riskLevel = "HIGH";
      }
    }
    for (const f of decodedTransaction.findings || []) {
      addFinding(f.code, f.severity, f.message);
    }
    if (decodedTransaction.dataStatus === "MALFORMED_INPUT" || decodedTransaction.dataStatus === "INCOMPLETE") {
      incomplete = true;
    }
    if (decodedTransaction.operation === "ZEROEX_ALLOWANCE_HOLDER_EXEC" && decodedTransaction.decoded) {
      const expectedSellToken = requestParams.sellToken || sellToken;
      const expectedSellAmount = requestParams.sellAmount ? String(requestParams.sellAmount) : sellAmount;
      if (expectedSellToken && decodedTransaction.decoded.token !== expectedSellToken) {
        addFinding(
          "QUOTE_PARAM_MISMATCH",
          "high",
          `Decoded AllowanceHolder.exec token (${decodedTransaction.decoded.token}) does not match sellToken (${expectedSellToken}).`
        );
      }
      if (expectedSellAmount && decodedTransaction.decoded.amount !== expectedSellAmount) {
        addFinding(
          "QUOTE_PARAM_MISMATCH",
          "high",
          `Decoded AllowanceHolder.exec amount (${decodedTransaction.decoded.amount}) does not match sellAmount (${expectedSellAmount}).`
        );
      }
      const quotedSettlerTarget = normalizeAddress(decodedTransaction.decoded.target);
      const allowanceOperator = normalizeAddress(decodedTransaction.decoded.operator);
      if (quotedSettlerTarget && allowanceOperator !== quotedSettlerTarget) {
        addFinding(
          "QUOTE_PARAM_MISMATCH",
          "high",
          "Decoded AllowanceHolder.exec operator does not match the Settler target."
        );
      }

      const settler = decodedTransaction.decoded.settlerExecute;
      if (settler) {
        const proved = settler.directPayout?.ok === true ? settler.directPayout : null;
        const recipient = proved ? proved.recipient : settler.recipient;
        const settledBuyToken = proved ? proved.buyToken : settler.buyToken;
        const settledMin = proved ? proved.amountOutMin : settler.minAmountOut;
        if (requestParams.taker && recipient !== requestParams.taker) {
          addFinding(
            "QUOTE_PARAM_MISMATCH",
            "high",
            "Decoded Settler recipient does not match the requested taker."
          );
        }
        const expectedBuyToken = requestParams.buyToken || buyToken;
        if (expectedBuyToken && settledBuyToken !== expectedBuyToken) {
          addFinding(
            "QUOTE_PARAM_MISMATCH",
            "high",
            "Decoded Settler buy token does not match the requested buyToken."
          );
        }
        if (/^[1-9]\d*$/.test(String(minBuyAmount || "")) &&
            /^(0|[1-9]\d*)$/.test(String(settledMin ?? "")) &&
            BigInt(settledMin) < BigInt(minBuyAmount)) {
          addFinding(
            "QUOTE_PARAM_MISMATCH",
            "high",
            "Decoded Settler minimum output is lower than the 0x quote minBuyAmount."
          );
        }
      }
    }
  }

  const hasHighTax = inspectTaxSignals(tokenMetadata, findings, reasonCodes);
  addFinding(
    "ZEROEX_QUOTE_NOT_SAFETY_PROOF",
    "info",
    "0x quote provides unsigned transaction data only; never signed or executed by PayGuard and not proof of safety."
  );

  const hasHighRisk =
    hasHighTax ||
    reasonCodes.includes("QUOTE_PARAM_MISMATCH") ||
    reasonCodes.includes("ALLOWANCE_TARGET_SPENDER_MISMATCH") ||
    reasonCodes.includes("NON_CANONICAL_ALLOWANCE_HOLDER") ||
    decodedTransaction?.verdict === "BLOCK" ||
    decodedTransaction?.verdict === "REVIEW";

  return {
    verdict: decodedTransaction?.verdict === "BLOCK" ? "BLOCK" : (hasHighRisk ? "REVIEW" : "UNVERIFIED"),
    riskLevel: decodedTransaction?.verdict === "BLOCK" ? decodedTransaction.riskLevel : (hasHighRisk ? "HIGH" : "UNKNOWN"),
    provider: "0x-v2",
    endpoint: "/swap/allowance-holder/quote",
    chainId: requestParams.chainId || SUPPORTED_CHAIN_ID,
    dataStatus: incomplete ? "INCOMPLETE" : "AVAILABLE",
    findings,
    reasonCodes,
    expiresAt: typeof payload?.expiresAt === "string" ? payload.expiresAt : null,
    normalized: {
      sellToken,
      buyToken,
      sellAmount,
      buyAmount,
      minBuyAmount,
      expiresAt: typeof payload?.expiresAt === "string" ? payload.expiresAt : null,
      liquidityAvailable,
      // Kept strictly separate per security invariant
      allowanceTarget,
      allowanceIssueSpender: issues.allowance?.spender || null,
      allowanceIssueActual: issues.allowance?.actual || null,
      transaction: rawTx
        ? {
            to: normalizeAddress(rawTx.to),
            data: typeof rawTx.data === "string" ? rawTx.data : null,
            value: rawTx.value !== undefined && rawTx.value !== null ? String(rawTx.value) : "0",
            gas: rawTx.gas !== undefined && rawTx.gas !== null ? String(rawTx.gas) : null,
            gasPrice: rawTx.gasPrice !== undefined && rawTx.gasPrice !== null ? String(rawTx.gasPrice) : null
          }
        : null,
      route,
      issues,
      tokenMetadata,
      fees,
      feeAvailability,
      priceImpact: Object.hasOwn(payload, "priceImpact") ? payload.priceImpact : null,
      priceImpactStatus
    },
    decodedTransaction,
    rawResponse: payload,
    safetyProof: false,
    readOnly: true,
    executionBlocked: true,
    timestamp: Date.now()
  };
}

/**
 * Read-only 0x Swap API v2 Price inspection.
 * @param {object} [input={}] Untrusted swap query parameters (sanitized via allowlist)
 * @param {object} [trustedOptions={}] Trusted server/test configuration
 */
export async function inspectZeroExPrice(input = {}, trustedOptions = {}) {
  const safeTrusted = trustedOptions && typeof trustedOptions === "object" && !Array.isArray(trustedOptions)
    ? trustedOptions
    : {};
  const res = await requestZeroExEndpoint("/swap/allowance-holder/price", input, {
    ...safeTrusted,
    endpointEnabled: safeTrusted.priceEnabled
  });
  if (!res.ok) return res.errorResult;
  return normalizeZeroExPriceResponse(res.payload, res.requestParams);
}

/**
 * Read-only 0x Swap API v2 Quote + unsigned transaction inspection.
 * @param {object} [input={}] Untrusted swap query parameters (sanitized via allowlist)
 * @param {object} [trustedOptions={}] Trusted server/test configuration
 */
export async function inspectZeroExQuote(input = {}, trustedOptions = {}) {
  const safeTrusted = trustedOptions && typeof trustedOptions === "object" && !Array.isArray(trustedOptions)
    ? trustedOptions
    : {};
  const res = await requestZeroExEndpoint("/swap/allowance-holder/quote", input, {
    ...safeTrusted,
    endpointEnabled: safeTrusted.quoteEnabled
  });
  if (!res.ok) return res.errorResult;
  const result = normalizeZeroExQuoteResponse(res.payload, res.requestParams);
  if (safeTrusted.verifySettlerRegistry !== true) return result;

  const target = normalizeAddress(result.decodedTransaction?.decoded?.target);
  const verifier = typeof safeTrusted.settlerVerifier === "function"
    ? safeTrusted.settlerVerifier
    : verifyZeroExSettlerTarget;
  let registry;
  try {
    registry = target
      ? await verifier(target, {
          rpcUrl: safeTrusted.settlerRpcUrl,
          fetchImpl: safeTrusted.settlerRpcFetchImpl,
          timeoutMs: safeTrusted.settlerRpcTimeoutMs
        })
      : {
          status: "UNKNOWN",
          verified: false,
          target: null,
          reason: "The nested Settler target could not be extracted from AllowanceHolder.exec."
        };
  } catch (error) {
    registry = {
      status: "UNKNOWN",
      verified: false,
      target,
      reason: sanitizeErrorMessage(error)
    };
  }

  const registryVerified = target !== null &&
    isVerifiedZeroExSettlerRegistryEvidence(registry, target);
  result.settlerRegistry = {
    ...registry,
    reportedStatus: registry?.status || "UNKNOWN",
    status: registryVerified ? "VERIFIED" : (registry?.status === "BLOCKED" ? "BLOCKED" : "UNKNOWN"),
    verified: registryVerified,
    target: normalizeAddress(registry?.target) || target,
    registryAddress: normalizeAddress(registry?.registryAddress)
  };
  if (result.normalized) result.normalized.settlerRegistry = result.settlerRegistry;
  if (!registryVerified) {
    const blocked = registry?.status === "BLOCKED";
    const code = blocked ? "SETTLER_REGISTRY_MISMATCH" : "SETTLER_REGISTRY_UNVERIFIED";
    const message = registry?.reason || "The quoted Settler could not be verified against the Base registry.";
    result.findings.push({ code, severity: "high", message });
    if (!result.reasonCodes.includes(code)) result.reasonCodes.push(code);
    if (blocked) {
      result.verdict = "REVIEW";
      result.riskLevel = "HIGH";
    } else if (result.dataStatus === "AVAILABLE") {
      result.dataStatus = "INCOMPLETE";
    }
  }
  // Registry verification is an independent signal; quotes remain advisory and never establish safetyProof.
  result.safetyProof = false;
  result.executionBlocked = true;
  result.readOnly = true;
  return result;
}

export const BASE_USDC_ADDRESS = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
export const BUY_MAX_SLIPPAGE_BPS = 300;
export const BUY_QUOTE_VALIDITY_SECONDS = 30;
const BLOCKING_HIGH_CODES = new Set([
  "QUOTE_PARAM_MISMATCH", "ALLOWANCE_TARGET_SPENDER_MISMATCH", "NON_CANONICAL_ALLOWANCE_HOLDER", "SETTLER_EXECUTION_ENVELOPE_UNVERIFIED"
]);

/** Converts a positive decimal string to base units. Throws on anything else. */
export function parseDecimalAmount(value, decimals) {
  const raw = String(value ?? "").trim();
  if (!/^\d+(\.\d+)?$/.test(raw)) throw new TypeError("Amount must be a positive decimal string.");
  const [whole, fraction = ""] = raw.split(".");
  if (fraction.length > decimals) throw new TypeError("Amount supports at most " + decimals + " decimal places.");
  const units = BigInt(whole) * 10n ** BigInt(decimals) + BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
  if (units <= 0n) throw new TypeError("Amount must be greater than zero.");
  return units.toString();
}

/**
 * Fail-closed buy gate for USDC -> tokenized stock on Base.
 *
 * Pure function: combines a StockShield inspection result and a normalized 0x quote into an explicit
 * decision. `executable` is true only when every hard check passes. The transaction is returned only then,
 * and PayGuard never signs or sends it: the user's own wallet does. Missing or unknown evidence is never a pass.
 * `requiredAcknowledgements` lists limitations the user must accept before signing; they never become a pass.
 */
export function evaluateBuyExecutability({ stockAddress, sellAmount, taker, slippageBps, inspection, contractSecurity, quote, settlerRegistry, marketClosedPriceAcknowledged = false, lowLiquidityAcknowledged = false, riskWarningsAcknowledged = false, marketClosedPriceEnv = process.env, now = Date.now() } = {}) {
  const stock = normalizeAddress(stockAddress);
  const takerAddress = normalizeAddress(taker);
  const checks = [];
  const check = (id, status, detail) => checks.push({ id, status, detail });
  const q = quote && typeof quote === "object" ? quote : {};
  const n = q.normalized && typeof q.normalized === "object" ? q.normalized : {};
  const tx = n.transaction && typeof n.transaction === "object" ? n.transaction : null;
  const decoded = q.decodedTransaction && typeof q.decodedTransaction === "object" ? q.decodedTransaction : null;
  const outer = decoded?.decoded && typeof decoded.decoded === "object" ? decoded.decoded : null;
  const settler = outer?.settlerExecute && typeof outer.settlerExecute === "object" ? outer.settlerExecute : null;
  const originalStockSecurity = evaluateStockShieldSecurityGate({ stockAddress, inspection, contractSecurity });
  const originalLiquidityCheck = originalStockSecurity.checks.find(item => item.id === "stock_liquidity");
  const liquidityIntegrityFailure = originalLiquidityCheck?.status === "UNKNOWN" &&
    /hard quote-integrity check failed/i.test(originalLiquidityCheck.detail || "");
  // Liquidity coverage/valuation is a disclosure, not an execution gate. The
  // executable 0x quote below independently proves whether a route exists.
  const securityChecks = originalStockSecurity.checks.map(item =>
    item.id === "stock_liquidity" && item.status === "UNKNOWN" && !liquidityIntegrityFailure
      ? { ...item, status: "WARNING", detail: item.detail + " Liquidity uncertainty is warning-only; a firm executable 0x quote is still required." }
      : item
  );
  const securityBlockedBy = originalStockSecurity.blockedBy.filter(id =>
    id !== "stock_liquidity" || liquidityIntegrityFailure
  );
  const normalizedStockSecurity = { ...originalStockSecurity, checks: securityChecks, blockedBy: securityBlockedBy };
  const riskWarningIds = securityChecks.filter(item => item.status === "WARNING").map(item => item.id);
  const marketClosedPriceCheck = evaluateMarketClosedBuyPrice({
    inspection, quote: q, stockAddress, expectedSellAmount: sellAmount, env: marketClosedPriceEnv, now
  });
  const marketClosedOracleOnly = marketClosedPriceCheck.status === "WARNING" &&
    securityChecks.some(item => item.id === "stock_oracle" && ["UNKNOWN", "WARNING"].includes(item.status)) &&
    securityChecks.every(item => item.id === "stock_oracle"
      ? ["UNKNOWN", "WARNING"].includes(item.status)
      : item.id === "stock_liquidity"
        ? !liquidityIntegrityFailure && ["PASS", "WARNING", "LOW", "UNKNOWN"].includes(item.status)
        : ["PASS", "WARNING", "LOW"].includes(item.status));
  const effectiveRiskWarningsAcknowledged = riskWarningsAcknowledged === true;
  const finalStockSecurity = {
    ...normalizedStockSecurity,
    status: securityBlockedBy.length ? "BLOCKED" :
      (riskWarningIds.length && !effectiveRiskWarningsAcknowledged ? "WARNING" : "PASS"),
    checks: securityChecks.map(item => item.status === "WARNING" && effectiveRiskWarningsAcknowledged
      ? { ...item, acknowledged: true, detail: item.detail + " User acknowledgement received." }
      : item)
  };
  const stockSecurity = marketClosedOracleOnly
    ? {
        ...finalStockSecurity,
        status: securityBlockedBy.length ? "BLOCKED" : (effectiveRiskWarningsAcknowledged ? "PASS" : "WARNING"),
        blockedBy: securityBlockedBy,
        checks: finalStockSecurity.checks.map(item => item.id === "stock_oracle"
          ? { ...item, status: "PASS", detail: "Issuer NAV is held for the exact market-closed state. The firm 0x quote is within the configured NAV difference limit; explicit user confirmation is still required." }
          : item)
      }
    : finalStockSecurity;
  const registryTarget = normalizeAddress(settlerRegistry?.registeredSettlerAddress);
  const registryMatchesQuote = Boolean(
    registryTarget &&
    registryTarget === normalizeAddress(outer?.target) &&
    isVerifiedZeroExSettlerRegistryEvidence(settlerRegistry, registryTarget)
  );

  check("inputs", stock && takerAddress && /^[1-9]\d*$/.test(String(sellAmount ?? "")) && Number.isInteger(slippageBps) && slippageBps >= 0 && slippageBps <= BUY_MAX_SLIPPAGE_BPS ? "PASS" : "FAIL",
    "Valid stock address, wallet address, positive USDC amount and slippage within " + BUY_MAX_SLIPPAGE_BPS + " bps.");

  checks.push(...stockSecurity.checks);

  check("quote_data", q.dataStatus === "AVAILABLE" && q.provider === "0x-v2" ? "PASS" : "FAIL", "The 0x quote must be complete (dataStatus AVAILABLE).");
  check("quote_liquidity", n.liquidityAvailable === true ? "PASS" : "FAIL", "0x must report liquidityAvailable = true.");
  const badCodes = (q.reasonCodes || []).filter(code => BLOCKING_HIGH_CODES.has(code));
  check("quote_consistency", q.verdict !== "BLOCK" && q.verdict !== "REVIEW" && badCodes.length === 0 ? "PASS" : "FAIL",
    badCodes.length ? "Quote flagged: " + badCodes.join(", ") : "Quote verdict " + (q.verdict || "missing") + "; any BLOCK or REVIEW stops execution.");
  check("quote_tokens", n.sellToken === BASE_USDC_ADDRESS && n.buyToken === stock && String(n.sellAmount) === String(sellAmount) ? "PASS" : "FAIL",
    "Quote must sell exactly the requested USDC amount for exactly the requested stock contract.");
  check("min_buy_amount", /^[1-9]\d*$/.test(String(n.minBuyAmount ?? "")) ? "PASS" : "FAIL", "0x must supply a positive minimum received amount.");
  check("transaction_target", tx && tx.to === ZEROEX_ALLOWANCE_HOLDER_BASE && decoded?.operation === "ZEROEX_ALLOWANCE_HOLDER_EXEC" && outer ? "PASS" : "FAIL",
    "Transaction must target the canonical 0x AllowanceHolder and decode as exec().");
  check("transaction_value", tx && String(tx.value) === "0" ? "PASS" : "FAIL", "A USDC buy must not send native ETH.");
  check("transaction_decoded", outer &&
    normalizeAddress(outer.operator) === registryTarget &&
    normalizeAddress(outer.target) === registryTarget &&
    outer.token === BASE_USDC_ADDRESS &&
    outer.amount === String(sellAmount) ? "PASS" : "FAIL",
    "AllowanceHolder.exec operator and target must both match the registry-verified Settler; token and amount must match the requested USDC purchase.");
  const registryStatus = settlerRegistry?.status === "VERIFIED" && registryMatchesQuote
    ? "PASS"
    : settlerRegistry?.status === "BLOCKED" ? "FAIL" : "UNKNOWN";
  check("settler_registry", registryStatus, "The quoted Settler target must match current or previous feature-2 address in the live Base registry; RPC and registry errors block buying.");
  const trailingSenderOk = !settler?.allowanceHolderSenderAppendix ||
    (typeof settler.trailingSender === "string" && settler.trailingSender === takerAddress);
  const proved = settler?.directPayout?.ok === true ? settler.directPayout : null;
  const settledRecipient = proved ? proved.recipient : settler?.recipient;
  const settledBuyToken = proved ? proved.buyToken : settler?.buyToken;
  const settledMin = proved ? proved.amountOutMin : settler?.minAmountOut;
  check("settler_output", settler && settledRecipient === takerAddress && settledBuyToken === stock &&
    trailingSenderOk &&
    /^[1-9]\d*$/.test(String(settledMin ?? "")) &&
    BigInt(settledMin) >= BigInt(n.minBuyAmount || "0") ? "PASS" : "FAIL",
    proved
      ? "AllowedSlippage is the zero skip-sentinel. The last action is allowlisted UNISWAPV3: it pays the connected wallet, the path ends in the requested stock, and its minimum is at least the 0x minimum."
      : "Settler AllowedSlippage must pay the connected wallet, deliver the requested stock, enforce at least the 0x minimum output, and match the taker on any AllowanceHolder sender appendix.");
  check("allowance_target", n.allowanceTarget === ZEROEX_ALLOWANCE_HOLDER_BASE && (!n.allowanceIssueSpender || n.allowanceIssueSpender === ZEROEX_ALLOWANCE_HOLDER_BASE) ? "PASS" : "FAIL",
    "Any USDC approval must be to the canonical AllowanceHolder only.");
  check("taker_balance", n.issues?.present && n.issues.balance === null ? "PASS" : (n.issues?.present ? "FAIL" : "UNKNOWN"),
    "0x pre-flight must not report an insufficient taker balance.");
  const simulationOk = n.issues?.present && n.issues.simulationIncomplete === false;
  check("simulation", simulationOk ? "PASS" : "UNKNOWN", "0x pre-flight simulation must be complete.");

  // A held (market-closed) NAV has its own comparison below; every other case is open market.
  let openMarketDifferencePct = null;
  if (!isHeldMarketClosedNav(inspection)) {
    const navPrice = evaluateOpenMarketBuyPrice({ inspection, quote: q, stockAddress, now });
    if (navPrice.status === "WARNING") riskWarningIds.push("open_market_nav_price");
    openMarketDifferencePct = navPrice.priceDifferencePct ?? null;
    check("open_market_nav_price", navPrice.status === "WARNING" && riskWarningsAcknowledged === true ? "PASS" : navPrice.status,
      navPrice.detail + (navPrice.status === "WARNING" && riskWarningsAcknowledged === true ? " User acknowledgement received." : ""));
  }

  const riskWarningsNeedAcknowledgement = riskWarningIds.some(id => !(marketClosedOracleOnly && id === "stock_oracle"));
  if (riskWarningsNeedAcknowledgement) check("risk_evidence_confirmation", effectiveRiskWarningsAcknowledged ? "PASS" : "WARNING",
    effectiveRiskWarningsAcknowledged
      ? "The user acknowledged every displayed StockShield incomplete/caution and NAV price warning."
      : "Review each StockShield check-not-completed, caution or NAV price-gap warning and explicitly acknowledge before wallet review.");

  if (marketClosedOracleOnly) {
    check("market_closed_nav_price_confirmation",
      marketClosedPriceAcknowledged === true ? "PASS" : "WARNING",
      marketClosedPriceAcknowledged === true
        ? "The user explicitly confirmed the displayed last official NAV, firm 0x quote price and price difference."
        : "The user must explicitly confirm the displayed last official NAV, firm 0x quote price and price difference before any approval or swap.");
  } else if (marketClosedPriceCheck.status === "BLOCKED") {
    check("market_closed_nav_price_comparison", "FAIL", marketClosedPriceCheck.reason);
  }

  const liquidity = inspection?.evidence?.liquidity;
  const amountUsd = /^[1-9]\d*$/.test(String(sellAmount ?? "")) ? Number(sellAmount) / 1e6 : NaN;
  const tier = appendLiquidityTierChecks(check, {
    liquidity,
    amountUsd,
    slippageBps,
    buyAmount: n.buyAmount,
    minBuyAmount: n.minBuyAmount,
    acknowledged: lowLiquidityAcknowledged === true,
    riskAcknowledged: riskWarningsAcknowledged === true,
    expiresAt: q.expiresAt || n.expiresAt,
    now
  });

  const failed = checks.filter(c => c.status === "FAIL");
  const unknown = checks.filter(c => c.status === "UNKNOWN");
  const warnings = checks.filter(c => c.status === "WARNING" && c.acknowledged !== true);
  // No acknowledgement bypass exists for missing risk, RPC, simulation, calldata or other checks.
  const executable = failed.length === 0 && unknown.length === 0 && warnings.length === 0;
  const acknowledgementIds = new Set(["market_closed_nav_price_confirmation", "low_liquidity_confirmation", "risk_evidence_confirmation", "open_market_nav_price", "stock_liquidity", "stock_oracle", "stock_market_manipulation", "stock_contract_security", "token_restrictions", "stock_executable_exit", "liquidity_price_gap"]);
  const onlyAcknowledgements = failed.length === 0 && unknown.length === 0 && warnings.length > 0
    && warnings.every(item => acknowledgementIds.has(item.id));
  const requiredAcknowledgements = [];
  if (warnings.some(item => item.id === "market_closed_nav_price_confirmation")) requiredAcknowledgements.push("MARKET_CLOSED_NAV_PRICE_WARNING");
  if (warnings.some(item => item.id === "low_liquidity_confirmation")) requiredAcknowledgements.push("LOW_LIQUIDITY_WARNING");
  if (warnings.some(item => ["risk_evidence_confirmation", "liquidity_price_gap"].includes(item.id))) requiredAcknowledgements.push("STOCKSHIELD_RISK_WARNINGS");
  const policy = readLiquidityPolicy(liquidity);
  const liquidityRisk = tier ? {
    tier: tier.tier,
    riskLabel: ({
      LOW_RISK: "Low Risk",
      MEDIUM_RISK: "Medium Risk",
      HIGH_RISK: "High Risk",
      VERY_HIGH_RISK: "Very High Risk",
      UNVERIFIED: "Liquidity Unverified",
      BLOCKED: "Liquidity Evidence Integrity Failure"
    })[tier.tier] || "Liquidity Unverified",
    warning: tier.detail || "Liquidity is a risk disclosure, not a buy-gate rejection. Review the actual evidence and acknowledge before wallet review.",
    eligibleUsd: typeof liquidity?.eligible_total_liquidity_usd === "number"
      ? liquidity.eligible_total_liquidity_usd : null,
    source: liquidity?.source || null,
    verificationStatus: liquidity?.verification_status || "UNVERIFIED",
    quoteSlippageBps: quoteSlippageBps(n.buyAmount, n.minBuyAmount),
    slippageBps: quoteSlippageBps(n.buyAmount, n.minBuyAmount),
    ordinaryMaxSlippageBps: policy?.normalMaxSlippageBps ?? 300,
    minAmountOut: n.minBuyAmount || null,
    acknowledged: lowLiquidityAcknowledged === true,
    buyGateEffect: tier.tier === "LOW_RISK" ? "NONE" : "WARNING_REQUIRES_ACKNOWLEDGEMENT"
  } : {
    tier: "UNVERIFIED",
    riskLabel: "Liquidity Unverified",
    eligibleUsd: null,
    source: null,
    verificationStatus: "UNVERIFIED",
    acknowledged: lowLiquidityAcknowledged === true,
    buyGateEffect: "WARNING_REQUIRES_ACKNOWLEDGEMENT"
  };
  const lowLiquidity = liquidityRisk.tier === "LOW_RISK" ? null : liquidityRisk;

  const approval = executable && n.issues?.allowance
    ? { required: true, token: BASE_USDC_ADDRESS, spender: ZEROEX_ALLOWANCE_HOLDER_BASE, amount: String(sellAmount), note: "Approve the exact amount only, never an unlimited allowance." }
    : { required: false };
  return {
    executable,
    decision: executable ? "READY_FOR_USER_SIGNATURE" : (onlyAcknowledgements ? "WARNING" : "BLOCKED"),
    blockedBy: failed.map(c => c.id).concat(unknown.map(c => c.id), warnings.map(c => c.id)),
    securityGate: stockSecurity,
    checks,
    requiredAcknowledgements,
    // What the user is acknowledging. A client compares this between quotes and asks again when it changes.
    riskReview: {
      warningIds: [...new Set([...riskWarningIds, ...checks.filter(c => c.id === "liquidity_price_gap").map(c => c.id)])],
      priceDifferencePct: openMarketDifferencePct ??
        (Number.isFinite(marketClosedPriceCheck.priceDifferencePct) ? marketClosedPriceCheck.priceDifferencePct : null)
    },
    lowLiquidity,
    marketClosedPriceCheck: marketClosedOracleOnly
      ? { ...marketClosedPriceCheck, acknowledged: marketClosedPriceAcknowledged === true }
      : (marketClosedPriceCheck.status === "NOT_APPLICABLE" ? null : marketClosedPriceCheck),
    approval,
    transaction: executable ? {
      to: tx.to, data: tx.data, value: "0", gas: tx.gas, gasPrice: tx.gasPrice || null
    } : null,
    quote: {
      sellToken: n.sellToken || null,
      buyToken: n.buyToken || null,
      sellAmount: n.sellAmount || null,
      buyAmount: n.buyAmount || null,
      minBuyAmount: n.minBuyAmount || null,
      slippageBps: Number.isInteger(slippageBps) ? slippageBps : null,
      gas: tx?.gas || null,
      gasPrice: tx?.gasPrice || null
    },
    settlerRegistry: settlerRegistry || { status: "UNKNOWN", verified: false, reason: "No Settler registry validation was supplied." },
    quotedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + BUY_QUOTE_VALIDITY_SECONDS * 1000).toISOString(),
    limitations: [
      "The stable Settler output constraint is verified on AllowedSlippage, or, only when that tuple is all-zero, on an allowlisted final UNISWAPV3 direct payout. Every other action layout stays unverified.",
      "This is an advisory risk gate, not an audit or proof of safety.",
      "PayGuard never signs or sends transactions; the user's own wallet signs after reviewing."
    ],
    safetyProof: false,
    readOnly: true
  };
}

export default {
  getZeroExConfigStatus,
  sanitizeZeroExSwapInput,
  inspectZeroExPrice,
  inspectZeroExQuote,
  normalizeZeroExPriceResponse,
  normalizeZeroExQuoteResponse
};

