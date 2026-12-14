const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const REQUEST_TIMEOUT_MS = 50_000;

const OPERATIONS = {
  inspect: address => `/stockshield/agent/inspect/${encodeURIComponent(address)}`,
  nav: address => `/stockshield/nav/${encodeURIComponent(address)}`,
  rpcHealth: () => "/stockshield/base/rpc-health",
  discovery: () => "/stockshield/discovery?limit=50",
  market: address => `/stockshield/market/${encodeURIComponent(address)}`,
  liquidity: address => `/stockshield/liquidity/${encodeURIComponent(address)}`,
  liquidityProbe: address => `/stockshield/liquidity-probe/${encodeURIComponent(address)}`,
  oracle: address => `/stockshield/oracle/${encodeURIComponent(address)}`,
  marketManipulation: address => `/stockshield/market-manipulation/${encodeURIComponent(address)}`,
  authenticity: address => `/stockshield/authenticity/${encodeURIComponent(address)}`,
  top10: () => "/stockshield/discovery/top10",
  afterbookTape: () => "/stockshield/afterbook/tape",
  afterbookBasisStats: () => "/stockshield/afterbook/basis-stats",
  contractSecurity: address => `/stockshield/contract-security/${encodeURIComponent(address)}`,
  chat: () => "/stockshield/agent/chat",
  search: query => `/stockshield/agent/search?q=${encodeURIComponent(query)}`,
  suggest: query => `/stockshield/agent/suggest?q=${encodeURIComponent(query)}&limit=100`
};

const OVERALL_STATUSES = new Set(["RISK_DETECTED", "REVIEW", "UNVERIFIED", "NO_RISK_SIGNAL_DETECTED", "NEEDS_SELECTION", "NOT_FOUND_IN_COINBASE_DIRECTORY"]);
const RISK_LEVELS = new Set(["HIGH", "MEDIUM", "REVIEW", "UNVERIFIED", "LOW_NO_SIGNAL"]);
const ALLOWED_TOOLS = new Set(["identify_token", "verify_issuer", "check_liquidity", "check_nav", "analyze_manipulation", "audit_contract"]);
const EVIDENCE_KEYS = ["authenticity", "oracle", "liquidity", "market_manipulation"];
const SOURCE_STATUSES = {
  authenticity: ["VERIFIED", "SUSPICIOUS_SYMBOL_MISMATCH", "SUSPICIOUS_POSSIBLE_IMPERSONATION", "UNVERIFIED"],
  oracle: ["UNVERIFIED", "ORACLE_STALE", "PRICE_ORACLE_RISK", "NO_DIVERGENCE_DETECTED", "NOT_APPLICABLE"],
  liquidity: ["UNVERIFIED", "LOW_LIQUIDITY", "ZERO_LIQUIDITY_REPORTED", "LIQUIDITY_CONCENTRATION_RISK", "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS"],
  market_manipulation: ["UNVERIFIED", "POSSIBLE_MANIPULATION_SIGNAL", "NO_ABNORMAL_MARKET_SIGNAL"]
};

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isString = value => typeof value === "string";
const isStringArray = value => Array.isArray(value) && value.every(isString);
const isNumberOrNull = value => value === null || (typeof value === "number" && Number.isFinite(value));

function validEvidenceSource(name, value) {
  if (!isObject(value) || !SOURCE_STATUSES[name]?.includes(value.status) || !isStringArray(value.evidence)) return false;
  if (value.advisory_only !== undefined && typeof value.advisory_only !== "boolean") return false;
  if (name === "authenticity" && value.status === "VERIFIED") {
    if (value.chain_id !== 8453 || !isString(value.token_address) || !isObject(value.registered_asset) ||
      !isString(value.registered_asset.symbol) || !isString(value.registered_asset.name) ||
      !isString(value.registered_asset.address)) return false;
  }
  if (name === "oracle") {
    for (const field of ["reference_price_usd", "dex_price_usd", "divergence_pct", "threshold_pct"]) {
      if (value[field] !== undefined && !isNumberOrNull(value[field])) return false;
    }
    if (value.reference_age_seconds !== undefined && (!Number.isInteger(value.reference_age_seconds) || value.reference_age_seconds < 0)) return false;
  }
  if (name === "liquidity") {
    for (const field of ["reported_total_liquidity_usd", "reported_top_pool_liquidity_usd", "top_pool_share_pct",
      "minimum_total_liquidity_usd", "minimum_top_pool_liquidity_usd", "deep_liquidity_usd"]) {
      if (value[field] !== undefined && !isNumberOrNull(value[field])) return false;
    }
    if (value.pool_count !== undefined && (!Number.isInteger(value.pool_count) || value.pool_count < 0)) return false;
  }
  if (name === "market_manipulation") {
    if (value.signals !== undefined && !isStringArray(value.signals)) return false;
    if (value.missing_fields !== undefined && !isStringArray(value.missing_fields)) return false;
    if (value.metrics !== undefined && (!isObject(value.metrics) || Object.values(value.metrics).some(metric => !isNumberOrNull(metric)))) return false;
  }
  return true;
}

function validInspectionResponse(value, expectedAddress) {
  if (!isObject(value) || !OVERALL_STATUSES.has(value.status) || !isString(value.token_address) ||
    (expectedAddress && value.token_address.toLowerCase() !== expectedAddress.toLowerCase()) ||
    !(value.symbol === null || isString(value.symbol)) || !isStringArray(value.findings) ||
    !isStringArray(value.data_quality) || !isString(value.recommendation) || !isObject(value.evidence) ||
    !isObject(value.ai_explanation) || !isString(value.ai_explanation.status) ||
    !(value.ai_explanation.text === null || isString(value.ai_explanation.text)) ||
    !isObject(value.agent) || !isString(value.agent.mode) ||
    typeof value.agent.ai_narrative_enabled !== "boolean" || typeof value.agent.can_override_deterministic_findings !== "boolean" ||
    !isObject(value.transaction_protection)) return false;
  if (value.transaction_protection.advisory_only !== true || value.transaction_protection.read_only !== true ||
    value.transaction_protection.signing_enabled !== false || value.transaction_protection.transaction_execution_enabled !== false ||
    value.transaction_protection.approval_granted !== false) return false;
  return EVIDENCE_KEYS.every(key => validEvidenceSource(key, value.evidence[key]));
}

function validRpcHealthResponse(value) {
  return isObject(value) && (value.status === "VERIFIED" || value.status === "UNVERIFIED") &&
    typeof value.rpc_available === "boolean" && value.expected_chain_id === 8453 &&
    (value.chain_id === null || (Number.isInteger(value.chain_id) && value.chain_id >= 0)) &&
    (value.latest_block === null || (Number.isInteger(value.latest_block) && value.latest_block >= 0)) &&
    value.read_only === true && (value.status !== "VERIFIED" || (value.rpc_available && value.chain_id === 8453));
}

function validContractSecurityResponse(value, address) {
  const statuses = new Set(["CONTRACT_SECURITY_RISK", "CONTRACT_SECURITY_CAUTION", "NO_CONTRACT_RISK_SIGNAL_DETECTED", "UNVERIFIED"]);
  return isObject(value) && statuses.has(value.status) && value.chain_id === 8453 &&
    isString(value.token_address) && value.token_address.toLowerCase() === address.toLowerCase() &&
    isStringArray(value.evidence) &&
    (value.buy_tax_pct === undefined || isNumberOrNull(value.buy_tax_pct)) &&
    (value.sell_tax_pct === undefined || isNumberOrNull(value.sell_tax_pct)) &&
    (value.hit_risks === undefined || isStringArray(value.hit_risks)) &&
    (value.hit_cautions === undefined || isStringArray(value.hit_cautions));
}

const ADDRESS_IN_TEXT_RE = /0x[a-fA-F0-9]{40}(?![a-fA-F0-9])/g;

/** Mirror the backend: a single address typed in the message wins over the form address. */
export function resolveChatAddress(body) {
  const message = isString(body?.message) ? body.message : "";
  const found = [...new Set((message.match(ADDRESS_IN_TEXT_RE) || []).map(a => a.toLowerCase()))];
  if (found.length === 1) return found[0];
  const fallback = body?.token_address;
  return isString(fallback) && ADDRESS_RE.test(fallback) ? fallback : null;
}

const SOURCE_KEY_TO_TYPE = { authenticity: "authenticity", liquidity: "liquidity", nav: "oracle", manipulation: "market_manipulation" };

/** A2: an unrecognised status from one source becomes UNVERIFIED (fail closed) instead of dropping the whole reply. */
function normalizeChatSources(value) {
  if (!isObject(value) || !isObject(value.sources)) return value;
  const sources = { ...value.sources };
  for (const [key, type] of Object.entries(SOURCE_KEY_TO_TYPE)) {
    const src = sources[key];
    if (isObject(src) && isString(src.status) && !SOURCE_STATUSES[type].includes(src.status) && isStringArray(src.evidence)) {
      sources[key] = { status: "UNVERIFIED", evidence: [...src.evidence, "UNRECOGNIZED_STATUS_FROM_SERVICE"], advisory_only: true, original_status: src.status };
    }
  }
  return { ...value, sources };
}

function validStockRecord(stock) {
  return isObject(stock) && isString(stock.symbol) && isString(stock.name) && isString(stock.contract_address) && ADDRESS_RE.test(stock.contract_address);
}

function validStockSuggestResponse(value) {
  if (!isObject(value) || !["SUGGESTIONS", "NOT_FOUND", "UNVERIFIED"].includes(value.status) ||
      !Array.isArray(value.suggestions) || value.suggestions.length > 100 ||
      !value.suggestions.every(stock => validStockRecord(stock) && (stock.chain_id === undefined || stock.chain_id === 8453))) {
    return false;
  }
  if (value.status !== "SUGGESTIONS") return value.suggestions.length === 0;
  return value.suggestions.length > 0 && Number.isInteger(value.total) && value.total >= value.suggestions.length &&
    Number.isInteger(value.count) && value.count === value.suggestions.length && typeof value.truncated === "boolean";
}

function validStockSearchResponse(value) {
  if (!isObject(value) || !["MATCH_FOUND", "MULTIPLE_MATCHES", "NOT_FOUND", "UNVERIFIED"].includes(value.status) ||
      !isString(value.query) || !Array.isArray(value.matches) || value.matches.length > 10 ||
      !value.matches.every(stock => validStockRecord(stock) && (stock.chain_id === undefined || stock.chain_id === 8453))) {
    return false;
  }
  if (value.status === "UNVERIFIED") return value.matches.length === 0;
  if (value.chain_id !== 8453 || !Number.isInteger(value.count) || value.count !== value.matches.length) return false;
  if (value.status === "MATCH_FOUND") {
    return value.matches.length === 1 && validStockRecord(value.stock) &&
      value.stock.contract_address.toLowerCase() === value.matches[0].contract_address.toLowerCase();
  }
  if (value.status === "MULTIPLE_MATCHES") return value.matches.length > 1 && (value.stock === null || value.stock === undefined);
  return value.status === "NOT_FOUND" && value.matches.length === 0;
}

function validStockSearch(search) {
  if (search === undefined || search === null) return true;
  return isObject(search) && isString(search.status) &&
    (search.matches === undefined || (Array.isArray(search.matches) && search.matches.length <= 50 && search.matches.every(validStockRecord)));
}

/** A name search resolved by the Coinbase directory legitimately answers for an address the user never typed. */
function resolvedByDirectory(value) {
  return validStockRecord(value.resolved_stock) && isString(value.token_address) &&
    value.resolved_stock.contract_address.toLowerCase() === value.token_address.toLowerCase();
}

function validChatResponse(value, expectedAddress) {
  if (!isObject(value) || !OVERALL_STATUSES.has(value.status) || !RISK_LEVELS.has(value.risk_level) ||
    !(value.token_address === null || (isString(value.token_address) && ADDRESS_RE.test(value.token_address))) ||
    !validStockSearch(value.stock_search) ||
    (expectedAddress && !resolvedByDirectory(value) && (!isString(value.token_address) || value.token_address.toLowerCase() !== expectedAddress.toLowerCase())) ||
    !isString(value.reply) || !isStringArray(value.findings) || !isStringArray(value.evidence) ||
    !isStringArray(value.limitations) || !isStringArray(value.recommended_next_checks) ||
    !Array.isArray(value.tool_calls) || !isObject(value.sources) ||
    !isObject(value.transaction_protection)) return false;

  if (value.status === "NO_RISK_SIGNAL_DETECTED" && (value.findings.length > 0 || value.risk_level === "HIGH" || value.risk_level === "MEDIUM")) {
    return false;
  }
  if (value.status === "RISK_DETECTED" && value.findings.length === 0) {
    return false;
  }

  for (const call of value.tool_calls) {
    if (!isObject(call) || !ALLOWED_TOOLS.has(call.tool) ||
      !isString(call.contract_address) || !ADDRESS_RE.test(call.contract_address) ||
      !isString(call.status)) return false;
    if (value.token_address && call.contract_address.toLowerCase() !== value.token_address.toLowerCase()) {
      return false;
    }
  }

  const sourceMap = {
    authenticity: "authenticity",
    liquidity: "liquidity",
    nav: "oracle",
    manipulation: "market_manipulation"
  };
  for (const [key, sourceType] of Object.entries(sourceMap)) {
    if (value.sources[key] !== undefined && !validEvidenceSource(sourceType, value.sources[key])) {
      return false;
    }
  }

  if (value.sources.contract_security !== undefined) {
    const contract = value.sources.contract_security;
    const contractStatuses = new Set(["CONTRACT_SECURITY_RISK", "CONTRACT_SECURITY_CAUTION", "NO_CONTRACT_RISK_SIGNAL_DETECTED", "UNVERIFIED"]);
    if (!isObject(contract) || !contractStatuses.has(contract.status) || !isStringArray(contract.evidence)) return false;
    if (contract.token_address !== undefined && (!isString(contract.token_address) || contract.token_address.toLowerCase() !== String(value.token_address || expectedAddress || "").toLowerCase())) return false;
    if (contract.chain_id !== undefined && contract.chain_id !== 8453) return false;
    if (contract.hit_risks !== undefined && !isStringArray(contract.hit_risks)) return false;
    if (contract.hit_cautions !== undefined && !isStringArray(contract.hit_cautions)) return false;
    if (contract.buy_tax_pct !== undefined && !isNumberOrNull(contract.buy_tax_pct)) return false;
    if (contract.sell_tax_pct !== undefined && !isNumberOrNull(contract.sell_tax_pct)) return false;
  }

  return value.transaction_protection.advisory_only === true &&
    value.transaction_protection.read_only === true &&
    value.transaction_protection.signing_enabled === false &&
    value.transaction_protection.transaction_execution_enabled === false &&
    value.transaction_protection.approval_granted === false;
}

/** Server-side, read-only proxy for the sibling FastAPI StockShield service. */
export async function proxyStockShieldRequest({ operation, address, query, body, clientIp, env = process.env, fetchImpl = fetch }) {
  const pathForOperation = OPERATIONS[operation];
  if (!pathForOperation) {
    return { status: 400, body: { error: "Unsupported StockShield operation." } };
  }
  if ((operation === "inspect" || operation === "nav" || operation === "market" || operation === "contractSecurity" || operation === "liquidity" || operation === "liquidityProbe" || operation === "oracle" || operation === "marketManipulation" || operation === "authenticity") && !ADDRESS_RE.test(address || "")) {
    return { status: 400, body: { error: "A valid Base token contract address is required." } };
  }
  if (operation === "chat") {
    if (!isObject(body) || !isString(body.message) || !body.message.trim()) {
      return { status: 400, body: { error: "A message is required for the StockShield AI agent." } };
    }
    if (body.token_address !== undefined && body.token_address !== null && body.token_address !== "" &&
      !ADDRESS_RE.test(String(body.token_address))) {
      return { status: 400, body: { error: "A valid Base token contract address is required." } };
    }
  }
  if ((operation === "search" || operation === "suggest") && (!isString(query) || !query.trim() || query.trim().length > 100)) {
    return { status: 400, body: { error: "A company name, ticker, or Base contract address is required (maximum 100 characters)." } };
  }

  const backend = String(env.STOCKSHIELD_BACKEND_URL || "").trim().replace(/\/+$/, "");
  const apiKey = String(env.STOCKSHIELD_API_KEY || "");
  if (!backend || !apiKey) {
    return { status: 503, body: { error: "StockShield service is not configured." } };
  }

  let upstreamUrl;
  try {
    upstreamUrl = new URL(pathForOperation(operation === "search" || operation === "suggest" ? query.trim() : address), backend);
    if (upstreamUrl.protocol !== "https:" && upstreamUrl.hostname !== "localhost" && upstreamUrl.hostname !== "127.0.0.1") {
      return { status: 503, body: { error: "StockShield service configuration is invalid." } };
    }
  } catch {
    return { status: 503, body: { error: "StockShield service configuration is invalid." } };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const isPost = operation === "chat";
    const headers = { "X-API-Key": apiKey, Accept: "application/json" };
    if (isPost) headers["Content-Type"] = "application/json";
    if (isString(clientIp) && clientIp && clientIp !== "unknown") {
      headers["X-PayGuard-Client-IP"] = clientIp;
    }
    const response = await fetchImpl(upstreamUrl, {
      method: isPost ? "POST" : "GET",
      headers,
      body: isPost ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      redirect: "error"
    });
    if (!response.ok) {
      if (operation === "contractSecurity") {
        return { status: 200, body: { status: "UNVERIFIED", token_address: address, chain_id: 8453, evidence: ["OPTIONAL_CONTRACT_AUDIT_UPSTREAM_UNAVAILABLE"], reason_code: "OPTIONAL_CONTRACT_AUDIT_UPSTREAM_UNAVAILABLE", advisory_only: true } };
      }
      const status = [401, 422, 429, 503].includes(response.status) ? response.status : 502;
      const messages = {
        401: "StockShield service authentication failed.",
        422: "StockShield could not validate the inspection request.",
        429: "StockShield request limit reached. Try again shortly.",
        503: "StockShield service is unavailable or not configured."
      };
      const upstream = Number.isInteger(response.status) ? response.status : null;
      // Say what actually happened without echoing upstream bodies (they may hold internals).
      let detail = messages[status];
      if (!detail) {
        if (upstream === 404) detail = "StockShield backend does not provide this endpoint (HTTP 404). Its release may be older than this site. No evidence was collected.";
        else if (upstream !== null && upstream >= 500) detail = `StockShield backend reported an internal error (HTTP ${upstream}). No evidence was collected; this is not a safe result.`;
        else detail = `StockShield backend returned HTTP ${upstream ?? "unknown"}. No evidence was collected.`;
      }
      return { status, body: { error: detail, upstream_status: upstream } };
    }
    const contentType = response.headers?.get?.("content-type") || "";
    if (!contentType.toLowerCase().includes("application/json")) {
      if (operation === "contractSecurity") {
        return { status: 200, body: { status: "UNVERIFIED", token_address: address, chain_id: 8453, evidence: ["OPTIONAL_CONTRACT_AUDIT_INVALID_RESPONSE"], reason_code: "OPTIONAL_CONTRACT_AUDIT_INVALID_RESPONSE", advisory_only: true } };
      }
      return { status: 502, body: { error: "StockShield service returned an invalid response." } };
    }
    let parsed;
    try {
      parsed = await response.json();
    } catch {
      if (operation === "contractSecurity") {
        return { status: 200, body: { status: "UNVERIFIED", token_address: address, chain_id: 8453, evidence: ["OPTIONAL_CONTRACT_AUDIT_INVALID_RESPONSE"], reason_code: "OPTIONAL_CONTRACT_AUDIT_INVALID_RESPONSE", advisory_only: true } };
      }
      return { status: 502, body: { error: "StockShield service returned an invalid response. Evidence is unavailable." } };
    }
    if (operation === "contractSecurity" && ((typeof parsed?.token_address === "string" && parsed.token_address.toLowerCase() !== address.toLowerCase()) || (parsed?.chain_id !== undefined && parsed.chain_id !== 8453))) {
      return { status: 502, body: { error: "StockShield contract audit response did not match the requested Base contract." } };
    }
    const valid =
      operation === "search" ? validStockSearchResponse(parsed) :
      operation === "suggest" ? validStockSuggestResponse(parsed) :
      operation === "discovery" ? (isObject(parsed) && (["AVAILABLE", "REFERENCE_DATA_AVAILABLE", "PARTIAL", "UNVERIFIED"].includes(parsed.status)) && parsed.chain_id === 8453 && Array.isArray(parsed.stocks) && parsed.stocks.length <= 50 && parsed.stocks.every(stock => isObject(stock) && isString(stock.symbol) && isString(stock.name) && isString(stock.contract_address) && ADDRESS_RE.test(stock.contract_address) && isObject(stock.market))) :
        operation === "market" ? (isObject(parsed) && isString(parsed.token_address) && parsed.token_address.toLowerCase() === address.toLowerCase() && parsed.chain_id === 8453 && isString(parsed.status) && isStringArray(parsed.evidence)) :
        ["liquidity", "liquidityProbe", "oracle", "marketManipulation", "authenticity", "top10", "afterbookTape", "afterbookBasisStats"].includes(operation) ? isObject(parsed) :
        operation === "contractSecurity" ? validContractSecurityResponse(parsed, address) :
          operation === "inspect" ? validInspectionResponse(parsed, address) :
        operation === "rpcHealth" ? validRpcHealthResponse(parsed) :
          operation === "nav" ? validEvidenceSource("oracle", parsed) :
            validChatResponse((parsed = normalizeChatSources(parsed)), resolveChatAddress(body));
    if (!valid) {
      if (operation === "contractSecurity") {
        return { status: 200, body: { status: "UNVERIFIED", token_address: address, chain_id: 8453, evidence: ["OPTIONAL_CONTRACT_AUDIT_INVALID_RESPONSE"], reason_code: "OPTIONAL_CONTRACT_AUDIT_INVALID_RESPONSE", advisory_only: true } };
      }
      return { status: 502, body: { error: "StockShield service returned an invalid response. Evidence is unavailable." } };
    }
    return { status: 200, body: parsed };
  } catch (error) {
    if (operation === "contractSecurity") {
      const reason = error?.name === "AbortError" ? "OPTIONAL_CONTRACT_AUDIT_TIMEOUT" : "OPTIONAL_CONTRACT_AUDIT_UNAVAILABLE";
      return { status: 200, body: { status: "UNVERIFIED", token_address: address, chain_id: 8453, evidence: [reason], reason_code: reason, advisory_only: true } };
    }
    if (error?.name === "AbortError") {
      return { status: 504, body: { error: "StockShield inspection timed out. The evidence is unavailable." } };
    }
    return { status: 502, body: { error: "StockShield service could not be reached. The evidence is unavailable." } };
  } finally {
    clearTimeout(timeout);
  }
}
