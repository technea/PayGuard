/**
 * Server-side bridge from the Node.js PayGuard API to the separate FastAPI
 * StockShield service. Only fixed StockShield routes are callable; callers
 * cannot provide upstream URLs or paths.
 */
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const AGENT_STATUSES = new Set(["RISK_DETECTED", "UNVERIFIED", "NO_RISK_SIGNAL_DETECTED"]);
const HEALTH_STATUSES = new Set(["VERIFIED", "UNVERIFIED"]);
const DEFAULT_TIMEOUT_MS = 8000;
const MAX_RESPONSE_BYTES = 1_000_000;

export class StockShieldProxyError extends Error {
  constructor(code, message, statusCode = 502) {
    super(message);
    this.name = "StockShieldProxyError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function getFastApiProxyConfig(env = process.env) {
  const backendUrl = typeof env.STOCKSHIELD_BACKEND_URL === "string"
    ? env.STOCKSHIELD_BACKEND_URL.trim()
    : "";
  const apiKey = typeof env.STOCKSHIELD_API_KEY === "string"
    ? env.STOCKSHIELD_API_KEY.trim()
    : "";
  const configured = Boolean(backendUrl && apiKey);
  return Object.freeze({
    configured,
    status: configured ? "CONFIGURED" : "NOT_CONFIGURED",
    service: "separate-fastapi-stockshield",
    authentication: "X-API-Key",
    readOnly: true
  });
}

function resolveBaseUrl(env = process.env) {
  const raw = typeof env.STOCKSHIELD_BACKEND_URL === "string"
    ? env.STOCKSHIELD_BACKEND_URL.trim()
    : "";
  const apiKey = typeof env.STOCKSHIELD_API_KEY === "string"
    ? env.STOCKSHIELD_API_KEY.trim()
    : "";

  if (!raw || !apiKey) {
    throw new StockShieldProxyError(
      "FASTAPI_NOT_CONFIGURED",
      "StockShield FastAPI backend is not configured.",
      503
    );
  }

  let base;
  try {
    base = new URL(raw.endsWith("/") ? raw : raw + "/");
  } catch {
    throw new StockShieldProxyError(
      "FASTAPI_CONFIGURATION_INVALID",
      "StockShield FastAPI backend configuration is invalid.",
      503
    );
  }

  if (base.username || base.password || base.search || base.hash) {
    throw new StockShieldProxyError(
      "FASTAPI_CONFIGURATION_INVALID",
      "StockShield FastAPI backend configuration is invalid.",
      503
    );
  }

  const production = env.NODE_ENV === "production" || env.VERCEL === "1" ||
    ["production", "prod"].includes(String(env.STOCKSHIELD_ENV || "").trim().toLowerCase());
  const localHost = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if (base.protocol !== "https:" && !(base.protocol === "http:" && localHost && !production)) {
    throw new StockShieldProxyError(
      "FASTAPI_HTTPS_REQUIRED",
      "StockShield FastAPI backend must use HTTPS.",
      503
    );
  }

  return { base, apiKey };
}

function validateAgentPayload(payload, tokenAddress) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
      !AGENT_STATUSES.has(payload.status) ||
      typeof payload.token_address !== "string" ||
      payload.token_address.toLowerCase() !== tokenAddress.toLowerCase() ||
      !Array.isArray(payload.findings) ||
      !Array.isArray(payload.data_quality) ||
      typeof payload.recommendation !== "string" ||
      !payload.evidence || typeof payload.evidence !== "object" ||
      Array.isArray(payload.evidence)) {
    throw new StockShieldProxyError(
      "FASTAPI_SCHEMA_INVALID",
      "StockShield FastAPI returned an invalid inspection response."
    );
  }

  for (const key of ["authenticity", "oracle", "liquidity", "market_manipulation"]) {
    const item = payload.evidence[key];
    if (!item || typeof item !== "object" || Array.isArray(item) || typeof item.status !== "string") {
      throw new StockShieldProxyError(
        "FASTAPI_SCHEMA_INVALID",
        "StockShield FastAPI returned incomplete security evidence."
      );
    }
  }

  const protection = payload.transaction_protection;
  if (!protection || protection.advisory_only !== true || protection.read_only !== true ||
      protection.signing_enabled !== false || protection.transaction_execution_enabled !== false) {
    throw new StockShieldProxyError(
      "FASTAPI_SCHEMA_INVALID",
      "StockShield FastAPI response did not confirm read-only operation."
    );
  }
  return payload;
}

function validateHealthPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
      !HEALTH_STATUSES.has(payload.status) ||
      typeof payload.rpc_available !== "boolean" ||
      payload.expected_chain_id !== 8453 ||
      payload.read_only !== true) {
    throw new StockShieldProxyError(
      "FASTAPI_SCHEMA_INVALID",
      "StockShield FastAPI returned an invalid Base RPC health response."
    );
  }
  if (payload.status === "VERIFIED" && (payload.rpc_available !== true || payload.chain_id !== 8453)) {
    throw new StockShieldProxyError(
      "FASTAPI_SCHEMA_INVALID",
      "StockShield FastAPI returned inconsistent Base RPC health evidence."
    );
  }
  return payload;
}

async function requestJson(path, options = {}) {
  const env = options.env || process.env;
  const { base, apiKey } = resolveBaseUrl(env);
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new StockShieldProxyError("FETCH_UNAVAILABLE", "StockShield FastAPI connection is unavailable.", 503);
  }

  const target = new URL(path.replace(/^\/+/, ""), base);
  const timeoutMs = Math.min(Math.max(Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS, 500), 15000);
  let response;
  try {
    response = await fetchImpl(target, {
      method: "GET",
      headers: {
        accept: "application/json",
        "x-api-key": apiKey
      },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error"
    });
  } catch (error) {
    const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
    throw new StockShieldProxyError(
      timedOut ? "FASTAPI_TIMEOUT" : "FASTAPI_UNAVAILABLE",
      timedOut
        ? "StockShield FastAPI request timed out."
        : "StockShield FastAPI backend is unavailable.",
      timedOut ? 504 : 503
    );
  }

  if (!response.ok) {
    if (response.status === 422) {
      throw new StockShieldProxyError("FASTAPI_REJECTED_REQUEST", "StockShield FastAPI rejected the inspection request.", 422);
    }
    if (response.status === 429) {
      throw new StockShieldProxyError("FASTAPI_RATE_LIMITED", "StockShield FastAPI rate limit was reached.", 429);
    }
    if (response.status === 503) {
      throw new StockShieldProxyError("FASTAPI_UNAVAILABLE", "StockShield FastAPI backend is temporarily unavailable.", 503);
    }
    if (response.status === 504) {
      throw new StockShieldProxyError("FASTAPI_TIMEOUT", "StockShield FastAPI request timed out.", 504);
    }
    throw new StockShieldProxyError(
      response.status === 401 || response.status === 403
        ? "FASTAPI_AUTHENTICATION_FAILED"
        : "FASTAPI_UPSTREAM_ERROR",
      "StockShield FastAPI could not complete the request.",
      502
    );
  }

  let raw;
  try {
    raw = await response.text();
  } catch {
    throw new StockShieldProxyError("FASTAPI_RESPONSE_INVALID", "StockShield FastAPI response could not be read.");
  }
  if (Buffer.byteLength(raw, "utf8") > MAX_RESPONSE_BYTES) {
    throw new StockShieldProxyError("FASTAPI_RESPONSE_TOO_LARGE", "StockShield FastAPI response exceeded the allowed size.");
  }

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new StockShieldProxyError("FASTAPI_JSON_INVALID", "StockShield FastAPI returned malformed JSON.");
  }
  return payload;
}

export async function inspectFastApiStockToken(input = {}, options = {}) {
  const tokenAddress = input?.contractAddress;
  if (typeof tokenAddress !== "string" || !ADDRESS_RE.test(tokenAddress)) {
    throw new StockShieldProxyError(
      "INVALID_CONTRACT_ADDRESS",
      "A valid Base token contract address is required.",
      422
    );
  }
  if (input.chainId !== undefined && Number(input.chainId) !== 8453) {
    throw new StockShieldProxyError("UNSUPPORTED_CHAIN", "StockShield supports Base Mainnet only (8453).", 422);
  }
  const symbol = typeof input.symbol === "string" ? input.symbol.trim() : "";
  if (symbol.length > 32) {
    throw new StockShieldProxyError("INVALID_SYMBOL", "Token symbol must be 32 characters or fewer.", 422);
  }
  const suffix = symbol ? "?symbol=" + encodeURIComponent(symbol) : "";
  const payload = await requestJson(
    "stockshield/agent/inspect/" + encodeURIComponent(tokenAddress) + suffix,
    options
  );
  return validateAgentPayload(payload, tokenAddress);
}

export async function getFastApiBaseRpcHealth(options = {}) {
  const payload = await requestJson("stockshield/base/rpc-health", options);
  return validateHealthPayload(payload);
}
