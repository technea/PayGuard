import {
  normalizeZeroExPriceResponse,
  normalizeZeroExQuoteResponse,
  sanitizeZeroExSwapInput
} from "./zeroex-swap.mjs";

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const INTEGER_RE = /^[1-9][0-9]{0,77}$/;
const SUPPORTED_CHAIN_ID = "8453";
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_RESPONSE_BYTES = 256 * 1024;

function envFlag(env, name) {
  const value = String(env?.[name] ?? "").trim().toLowerCase();
  return value === "true" || value === "1" || value === "yes" || value === "on";
}

function normalizeChainId(value) {
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  if (typeof value !== "string") return "";
  const chainId = value.trim();
  return chainId.startsWith("eip155:") ? chainId.slice(7) : chainId;
}

function failClosed(operation, input, code, message, dataStatus = "UNAVAILABLE", severity = "high") {
  const endpoint = operation === "quote"
    ? "/swap/allowance-holder/quote"
    : "/swap/allowance-holder/price";
  const chainId = normalizeChainId(input?.chainId ?? SUPPORTED_CHAIN_ID) || null;

  return {
    verdict: "UNVERIFIED",
    riskLevel: "UNKNOWN",
    provider: "0x-v2",
    endpoint,
    chainId,
    dataStatus,
    findings: [{ code, severity, message }],
    reasonCodes: [code],
    normalized: null,
    decodedTransaction: null,
    rawResponse: null,
    safetyProof: false,
    readOnly: true,
    executionBlocked: true,
    timestamp: Date.now()
  };
}

function validateInput(operation, input) {
  const safe = sanitizeZeroExSwapInput(input);
  const chainId = normalizeChainId(safe.chainId ?? SUPPORTED_CHAIN_ID);
  if (chainId !== SUPPORTED_CHAIN_ID) {
    return { ok: false, code: "UNSUPPORTED_CHAIN", message: "ZeroEx backend proxy supports Base Mainnet (8453) only.", status: "UNSUPPORTED" };
  }

  const sellToken = typeof safe.sellToken === "string" && ADDRESS_RE.test(safe.sellToken.trim())
    ? safe.sellToken.trim().toLowerCase() : null;
  const buyToken = typeof safe.buyToken === "string" && ADDRESS_RE.test(safe.buyToken.trim())
    ? safe.buyToken.trim().toLowerCase() : null;
  if (!sellToken || !buyToken || sellToken === buyToken) {
    return { ok: false, code: "INVALID_TOKEN_ADDRESS", message: "sellToken and buyToken must be distinct valid EVM addresses.", status: "MALFORMED_INPUT" };
  }

  const sellAmount = typeof safe.sellAmount === "string" || typeof safe.sellAmount === "number"
    ? String(safe.sellAmount).trim() : "";
  if (!INTEGER_RE.test(sellAmount)) {
    return { ok: false, code: "INVALID_SELL_AMOUNT", message: "sellAmount must be a positive integer atomic amount string.", status: "MALFORMED_INPUT" };
  }

  let taker = null;
  if (safe.taker !== undefined && safe.taker !== null && safe.taker !== "") {
    taker = typeof safe.taker === "string" && ADDRESS_RE.test(safe.taker.trim())
      ? safe.taker.trim().toLowerCase() : null;
    if (!taker) {
      return { ok: false, code: "INVALID_TAKER_ADDRESS", message: "taker must be a valid 20-byte EVM address.", status: "MALFORMED_INPUT" };
    }
  }
  if (operation === "quote" && !taker) {
    return { ok: false, code: "MISSING_TAKER_ADDRESS", message: "A valid taker address is required for a ZeroEx quote.", status: "MALFORMED_INPUT" };
  }

  let slippageBps = null;
  if (safe.slippageBps !== undefined && safe.slippageBps !== null && safe.slippageBps !== "") {
    const value = Number(safe.slippageBps);
    if (!Number.isSafeInteger(value) || value < 0 || value > 10_000) {
      return { ok: false, code: "INVALID_SLIPPAGE_BPS", message: "slippageBps must be an integer between 0 and 10000.", status: "MALFORMED_INPUT" };
    }
    slippageBps = String(value);
  }

  return {
    ok: true,
    params: {
      chainId,
      sellToken,
      buyToken,
      sellAmount,
      ...(taker ? { taker } : {}),
      ...(slippageBps !== null ? { slippageBps } : {})
    }
  };
}

/**
 * Proxy ZeroEx inspection through the authenticated Azure FastAPI bridge.
 * The 0x response is passed through the existing PayGuard normalizer so the
 * public /api/zeroex-* response contract remains unchanged.
 */
export async function proxyZeroExInspection(operation, input = {}, options = {}) {
  if (operation !== "price" && operation !== "quote") {
    return failClosed("price", input, "UNSUPPORTED_OPERATION", "Unsupported ZeroEx operation.", "MALFORMED_INPUT", "medium");
  }

  const env = options.env || process.env;
  const featureFlag = operation === "price"
    ? "PAYGUARD_ZEROX_PRICE_ENABLED"
    : "PAYGUARD_ZEROX_QUOTE_ENABLED";

  if (!envFlag(env, "PAYGUARD_ZEROX_ENABLED") || !envFlag(env, featureFlag)) {
    return failClosed(operation, input, "ZEROEX_INTEGRATION_DISABLED", "ZeroEx integration or endpoint is disabled.", "DISABLED", "info");
  }

  const validated = validateInput(operation, input);
  if (!validated.ok) {
    return failClosed(operation, input, validated.code, validated.message, validated.status, "medium");
  }

  const backend = String(env.STOCKSHIELD_BACKEND_URL || "").trim().replace(/\/+$/, "");
  const apiKey = String(env.STOCKSHIELD_API_KEY || "").trim();
  if (!backend || !apiKey) {
    return failClosed(operation, input, "ZEROEX_BACKEND_NOT_CONFIGURED", "Azure backend proxy is not configured.", "NOT_CONFIGURED");
  }

  let targetUrl;
  try {
    const base = new URL(backend);
    const localDevelopment = base.hostname === "localhost" || base.hostname === "127.0.0.1";
    if (base.protocol !== "https:" && !localDevelopment) throw new Error("HTTPS is required.");
    targetUrl = new URL("/zeroex/" + operation, base);
    for (const [key, value] of Object.entries(validated.params)) {
      targetUrl.searchParams.set(key, value);
    }
  } catch {
    return failClosed(operation, input, "INVALID_BACKEND_URL", "Azure backend URL is invalid.", "ERROR");
  }

  const fetchImpl = options.fetchImpl || fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs || REQUEST_TIMEOUT_MS);

  try {
    const response = await fetchImpl(targetUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "X-API-Key": apiKey
      },
      signal: controller.signal,
      redirect: "error"
    });

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        return failClosed(operation, input, "AZURE_BACKEND_AUTH_FAILED", "Azure backend authentication failed.", "ERROR");
      }
      if (response.status === 429) {
        return failClosed(operation, input, "AZURE_BACKEND_RATE_LIMITED", "Azure backend rate limit was reached.", "RATE_LIMITED");
      }
      return failClosed(
        operation,
        input,
        response.status === 503 ? "ZEROEX_BACKEND_UNAVAILABLE" : "ZEROEX_BACKEND_REQUEST_FAILED",
        response.status === 503 ? "Azure ZeroEx service is unavailable or not configured." : "Azure ZeroEx request failed (HTTP " + response.status + ").",
        response.status === 503 ? "UNAVAILABLE" : "ERROR"
      );
    }

    const contentType = response.headers?.get?.("content-type") || "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return failClosed(operation, input, "INVALID_BACKEND_RESPONSE", "Azure ZeroEx backend returned a non-JSON response.", "ERROR");
    }

    const rawText = await response.text();
    if (typeof rawText !== "string" || rawText.length > MAX_RESPONSE_BYTES) {
      return failClosed(operation, input, "OVERSIZED_BACKEND_RESPONSE", "Azure ZeroEx backend response exceeded the allowed size.", "ERROR");
    }

    let payload;
    try {
      payload = JSON.parse(rawText);
    } catch {
      return failClosed(operation, input, "MALFORMED_BACKEND_JSON", "Azure ZeroEx backend returned malformed JSON.", "ERROR");
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return failClosed(operation, input, "INVALID_BACKEND_PAYLOAD", "Azure ZeroEx backend returned an invalid JSON object.", "ERROR");
    }

    return operation === "price"
      ? normalizeZeroExPriceResponse(payload, validated.params)
      : normalizeZeroExQuoteResponse(payload, validated.params);
  } catch (error) {
    const timedOut = error?.name === "AbortError";
    return failClosed(
      operation,
      input,
      timedOut ? "ZEROEX_BACKEND_TIMEOUT" : "ZEROEX_BACKEND_NETWORK_ERROR",
      timedOut ? "Azure ZeroEx request timed out." : "Azure ZeroEx backend could not be reached.",
      "UNAVAILABLE"
    );
  } finally {
    clearTimeout(timeout);
  }
}
