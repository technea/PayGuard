/**
 * PayGuard 0x Trade Analytics API Integration (Optional, Read-Only Historical Analytics)
 *
 * Integrates the official 0x Trade Analytics API v2:
 *   GET /trade-analytics/swap    — historical 0x Swap API trades
 *   GET /trade-analytics/gasless — historical 0x Gasless API trades
 *
 * Official supported query parameters: cursor, startTimestamp, endTimestamp
 * (chainId, taker, sellToken, buyToken are NOT supported server-side filter params)
 *
 * Security & Architecture Boundaries:
 * - Strictly read-only, non-custodial, historical analytics ONLY.
 * - Never accesses private keys; never signs, approves, submits, or executes transactions.
 * - CRITICAL: Trade Analytics is a historical reporting data source, NOT a real-time
 *   transaction security oracle. Its results MUST NOT independently determine or override
 *   PASS, BLOCK, ALLOW, WARN, or any PayGuard core security verdict.
 * - Disabled by default via feature flags; fails closed when disabled or unconfigured.
 * - API keys read exclusively from trusted server config; never exposed in logs or responses.
 * - Finalization: 0x publishes a 48-hour data-finalization policy. This is a PROVIDER POLICY,
 *   not a per-record field. All records with complete core fields are marked PROVISIONAL until
 *   the caller has reason to believe the 48-hour window has elapsed. We never infer finality
 *   from undocumented raw record fields.
 */

const ZEROEX_API_BASE_URL   = "https://api.0x.org";
const ZEROEX_API_VERSION    = "v2";
const SUPPORTED_CHAIN_ID    = "8453"; // Base Mainnet default
const DEFAULT_TIMEOUT_MS    = 8000;
const MAX_RESPONSE_BYTES    = 512 * 1024; // 512 KB
const DEFAULT_MAX_RETRIES   = 1;
const DEFAULT_MAX_PAGES     = 10;
const MAX_ALLOWED_PAGES     = 25;

// Supported outbound query parameter keys (official documented set)
// chainId, taker, sellToken, buyToken are NOT supported server-side filter params.
const SUPPORTED_QUERY_PARAMS = Object.freeze(["cursor", "startTimestamp", "endTimestamp"]);

const TRADE_ANALYTICS_ENDPOINTS = Object.freeze({
  SWAP:    "/trade-analytics/swap",
  GASLESS: "/trade-analytics/gasless"
});

// Allowed caller-supplied swap input keys (stripped of all control/config fields)
const ALLOWED_ANALYTICS_INPUT_KEYS = new Set([
  "tradeType",
  "startTimestamp",
  "endTimestamp",
  "cursor",
  "maxPages"
]);

const ADDRESS_REGEX      = /^0x[0-9a-fA-F]{40}$/i;
const TX_HASH_REGEX      = /^0x[0-9a-fA-F]{64}$/i;
const NON_NEGATIVE_INT   = /^[0-9]+$/;
const POSITIVE_INT       = /^[1-9][0-9]*$/;

function isRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function parseEnvBoolean(value, defaultValue = false) {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return defaultValue;
  const n = value.trim().toLowerCase();
  if (n === "true" || n === "1" || n === "yes") return true;
  if (n === "false" || n === "0" || n === "no" || n === "") return false;
  return defaultValue;
}

function redactSecret(text, secret) {
  if (typeof text !== "string") return "";
  if (!secret || typeof secret !== "string" || secret.length < 4) return text;
  return text.split(secret).join("[REDACTED]");
}

function normalizeAddress(value) {
  if (typeof value !== "string") return null;
  const t = value.trim();
  return ADDRESS_REGEX.test(t) ? t.toLowerCase() : null;
}

function normalizeTxHash(value) {
  if (typeof value !== "string") return null;
  const t = value.trim();
  return TX_HASH_REGEX.test(t) ? t.toLowerCase() : null;
}

function normalizeStringOrNull(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") {
    const t = value.trim();
    return t.length > 0 ? t : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "bigint") return value.toString();
  return null;
}

function normalizeIntegerOrNull(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === "number" && Number.isFinite(value)) return Math.floor(value);
  if (typeof value === "string") {
    const n = Number(value.trim());
    if (Number.isFinite(n)) return Math.floor(n);
  }
  return null;
}

/**
 * Strips any untrusted control/configuration keys from caller-supplied input.
 * Prevents feature-flag bypass, SSRF baseUrl injection, or apiKey/fetchImpl injection.
 */
function sanitizeZeroExAnalyticsInput(input) {
  if (!isRecord(input)) return {};
  const clean = {};
  for (const key of ALLOWED_ANALYTICS_INPUT_KEYS) {
    if (Object.prototype.hasOwnProperty.call(input, key) && input[key] !== undefined) {
      clean[key] = input[key];
    }
  }
  return clean;
}

function parseTimestampSeconds(value) {
  if (value === undefined || value === null || value === "") {
    return { provided: false, valid: true, value: null };
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) return { provided: true, valid: false, value: null };
    return { provided: true, valid: true, value };
  }
  if (typeof value === "string") {
    const t = value.trim();
    if (!t) return { provided: false, valid: true, value: null };
    if (NON_NEGATIVE_INT.test(t)) {
      const n = Number(t);
      if (!Number.isSafeInteger(n) || n < 0) return { provided: true, valid: false, value: null };
      return { provided: true, valid: true, value: n };
    }
    const ms = Date.parse(t);
    if (!Number.isNaN(ms) && ms >= 0) {
      return { provided: true, valid: true, value: Math.floor(ms / 1000) };
    }
    return { provided: true, valid: false, value: null };
  }
  return { provided: true, valid: false, value: null };
}

function resolveBaseUrl(trustedOptions = {}) {
  const raw = trustedOptions.baseUrl || ZEROEX_API_BASE_URL;
  try {
    const parsed = new URL(raw);
    const isOfficial = parsed.protocol === "https:" && parsed.hostname.toLowerCase() === "api.0x.org";
    const isLocalTest =
      trustedOptions.allowLocalhostForTests === true &&
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
    if (!isOfficial && !isLocalTest) return { valid: false, baseUrl: null };
    return { valid: true, baseUrl: parsed.origin };
  } catch {
    return { valid: false, baseUrl: null };
  }
}

/**
 * Returns non-sensitive configuration status. Never exposes API keys.
 */
function getZeroExTradeAnalyticsConfigStatus(trustedOptions = {}) {
  const env = trustedOptions.env || process.env;
  const enabled        = parseEnvBoolean(trustedOptions.enabled        ?? env?.PAYGUARD_ZEROEX_ANALYTICS_ENABLED,         false);
  const swapEnabled    = parseEnvBoolean(trustedOptions.swapEnabled    ?? env?.PAYGUARD_ZEROEX_ANALYTICS_SWAP_ENABLED,    false);
  const gaslessEnabled = parseEnvBoolean(trustedOptions.gaslessEnabled ?? env?.PAYGUARD_ZEROEX_ANALYTICS_GASLESS_ENABLED, false);
  const apiKey         = trustedOptions.apiKey ?? env?.ZEROEX_API_KEY ?? "";
  const hasApiKey      = typeof apiKey === "string" && apiKey.trim().length > 0;
  const baseUrlCheck   = resolveBaseUrl(trustedOptions);

  return {
    enabled,
    swapEnabled,
    gaslessEnabled,
    hasApiKey,
    baseUrl:                 baseUrlCheck.valid ? baseUrlCheck.baseUrl : null,
    apiVersion:              ZEROEX_API_VERSION,
    defaultChainId:          SUPPORTED_CHAIN_ID,
    supportedQueryParams:    SUPPORTED_QUERY_PARAMS,
    historicalAnalyticsOnly: true,
    securityVerdictCapable:  false
  };
}

/**
 * Validates and normalizes Trade Analytics query parameters.
 *
 * NOTE: Only cursor, startTimestamp, endTimestamp are sent to the API.
 * chainId, taker, sellToken, buyToken are not supported server-side filters.
 */
function validateAnalyticsQuery(rawInput = {}) {
  const input  = sanitizeZeroExAnalyticsInput(rawInput);
  const errors = [];

  const startCheck = parseTimestampSeconds(input.startTimestamp);
  if (!startCheck.valid) {
    errors.push({ code: "INVALID_START_TIMESTAMP", message: "startTimestamp must be a valid non-negative Unix timestamp or ISO date." });
  }

  const endCheck = parseTimestampSeconds(input.endTimestamp);
  if (!endCheck.valid) {
    errors.push({ code: "INVALID_END_TIMESTAMP", message: "endTimestamp must be a valid non-negative Unix timestamp or ISO date." });
  }

  if (startCheck.valid && endCheck.valid && startCheck.provided && endCheck.provided &&
      startCheck.value > endCheck.value) {
    errors.push({ code: "INVALID_TIMESTAMP_RANGE", message: "startTimestamp must be <= endTimestamp." });
  }

  let cursor = null;
  if (input.cursor !== undefined && input.cursor !== null && input.cursor !== "") {
    if (typeof input.cursor !== "string" || input.cursor.trim().length === 0 || input.cursor.length > 1024) {
      errors.push({ code: "INVALID_CURSOR", message: "cursor must be a non-empty string up to 1024 characters." });
    } else {
      cursor = input.cursor.trim();
    }
  }

  let maxPages = 1;
  if (input.maxPages !== undefined && input.maxPages !== null) {
    const parsed = Number(input.maxPages);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_ALLOWED_PAGES) {
      errors.push({ code: "INVALID_MAX_PAGES", message: `maxPages must be an integer between 1 and ${MAX_ALLOWED_PAGES}.` });
    } else {
      maxPages = parsed;
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    params: {
      startTimestamp: startCheck.value,
      endTimestamp:   endCheck.value,
      cursor,
      maxPages
    }
  };
}

function normalizeFeeEntry(entry) {
  if (!isRecord(entry)) return null;
  const token     = normalizeAddress(entry.token) || normalizeStringOrNull(entry.token);
  const amount    = normalizeStringOrNull(entry.amount);
  const amountUsd = normalizeStringOrNull(entry.amountUsd ?? entry.usdAmount ?? entry.usd);
  const recipient = normalizeAddress(entry.recipient) || normalizeStringOrNull(entry.recipient);
  if (token === null && amount === null && amountUsd === null && recipient === null) return null;
  return { token, amount, amountUsd, recipient };
}

function normalizeFees(rawFees) {
  if (!isRecord(rawFees)) return null;
  const integratorFee  = normalizeFeeEntry(rawFees.integratorFee);
  const integratorFees = Array.isArray(rawFees.integratorFees)
    ? rawFees.integratorFees.map(normalizeFeeEntry).filter(Boolean)
    : [];
  const zeroExFee      = normalizeFeeEntry(rawFees.zeroExFee);
  return { integratorFee, integratorFees, zeroExFee };
}

function normalizeTokensArray(rawTokens) {
  if (!Array.isArray(rawTokens)) return [];
  const out = [];
  for (const item of rawTokens) {
    if (!isRecord(item)) continue;
    const address = normalizeAddress(item.address) || normalizeStringOrNull(item.address);
    const symbol  = normalizeStringOrNull(item.symbol);
    if (address === null && symbol === null) continue;
    out.push({ address, symbol });
  }
  return out;
}

function findTokenSymbol(tokens, tokenAddress) {
  if (!tokenAddress || !Array.isArray(tokens)) return null;
  const target = tokenAddress.toLowerCase();
  const match = tokens.find((t) => typeof t.address === "string" && t.address.toLowerCase() === target);
  return match ? match.symbol : null;
}

/**
 * Determines finalization status conservatively.
 *
 * 0x publishes a 48-hour data-finalization policy (a provider-level SLA).
 * This is NOT a per-record field; individual records carry no documented
 * `finalized` or `status` finality flag. We never infer finality from
 * undocumented raw record properties.
 *
 * Policy: If a clock is provided, records >= 48h old are labelled
 * POLICY_FINALIZED (policy-derived, not provider-confirmed). Otherwise
 * PROVISIONAL is used conservatively.
 */
function determineFinalization(timestamp, coreFieldsPresent, nowMs) {
  if (!coreFieldsPresent) {
    return {
      recordStatus: "INCOMPLETE",
      finalizationStatus: "INCOMPLETE",
      dataFreshness: "HISTORICAL_INCOMPLETE",
      providerConfirmedFinality: false
    };
  }

  if (typeof nowMs === "number" && typeof timestamp === "number" && timestamp > 0) {
    const ageSeconds = Math.floor(nowMs / 1000) - timestamp;
    const FORTY_EIGHT_HOURS = 48 * 60 * 60;
    if (ageSeconds >= FORTY_EIGHT_HOURS) {
      return {
        recordStatus:              "POLICY_FINALIZED",
        finalizationStatus:        "POLICY_FINALIZED",
        dataFreshness:             "HISTORICAL_POLICY_FINALIZED",
        providerConfirmedFinality: false
      };
    }
  }

  return {
    recordStatus: "PROVISIONAL",
    finalizationStatus: "PROVISIONAL",
    dataFreshness: "HISTORICAL_PROVISIONAL",
    providerConfirmedFinality: false
  };
}

/**
 * Normalizes a single 0x Trade Analytics trade record into PayGuard's consistent structure.
 * Only documented official OpenAPI schema fields are mapped. Unknown optional fields are
 * preserved in `extraFields` when `options.preserveExtra === true`.
 * Missing fields are null (or [] for arrays) — never fabricated.
 */
function normalizeTradeAnalyticsRecord(rawTrade, tradeType = "swap", options = {}) {
  const nowMs = typeof options.nowMs === "number" ? options.nowMs : Date.now();

  if (!isRecord(rawTrade)) {
    return {
      provider: "0x-trade-analytics", tradeType,
      chainId: null, chainName: null, transactionHash: null, blockNumber: null,
      timestamp: null, timestampIso: null, taker: null,
      sellToken: null, buyToken: null, sellTokenSymbol: null, buyTokenSymbol: null,
      sellAmount: null, buyAmount: null, tokens: [], volumeUsd: null,
      slippageBps: null, fees: null, gasUsed: null,
      protocolVersion: null, tradeId: null, zid: null, service: null, appName: null,
      recordStatus: "INCOMPLETE", finalizationStatus: "INCOMPLETE",
      dataFreshness: "HISTORICAL_INCOMPLETE", providerConfirmedFinality: false
    };
  }

  // --- Documented fields per official 0x Trade Analytics v2 OpenAPI schema ---
  const chainId         = normalizeIntegerOrNull(rawTrade.chainId);
  const chainName       = normalizeStringOrNull(rawTrade.chainName);
  const txHash          = normalizeTxHash(rawTrade.transactionHash ?? rawTrade.txHash);
  const blockNumber     = normalizeStringOrNull(rawTrade.blockNumber);
  const tsCheck         = parseTimestampSeconds(rawTrade.timestamp ?? rawTrade.blockTimestamp);
  const timestamp       = tsCheck.provided && tsCheck.valid ? tsCheck.value : null;
  const timestampIso    = timestamp !== null ? new Date(timestamp * 1000).toISOString() : null;
  const taker           = normalizeAddress(rawTrade.taker);
  const sellToken       = normalizeAddress(rawTrade.sellToken) || normalizeStringOrNull(rawTrade.sellToken);
  const buyToken        = normalizeAddress(rawTrade.buyToken) || normalizeStringOrNull(rawTrade.buyToken);
  const tokens          = normalizeTokensArray(rawTrade.tokens);
  const sellTokenSymbol = findTokenSymbol(tokens, sellToken);
  const buyTokenSymbol  = findTokenSymbol(tokens, buyToken);
  const sellAmount      = normalizeStringOrNull(rawTrade.sellAmount);
  const buyAmount       = normalizeStringOrNull(rawTrade.buyAmount);
  const volumeUsd       = normalizeStringOrNull(rawTrade.volumeUsd);
  const slippageBps     = normalizeStringOrNull(rawTrade.slippageBps);
  const fees            = normalizeFees(rawTrade.fees);
  const gasUsed         = normalizeStringOrNull(rawTrade.gasUsed);
  const protocolVersion = normalizeStringOrNull(rawTrade.protocolVersion);
  const tradeId         = normalizeIntegerOrNull(rawTrade.tradeId);
  const zid             = normalizeStringOrNull(rawTrade.zid);
  const service         = normalizeStringOrNull(rawTrade.service);
  const appName         = normalizeStringOrNull(rawTrade.appName);

  // Core fields needed to consider a record structurally complete
  const coreFieldsPresent = Boolean(txHash && sellToken && buyToken && sellAmount !== null && buyAmount !== null);
  const statusMeta        = determineFinalization(timestamp, coreFieldsPresent, nowMs);

  const record = {
    provider:  "0x-trade-analytics",
    tradeType,
    chainId,
    chainName,
    transactionHash: txHash,
    blockNumber,
    timestamp,
    timestampIso,
    taker,
    sellToken,
    buyToken,
    sellTokenSymbol,
    buyTokenSymbol,
    sellAmount,
    buyAmount,
    tokens,
    volumeUsd,
    slippageBps,
    fees,
    gasUsed,
    protocolVersion,
    tradeId,
    zid,
    service,
    appName,
    ...statusMeta
  };

  if (options.preserveExtra === true) {
    const knownKeys = new Set([
      "chainId", "chainName", "transactionHash", "txHash", "blockNumber",
      "timestamp", "blockTimestamp", "taker", "sellToken", "buyToken",
      "sellAmount", "buyAmount", "tokens", "volumeUsd", "slippageBps", "fees",
      "gasUsed", "protocolVersion", "tradeId", "zid", "service", "appName"
    ]);
    const extra = {};
    for (const k of Object.keys(rawTrade)) {
      if (!knownKeys.has(k)) extra[k] = rawTrade[k];
    }
    if (Object.keys(extra).length > 0) record.extraFields = extra;
  }

  return record;
}

function buildAnalyticsSummary(trades) {
  let provisionalCount = 0, incompleteCount = 0, policyFinalizedCount = 0;
  const tokenSet = new Set();

  for (const t of trades) {
    if (t.finalizationStatus === "POLICY_FINALIZED") policyFinalizedCount++;
    else if (t.finalizationStatus === "PROVISIONAL")  provisionalCount++;
    else                                               incompleteCount++;

    if (t.sellToken) tokenSet.add(t.sellToken);
    if (t.buyToken)  tokenSet.add(t.buyToken);
  }

  return {
    totalTrades: trades.length,
    policyFinalizedCount,
    provisionalCount,
    incompleteCount,
    uniqueTokenCount: tokenSet.size
  };
}

function buildResultEnvelope({ tradeType, endpoint, dataStatus, trades = [], pagination = null,
    findings = [], reasonCodes = [], httpStatus = null }) {
  return {
    provider: "0x-trade-analytics",
    endpoint,
    tradeType,
    dataStatus,
    httpStatus,
    trades,
    summary: buildAnalyticsSummary(trades),
    pagination: pagination || {
      pagesFetched: 0, nextCursor: null, hasMore: false,
      truncatedByPageLimit: false, duplicateCursorStopped: false
    },
    findings,
    reasonCodes,
    readOnly:                true,
    historicalAnalyticsOnly: true,
    securityVerdictCapable:  false
  };
}

async function readBoundedText(response, maxBytes) {
  const cl = response.headers?.get?.("content-length");
  if (cl) {
    const declared = Number(cl);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, code: "OVERSIZED_RESPONSE", text: null };
    }
  }

  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false, code: "OVERSIZED_RESPONSE", text: null };
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock?.();
    }
    const merged = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { merged.set(c, off); off += c.byteLength; }
    return { ok: true, code: null, text: new TextDecoder().decode(merged) };
  }

  const text = await response.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    return { ok: false, code: "OVERSIZED_RESPONSE", text: null };
  }
  return { ok: true, code: null, text };
}

/**
 * Builds the outbound API URL with ONLY officially supported query parameters:
 *   cursor, startTimestamp, endTimestamp
 * chainId, taker, sellToken, buyToken are intentionally excluded.
 */
function buildEndpointUrl(baseUrl, endpointPath, params, cursorOverride) {
  const url = new URL(endpointPath, baseUrl);
  if (params.startTimestamp !== null && params.startTimestamp !== undefined) {
    url.searchParams.set("startTimestamp", String(params.startTimestamp));
  }
  if (params.endTimestamp !== null && params.endTimestamp !== undefined) {
    url.searchParams.set("endTimestamp", String(params.endTimestamp));
  }
  const activeCursor = cursorOverride !== undefined ? cursorOverride : params.cursor;
  if (activeCursor) url.searchParams.set("cursor", activeCursor);
  return url;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function requestSinglePage(endpointPath, params, cursor, trustedOptions, apiKey, baseUrl) {
  const fetchImpl = trustedOptions.fetchImpl || globalThis.fetch;
  const timeoutMs = Number.isFinite(trustedOptions.timeoutMs) && trustedOptions.timeoutMs > 0
    ? trustedOptions.timeoutMs : DEFAULT_TIMEOUT_MS;
  const maxRetries = Number.isInteger(trustedOptions.maxRetries) && trustedOptions.maxRetries >= 0
    ? Math.min(trustedOptions.maxRetries, 2) : DEFAULT_MAX_RETRIES;

  const url        = buildEndpointUrl(baseUrl, endpointPath, params, cursor);
  let lastError    = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer      = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(url.toString(), {
        method:  "GET",
        headers: { "0x-api-key": apiKey, "0x-version": ZEROEX_API_VERSION, "Accept": "application/json" },
        signal:  controller.signal
      });
      clearTimeout(timer);

      const status = response.status;

      if (status === 400) {
        return { ok: false, dataStatus: "INVALID_REQUEST",   code: "BAD_REQUEST",          httpStatus: status,
          message: "0x Trade Analytics rejected the request (HTTP 400)." };
      }
      if (status === 401 || status === 403) {
        return { ok: false, dataStatus: "UNAVAILABLE",        code: "AUTH_FAILED",           httpStatus: status,
          message: `0x Trade Analytics authentication failed (HTTP ${status}).` };
      }
      if (status === 404) {
        return { ok: false, dataStatus: "UNAVAILABLE",        code: "ENDPOINT_NOT_FOUND",    httpStatus: status,
          message: "0x Trade Analytics endpoint not found (HTTP 404)." };
      }
      if (status === 429) {
        const ra = response.headers?.get?.("retry-after") || null;
        return { ok: false, dataStatus: "RATE_LIMITED",       code: "RATE_LIMITED",          httpStatus: status,
          retryAfter: ra,
          message: ra ? `Rate limited (HTTP 429, Retry-After: ${ra}).` : "Rate limited (HTTP 429)." };
      }
      if (status >= 500) {
        const retryable = status === 502 || status === 503 || status === 504;
        if (retryable && attempt < maxRetries) {
          await sleep(100 * (attempt + 1));
          continue;
        }
        return { ok: false, dataStatus: "UNAVAILABLE",        code: "UPSTREAM_ERROR",        httpStatus: status,
          message: `0x Trade Analytics upstream error (HTTP ${status}).` };
      }
      if (!response.ok) {
        return { ok: false, dataStatus: "UNAVAILABLE",        code: "HTTP_ERROR",            httpStatus: status,
          message: `Unexpected HTTP ${status}.` };
      }

      const bodyResult = await readBoundedText(response, MAX_RESPONSE_BYTES);
      if (!bodyResult.ok) {
        return { ok: false, dataStatus: "UNAVAILABLE",        code: bodyResult.code,         httpStatus: status,
          message: "0x Trade Analytics response exceeded size limit." };
      }

      let parsed;
      try { parsed = JSON.parse(bodyResult.text); }
      catch {
        return { ok: false, dataStatus: "MALFORMED_RESPONSE", code: "MALFORMED_JSON",        httpStatus: status,
          message: "0x Trade Analytics returned invalid JSON." };
      }

      if (!isRecord(parsed) || !Array.isArray(parsed.trades)) {
        return { ok: false, dataStatus: "MALFORMED_RESPONSE", code: "MALFORMED_PROVIDER_RESPONSE", httpStatus: status,
          message: "0x Trade Analytics response missing required 'trades' array." };
      }

      const nextCursor = typeof parsed.nextCursor === "string" && parsed.nextCursor.trim().length > 0
        ? parsed.nextCursor.trim() : null;

      return { ok: true, httpStatus: status, trades: parsed.trades, nextCursor };
    } catch (err) {
      clearTimeout(timer);
      const isTimeout = err?.name === "AbortError" || /abort|timeout/i.test(String(err?.message || ""));
      if (isTimeout) {
        return { ok: false, dataStatus: "UNAVAILABLE", code: "REQUEST_TIMEOUT", httpStatus: null,
          message: `Request timed out after ${timeoutMs}ms.` };
      }
      lastError = redactSecret(String(err?.message || err), apiKey);
      if (attempt < maxRetries) { await sleep(100 * (attempt + 1)); continue; }
    }
  }

  return { ok: false, dataStatus: "UNAVAILABLE", code: "NETWORK_ERROR", httpStatus: null,
    message: `Network failure: ${lastError || "unknown error"}` };
}

async function executeTradeAnalyticsQuery(tradeType, endpointPath, rawInput = {}, trustedOptions = {}) {
  const findings    = [];
  const reasonCodes = [];
  const addFinding  = (code, severity, message) => {
    findings.push({ code, severity, message });
    if (!reasonCodes.includes(code)) reasonCodes.push(code);
  };

  const config               = getZeroExTradeAnalyticsConfigStatus(trustedOptions);
  const endpointFlagEnabled  = tradeType === "gasless" ? config.gaslessEnabled : config.swapEnabled;

  if (!config.enabled || !endpointFlagEnabled) {
    addFinding("ZEROEX_ANALYTICS_DISABLED", "info",
      `0x Trade Analytics (${tradeType}) is disabled by server configuration.`);
    return buildResultEnvelope({ tradeType, endpoint: endpointPath, dataStatus: "DISABLED", findings, reasonCodes });
  }

  const baseUrlCheck = resolveBaseUrl(trustedOptions);
  if (!baseUrlCheck.valid) {
    addFinding("INVALID_BASE_URL", "high", "Configured baseUrl is not permitted.");
    return buildResultEnvelope({ tradeType, endpoint: endpointPath, dataStatus: "MISCONFIGURED", findings, reasonCodes });
  }

  const env    = trustedOptions.env || process.env;
  const apiKey = typeof (trustedOptions.apiKey ?? env?.ZEROEX_API_KEY) === "string"
    ? (trustedOptions.apiKey ?? env?.ZEROEX_API_KEY).trim() : "";

  if (!apiKey) {
    addFinding("MISSING_API_KEY", "medium", "ZEROEX_API_KEY is not configured.");
    return buildResultEnvelope({ tradeType, endpoint: endpointPath, dataStatus: "UNCONFIGURED", findings, reasonCodes });
  }

  const validation = validateAnalyticsQuery(rawInput);
  if (!validation.valid) {
    for (const e of validation.errors) addFinding(e.code, "medium", e.message);
    return buildResultEnvelope({ tradeType, endpoint: endpointPath, dataStatus: "INVALID_INPUT", findings, reasonCodes });
  }

  const { params } = validation;
  const maxPages   = trustedOptions.paginate === true
    ? Math.min(params.maxPages > 1 ? params.maxPages : DEFAULT_MAX_PAGES, MAX_ALLOWED_PAGES)
    : params.maxPages;

  const seenCursors  = new Set();
  if (params.cursor) seenCursors.add(params.cursor);

  let currentCursor          = params.cursor;
  let pagesFetched           = 0;
  let nextCursor             = null;
  let truncatedByPageLimit   = false;
  let duplicateCursorStopped = false;
  let lastHttpStatus         = null;
  const allNormalized        = [];

  // Clock for age-based finalization policy (injectable for deterministic tests)
  const nowMs = typeof trustedOptions.nowMs === "number" ? trustedOptions.nowMs : Date.now();
  const normalizeOptions = { nowMs, preserveExtra: trustedOptions.preserveExtra === true };

  while (pagesFetched < maxPages) {
    const pageResult = await requestSinglePage(
      endpointPath, params, currentCursor, trustedOptions, apiKey, baseUrlCheck.baseUrl
    );

    if (!pageResult.ok) {
      addFinding(pageResult.code, "medium", pageResult.message);
      return buildResultEnvelope({
        tradeType, endpoint: endpointPath,
        dataStatus:  pagesFetched > 0 ? "PARTIAL" : pageResult.dataStatus,
        trades:      allNormalized,
        pagination: {
          pagesFetched, nextCursor: currentCursor,
          hasMore: Boolean(currentCursor), truncatedByPageLimit: false, duplicateCursorStopped: false
        },
        findings, reasonCodes, httpStatus: pageResult.httpStatus
      });
    }

    pagesFetched++;
    lastHttpStatus = pageResult.httpStatus;

    for (const raw of pageResult.trades) {
      allNormalized.push(normalizeTradeAnalyticsRecord(raw, tradeType, normalizeOptions));
    }

    nextCursor = pageResult.nextCursor;
    if (!nextCursor) break;

    if (seenCursors.has(nextCursor)) {
      duplicateCursorStopped = true;
      addFinding("DUPLICATE_CURSOR_DETECTED", "medium",
        "Pagination halted: provider returned a duplicate cursor.");
      break;
    }
    seenCursors.add(nextCursor);
    currentCursor = nextCursor;

    if (pagesFetched >= maxPages) { truncatedByPageLimit = true; break; }
  }

  addFinding("HISTORICAL_ANALYTICS_ONLY", "info",
    "Trade Analytics returns historical execution records. 0x applies a 48-hour data-finalization policy; " +
    "records within that window are PROVISIONAL. Do not use as a real-time security verdict.");

  return buildResultEnvelope({
    tradeType, endpoint: endpointPath, dataStatus: "AVAILABLE",
    trades: allNormalized,
    pagination: {
      pagesFetched, nextCursor, hasMore: Boolean(nextCursor) && !duplicateCursorStopped,
      truncatedByPageLimit, duplicateCursorStopped
    },
    findings, reasonCodes, httpStatus: lastHttpStatus
  });
}

/** Fetches historical 0x Swap API trades via GET /trade-analytics/swap. */
async function fetchZeroExSwapTrades(input = {}, trustedOptions = {}) {
  return executeTradeAnalyticsQuery("swap", TRADE_ANALYTICS_ENDPOINTS.SWAP, input, trustedOptions);
}

/** Fetches historical 0x Gasless API trades via GET /trade-analytics/gasless. */
async function fetchZeroExGaslessTrades(input = {}, trustedOptions = {}) {
  return executeTradeAnalyticsQuery("gasless", TRADE_ANALYTICS_ENDPOINTS.GASLESS, input, trustedOptions);
}



module.exports = {
  ZEROEX_API_BASE_URL,
  ZEROEX_API_VERSION,
  SUPPORTED_CHAIN_ID,
  DEFAULT_TIMEOUT_MS,
  MAX_RESPONSE_BYTES,
  DEFAULT_MAX_RETRIES,
  DEFAULT_MAX_PAGES,
  MAX_ALLOWED_PAGES,
  TRADE_ANALYTICS_ENDPOINTS,
  SUPPORTED_QUERY_PARAMS,
  sanitizeZeroExAnalyticsInput,
  validateAnalyticsQuery,
  getZeroExTradeAnalyticsConfigStatus,
  normalizeTradeAnalyticsRecord,
  fetchZeroExSwapTrades,
  fetchZeroExGaslessTrades,
  default: {
    ZEROEX_API_BASE_URL,
    ZEROEX_API_VERSION,
    SUPPORTED_CHAIN_ID,
    DEFAULT_TIMEOUT_MS,
    MAX_RESPONSE_BYTES,
    DEFAULT_MAX_RETRIES,
    DEFAULT_MAX_PAGES,
    MAX_ALLOWED_PAGES,
    TRADE_ANALYTICS_ENDPOINTS,
    SUPPORTED_QUERY_PARAMS,
    sanitizeZeroExAnalyticsInput,
    validateAnalyticsQuery,
    getZeroExTradeAnalyticsConfigStatus,
    normalizeTradeAnalyticsRecord,
    fetchZeroExSwapTrades,
    fetchZeroExGaslessTrades
  }
};
