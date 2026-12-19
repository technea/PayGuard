import { getRegistrableDomain } from "./domain-intelligence.mjs";

const SOURCES = Object.freeze({
  metamask: { name: "MetaMask eth-phishing-detect", url: "https://raw.githubusercontent.com/MetaMask/eth-phishing-detect/main/src/config.json", ttlMs: 900000 },
  scamsnifferDomains: { name: "ScamSniffer domain database", url: "https://raw.githubusercontent.com/scamsniffer/scam-database/main/blacklist/domains.json", ttlMs: 900000 },
  scamsnifferAddresses: { name: "ScamSniffer address database", url: "https://raw.githubusercontent.com/scamsniffer/scam-database/main/blacklist/address.json", ttlMs: 900000 },
  phantom: { name: "Phantom blocklist", url: "https://raw.githubusercontent.com/phantom/blocklist/refs/heads/master/blocklist.yaml", fallbackUrls: ["https://cdn.jsdelivr.net/gh/phantom/blocklist@master/blocklist.yaml", "https://api.github.com/repos/phantom/blocklist/contents/blocklist.yaml?ref=master"], ttlMs: 1800000 },
  defillama: { name: "DefiLlama protocol directory", url: "https://api.llama.fi/protocols", ttlMs: 3600000 }
});
const SOURCE_ROLES = Object.freeze({
  metamask: "DOMAIN_BLOCKLIST", scamsnifferDomains: "DOMAIN_BLOCKLIST", phantom: "DOMAIN_BLOCKLIST",
  scamsnifferAddresses: "ADDRESS_DATABASE", defillama: "PROTOCOL_DIRECTORY"
});
const cache = new Map();
const MAX_FEED_BYTES = 12 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 8000;

function hostname(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 2048) return null;
  try {
    const parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : "https://" + value);
    // Ignore URL userinfo: only parsed.hostname is used downstream. Credentials, path, query and fragment
    // are never sent to reputation feeds.
    if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) return null;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
    if (!host || !host.includes(".") || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || /^\d+(?:\.\d+){3}$/.test(host) || host.includes(":")) return null;
    return host;
  } catch { return null; }
}
function asStrings(value, output = []) {
  if (typeof value === "string") output.push(value);
  else if (Array.isArray(value)) for (const item of value) asStrings(item, output);
  else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) {
    if (/^(domain|hostname|url|host|address)$/i.test(key)) asStrings(item, output);
    else if (item === true && hostname(key)) output.push(key);
  }
  return output;
}
function normalizeDomainSet(values) {
  const result = new Set();
  for (const value of values) { const host = hostname(value); if (host) result.add(host); }
  return [...result];
}
function extractYamlDomains(text) {
  const values = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || /^(blocklist|domains|items):\s*$/i.test(trimmed) || /^versionTag:/i.test(trimmed)) continue;
    const match = trimmed.match(/^\s*-\s+(?:url|domain|hostname):\s*(?:"([^"]+)"|'([^']+)'|([^\s#]+))/i);
    if (match) values.push(match[1] || match[2] || match[3]);
  }
  return values;
}
async function fetchText(url, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { method: "GET", headers: { accept: "application/json, text/plain, application/yaml" }, signal: controller.signal, redirect: "error" });
    const http_status = Number.isInteger(response?.status) ? response.status : null;
    if (!response?.ok) return { status: http_status === 404 ? "NOT_FOUND" : "UNAVAILABLE", http_status };
    const body = await response.text();
    if (Buffer.byteLength(body, "utf8") > MAX_FEED_BYTES) return { status: "RESPONSE_TOO_LARGE", http_status };
    return { status: "AVAILABLE", body, fetchedAt: new Date().toISOString(), http_status };
  } catch {
    return { status: controller.signal.aborted ? "TIMEOUT" : "UNAVAILABLE", http_status: null,
      failure_reason: controller.signal.aborted ? "REQUEST_TIMEOUT" : "FETCH_REJECTED" };
  }
  finally { clearTimeout(timer); }
}
function summarizeFetchAttempt(endpoint, fetched) {
  return {
    endpoint,
    status: fetched.status,
    http_status: fetched.http_status ?? null,
    failure_reason: fetched.failure_reason || null
  };
}
async function loadSource(id, fetchImpl = globalThis.fetch) {
  const definition = SOURCES[id];
  if (!definition) return { source: id, status: "NOT_CONFIGURED" };
  const cached = cache.get(id);
  if (cached && cached.expiresAt > Date.now()) return structuredClone(cached.value);
  if (typeof fetchImpl !== "function") return { source: id, status: "UNAVAILABLE" };
  const fetch_attempts = [];
  let fetched = await fetchText(definition.url, fetchImpl);
  let fetchedEndpoint = "PRIMARY";
  fetch_attempts.push(summarizeFetchAttempt("PRIMARY", fetched));
  if (fetched.status !== "AVAILABLE") {
    let fallbackIndex = 0;
    for (const fallbackUrl of definition.fallbackUrls || []) {
      const fallback = await fetchText(fallbackUrl, fetchImpl);
      fallbackIndex += 1;
      const endpoint = "FALLBACK_" + fallbackIndex;
      fetch_attempts.push(summarizeFetchAttempt(endpoint, fallback));
      if (fallback.status === "AVAILABLE") { fetched = fallback; fetchedEndpoint = endpoint; break; }
      if (fallback.status !== "NOT_FOUND") fetched = fallback;
    }
  }
  if (fetched.status !== "AVAILABLE") {
    if (cached?.value?.status === "AVAILABLE") return {
      ...structuredClone(cached.value), freshness: "STALE", refresh_status: fetched.status, fetch_attempts
    };
    return { source: id, name: definition.name, status: fetched.status, fetched_at: null, count: 0, fetch_attempts };
  }
  let parsed;
  try {
    if (id === "phantom" && fetchedEndpoint === "FALLBACK_2") {
      const payload = JSON.parse(fetched.body);
      if (payload?.encoding !== "base64" || typeof payload.content !== "string") throw new TypeError("Invalid GitHub Contents API payload");
      parsed = Buffer.from(payload.content.replace(/\\s/g, ""), "base64").toString("utf8");
    } else {
      parsed = id === "phantom" ? fetched.body : JSON.parse(fetched.body);
    }
  } catch { return { source: id, name: definition.name, status: "INVALID_RESPONSE", fetched_at: null, count: 0, fetch_attempts }; }
  let domains = [], allowlist = [], fuzzylist = [], addresses = [], protocols = [], tolerance = 1;
  if (id === "metamask") {
    domains = asStrings(parsed?.blacklist || parsed?.blocklist || []);
    allowlist = asStrings(parsed?.whitelist || parsed?.allowlist || []);
    fuzzylist = asStrings(parsed?.fuzzylist || []);
    tolerance = Number.isInteger(parsed?.tolerance) ? Math.max(0, Math.min(2, parsed.tolerance)) : 1;
  } else if (id === "scamsnifferDomains") domains = asStrings(parsed);
  else if (id === "scamsnifferAddresses") addresses = asStrings(parsed).filter(value => /^0x[a-f0-9]{40}$/i.test(value)).map(value => value.toLowerCase());
  else if (id === "phantom") domains = extractYamlDomains(parsed);
  else if (id === "defillama") protocols = Array.isArray(parsed) ? parsed : [];
  const validSchema = id === "metamask"
    ? Array.isArray(parsed?.blacklist || parsed?.blocklist) && Array.isArray(parsed?.whitelist || parsed?.allowlist) && Array.isArray(parsed?.fuzzylist)
    : id === "scamsnifferDomains" ? Array.isArray(parsed) && domains.length > 0
    : id === "scamsnifferAddresses" ? Array.isArray(parsed) && addresses.length > 0
    : id === "phantom" ? domains.length > 0
    : id === "defillama" ? Array.isArray(parsed) && protocols.length > 0
    : false;
  if (!validSchema) {
    if (cached?.value?.status === "AVAILABLE") return { ...structuredClone(cached.value), freshness: "STALE", refresh_status: "INVALID_RESPONSE" };
    return { source: id, name: definition.name, status: "INVALID_RESPONSE", fetched_at: null, count: 0, fetch_attempts };
  }
  const snapshot = {
    source: id, name: definition.name, status: "AVAILABLE", fetched_at: fetched.fetchedAt, freshness: "FRESH",
    fetch_attempts,
    domains: normalizeDomainSet(domains), allowlist: normalizeDomainSet(allowlist), fuzzylist: normalizeDomainSet(fuzzylist),
    addresses: [...new Set(addresses)], protocols: protocols.slice(0, 15000), tolerance
  };
  snapshot.count = snapshot.domains.length + snapshot.allowlist.length + snapshot.fuzzylist.length + snapshot.addresses.length + snapshot.protocols.length;
  cache.set(id, { value: snapshot, expiresAt: Date.now() + definition.ttlMs });
  return structuredClone(snapshot);
}
function levenshtein(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = next;
  }
  return prev[b.length];
}
function matchFuzzy(host, candidates, tolerance = 1) {
  const root = getRegistrableDomain(host) || host, label = root.split(".")[0];
  for (const candidate of candidates) {
    const candidateRoot = getRegistrableDomain(candidate) || candidate, candidateLabel = candidateRoot.split(".")[0];
    if (candidateRoot === root || Math.abs(candidateLabel.length - label.length) > tolerance) continue;
    const distance = levenshtein(label, candidateLabel);
    if (distance > 0 && distance <= tolerance) return { matched_domain: candidateRoot, distance };
  }
  return null;
}
function protocolDomain(protocol) {
  for (const key of ["url", "website", "websiteUrl"]) { const host = hostname(protocol?.[key]); if (host) return host; }
  return null;
}
function auditLinks(protocol) {
  const raw = protocol?.audit_links ?? protocol?.auditLinks ?? [];
  const values = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,;\s]+/) : [];
  return [...new Set(values.filter(value => typeof value === "string" && /^https:\/\//i.test(value)).slice(0, 10))];
}
async function enrichDefiLlamaProtocol(protocol, fetchImpl) {
  if (!protocol?.slug || typeof protocol.slug !== "string" || protocol.slug.length > 160) return protocol;
  const key = "defillama-detail:" + protocol.slug;
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const fetched = await fetchText("https://api.llama.fi/protocol/" + encodeURIComponent(protocol.slug), fetchImpl);
  if (fetched.status !== "AVAILABLE") return protocol;
  try {
    const detail = JSON.parse(fetched.body);
    const merged = { ...protocol, ...detail };
    cache.set(key, { value: merged, expiresAt: Date.now() + 3600000 });
    return merged;
  } catch { return protocol; }
}
const isUsable = source => source.status === "AVAILABLE" && source.freshness === "FRESH";
const names = list => list.map(source => source.name).join(", ");
/**
 * Plain-language coverage statement. It names the sources that answered and the ones that did not,
 * and never claims that no lookup occurred when some sources responded.
 */
export function describeCoverage(sources, exactMatch, _legacyComplete) {
  const domainSources = sources.filter(source => source.role === "DOMAIN_BLOCKLIST");
  const contextualSources = sources.filter(source => source.role !== "DOMAIN_BLOCKLIST");
  const usable = list => list.filter(isUsable);
  const missing = list => list.filter(source => !isUsable(source));
  const domainUsable = usable(domainSources);
  const domainMissing = missing(domainSources);
  const contextUsable = usable(contextualSources);
  const contextMissing = missing(contextualSources);
  const domainComplete = domainSources.length > 0 && domainMissing.length === 0;
  const describeMissing = list => missing(list).map(source => ({
    source: source.source, name: source.name,
    status: source.status === "AVAILABLE" ? (source.freshness || "STALE") : source.status,
    role: source.role
  }));
  const unavailable_sources = describeMissing(domainSources);
  const contextual_unavailable_sources = describeMissing(contextualSources);
  const contextSummary = contextualSources.length
    ? "Context-only feeds: " + contextUsable.length + "/" + contextualSources.length + " available" +
      (contextUsable.length ? " (" + names(contextUsable) + ")" : "") +
      (contextMissing.length ? "; unavailable: " + contextual_unavailable_sources.map(item => item.name + " (" + item.status + ")").join(", ") : "") +
      ". These feeds provide address or directory context, not domain blocklist coverage."
    : "No context-only feeds are configured.";
  let summary;
  if (exactMatch) summary = "An exact malicious-domain blocklist match was returned. See the findings. " + contextSummary;
  else if (domainUsable.length === 0) summary = "No domain blocklist responded, so no domain threat check was completed. Unavailable or stale domain blocklists: " +
    unavailable_sources.map(item => item.name + " (" + item.status + ")").join(", ") + ". This is unknown, not safe. " + contextSummary;
  else if (domainComplete) summary = "No exact match was returned by all " + domainSources.length +
    " available domain blocklists (" + names(domainUsable) + "). This is not proof that the site is safe or genuine. " + contextSummary;
  else summary = "No exact match was returned by the " + domainUsable.length + " of " + domainSources.length +
    " available domain blocklists (" + names(domainUsable) + "). " + domainMissing.length +
    " domain blocklist" + (domainMissing.length === 1 ? " was" : "s were") + " unavailable or stale: " +
    unavailable_sources.map(item => item.name + " (" + item.status + ")").join(", ") +
    ". Domain threat coverage is incomplete, so the result stays unknown, not safe. " + contextSummary;
  return {
    complete: domainComplete, exact_match: exactMatch, summary,
    available_sources: domainUsable.map(source => source.name), unavailable_sources,
    domain_blocklists: { available: domainUsable.length, total: domainSources.length },
    contextual_sources: {
      available: contextUsable.length, total: contextualSources.length,
      available_sources: contextUsable.map(source => source.name),
      unavailable_sources: contextual_unavailable_sources, summary: contextSummary
    },
    note: "ScamSniffer address data and the DefiLlama protocol directory are contextual sources, not domain blocklists. A DefiLlama listing or audit link is a reference, not proof of safety."
  };
}
export async function inspectThreatIntelligence(input, { fetchImpl = globalThis.fetch } = {}) {
  const host = hostname(input);
  if (!host) { const error = new TypeError("A valid public HTTP or HTTPS URL/hostname is required."); error.statusCode = 422; throw error; }
  const [metamask, scamDomains, scamAddressFeed, phantom, defillama] = await Promise.all([
    loadSource("metamask", fetchImpl), loadSource("scamsnifferDomains", fetchImpl), loadSource("scamsnifferAddresses", fetchImpl),
    loadSource("phantom", fetchImpl), loadSource("defillama", fetchImpl)
  ]);
  const findings = [];
  for (const [source, feed] of [["METAMASK", metamask], ["SCAMNIFFER", scamDomains], ["PHANTOM", phantom]]) {
    const match = (feed.domains || []).find(domain => host === domain || host.endsWith("." + domain));
    if (match) findings.push({ source, type: "EXACT_BLOCKLIST_MATCH", severity: "HIGH", matched_domain: match });
  }
  const fuzzy = matchFuzzy(host, metamask.fuzzylist || [], metamask.tolerance ?? 1);
  if (fuzzy) findings.push({ source: "METAMASK", type: "FUZZY_LOOKALIKE_MATCH", severity: "MEDIUM", ...fuzzy });
  const candidateProtocols = (defillama.protocols || []).filter(protocol => {
    const listed = protocolDomain(protocol);
    return listed && (host === listed || host.endsWith("." + listed));
  }).slice(0, 5);
  const detailedProtocols = await Promise.all(candidateProtocols.map(protocol => enrichDefiLlamaProtocol(protocol, fetchImpl)));
  const protocols = detailedProtocols.map(protocol => ({
    name: typeof protocol.name === "string" ? protocol.name.slice(0, 120) : null,
    slug: typeof protocol.slug === "string" ? protocol.slug.slice(0, 120) : null,
    website: protocolDomain(protocol),
    category: typeof protocol.category === "string" ? protocol.category : null,
    audits: typeof protocol.audits === "string" || typeof protocol.audits === "number" ? String(protocol.audits) : null,
    audit_links: auditLinks(protocol),
    evidence_status: "PROTOCOL_DIRECTORY_MATCH",
    audit_status: auditLinks(protocol).length ? "AUDIT_REFERENCES_AVAILABLE" : "NOT_LISTED"
  }));
  if (protocols.length) findings.push({ source: "DEFILLAMA", type: "PROTOCOL_DIRECTORY_MATCH", severity: "INFO", protocols });
  const allowlistMatch = (metamask.allowlist || []).some(domain => host === domain || host.endsWith("." + domain));
  const sources = [metamask, scamDomains, scamAddressFeed, phantom, defillama].map(feed => ({
    source: feed.source, name: feed.name || SOURCES[feed.source]?.name || feed.source, status: feed.status,
    freshness: feed.freshness || (feed.status === "AVAILABLE" ? "FRESH" : "UNKNOWN"),
    fetched_at: feed.fetched_at || null, count: feed.count || 0, refresh_status: feed.refresh_status || null,
    role: SOURCE_ROLES[feed.source] || "OTHER"
  }));
  const domainSources = sources.filter(source => source.role === "DOMAIN_BLOCKLIST");
  const contextualSources = sources.filter(source => source.role !== "DOMAIN_BLOCKLIST");
  const domainAvailable = domainSources.filter(isUsable).length;
  const contextualAvailable = contextualSources.filter(isUsable).length;
  const exactMatch = findings.some(item => item.type === "EXACT_BLOCKLIST_MATCH");
  const coverageComplete = domainSources.length > 0 && domainAvailable === domainSources.length;
  const coverage = describeCoverage(sources, exactMatch, coverageComplete);
  return {
    status: exactMatch ? "MATCH" : coverageComplete ? "NO_MATCH" : domainAvailable > 0 ? "PARTIAL" : "UNAVAILABLE",
    verdict: exactMatch ? "KNOWN_MALICIOUS" : fuzzy ? "SUSPICIOUS_LOOKALIKE" : "UNKNOWN",
    matched: exactMatch, host, registrable_domain: getRegistrableDomain(host) || host,
    allowlist_match: allowlistMatch,
    allowlist_note: "Allowlist membership is context only and never overrides an exact malicious-source match.",
    findings, sources,
    source_coverage: { available: domainAvailable, total: domainSources.length, contextual_available: contextualAvailable, contextual_total: contextualSources.length }, coverage,
    address_database: { status: scamAddressFeed.status, count: scamAddressFeed.addresses?.length || 0, note: "ScamSniffer address data is not treated as a domain match." },
    notice: "No match is not proof of safety. Feed outages and stale snapshots are reported separately."
  };
}
export async function inspectThreatAddress(input, { fetchImpl = globalThis.fetch } = {}) {
  const address = typeof input === "string" ? input.trim().toLowerCase() : "";
  if (!/^0x[a-f0-9]{40}$/.test(address)) { const error = new TypeError("A valid 20-byte EVM address is required."); error.statusCode = 422; throw error; }
  const feed = await loadSource("scamsnifferAddresses", fetchImpl);
  const matched = (feed.addresses || []).includes(address);
  return { status: feed.status === "AVAILABLE" ? (matched ? "MATCH" : "NO_MATCH") : feed.status,
    verdict: matched ? "KNOWN_MALICIOUS" : "UNKNOWN", matched, address,
    source: "SCAMNIFFER", fetched_at: feed.fetched_at || null, freshness: feed.freshness || "UNKNOWN",
    note: "No address match is not proof of safety; an unavailable or stale source is reported separately." };
}
export async function getThreatIntelligenceSourceStatus(options = {}) {
  const ids = ["metamask", "scamsnifferDomains", "scamsnifferAddresses", "phantom", "defillama"];
  const feeds = await Promise.all(ids.map(id => loadSource(id, options.fetchImpl || globalThis.fetch)));
  return feeds.map(feed => ({ source: feed.source, name: feed.name || SOURCES[feed.source]?.name || feed.source, status: feed.status,
    freshness: feed.freshness || "UNKNOWN", fetched_at: feed.fetched_at || null, count: feed.count || 0, refresh_status: feed.refresh_status || null,
    role: SOURCE_ROLES[feed.source] || "OTHER", fetch_attempts: feed.fetch_attempts || [] }));
}
export function clearThreatIntelligenceCacheForTests() { cache.clear(); }
