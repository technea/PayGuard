try { process.loadEnvFile(); } catch { }

import http from "node:http";
import net from "node:net";
import { readFileSync, existsSync } from "node:fs";
import {
  analyzeUrlSecurity,
  evaluatePaymentIntent,
  prepareThreatReport,
  payGuardInspectCalldata,
  payGuardCheckTokenSecurity,
  payGuardCheckAddressSecurity,
  payGuardScanWalletTokens,
  payGuardAnalyzeNearSecurity,
  payGuardInspectZeroExPrice,
  payGuardInspectZeroExQuote,
  payGuardDecodeZeroExTx,
  getZeroExConfigStatus
} from "./src/plugin.mjs";
import { handleMcpHttpRequest } from "./src/mcp/streamable-http.mjs";
import { getStockShieldMcpHandler, stockShieldToolsEnabled } from "./src/mcp/stockshield-plugin.mjs";
import { runSecurityAssessment } from "./src/agent/orchestrator.mjs";
import { BAZAAR_DISCOVERY_METADATA, build402Challenge, verifyPaymentProof } from "./paybox.mjs";
import { proxyStockShieldRequest } from "./src/stockshield-proxy.mjs";
import { analyzeStockUrl } from "./src/stock-url-analysis.mjs";
import { inspectDomainIntelligence } from "./src/domain-intelligence.mjs";
import { inspectThreatIntelligence, inspectThreatAddress, getThreatIntelligenceSourceStatus } from "./src/threat-intelligence.mjs";
import { buildUrlV2Diagnostics } from "./src/url-analysis-checks.mjs";
import { lookupLocalBaseEcosystem, selectBaseEcosystemRecord } from "./src/base-ecosystem-catalog.mjs";
import { analyzeWebsiteSnapshot } from "./src/website-scanner/index.mjs";
import { listBaseTokenizedStocks } from "./src/tokenized-stock-directory.mjs";
import { getStockShieldHistory, StockShieldHistoryError } from "./src/stockshield-history.mjs";
import { listBaseStocksMarket } from "./src/bstocks-market-directory.mjs";
import { buildStockShieldRegistryFallback } from "./src/stockshield-registry-fallback.mjs";

function loadStockShieldHtml() {
  const candidates = [
    new URL("./public/stockshield.html", import.meta.url),
    path.join(process.cwd(), "public", "stockshield.html")
  ];
  for (const candidate of candidates) {
    try {
      return readFileSync(candidate, "utf8");
    } catch {
      // Try next location.
    }
  }
  return "";
}

let cachedStockShieldHtml = "";

function loadStockShieldAgentHtml() {
  const candidates = [
    new URL("./public/assets/stockshield-agent.html", import.meta.url),
    path.join(process.cwd(), "public", "assets", "stockshield-agent.html")
  ];
  for (const candidate of candidates) {
    try {
      return readFileSync(candidate, "utf8");
    } catch {
      // Try next location.
    }
  }
  return "";
}
let cachedStockShieldAgentHtml = "";

function loadStockUrlAnalysisHtml() {
  try { return readFileSync(new URL("./public/stock-url-analysis.html", import.meta.url), "utf8"); }
  catch { return ""; }
}
let cachedStockUrlAnalysisHtml = "";

function loadCalculatorsHtml() {
  const candidates = [
    new URL("./public/calculators.html", import.meta.url),
    path.join(process.cwd(), "public", "calculators.html")
  ];
  for (const candidate of candidates) {
    try {
      return readFileSync(candidate, "utf8");
    } catch {
      // Try next location.
    }
  }
  return "";
}
let cachedCalculatorsHtml = "";

function loadStockShieldWorkstationHtml() {
  try {
    return readFileSync(new URL("./public/stockshield-workstation.html", import.meta.url), "utf8");
  } catch {
    return "";
  }
}
let cachedStockShieldWorkstationHtml = "";

import path from "node:path";
import { fileURLToPath } from "node:url";

const SERVER_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIRECTORY = path.resolve(SERVER_DIRECTORY, "public");
import { renderDocPage } from "./scripts/render-docs.mjs";

function loadDashboardHtml() {
  const candidates = [
    new URL("./public/index.html", import.meta.url),
    new URL("../public/index.html", import.meta.url),
    path.join(process.cwd(), "public", "index.html"),
    path.join(process.cwd(), "index.html")
  ];
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) {
        return readFileSync(candidate, "utf8");
      }
    } catch { }
  }
  return null;
}
let cachedDashboardHtml = loadDashboardHtml();

function loadLandingHtml() {
  const candidates = [
    new URL("./public/landing.html", import.meta.url),
    new URL("../public/landing.html", import.meta.url),
    path.join(process.cwd(), "public", "landing.html"),
    path.join(process.cwd(), "landing.html")
  ];
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) {
        return readFileSync(candidate, "utf8");
      }
    } catch { }
  }
  return null;
}
let cachedLandingHtml = loadLandingHtml();
function loadAgenticHtml() {
  const candidates = [
    new URL("./public/agentic.html", import.meta.url),
    new URL("../public/agentic.html", import.meta.url),
    path.join(process.cwd(), "public", "agentic.html")
  ];
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) return readFileSync(candidate, "utf8");
    } catch { }
  }
  return null;
}
let cachedAgenticHtml = loadAgenticHtml();
function loadDocsHtml() {
  const candidates = [
    new URL("./public/docs.html", import.meta.url),
    new URL("../public/docs.html", import.meta.url),
    path.join(process.cwd(), "public", "docs.html"),
    path.join(process.cwd(), "docs.html")
  ];
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) {
        return readFileSync(candidate, "utf8");
      }
    } catch { }
  }
  return null;
}
let cachedDocsHtml = loadDocsHtml();

function loadWorkspaceHtml() {
  const candidates = [
    new URL("./public/security-workspace.html", import.meta.url),
    new URL("./public/workspace.html", import.meta.url),
    new URL("../public/security-workspace.html", import.meta.url),
    path.join(process.cwd(), "public", "security-workspace.html"),
    path.join(process.cwd(), "public", "workspace.html"),
    path.join(process.cwd(), "security-workspace.html"),
    path.join(process.cwd(), "workspace.html")
  ];
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) {
        return readFileSync(candidate, "utf8");
      }
    } catch { }
  }
  return null;
}
let cachedWorkspaceHtml = loadWorkspaceHtml();

const PORT = Number.parseInt(process.env.PORT || "8080", 10);
const HOST = process.env.HOST;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_CONCURRENT_REQUESTS = Number.parseInt(process.env.MAX_CONCURRENT_REQUESTS || "100", 10);
const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = Number.parseInt(process.env.MAX_REQUESTS_PER_WINDOW || "120", 10);
const TRUSTED_PROXY_IPS = new Set(
  String(process.env.TRUSTED_PROXY_IPS || "")
    .split(",")
    .map(value => normalizeIp(value.trim()))
    .filter(Boolean)
);
const rateLimitMap = new Map();
let lastRateLimitCleanup = Date.now();

const DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];
const httpRequests = new Map();
const requestDurations = new Map();
const toolVerdicts = new Map();
let inFlight = 0;
const startedAt = Date.now();

function normalizeIp(value) {
  if (typeof value !== "string") return null;
  const candidate = value.trim().toLowerCase();
  if (!candidate || net.isIP(candidate) === 0) return null;
  const mappedIpv4 = candidate.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mappedIpv4 && net.isIP(mappedIpv4[1]) === 4) return mappedIpv4[1];
  return candidate;
}

/**
 * Resolve the rate-limit identity. Forwarded headers are accepted only from
 * explicitly configured proxy peers, and X-Real-IP is the sole canonical
 * client-IP header. X-Forwarded-For is intentionally ignored.
 */
function resolveClientIp(req, trustedProxyIps = TRUSTED_PROXY_IPS) {
  const socketIp = normalizeIp(req?.socket?.remoteAddress) || "unknown";
  const trustedPeers = trustedProxyIps instanceof Set
    ? trustedProxyIps
    : new Set(Array.from(trustedProxyIps || [], value => normalizeIp(value)).filter(Boolean));

  if (!trustedPeers.has(socketIp)) return socketIp;

  const canonicalClientIp = req?.headers?.["x-real-ip"];
  if (typeof canonicalClientIp !== "string" || canonicalClientIp.includes(",")) return socketIp;
  return normalizeIp(canonicalClientIp) || socketIp;
}

function checkRateLimit(ip) {
  const now = Date.now();
  if (now - lastRateLimitCleanup > 30_000) {
    for (const [k, v] of rateLimitMap) {
      if (now - v.windowStart > RATE_LIMIT_WINDOW_MS) rateLimitMap.delete(k);
    }
    lastRateLimitCleanup = now;
  }
  let entry = rateLimitMap.get(ip);
  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    entry = { windowStart: now, count: 1 };
    rateLimitMap.set(ip, entry);
    return true;
  }
  entry.count++;
  if (entry.count > MAX_REQUESTS_PER_WINDOW) {
    return false;
  }
  return true;
}

function inc(map, key, amount = 1) { map.set(key, (map.get(key) || 0) + amount); }
function routeLabel(path) {
  if (path === "/api/stockshield/contract-security") return "stockshield_contract_security";
  if (path === "/api/stockshield/search") return "stockshield_search";
  if (path === "/api/stockshield/suggest") return "stockshield_suggest";
  if (path === "/api/analyze-url") return "analyze_url";
  if (path === "/api/threat-intelligence" || path === "/api/threat-intelligence/address" || path === "/api/threat-intelligence/status") return "threat_intelligence";
  if (path === "/api/scan-website-snapshot") return "scan_website_snapshot";
  if (path === "/api/stock-url-analysis" || path === "/stock-url-analysis") return "stock_url_analysis";
  if (path === "/api/check-payment") return "check_payment";
  if (path === "/api/threat-report") return "threat_report";
  if (path === "/api/inspect-calldata") return "inspect_calldata";
  if (path === "/api/token-security") return "token_security";
  if (path === "/api/address-security") return "address_security";
  if (path === "/api/scan-wallet-tokens") return "scan_wallet_tokens";
  if (path === "/api/near-security") return "near_security";
  if (path === "/api/zeroex-price") return "zeroex_price";
  if (path === "/api/zeroex-quote") return "zeroex_quote";
  if (path === "/api/zeroex-decode") return "zeroex_decode";
  if (path === "/api/assess") return "assess";
  if (path === "/mcp") return "mcp";
  if (path === "/api/capabilities") return "capabilities";
  if (path === "/whitepaper" || path === "/faq" || path === "/docs" || path.startsWith("/docs/")) return "docs";
  if (path === "/health") return "health";
  if (path === "/.well-known/x402-bazaar.json" || path === "/api/bazaar") return "bazaar";
  return "other";
}
function recordRequest(route, statusCode, durationSeconds) {
  inc(httpRequests, route + "|" + statusCode);
  let hist = requestDurations.get(route);
  if (!hist) {
    hist = { count: 0, sum: 0, buckets: new Array(DURATION_BUCKETS.length).fill(0) };
    requestDurations.set(route, hist);
  }
  hist.count++;
  hist.sum += durationSeconds;
  DURATION_BUCKETS.forEach((bound, i) => { if (durationSeconds <= bound) hist.buckets[i]++; });
}
function recordVerdict(tool, verdict) {
  const allowed = new Set(["PASS", "REVIEW", "BLOCK", "KNOWN_MALICIOUS", "SUSPICIOUS", "CAUTION", "NO_KNOWN_THREAT", "EXPECTED_DOMAIN_MATCH", "UNVERIFIED", "VERIFIED", "UNVERIFIED_CANDIDATE", "NO_VERIFIED_MATCH", "SUSPICIOUS_LOOKALIKE", "THREAT_MATCH"]);
  if (allowed.has(verdict)) inc(toolVerdicts, tool + "|" + verdict);
}
function renderMetrics() {
  const lines = ["# HELP payguard_http_requests_total HTTP requests handled by the local PayGuard API.", "# TYPE payguard_http_requests_total counter"];
  for (const [key, count] of httpRequests) {
    const parts = key.split("|");
    lines.push('payguard_http_requests_total{route="' + parts[0] + '",status="' + parts[1] + '"} ' + count);
  }
  lines.push("# HELP payguard_request_duration_seconds Request duration histogram in seconds.", "# TYPE payguard_request_duration_seconds histogram");
  for (const [route, hist] of requestDurations) {
    DURATION_BUCKETS.forEach((bound, i) => lines.push('payguard_request_duration_seconds_bucket{route="' + route + '",le="' + bound + '"} ' + hist.buckets[i]));
    lines.push('payguard_request_duration_seconds_bucket{route="' + route + '",le="+Inf"} ' + hist.count);
    lines.push('payguard_request_duration_seconds_sum{route="' + route + '"} ' + hist.sum);
    lines.push('payguard_request_duration_seconds_count{route="' + route + '"} ' + hist.count);
  }
  lines.push("# HELP payguard_tool_verdicts_total Count of finite PayGuard tool verdicts.", "# TYPE payguard_tool_verdicts_total counter");
  for (const [key, count] of toolVerdicts) {
    const parts = key.split("|");
    lines.push('payguard_tool_verdicts_total{tool="' + parts[0] + '",verdict="' + parts[1] + '"} ' + count);
  }
  lines.push("# HELP payguard_in_flight_requests Current number of requests in progress.", "# TYPE payguard_in_flight_requests gauge", "payguard_in_flight_requests " + inFlight);
  lines.push("# HELP payguard_uptime_seconds Process uptime in seconds.", "# TYPE payguard_uptime_seconds gauge", "payguard_uptime_seconds " + ((Date.now() - startedAt) / 1000));
  return lines.join("\n") + "\n";
}
function sendJson(res, statusCode, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, authorization, payment-signature, x-payment",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
    ...extraHeaders
  });
  res.end(body);
}
async function readJson(req) {
  // In Vercel serverless functions, req.body is often already parsed or buffered
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "object") return req.body;
    if (typeof req.body === "string") {
      try { return JSON.parse(req.body); }
      catch {
        const error = new Error("Request body must contain valid JSON.");
        error.statusCode = 400;
        throw error;
      }
    }
  }

  const contentType = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    const error = new Error("Content-Type must be application/json.");
    error.statusCode = 415;
    throw error;
  }
  const length = Number(req.headers["content-length"] || 0);
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) {
    const error = new Error("Request body exceeds the 64 KiB limit.");
    error.statusCode = 413;
    throw error;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("Request body exceeds the 64 KiB limit.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch {
    const error = new Error("Request body must contain valid JSON.");
    error.statusCode = 400;
    throw error;
  }
}
const PHISHUNT_SOURCE_FLAGS = new Set([
  "malicious_google",
  "malicious_openphish",
  "malicious_phishtank",
  "malicious_tweetfeed",
  "malicious_urlscan"
]);

function normalizePhishuntThreatIntel(payload) {
  const raw = payload?.threat_intel;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

  const allowedStatuses = new Set(["MATCH", "NO_MATCH", "UNAVAILABLE"]);
  const allowedRiskLevels = new Set(["CRITICAL", "HIGH", "MEDIUM", "LOW", "NONE", "UNKNOWN"]);
  const allowedVerdicts = new Set(["critical", "high", "medium", "low", "noise", "unknown"]);
  const allowedScopes = new Set(["DOMAIN", "URL"]);

  const sourceFlags = Array.isArray(raw.source_flags)
    ? raw.source_flags.filter(value => typeof value === "string" && PHISHUNT_SOURCE_FLAGS.has(value)).slice(0, 5)
    : [];
  const topSignals = Array.isArray(raw.top_signals)
    ? raw.top_signals.slice(0, 5).map(signal => {
      if (!signal || typeof signal !== "object") return null;
      const label = typeof signal.label === "string" ? signal.label.slice(0, 100) : null;
      const name = typeof signal.signal === "string" ? signal.signal.slice(0, 80) : null;
      const points = Number(signal.points);
      return label || name
        ? { signal: name, label, points: Number.isFinite(points) && points >= 0 && points <= 100 ? points : null }
        : null;
    }).filter(Boolean)
    : [];
  const score = Number(raw.score);

  return {
    provider: "Phishunt",
    status: allowedStatuses.has(raw.status) ? raw.status : "UNAVAILABLE",
    feedState: ["FRESH", "STALE", "UNAVAILABLE"].includes(raw.feed_state) ? raw.feed_state : "UNAVAILABLE",
    matched: raw.matched === true,
    matchScope: allowedScopes.has(raw.match_scope) ? raw.match_scope : null,
    domain: typeof raw.domain === "string" ? raw.domain.slice(0, 253) : null,
    verdict: allowedVerdicts.has(raw.verdict) ? raw.verdict : "unknown",
    riskLevel: allowedRiskLevels.has(raw.risk_level) ? raw.risk_level : "UNKNOWN",
    score: Number.isFinite(score) && score >= 0 && score <= 100 ? score : null,
    sourceFlags,
    topSignals
  };
}

function applyPhishuntEvidence(analysis, threatIntel) {
  const result = { ...analysis, threatIntel: threatIntel || null };
  if (!threatIntel || threatIntel.status !== "MATCH" || threatIntel.matched !== true) return result;

  const severityByRisk = {
    CRITICAL: "critical",
    HIGH: "high",
    MEDIUM: "medium",
    LOW: "low"
  };
  const severity = severityByRisk[threatIntel.riskLevel];
  if (!severity) return result;

  const sourceText = threatIntel.sourceFlags.length
    ? threatIntel.sourceFlags.join(", ")
    : "no corroborating source flag recorded";
  const signalText = threatIntel.topSignals.length
    ? threatIntel.topSignals.map(signal => signal.label || signal.signal).filter(Boolean).join(", ")
    : "no additional signals supplied";
  const scope = threatIntel.matchScope === "DOMAIN" ? "domain" : "URL";
  const target = threatIntel.domain || analysis.hostname || "submitted URL";
  const scoreText = threatIntel.score === null ? "not supplied" : String(threatIntel.score);

  const checks = Array.isArray(analysis.checks) ? [...analysis.checks] : [];
  checks.push({
    id: "phishunt_feed_match",
    severity,
    status: "match",
    detail: `Phishunt reports a ${threatIntel.verdict} ${scope} match for ${target} (Phishunt feed score: ${scoreText}). Source flags: ${sourceText}. Signals: ${signalText}. This is advisory feed evidence, not independent confirmation.`
  });

  result.checks = checks;

  const currentPriority = {
    KNOWN_MALICIOUS: 5,
    SUSPICIOUS: 4,
    CAUTION: 3,
    UNVERIFIED: 2,
    NO_KNOWN_THREAT: 1,
    EXPECTED_DOMAIN_MATCH: 0
  };
  const currentVerdictPriority = currentPriority[result.verdict] ?? 2;

  if (severity === "critical" || severity === "high") {
    if (currentVerdictPriority < currentPriority.SUSPICIOUS) {
      result.verdict = "SUSPICIOUS";
      result.riskLevel = threatIntel.riskLevel;
      result.statusCategory = "SUSPICIOUS";
      result.summary = "Phishunt returned a high-risk match for this URL. Treat it as suspicious; the feed result is advisory and is not independent confirmation.";
      result.recommendation = "Do not connect a wallet, sign a transaction, pay, or enter credentials until you independently verify the exact domain.";
    }
  } else if (currentVerdictPriority < currentPriority.CAUTION) {
    result.verdict = "CAUTION";
    result.riskLevel = threatIntel.riskLevel;
    result.statusCategory = "CAUTION";
    result.summary = `Phishunt returned a ${threatIntel.riskLevel.toLowerCase()}-risk match for this URL. Review this advisory signal and verify the exact domain independently.`;
    result.recommendation = "Review the Phishunt match before proceeding. Do not connect a wallet, sign a transaction, pay, or enter credentials until you verify the exact domain independently.";
  }

  return result;
}

async function requestUrlMlPrediction(url) {
  const endpoint = process.env.PAYGUARD_ML_API_URL;
  const token = process.env.PAYGUARD_ML_API_TOKEN;
  if (!endpoint || !token) {
    return {
      status: "NOT_CONFIGURED",
      prediction: null,
      label: null,
      probability: null,
      decisionScore: null,
      reason: "The VM-hosted ML endpoint and its access token are not configured."
    };
  }

  if (typeof url !== "string" || url.length < 8 || url.length > 2048) {
    return {
      status: "DEGRADED",
      prediction: null,
      label: null,
      probability: null,
      decisionScore: null,
      reason: "A valid URL is required for ML inference."
    };
  }

  let target;
  try {
    target = new URL(endpoint);
    if (target.protocol !== "https:") throw new Error("HTTPS is required.");
    // Older deployment instructions configured the disabled v1 /predict route.
    // Preserve that host while routing the experimental diagnostic request to v2.
    const configuredPath = target.pathname.replace(/\/+$/, "");
    if (configuredPath.endsWith("/predict")) {
      target.pathname = configuredPath.slice(0, -"/predict".length) + "/analyze-v2";
    }
  } catch {
    return {
      status: "DEGRADED",
      prediction: null,
      label: null,
      probability: null,
      decisionScore: null,
      reason: "The configured ML endpoint is invalid; HTTPS is required."
    };
  }

  try {
    const response = await fetch(target, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(4000)
    });
    if (!response.ok) {
      return {
        status: "DEGRADED",
        prediction: null,
        label: null,
        probability: null,
        decisionScore: null,
        reason: `ML service returned HTTP ${response.status}.`
      };
    }

    const data = await response.json();
    const targetLabel = data?.target_label;
    if (targetLabel !== 0 && targetLabel !== 1) {
      return {
        status: "DEGRADED",
        prediction: null,
        label: null,
        probability: null,
        decisionScore: null,
        reason: "ML response did not contain a valid binary target_label."
      };
    }

    const probability = data.malicious_probability === null || data.malicious_probability === undefined
      ? Number.NaN : Number(data.malicious_probability);
    const decisionScore = data.decision_score === null || data.decision_score === undefined
      ? Number.NaN : Number(data.decision_score);
    if (data.model_version === "url_model_v2" &&
        !(Number.isFinite(probability) && probability >= 0 && probability <= 1)) {
      // e.g. INVALID_URL: nothing was scored, so do not let the UI render a null score as 0%.
      return {
        status: "DEGRADED",
        prediction: null,
        label: null,
        probability: null,
        decisionScore: null,
        reason: typeof data.headline === "string" ? data.headline.slice(0, 120) : "URL could not be scored."
      };
    }
    return {
      status: "AVAILABLE",
      prediction: targetLabel,
      // url_model_v2 returns a verdict headline; a bare 0/1 cannot express "uncertain" or "verified".
      label: typeof data.headline === "string" && data.model_version === "url_model_v2" && data.headline.length <= 120
        ? data.headline
        : (targetLabel === 1 ? "PHISHING" : "BENIGN"),
      probability: Number.isFinite(probability) && probability >= 0 && probability <= 1
        ? probability : null,
      decisionScore: Number.isFinite(decisionScore) ? decisionScore : null,
      scoreType: typeof data.score_type === "string" ? data.score_type : "model_output",
      modelVersion: typeof data.model_version === "string" ? data.model_version : null,
      modelStatus: typeof data.model_status === "string" ? data.model_status : "EXPERIMENTAL",
      threatIntel: normalizePhishuntThreatIntel(data),
      checks: Array.isArray(data.checks) ? data.checks.filter(check => check && typeof check === "object").slice(0, 30) : [],
      registeredDomain: typeof data.registered_domain === "string" ? data.registered_domain : null,
      // Base ecosystem membership is directory evidence only; it never changes the threat verdict.
      baseEcosystem: data.base_ecosystem && typeof data.base_ecosystem === "object"
        ? data.base_ecosystem : null
    };
  } catch (error) {
    return {
      status: "DEGRADED",
      prediction: null,
      label: null,
      probability: null,
      decisionScore: null,
      reason: error?.name === "TimeoutError"
        ? "ML service request timed out."
        : "ML service could not be reached."
    };
  }
}

async function stockUrlAnalysisHandler(input) {
    if (typeof input?.url !== "string" || !input.url.trim() || input.url.length > 2048) {
      const error = new Error("Enter a valid company website URL.");
      error.statusCode = 422;
      throw error;
    }
    let initial;
    try {
      initial = analyzeStockUrl(input.url.trim());
    } catch (error) {
      if (error instanceof TypeError && !Number.isInteger(error.statusCode)) error.statusCode = 422;
      throw error;
    }

    const [domainIntelligence, reputationAnalysis, threatIntelligence] = await Promise.all([
      input.checkDomainIntelligence === true
        ? inspectDomainIntelligence(initial.host)
        : Promise.resolve({ status: "NOT_REQUESTED", domain: initial.registered_domain || null }),
      input.checkReputation === true
        ? analyzeUrlSecurity({ url: input.url.trim(), checkReputation: true })
        : Promise.resolve(null),
      input.checkThreatIntelligence === false
        ? Promise.resolve({ status: "NOT_REQUESTED", findings: [], sources: [] })
        : inspectThreatIntelligence(input.url.trim())
    ]);
    const reputation = reputationAnalysis?.reputation || {
      status: "NOT_REQUESTED",
      provider: null,
      providers: [],
      sources: [],
      threatTypes: [],
      lookupScope: "not_requested"
    };
    const threatIntel = input.checkReputation === true ? {
      provider: reputation.provider || "Configured reputation providers",
      status: reputation.status,
      matched: reputation.status === "MATCH",
      riskLevel: reputation.status === "MATCH" ? "HIGH" : "UNKNOWN",
      sourceFlags: Array.isArray(reputation.sources) ? reputation.sources : [],
      matchScope: "URL"
    } : null;
    const result = analyzeStockUrl(input.url.trim(), { threatIntel });
    recordVerdict("stock_url_analysis", result.verdict);
    return { ...result, domain_intelligence: domainIntelligence, reputation, threat_intelligence: { ...result.threat_intelligence, multi_source: threatIntelligence } };
}

const routes = new Map([
  ["/api/scan-website-snapshot", async input => analyzeWebsiteSnapshot(input)],
  ["/api/threat-intelligence", async input => inspectThreatIntelligence(input?.url)],
  ["/api/threat-intelligence/address", async input => inspectThreatAddress(input?.address)],
  ["/api/stock-url-analysis", stockUrlAnalysisHandler],
  ["/stock-url-analysis", stockUrlAnalysisHandler],
  ["/api/analyze-url", async input => {
    let domainHostname = null;
    if (typeof input?.url === "string") {
      try { domainHostname = new URL(input.url).hostname; } catch {}
    }
    const [baseResult, domainIntelligence, threatIntelligence] = await Promise.all([
      analyzeUrlSecurity(input),
      input?.checkDomainIntelligence === true
        ? inspectDomainIntelligence(domainHostname)
        : Promise.resolve({ status: "NOT_REQUESTED", domain: null }),
      input?.checkThreatIntelligence === false || !domainHostname
        ? Promise.resolve({ status: "NOT_REQUESTED", findings: [], sources: [] })
        : inspectThreatIntelligence(input.url)
    ]);
    // Base directory membership comes only from the bundled first-party snapshot.
    // It is independent of URL security and never promotes a site to safe/official.
    const baseEcosystem = lookupLocalBaseEcosystem(input?.url);
    const combinedResult = { ...baseResult };
    if (threatIntelligence.status === "MATCH") {
      combinedResult.verdict = "KNOWN_MALICIOUS";
      combinedResult.riskLevel = "CRITICAL";
      combinedResult.statusCategory = "HIGH RISK";
      combinedResult.summary = "A configured threat-intelligence blocklist returned an exact match for this hostname.";
      combinedResult.recommendation = "Do not open the link, connect a wallet, sign, pay, or enter credentials.";
      combinedResult.checks = [...(combinedResult.checks || []), {
        id: "multi_source_threat_intelligence_match", severity: "critical", status: "fail",
        detail: "Exact malicious-domain match returned by: " + threatIntelligence.findings.filter(item => item.type === "EXACT_BLOCKLIST_MATCH").map(item => item.source).join(", ") + "."
      }];
    } else if (threatIntelligence.verdict === "SUSPICIOUS_LOOKALIKE" &&
      !["KNOWN_MALICIOUS", "SUSPICIOUS"].includes(combinedResult.verdict)) {
      combinedResult.verdict = "SUSPICIOUS";
      combinedResult.riskLevel = "MEDIUM";
      combinedResult.statusCategory = "SUSPICIOUS";
      combinedResult.summary = "Threat intelligence returned a fuzzy lookalike-domain signal. Independently verify the exact hostname.";
      combinedResult.checks = [...(combinedResult.checks || []), {
        id: "multi_source_lookalike_signal", severity: "medium", status: "warning",
        detail: "A configured threat-intelligence source returned a fuzzy lookalike match."
      }];
    } else if (threatIntelligence.status === "NO_MATCH" && combinedResult.verdict === "UNVERIFIED") {
      combinedResult.verdict = "NO_KNOWN_THREAT";
      combinedResult.riskLevel = "LOW";
      combinedResult.statusCategory = "NO KNOWN THREAT MATCH";
      combinedResult.summary = "All configured threat-intelligence sources returned no matching record. This is not proof that the website is safe or genuine.";
    }
    recordVerdict("analyze_url", combinedResult.verdict);
    return {
      ...combinedResult, domainIntelligence, baseEcosystem,
      baseEcosystemSource: baseEcosystem?.source || "BUNDLED_LOCAL_SNAPSHOT",
      threatIntelligence
    };
  }],
  ["/api/check-payment", async input => {
    return { status: "UPCOMING", feature: "Payment Check", message: "Payment Check is on the roadmap and is not active in this release." };
    const result = evaluatePaymentIntent(input);
    recordVerdict("check_payment", result.status);
    return result;
  }],
  ["/api/threat-report", async input => {
    const result = await prepareThreatReport(input);
    recordVerdict("threat_report", result.verdict);
    return result;
  }],
  ["/api/inspect-calldata", async input => {
    return { status: "UPCOMING", feature: "Calldata Inspector", message: "Calldata Inspector is on the roadmap and is not active in this release." };
    const result = await payGuardInspectCalldata(input);
    recordVerdict("inspect_calldata", result.verdict);
    return result;
  }],
  ["/api/token-security", async input => {
    const result = await payGuardCheckTokenSecurity(input);
    recordVerdict("token_security", result.verdict);
    return result;
  }],
  ["/api/address-security", async input => {
    const result = await payGuardCheckAddressSecurity(input);
    recordVerdict("address_security", result.verdict);
    return result;
  }],
  ["/api/scan-wallet-tokens", async input => {
    return { status: "UPCOMING", feature: "Wallet Holdings", message: "Wallet Holdings is on the roadmap and is not active in this release." };
    const result = await payGuardScanWalletTokens(input);
    recordVerdict("scan_wallet_tokens", result.status === "SUCCESS" ? "PASS" : "UNVERIFIED");
    return result;
  }],
  ["/api/near-security", async input => {
    return { status: "UPCOMING", feature: "NEAR Security", message: "NEAR Security is on the roadmap and is not active in this release." };
    const result = await payGuardAnalyzeNearSecurity(input);
    recordVerdict("near_security", result.verdict);
    return result;
  }],
  ["/api/zeroex-price", async input => {
    const result = await payGuardInspectZeroExPrice(input);
    recordVerdict("zeroex_price", result.verdict);
    return result;
  }],
  ["/api/zeroex-quote", async input => {
    const result = await payGuardInspectZeroExQuote(input);
    recordVerdict("zeroex_quote", result.verdict);
    return result;
  }],
  ["/api/zeroex-decode", async input => {
    const result = payGuardDecodeZeroExTx(input?.transaction || input, input?.options || {});
    recordVerdict("zeroex_decode", result.verdict);
    return result;
  }],
  ["/api/assess", async input => {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      const error = new Error("Assessment request body must be a JSON object.");
      error.statusCode = 400;
      throw error;
    }
    const assessmentInput = {
      ...input,
      ...(Object.hasOwn(input, "contractAddress") && input.verifyContract === undefined ? { verifyContract: true } : {})
    };
    let assessment;
    try {
      assessment = await runSecurityAssessment(assessmentInput, {
        maxInputChars: 64_000,
        totalTimeoutMs: 20_000
      });
    } catch (err) {
      if (err instanceof TypeError || err instanceof RangeError) {
        const error = new Error(err.message);
        error.statusCode = 400;
        throw error;
      }
      throw err;
    }
    recordVerdict("assess", assessment.report?.dimensions?.securityVerdict || assessment.report?.overallStatus || "UNKNOWN");
    return {
      plan: assessment.plan,
      derivedChecks: assessment.derivedChecks,
      ...assessment.report
    };
  }]
]);

async function requestHandler(req, res) {
  const started = process.hrtime.bigint();
  let route = "other";
  let statusCode = 500;
  let requestPath = "";
  inFlight++;
  try {
    const parsed = new URL(req.url || "/", "http://localhost");
    requestPath = parsed.pathname;
    route = routeLabel(parsed.pathname);

    // Remote MCP Streamable HTTP transport endpoint
    if (parsed.pathname === "/mcp") {
      if (inFlight > MAX_CONCURRENT_REQUESTS) {
        statusCode = 429;
        return sendJson(res, statusCode, { error: "Server busy: maximum concurrency limit reached." });
      }
      const clientIp = resolveClientIp(req);
      if (!checkRateLimit(clientIp)) {
        statusCode = 429;
        return sendJson(res, statusCode, { error: "Rate limit exceeded. Try again later." });
      }
      if (stockShieldToolsEnabled()) await getStockShieldMcpHandler().handleRequest(req, res);
      else await handleMcpHttpRequest(req, res);
      statusCode = res.statusCode || 200;
      return;
    }

    // Handle CORS preflight
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type, authorization, payment-signature, x-payment",
        "access-control-max-age": "86400"
      });
      return res.end();
    }

    // Serve the Tailwind-generated utility stylesheet through the function
    // because this deployment uses a catch-all Vercel Node route.
    if (req.method === "GET" && parsed.pathname === "/assets/css/tailwind.css") {
      const cssPath = new URL("./public/assets/css/tailwind.css", import.meta.url);
      if (!existsSync(cssPath)) {
        statusCode = 404;
        res.writeHead(statusCode, {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff"
        });
        return res.end("Tailwind stylesheet is not built. Run npm run build:css.");
      }
      const css = readFileSync(cssPath);
      statusCode = 200;
      res.writeHead(statusCode, {
        "content-type": "text/css; charset=utf-8",
        "content-length": css.length,
        "cache-control": "public, max-age=31536000, immutable",
        "x-content-type-options": "nosniff"
      });
      return res.end(css);
    }

    // Serve the custom PayGuard brand mark through the catch-all Vercel function.
    if (req.method === "GET" && parsed.pathname === "/assets/payguard-mark.svg") {
      const logoPath = new URL("./public/assets/payguard-mark.svg", import.meta.url);
      if (!existsSync(logoPath)) {
        statusCode = 404;
        res.writeHead(statusCode, {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff"
        });
        return res.end("Brand asset not found.");
      }
      const logo = readFileSync(logoPath);
      statusCode = 200;
      res.writeHead(statusCode, {
        "content-type": "image/svg+xml; charset=utf-8",
        "content-length": logo.length,
        "cache-control": "public, max-age=3600",
        "x-content-type-options": "nosniff"
      });
      return res.end(logo);
    }

    // Serve the remaining public assets through the catch-all Vercel function.
    // Without this handler, linked CSS and deferred JavaScript files resolve to the
    // HTML fallback route, leaving the dashboard workspace unrendered and unstyled.
    if ((req.method === "GET" || req.method === "HEAD") && parsed.pathname.startsWith("/assets/")) {
      let decodedAssetPath;
      try {
        decodedAssetPath = decodeURIComponent(parsed.pathname);
      } catch {
        statusCode = 400;
        res.writeHead(statusCode, {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff"
        });
        return res.end("Invalid asset path.");
      }

      const assetPath = path.resolve(PUBLIC_DIRECTORY, "." + decodedAssetPath);
      if (!assetPath.startsWith(PUBLIC_DIRECTORY + path.sep) || !existsSync(assetPath)) {
        statusCode = 404;
        res.writeHead(statusCode, {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff"
        });
        return res.end("Asset not found.");
      }

      let asset;
      try {
        asset = readFileSync(assetPath);
      } catch {
        statusCode = 404;
        res.writeHead(statusCode, {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff"
        });
        return res.end("Asset not found.");
      }

      const contentTypes = {
        ".html": "text/html; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml; charset=utf-8",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".gif": "image/gif",
        ".ico": "image/x-icon",
        ".woff": "font/woff",
        ".woff2": "font/woff2",
        ".ttf": "font/ttf",
        ".otf": "font/otf"
      };
      const extension = path.extname(assetPath).toLowerCase();
      statusCode = 200;
      res.writeHead(statusCode, {
        "content-type": contentTypes[extension] || "application/octet-stream",
        "content-length": asset.length,
        "cache-control": "public, max-age=300, must-revalidate",
        "x-content-type-options": "nosniff"
      });
      return res.end(req.method === "HEAD" ? undefined : asset);
    }

    const isBrowserRequest = (req.headers["accept"] || "").includes("text/html");

    if (req.method === "GET" && parsed.pathname === "/agentic") {
      statusCode = 200;
      if (!cachedAgenticHtml) cachedAgenticHtml = loadAgenticHtml();
      const page = cachedAgenticHtml || "<!doctype html><title>PayGuard Agentic</title><h1>Agent guide unavailable</h1>";
      res.writeHead(statusCode, {
        "content-type": "text/html; charset=utf-8",
        "content-length": Buffer.byteLength(page),
        "cache-control": "no-cache",
        "x-content-type-options": "nosniff"
      });
      return res.end(req.method === "HEAD" ? undefined : page);
    }

    // Documentation & Whitepaper & FAQ Viewer
    if (req.method === "GET" && (parsed.pathname === "/whitepaper" || parsed.pathname === "/faq" || parsed.pathname === "/docs" || parsed.pathname.startsWith("/docs/"))) {
      statusCode = 200;
      if (!cachedDocsHtml) {
        cachedDocsHtml = loadDocsHtml();
      }
      let docSlug = "overview";
      if (parsed.pathname === "/whitepaper") {
        docSlug = "whitepaper";
      } else if (parsed.pathname === "/faq") {
        docSlug = "faq";
      } else if (parsed.pathname.startsWith("/docs/")) {
        docSlug = parsed.pathname.replace(/^\/docs\/?/, "") || "overview";
      }
      const responseHtml = renderDocPage(docSlug, cachedDocsHtml || "<!DOCTYPE html><html><head><title>PayGuard Documentation</title></head><body><div id='docViewer'>{{DOC_CONTENT}}</div></body></html>");
      res.writeHead(statusCode, {
        "content-type": "text/html; charset=utf-8",
        "content-length": Buffer.byteLength(responseHtml),
        "cache-control": "no-cache",
        "access-control-allow-origin": "*"
      });
      return res.end(responseHtml);
    }
    // Interactive Dashboard Operator Console
    if (req.method === "GET" && parsed.pathname === "/dashboard") {
      statusCode = 200;
      if (!cachedDashboardHtml) {
        cachedDashboardHtml = loadDashboardHtml();
      }
      const responseHtml = cachedDashboardHtml || "<!DOCTYPE html><html><head><title>PayGuard Dashboard</title></head><body><h1>PayGuard Dashboard</h1></body></html>";
      res.writeHead(statusCode, {
        "content-type": "text/html; charset=utf-8",
        "content-length": Buffer.byteLength(responseHtml),
        "cache-control": "no-cache",
        "access-control-allow-origin": "*"
      });
      return res.end(responseHtml);
    }

    if (req.method === "GET" && parsed.pathname === "/stock-url-analysis") {
      if (!cachedStockUrlAnalysisHtml) cachedStockUrlAnalysisHtml = loadStockUrlAnalysisHtml();
      const page = cachedStockUrlAnalysisHtml || "<!doctype html><title>StockShield unavailable</title><h1>StockShield page unavailable</h1>";
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" });
      return res.end(page);
    }



    // StockShield Base Tokenized Stock AI Agent Dashboard
    if (req.method === "GET" && parsed.pathname === "/stockshield") {
      statusCode = 200;
      if (!cachedStockShieldHtml) {
        cachedStockShieldHtml = loadStockShieldHtml();
      }
      const responseHtml = cachedStockShieldHtml || "<!DOCTYPE html><html><head><title>PayGuard StockShield</title></head><body><h1>PayGuard StockShield</h1></body></html>";
      res.writeHead(statusCode, {
        "content-type": "text/html; charset=utf-8",
        "content-length": Buffer.byteLength(responseHtml),
        "cache-control": "no-cache",
        "access-control-allow-origin": "*"
      });
      return res.end(responseHtml);
    }

    // Dedicated StockShield Agent dashboard; no iframe or dashboard-tab embedding.
    if (req.method === "GET" && parsed.pathname === "/agent") {
      if (!cachedStockShieldAgentHtml) cachedStockShieldAgentHtml = loadStockShieldAgentHtml();
      const responseHtml = cachedStockShieldAgentHtml || "<!doctype html><title>PayGuard Agent unavailable</title><h1>PayGuard Agent dashboard unavailable</h1>";
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-length": Buffer.byteLength(responseHtml),
        "cache-control": "no-cache",
        "access-control-allow-origin": "*"
      });
      return res.end(responseHtml);
    }

    if (req.method === "GET" && parsed.pathname === "/calculators") {
      statusCode = 200;
      if (!cachedCalculatorsHtml) cachedCalculatorsHtml = loadCalculatorsHtml();
      const responseHtml = cachedCalculatorsHtml || "<!DOCTYPE html><html lang='en'><title>Calculators unavailable</title><body><h1>Calculators workspace unavailable</h1></body></html>";
      res.writeHead(statusCode, {
        "content-type": "text/html; charset=utf-8",
        "content-length": Buffer.byteLength(responseHtml),
        "cache-control": "no-cache",
        "access-control-allow-origin": "*"
      });
      return res.end(responseHtml);
    }

    if (req.method === "GET" && parsed.pathname === "/stockshield/workstation") {
      statusCode = 200;
      if (!cachedStockShieldWorkstationHtml) cachedStockShieldWorkstationHtml = loadStockShieldWorkstationHtml();
      const responseHtml = cachedStockShieldWorkstationHtml || "<!DOCTYPE html><html lang='en'><title>StockShield workspace unavailable</title><body><h1>StockShield workspace unavailable</h1></body></html>";
      res.writeHead(statusCode, { "content-type": "text/html; charset=utf-8", "content-length": Buffer.byteLength(responseHtml), "cache-control": "no-cache", "access-control-allow-origin": "*" });
      return res.end(responseHtml);
    }

    // Single-File Web3 Security Workspace
    if (req.method === "GET" && (parsed.pathname === "/workspace" || parsed.pathname === "/security-workspace")) {
      statusCode = 200;
      if (!cachedWorkspaceHtml) {
        cachedWorkspaceHtml = loadWorkspaceHtml();
      }
      const responseHtml = cachedWorkspaceHtml || cachedDashboardHtml || "<!DOCTYPE html><html><head><title>PayGuard Security Workspace</title></head><body><h1>PayGuard Security Workspace</h1></body></html>";
      res.writeHead(statusCode, {
        "content-type": "text/html; charset=utf-8",
        "content-length": Buffer.byteLength(responseHtml),
        "cache-control": "no-cache",
        "access-control-allow-origin": "*"
      });
      return res.end(responseHtml);
    }

    // High-Impact Landing Page (explains hierarchy & inner workings)
    if (req.method === "GET" && (parsed.pathname === "/landing" || ((parsed.pathname === "/" || parsed.pathname === "") && isBrowserRequest))) {
      statusCode = 200;
      if (!cachedLandingHtml) {
        cachedLandingHtml = loadLandingHtml();
      }
      const responseHtml = cachedLandingHtml || cachedDashboardHtml || "<!DOCTYPE html><html><head><title>PayGuard</title></head><body><h1>PayGuard</h1></body></html>";
      res.writeHead(statusCode, {
        "content-type": "text/html; charset=utf-8",
        "content-length": Buffer.byteLength(responseHtml),
        "cache-control": "no-cache",
        "access-control-allow-origin": "*"
      });
      return res.end(responseHtml);
    }

    if (req.method === "GET" && (parsed.pathname === "/" || parsed.pathname === "")) {
      statusCode = 200;
      return sendJson(res, statusCode, {
        service: "payguard",
        version: "0.1.0",
        description: "PayGuard free Base-first ecosystem security platform — Verify Before You Trust",
        endpoints: {
          landing: "/",
          dashboard: "/dashboard",
          docs: "/docs",
          whitepaper: "/whitepaper",
          faq: "/faq",
          health: "/health",
          mcp: "/mcp",
          analyzeUrl: "/api/analyze-url",
          threatIntelligence: "/api/threat-intelligence",
          threatIntelligenceAddress: "/api/threat-intelligence/address",
          threatIntelligenceStatus: "/api/threat-intelligence/status",
          stockUrlAnalysis: "/api/stock-url-analysis",
          checkPayment: "/api/check-payment",
          threatReport: "/api/threat-report",
          inspectCalldata: "/api/inspect-calldata",
          tokenSecurity: "/api/token-security",
          addressSecurity: "/api/address-security",
          scanWalletTokens: "/api/scan-wallet-tokens",
          capabilities: "/api/capabilities",
          bazaar: "/.well-known/x402-bazaar.json",
          metrics: "/metrics"
        }
      });
    }

    if (req.method === "GET" && parsed.pathname === "/api/capabilities") {
      statusCode = 200;
      return sendJson(res, statusCode, {
        service: "payguard",
        version: "0.1.0",
        mode: "read-only",
        threatIntelligenceConfigured: true,
        publicThreatIntelligenceConfigured: true,
        publicThreatIntelligenceSources: ["MetaMask eth-phishing-detect", "ScamSniffer", "Phantom blocklist", "DefiLlama protocols"],
        externalReputationConfigured: Boolean(
          (process.env.PHISHTANK_API_KEY && process.env.PHISHTANK_API_KEY.trim()) ||
          (process.env.URLHAUS_AUTH_KEY && process.env.URLHAUS_AUTH_KEY.trim())
        ),
        goPlusConfigured: Boolean(process.env.GOPLUS_API_KEY && process.env.GOPLUS_API_KEY.trim()),
        phishTankConfigured: Boolean(process.env.PHISHTANK_API_KEY && process.env.PHISHTANK_API_KEY.trim()),
        urlhausConfigured: Boolean(process.env.URLHAUS_AUTH_KEY && process.env.URLHAUS_AUTH_KEY.trim()),
        domainIntelligenceProviders: ["IANA RDAP", "Cloudflare DNS over HTTPS", "crt.sh Certificate Transparency"],
        zeroexStatus: getZeroExConfigStatus(),
        supportedChains: ["8453"],
        stockshieldConfigured: Boolean(process.env.STOCKSHIELD_BACKEND_URL && process.env.STOCKSHIELD_API_KEY),
        endpoints: {
          urlAnalysis: "/api/analyze-url",
          websiteSnapshotAnalysis: "/api/scan-website-snapshot",
          stockshield: "/stockshield",
          stockshieldInspect: "/api/stockshield/inspect",
          stockshieldNav: "/api/stockshield/nav",
          stockshieldChat: "/api/stockshield/chat",
          stockshieldRpcHealth: "/api/stockshield/rpc-health"
        },
        modules: [
          "url-sentinel",
          "passive-website-snapshot-analyzer",
          "payment-guard",
          "calldata-inspector",
          "token-security",
          "address-security",
          "wallet-token-scanner",
          "threat-report",
          "zeroex-swap-v2",
          "zeroex-decoder",
          "stockshield-ai-agent"
        ]
      });
    }

    if (req.method === "GET" && parsed.pathname === "/health") {
      statusCode = 200;
      return sendJson(res, statusCode, { ok: true, service: "payguard", mode: "read-only", paymentExecution: false });
    }

    if (req.method === "GET" && (parsed.pathname === "/.well-known/x402-bazaar.json" || parsed.pathname === "/api/bazaar")) {
      statusCode = 200;
      return sendJson(res, statusCode, BAZAAR_DISCOVERY_METADATA);
    }

    if (req.method === "GET" && parsed.pathname === "/metrics") {
      const body = renderMetrics();
      statusCode = 200;
      res.writeHead(statusCode, {
        "content-type": "text/plain; version=0.0.4; charset=utf-8",
        "content-length": Buffer.byteLength(body),
        "cache-control": "no-store",
        "access-control-allow-origin": "*",
        "x-content-type-options": "nosniff"
      });
      return res.end(body);
    }

    if (parsed.pathname.startsWith("/api/stockshield/")) {
      if (inFlight > MAX_CONCURRENT_REQUESTS) {
        statusCode = 429;
        return sendJson(res, statusCode, { error: "Server busy: maximum concurrency limit reached." });
      }
      const clientIp = resolveClientIp(req);
      if (!checkRateLimit(clientIp)) {
        statusCode = 429;
        return sendJson(res, statusCode, { error: "Rate limit exceeded. Try again later." });
      }
      if (req.method === "GET" && parsed.pathname === "/api/stockshield/tokenized-stocks") {
        try {
          const directory = await listBaseTokenizedStocks();
          statusCode = 200;
          return sendJson(res, statusCode, directory, { "cache-control": "public, max-age=15, stale-while-revalidate=30" });
        } catch (error) {
          statusCode = 503;
          return sendJson(res, statusCode, { status: "UNVERIFIED", error: error.message || "Official Coinbase tokenized-stock directory unavailable." });
        }
      }
      if (req.method === "GET" && parsed.pathname === "/api/stockshield/history") {
        try {
          const history = await getStockShieldHistory({ symbol: parsed.searchParams.get("symbol") || "" });
          statusCode = 200;
          return sendJson(res, statusCode, history, { "cache-control": "public, max-age=60, stale-while-revalidate=120" });
        } catch (error) {
          statusCode = error instanceof StockShieldHistoryError ? error.status : 502;
          return sendJson(res, statusCode, {
            status: "UNAVAILABLE",
            error: error instanceof StockShieldHistoryError ? error.message : "StockShield history provider is unavailable.",
          }, { "cache-control": "no-store" });
        }
      }
      if (req.method === "GET" && parsed.pathname === "/api/stockshield/discovery") {
        const upstream = await proxyStockShieldRequest({ operation: "discovery", clientIp });
        // Older Azure backends may reject the bounded discovery limit with HTTP 422; use the
        // safe public-directory fallback rather than failing the whole Market page.
        if ([401, 422, 502, 503, 504].includes(upstream.status)) {
          try {
            const [directory, marketDirectory] = await Promise.all([
              listBaseTokenizedStocks(),
              listBaseStocksMarket().catch(() => null),
            ]);
            statusCode = 200;
            return sendJson(res, statusCode, buildStockShieldRegistryFallback(directory, upstream.status, marketDirectory), { "cache-control": "public, max-age=10, stale-while-revalidate=20" });
          } catch {
            // Preserve the precise upstream error if the public registry is also unavailable.
          }
        }
        statusCode = upstream.status;
        return sendJson(res, statusCode, upstream.body);
      }
      if (req.method === "GET" && parsed.pathname === "/api/stockshield/market") {
        const upstream = await proxyStockShieldRequest({ operation: "market", address: parsed.searchParams.get("address"), clientIp });
        statusCode = upstream.status;
        return sendJson(res, statusCode, upstream.body);
      }
      if (req.method === "GET" && parsed.pathname === "/api/stockshield/contract-security") {
        const upstream = await proxyStockShieldRequest({ operation: "contractSecurity", address: parsed.searchParams.get("address"), clientIp });
        statusCode = upstream.status;
        return sendJson(res, statusCode, upstream.body);
      }
      if (req.method === "GET" && parsed.pathname === "/api/stockshield/rpc-health") {
        const upstream = await proxyStockShieldRequest({ operation: "rpcHealth", clientIp });
        statusCode = upstream.status;
        return sendJson(res, statusCode, upstream.body);
      }
      const readOnlyRoutes = {
        "/api/stockshield/liquidity": "liquidity",
        "/api/stockshield/liquidity-probe": "liquidityProbe",
        "/api/stockshield/oracle": "oracle",
        "/api/stockshield/market-manipulation": "marketManipulation",
        "/api/stockshield/authenticity": "authenticity",
        "/api/stockshield/discovery/top10": "top10",
        "/api/stockshield/afterbook/tape": "afterbookTape",
        "/api/stockshield/afterbook/basis-stats": "afterbookBasisStats"
      };
      const readOnlyOperation = readOnlyRoutes[parsed.pathname];
      if (req.method === "GET" && readOnlyOperation) {
        const upstream = await proxyStockShieldRequest({
          operation: readOnlyOperation,
          address: parsed.searchParams.get("address"),
          clientIp
        });
        statusCode = upstream.status;
        return sendJson(res, statusCode, upstream.body);
      }
      if (req.method === "GET" && parsed.pathname === "/api/stockshield/search") {
        const upstream = await proxyStockShieldRequest({
          operation: "search",
          query: parsed.searchParams.get("q"),
          clientIp
        });
        statusCode = upstream.status;
        return sendJson(res, statusCode, upstream.body);
      }
      if (req.method === "GET" && parsed.pathname === "/api/stockshield/suggest") {
        const upstream = await proxyStockShieldRequest({
          operation: "suggest",
          query: parsed.searchParams.get("q"),
          clientIp
        });
        statusCode = upstream.status;
        return sendJson(res, statusCode, upstream.body);
      }
      if (req.method === "GET" && parsed.pathname === "/api/stockshield/inspect") {
        const upstream = await proxyStockShieldRequest({
          operation: "inspect",
          address: parsed.searchParams.get("address"),
          clientIp
        });
        statusCode = upstream.status;
        return sendJson(res, statusCode, upstream.body);
      }
      if (req.method === "GET" && parsed.pathname === "/api/stockshield/nav") {
        const upstream = await proxyStockShieldRequest({
          operation: "nav",
          address: parsed.searchParams.get("address"),
          clientIp
        });
        statusCode = upstream.status;
        return sendJson(res, statusCode, upstream.body);
      }
      if (req.method === "POST" && parsed.pathname === "/api/stockshield/chat") {
        const input = await readJson(req);
        const upstream = await proxyStockShieldRequest({ operation: "chat", body: input, clientIp });
        statusCode = upstream.status;
        return sendJson(res, statusCode, upstream.body);
      }
    }

    if (req.method === "GET" && (parsed.pathname === "/api/threat-intelligence" || parsed.pathname === "/api/threat-intelligence/status")) {
      if (inFlight > MAX_CONCURRENT_REQUESTS) {
        statusCode = 429;
        return sendJson(res, statusCode, { error: "Server busy: maximum concurrency limit reached." });
      }
      const statusClientIp = resolveClientIp(req);
      if (!checkRateLimit(statusClientIp)) {
        statusCode = 429;
        return sendJson(res, statusCode, { error: "Rate limit exceeded. Try again later." });
      }
      const statuses = await getThreatIntelligenceSourceStatus();
      statusCode = 200;
      return sendJson(res, statusCode, {
        service: "payguard-threat-intelligence",
        mode: "public-sources-no-api-key",
        sources: statuses,
        endpoints: {
          domain: "POST /api/threat-intelligence",
          address: "POST /api/threat-intelligence/address",
          urlAnalysis: "POST /api/analyze-url"
        },
        notice: "Stale or unavailable feeds are never interpreted as clean."
      });
    }

    if (req.method !== "POST" || !routes.has(parsed.pathname)) {
      statusCode = 404;
      return sendJson(res, statusCode, { error: "Not found." });
    }

    if (inFlight > MAX_CONCURRENT_REQUESTS) {
      statusCode = 429;
      return sendJson(res, statusCode, { error: "Server busy: maximum concurrency limit reached." });
    }

    const clientIp = resolveClientIp(req);
    if (!checkRateLimit(clientIp)) {
      statusCode = 429;
      return sendJson(res, statusCode, { error: "Rate limit exceeded. Try again later." });
    }

    // Optional x402 payment verification
    const requireX402 = process.env.PAYGUARD_REQUIRE_X402 === "true";
    const paymentHeader = req.headers["payment-signature"] || req.headers["x-payment"];

    if (requireX402 && !paymentHeader) {
      const challenge = build402Challenge(req.url);
      statusCode = challenge.status;
      return sendJson(res, statusCode, challenge.body, challenge.headers);
    }

    let extraHeaders = {};
    if (paymentHeader) {
      const paymentRes = await verifyPaymentProof(paymentHeader, req.url);
      const liveSettlementVerified = paymentRes.valid === true &&
        paymentRes.mode === "live_facilitator" &&
        paymentRes.settlement?.settled === true &&
        paymentRes.settlement?.simulated === false;

      // A mock/simulated proof is never sufficient to unlock an x402-protected route.
      if (requireX402 && !liveSettlementVerified) {
        statusCode = 402;
        return sendJson(res, statusCode, {
          error: "Live payment settlement is required.",
          reason: paymentRes.reason || "Mock or simulated payment proofs cannot satisfy PAYGUARD_REQUIRE_X402."
        });
      }

      if (liveSettlementVerified) {
        extraHeaders["x-payment-verified"] = "true";
        extraHeaders["x-payment-mode"] = "live_facilitator";
      } else if (paymentRes.mode === "mock_simulation") {
        // Keep simulation visible without implying that a payment was verified or settled.
        extraHeaders["x-payment-mode"] = "mock_simulation";
      }
    }

    const input = await readJson(req);
    const result = await routes.get(parsed.pathname)(input);
    statusCode = 200;
    return sendJson(res, statusCode, result, extraHeaders);
  } catch (error) {
    console.error("[PayGuard Server Error]", error);
    statusCode = Number.isInteger(error && error.statusCode) ? error.statusCode : 500;
    const message = statusCode >= 500 ? (process.env.NODE_ENV === "development" ? (error.stack || error.message) : "Internal error. Check server logs.") : error.message;
    const body = { error: message };
    if (requestPath === "/api/stock-url-analysis" || requestPath === "/stock-url-analysis") body.status = "ANALYSIS_ERROR";
    return sendJson(res, statusCode, body);
  } finally {
    inFlight = Math.max(0, inFlight - 1);
    if (!(route === "other" && req.url === "/metrics")) {
      const elapsed = Number(process.hrtime.bigint() - started) / 1e9;
      recordRequest(route, statusCode, elapsed);
    }
  }
}

const server = http.createServer(requestHandler);

server.requestTimeout = 10_000;
server.headersTimeout = 5_000;
server.keepAliveTimeout = 5_000;
server.maxRequestsPerSocket = 500;

const isDirectRun = process.argv[1] && (
  process.argv[1].endsWith("server.mjs") ||
  process.argv[1].endsWith("server.js")
);

if (isDirectRun || process.env.PAYGUARD_START_LISTEN === "true") {
  if (HOST) {
    server.listen(PORT, HOST, () => {
      const addr = server.address();
      console.log(`PayGuard API listening on ${HOST}:${typeof addr === "object" && addr ? addr.port : PORT}`);
    });
  } else {
    server.listen(PORT, () => {
      const addr = server.address();
      console.log(`PayGuard API listening on port ${typeof addr === "object" && addr ? addr.port : PORT}`);
    });
  }

  function shutdown() {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  }
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

export { server, requestHandler, routes, checkRateLimit, resolveClientIp, sendJson, readJson, handleMcpHttpRequest };
export default requestHandler;
