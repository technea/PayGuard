const { URL } = require("node:url");

const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;
const cache = new Map();

function redactedUrl(parsed) {
  const copy = new URL(parsed.toString());
  copy.username = "";
  copy.password = "";
  copy.search = "";
  copy.hash = "";
  copy.pathname = copy.pathname.split("/").map(segment => {
    let decoded = segment;
    try { decoded = decodeURIComponent(segment); } catch { /* Preserve encoded segment. */ }
    return segment.length > 32 || /(?:token|secret|session|reset|recovery|private.?key|signature|auth.?code|invite.?code)/i.test(decoded)
      ? "[REDACTED]" : segment;
  }).join("/");
  return copy.toString();
}

function readAuthKey() {
  try {
    if (typeof process !== "undefined" && typeof process.env?.URLHAUS_AUTH_KEY === "string") {
      return process.env.URLHAUS_AUTH_KEY.trim();
    }
  } catch { /* Environment variables are unavailable in some plugin hosts. */ }
  return "";
}

function cacheResult(key, result, now = Date.now()) {
  if (result.status !== "MATCH" && result.status !== "NO_MATCH") return;
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { result, expiresAt: now + CACHE_TTL_MS });
}

/** URLhaus is a malware-distribution URL database, not a phishing database. */
async function queryUrlhaus(parsed, options = {}) {
  const lookupScope = "origin_and_redacted_path_without_query";
  const authKey = typeof options.authKey === "string" ? options.authKey.trim() : readAuthKey();
  const fetchImpl = options.fetchImpl || (typeof fetch === "function" ? fetch : null);
  const base = { provider: "URLhaus", lookupScope, threatCategory: "malware_distribution" };
  if (!authKey) return { ...base, status: "NOT_CONFIGURED" };
  if (typeof fetchImpl !== "function") return { ...base, status: "UNAVAILABLE" };

  const lookup = redactedUrl(parsed);
  const canCache = typeof globalThis.fetch === "function" && fetchImpl === globalThis.fetch;
  if (canCache) {
    const cached = cache.get(lookup);
    if (cached && cached.expiresAt > Date.now()) return { ...cached.result, cache: "HIT" };
    if (cached) cache.delete(lookup);
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let response;
    try {
      response = await fetchImpl("https://urlhaus-api.abuse.ch/v1/url/", {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "accept": "application/json",
          "user-agent": "PayGuard URL Sentinel/1.0",
          "Auth-Key": authKey
        },
        body: new URLSearchParams({ url: lookup }).toString(),
        signal: controller.signal,
        redirect: "manual"
      });
    } finally { clearTimeout(timer); }

    if (!response || !response.ok || (response.status >= 300 && response.status < 400)) {
      return { ...base, status: "UNAVAILABLE" };
    }
    const body = await response.text();
    if (new TextEncoder().encode(body).byteLength > 128_000) return { ...base, status: "UNAVAILABLE" };
    const data = JSON.parse(body);
    if (data?.query_status === "no_results") {
      const result = { ...base, status: "NO_MATCH" };
      if (canCache) cacheResult(lookup, result);
      return result;
    }
    if (data?.query_status === "ok" && typeof data.url === "string") {
      const result = {
        ...base,
        status: "MATCH",
        threat: typeof data.threat === "string" ? data.threat : "malware_distribution",
        urlStatus: typeof data.url_status === "string" ? data.url_status : "unknown",
        dateAdded: typeof data.date_added === "string" ? data.date_added : null,
        urlhausId: Number.isInteger(Number(data.id)) && Number(data.id) > 0 ? Number(data.id) : null,
        tags: Array.isArray(data.tags) ? data.tags.filter(tag => typeof tag === "string").slice(0, 20) : []
      };
      if (canCache) cacheResult(lookup, result);
      return result;
    }
    return { ...base, status: "REVIEW" };
  } catch {
    return { ...base, status: "UNAVAILABLE" };
  }
}

function clearUrlhausCache() { cache.clear(); }
module.exports = { queryUrlhaus, clearUrlhausCache };
