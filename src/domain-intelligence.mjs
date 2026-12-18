import dns, { Resolver } from "node:dns/promises";
import tls from "node:tls";
import net from "node:net";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { domainToASCII } from "node:url";

const IANA_RDAP_BOOTSTRAP = "https://data.iana.org/rdap/dns.json";
const CRT_SH_ENDPOINT = "https://crt.sh/";
const DEFAULT_DNS_RESOLVER = new Resolver({ timeout: 3500, tries: 1 });
const CACHE_LIMIT = 500;
const cache = new Map();
let bootstrapCache = { expiresAt: 0, value: null };

const MULTI_LABEL_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "net.au", "org.au", "edu.au",
  "co.nz", "net.nz", "org.nz", "co.jp", "ne.jp", "or.jp", "co.kr", "or.kr",
  "com.br", "net.br", "org.br", "com.sg", "com.my", "com.ph", "com.tr",
  "com.mx", "com.ar", "com.tw", "com.hk", "co.in", "firm.in", "net.in",
  "org.in", "gen.in", "ind.in", "co.za", "org.za", "net.za", "com.cn",
  "com.ua", "com.pl", "com.de", "com.fr"
]);

function loadPublicSuffixRules() {
  try {
    const source = readFileSync(new URL("../data/public_suffix_list.dat", import.meta.url), "utf8");
    const exact = new Set();
    const wildcard = new Set();
    const exceptions = new Set();
    for (const rawLine of source.split(/\r?\n/)) {
      const line = rawLine.trim().toLowerCase();
      if (!line || line.startsWith("//")) continue;
      if (line.startsWith("!")) {
        const rule = domainToASCII(line.slice(1));
        if (rule) exceptions.add(rule);
      } else if (line.startsWith("*.")) {
        const rule = domainToASCII(line.slice(2));
        if (rule) wildcard.add(rule);
      } else {
        const rule = domainToASCII(line);
        if (rule) exact.add(rule);
      }
    }
    if (!exact.size) return null;
    return { exact, wildcard, exceptions };
  } catch {
    return null;
  }
}

const PUBLIC_SUFFIX_RULES = loadPublicSuffixRules();
const PUBLIC_SUFFIX_LIST_SOURCE = PUBLIC_SUFFIX_RULES
  ? "Bundled Public Suffix List (ICANN and PRIVATE sections)"
  : "Curated fallback suffix list";

function normalizePublicHostname(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 253) return null;
  try {
    const url = new URL("https://" + value.trim().replace(/\.$/, ""));
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    if (!host || host === "localhost" || host.endsWith(".localhost") ||
        host.endsWith(".local") || host.endsWith(".internal") ||
        /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":") ||
        !host.includes(".") || host.split(".").some(label => !label || label.length > 63)) return null;
    return host;
  } catch {
    return null;
  }
}

export function getRegistrableDomain(value) {
  const host = normalizePublicHostname(value);
  if (!host) return null;
  const labels = host.split(".");
  if (!PUBLIC_SUFFIX_RULES) {
    if (labels.length <= 2) return host;
    const suffix2 = labels.slice(-2).join(".");
    return MULTI_LABEL_SUFFIXES.has(suffix2) ? labels.slice(-3).join(".") : suffix2;
  }

  let publicSuffixLength = 1; // PSL implicit default rule: "*"
  let exceptionLength = 0;
  for (let index = 0; index < labels.length; index += 1) {
    const candidate = labels.slice(index).join(".");
    const candidateLength = labels.length - index;
    if (PUBLIC_SUFFIX_RULES.exceptions.has(candidate)) {
      exceptionLength = Math.max(exceptionLength, candidateLength);
    }
    if (PUBLIC_SUFFIX_RULES.exact.has(candidate)) {
      publicSuffixLength = Math.max(publicSuffixLength, candidateLength);
    }
    if (index < labels.length - 1) {
      const wildcardBase = labels.slice(index + 1).join(".");
      if (PUBLIC_SUFFIX_RULES.wildcard.has(wildcardBase)) {
        publicSuffixLength = Math.max(publicSuffixLength, candidateLength);
      }
    }
  }
  if (exceptionLength > 0) publicSuffixLength = exceptionLength - 1;
  if (labels.length <= publicSuffixLength) return null;
  return labels.slice(-(publicSuffixLength + 1)).join(".");
}

function cacheGet(key) {
  const entry = cache.get(key);
  if (!entry || entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  cache.delete(key);
  cache.set(key, entry);
  return structuredClone(entry.value);
}

function cacheSet(key, value, ttlMs) {
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
  cache.set(key, { value: structuredClone(value), expiresAt: Date.now() + ttlMs });
}

async function readJson(url, fetchImpl, { timeoutMs = 5000, maxBytes = 1_500_000, headers = {} } = {}) {
  if (typeof fetchImpl !== "function") throw new TypeError("Fetch is unavailable.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { accept: "application/json", ...headers },
      signal: controller.signal,
      redirect: "manual"
    });
    if (!response || response.status >= 300 && response.status < 400) {
      return { status: "REDIRECT_BLOCKED", response: null };
    }
    if (response.status === 404) return { status: "NOT_FOUND", response: null };
    if (!response.ok) return { status: "UNAVAILABLE", response: null };
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) return { status: "RESPONSE_TOO_LARGE", response: null };
    try {
      return { status: "OK", response: JSON.parse(text) };
    } catch {
      return { status: "INVALID_RESPONSE", response: null };
    }
  } catch {
    return { status: controller.signal.aborted ? "TIMEOUT" : "UNAVAILABLE", response: null };
  } finally {
    clearTimeout(timer);
  }
}

function validRdapService(value) {
  if (typeof value !== "string" || !value.startsWith("https://")) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password &&
      !url.hostname.endsWith(".local") && !url.hostname.endsWith(".localhost") &&
      url.hostname.includes(".") && !url.hostname.includes(":") && !/^\d+(?:\.\d+){3}$/.test(url.hostname);
  } catch {
    return false;
  }
}

async function getRdapServices(fetchImpl) {
  if (bootstrapCache.value && bootstrapCache.expiresAt > Date.now()) return bootstrapCache.value;
  const result = await readJson(IANA_RDAP_BOOTSTRAP, fetchImpl, { maxBytes: 2_000_000, timeoutMs: 6000 });
  if (result.status !== "OK" || !Array.isArray(result.response?.services)) return null;
  const services = result.response.services
    .filter(item => Array.isArray(item) && Array.isArray(item[0]) && Array.isArray(item[1]))
    .map(([suffixes, bases]) => ({
      suffixes: suffixes.filter(suffix => typeof suffix === "string").map(suffix => suffix.toLowerCase()),
      bases: bases.filter(validRdapService)
    }))
    .filter(item => item.suffixes.length && item.bases.length);
  bootstrapCache = { value: services, expiresAt: Date.now() + 60 * 60 * 1000 };
  return services;
}

function chooseRdapBase(domain, services) {
  if (!Array.isArray(services)) return null;
  const labels = domain.split(".");
  for (let count = labels.length; count >= 1; count -= 1) {
    const suffix = labels.slice(-count).join(".");
    const match = services.find(item => item.suffixes.includes(suffix));
    if (match?.bases?.length) return match.bases[0];
  }
  return null;
}

function classifyDomainAge(ageDays) {
  if (!Number.isFinite(ageDays) || ageDays < 0) return "UNKNOWN";
  if (ageDays < 30) return "VERY_NEW";
  if (ageDays < 180) return "NEW";
  if (ageDays < 365) return "RECENT";
  if (ageDays < 1825) return "ESTABLISHED";
  if (ageDays < 3650) return "MATURE";
  return "LONG_ESTABLISHED";
}

function entityDisplayName(entity) {
  const card = Array.isArray(entity?.vcardArray?.[1]) ? entity.vcardArray[1] : [];
  const fn = card.find(item => Array.isArray(item) && String(item[0]).toLowerCase() === "fn");
  if (typeof fn?.[3] === "string" && fn[3].trim()) return fn[3].trim().slice(0, 160);
  const org = card.find(item => Array.isArray(item) && String(item[0]).toLowerCase() === "org");
  if (typeof org?.[3] === "string" && org[3].trim()) return org[3].trim().slice(0, 160);
  return null;
}

function parseRdapRegistration(data, domain) {
  const events = Array.isArray(data?.events) ? data.events : [];
  const eventDate = action => {
    const event = events.find(item => String(item?.eventAction || "").toLowerCase() === action);
    const time = Date.parse(event?.eventDate || "");
    return Number.isFinite(time) ? new Date(time).toISOString() : null;
  };
  const registeredAt = eventDate("registration");
  const expiresAt = eventDate("expiration");
  const changedAt = eventDate("last changed");
  const registeredMs = registeredAt ? Date.parse(registeredAt) : NaN;
  const ageDays = Number.isFinite(registeredMs) && registeredMs <= Date.now()
    ? Math.floor((Date.now() - registeredMs) / 86_400_000)
    : null;
  return {
    provider: "IANA RDAP bootstrap",
    status: "AVAILABLE",
    domain,
    registration_date: registeredAt,
    expiration_date: expiresAt,
    last_changed: changedAt,
    age_days: ageDays,
    age_classification: classifyDomainAge(ageDays),
    registrar: entityDisplayName(Array.isArray(data?.entities) ? data.entities.find(entity => Array.isArray(entity?.roles) && entity.roles.some(role => String(role).toLowerCase() === "registrar")) : null),
    nameserver_count: Array.isArray(data?.nameservers) ? data.nameservers.length : null,
    rdap_status: Array.isArray(data?.status) ? data.status.filter(value => typeof value === "string").slice(0, 12) : [],
    object_class: typeof data?.objectClassName === "string" ? data.objectClassName : "domain"
  };
}

async function queryRdap(domain, fetchImpl) {
  const key = "rdap:" + domain;
  const cached = cacheGet(key);
  if (cached) return cached;
  const services = await getRdapServices(fetchImpl);
  const base = chooseRdapBase(domain, services);
  if (!base) return { provider: "IANA RDAP bootstrap", status: services ? "UNSUPPORTED_TLD" : "UNAVAILABLE", domain };
  const endpoint = new URL("domain/" + encodeURIComponent(domain), base.endsWith("/") ? base : base + "/");
  const fetched = await readJson(endpoint.toString(), fetchImpl, {
    timeoutMs: 5000,
    maxBytes: 512_000,
    headers: { accept: "application/rdap+json, application/json" }
  });
  let result;
  if (fetched.status === "NOT_FOUND") result = { provider: "IANA RDAP bootstrap", status: "NOT_FOUND", domain };
  else if (fetched.status !== "OK") result = { provider: "IANA RDAP bootstrap", status: fetched.status, domain };
  else result = parseRdapRegistration(fetched.response, domain);
  if (result.status === "AVAILABLE" || result.status === "NOT_FOUND") cacheSet(key, result, 10 * 60 * 1000);
  return result;
}

function parseCertificateTransparency(data, domain) {
  if (!Array.isArray(data)) return { provider: "crt.sh", status: "INVALID_RESPONSE", domain };
  const records = data.filter(item => item && typeof item === "object");
  const dates = records.map(item => Date.parse(item?.not_before || "")).filter(Number.isFinite);
  const uniqueIds = new Set(records.map(item => String(item?.id || "")).filter(Boolean));
  const names = new Set();
  for (const record of records) {
    if (typeof record.name_value !== "string") continue;
    for (const name of record.name_value.split(/\r?\n/)) {
      const normalized = name.trim().toLowerCase().replace(/^\*\./, "");
      if (normalized && normalized.length <= 253) names.add(normalized);
      if (names.size >= 2000) break;
    }
  }
  const now = Date.now();
  const oldest = dates.length ? Math.min(...dates) : null;
  const newest = dates.length ? Math.max(...dates) : null;
  return {
    provider: "crt.sh Certificate Transparency",
    status: records.length ? "AVAILABLE" : "NO_CERTIFICATES_RETURNED",
    domain,
    certificate_count: uniqueIds.size || records.length,
    unique_name_count: names.size,
    oldest_certificate_date: oldest && oldest <= now ? new Date(oldest).toISOString() : null,
    newest_certificate_date: newest ? new Date(newest).toISOString() : null,
    wildcard_names_present: records.some(item => typeof item.name_value === "string" && item.name_value.split(/\r?\n/).some(name => name.trim().startsWith("*."))),
    recent_certificates: records.slice()
      .sort((a, b) => Date.parse(b?.not_before || "") - Date.parse(a?.not_before || ""))
      .slice(0, 10)
      .map(item => ({
        certificate_id: String(item.id || "").slice(0, 80) || null,
        issuer: typeof item.issuer_name === "string" ? item.issuer_name.slice(0, 240) : null,
        common_name: typeof item.common_name === "string" ? item.common_name.slice(0, 160) : null,
        not_before: typeof item.not_before === "string" ? item.not_before : null,
        not_after: typeof item.not_after === "string" ? item.not_after : null,
        names: typeof item.name_value === "string" ? item.name_value.split(/\r?\n/).map(name => name.trim().toLowerCase()).filter(Boolean).slice(0, 20) : []
      }))
  };
}

function parseCertSpotterIssuances(data, domain) {
  if (!Array.isArray(data)) return { provider: "SSLMate Cert Spotter", status: "INVALID_RESPONSE", domain };
  const normalized = data.filter(item => item && typeof item === "object").map(item => ({
    id: item.id, not_before: item.not_before, not_after: item.not_after,
    issuer_name: item.issuer?.friendly_name || item.issuer?.name || null,
    common_name: Array.isArray(item.dns_names) ? item.dns_names.find(name => name === domain) || item.dns_names[0] || null : null,
    name_value: Array.isArray(item.dns_names) ? item.dns_names.join("\n") : ""
  }));
  const parsed = parseCertificateTransparency(normalized, domain);
  return { ...parsed, provider: "SSLMate Cert Spotter", source: "CERTSPOTTER_FALLBACK" };
}

async function queryCertificateTransparency(domain, fetchImpl) {
  const key = "ct:" + domain;
  const cached = cacheGet(key);
  if (cached) return cached;
  const endpoint = new URL(CRT_SH_ENDPOINT);
  endpoint.searchParams.set("q", "%." + domain);
  endpoint.searchParams.set("output", "json");
  const primary = await readJson(endpoint.toString(), fetchImpl, {
    timeoutMs: 6000, maxBytes: 2_000_000, headers: { accept: "application/json" }
  });
  let result = primary.status === "OK"
    ? parseCertificateTransparency(primary.response, domain)
    : { provider: "crt.sh Certificate Transparency", status: primary.status, domain };
  if (["TIMEOUT", "UNAVAILABLE", "NOT_FOUND", "INVALID_RESPONSE", "RESPONSE_TOO_LARGE"].includes(result.status)) {
    const fallbackUrl = new URL("https://api.certspotter.com/v1/issuances");
    fallbackUrl.searchParams.set("domain", domain);
    fallbackUrl.searchParams.set("include_subdomains", "true");
    fallbackUrl.searchParams.set("match_wildcards", "true");
    fallbackUrl.searchParams.append("expand", "dns_names");
    fallbackUrl.searchParams.append("expand", "issuer");
    const fallback = await readJson(fallbackUrl.toString(), fetchImpl, {
      timeoutMs: 5000, maxBytes: 2_000_000, headers: { accept: "application/json" }
    });
    if (fallback.status === "OK") {
      result = { ...parseCertSpotterIssuances(fallback.response, domain), primary_status: primary.status, fallback_used: true };
    } else {
      result = { provider: "crt.sh + SSLMate Cert Spotter",
        status: fallback.status === "NOT_FOUND" ? primary.status : fallback.status,
        primary_status: primary.status, fallback_status: fallback.status, domain };
    }
  }
  if (result.status === "AVAILABLE" || result.status === "NO_CERTIFICATES_RETURNED") cacheSet(key, result, 30 * 60 * 1000);
  return result;
}


function dnsErrorStatus(error) {
  const code = String(error?.code || "");
  if (code === "ENODATA") return "NO_RECORD";
  if (code === "ENOTFOUND" || code === "NXDOMAIN") return "NXDOMAIN";
  if (code === "ETIMEOUT" || code === "ETIMEDOUT") return "TIMEOUT";
  if (code === "EAI_AGAIN" || code === "SERVFAIL") return "TEMPORARY_FAILURE";
  if (code === "EREFUSED" || code === "ECONNREFUSED") return "REFUSED";
  return "UNAVAILABLE";
}

function normalizeDnsRecords(type, records) {
  if (!Array.isArray(records)) return [];
  if (type === "MX") {
    return records.slice(0, 10).map(record => ({
      exchange: String(record?.exchange || "").slice(0, 253),
      priority: Number.isInteger(record?.priority) ? record.priority : null
    })).filter(record => record.exchange);
  }
  if (type === "CAA") {
    return records.slice(0, 10).map(record => ({
      critical: Number.isInteger(record?.critical) ? record.critical : null,
      issue: typeof record?.issue === "string" ? record.issue.slice(0, 253) : null,
      issuewild: typeof record?.issuewild === "string" ? record.issuewild.slice(0, 253) : null,
      iodef: typeof record?.iodef === "string" ? record.iodef.slice(0, 253) : null
    }));
  }
  if (["TXT", "DMARC", "MTA_STS", "TLS_RPT"].includes(type)) {
    return records.slice(0, 10).map(chunks =>
      (Array.isArray(chunks) ? chunks.join("") : String(chunks || "")).slice(0, 500)
    ).filter(Boolean);
  }
  return records.slice(0, 10).filter(value => typeof value === "string").map(value => value.slice(0, 253));
}

function statusForTxtRecord(record, status) {
  if (record) return "AVAILABLE";
  if (["AVAILABLE", "NO_RECORD", "NXDOMAIN"].includes(status)) return "NOT_FOUND";
  return status || "NOT_CHECKED";
}

function buildEmailSecuritySummary(dnsRecords, queryStatus) {
  const rootTxt = Array.isArray(dnsRecords.TXT) ? dnsRecords.TXT : [];
  const dmarcTxt = Array.isArray(dnsRecords.DMARC) ? dnsRecords.DMARC : [];
  const mtaStsTxt = Array.isArray(dnsRecords.MTA_STS) ? dnsRecords.MTA_STS : [];
  const tlsRptTxt = Array.isArray(dnsRecords.TLS_RPT) ? dnsRecords.TLS_RPT : [];
  const spf = rootTxt.find(value => /^v=spf1(?:\s|$)/i.test(value)) || null;
  const dmarc = dmarcTxt.find(value => /^v=DMARC1(?:\s*;|$)/i.test(value)) || null;
  const dmarcPolicy = dmarc?.match(/(?:^|;)\s*p\s*=\s*(none|quarantine|reject)(?:;|$)/i)?.[1]?.toLowerCase() || null;
  const mtaSts = mtaStsTxt.find(value => /^v=STSv1(?:\s*;|$)/i.test(value)) || null;
  const tlsRpt = tlsRptTxt.find(value => /^v=TLSRPTv1(?:\s*;|$)/i.test(value)) || null;
  return {
    spf: { status: spf ? "AVAILABLE" : statusForTxtRecord(spf, queryStatus.TXT), record: spf },
    dmarc: {
      status: dmarc ? "AVAILABLE" : statusForTxtRecord(dmarc, queryStatus.DMARC),
      record: dmarc,
      policy: dmarcPolicy
    },
    mta_sts: { status: mtaSts ? "AVAILABLE" : statusForTxtRecord(mtaSts, queryStatus.MTA_STS), record: mtaSts },
    tls_reporting: { status: tlsRpt ? "AVAILABLE" : statusForTxtRecord(tlsRpt, queryStatus.TLS_RPT), record: tlsRpt },
    note: "These DNS records describe email-domain policy and reporting posture. Their presence does not prove a website is legitimate or prevent phishing."
  };
}

async function queryDns(domain, dnsResolver = DEFAULT_DNS_RESOLVER) {
  const key = "dns:" + domain;
  const cached = cacheGet(key);
  if (cached) return cached;
  const resolvers = {
    A: () => dnsResolver.resolve4(domain),
    AAAA: () => dnsResolver.resolve6(domain),
    MX: () => dnsResolver.resolveMx(domain),
    NS: () => dnsResolver.resolveNs(domain),
    CAA: () => dnsResolver.resolveCaa(domain),
    TXT: () => dnsResolver.resolveTxt(domain),
    DMARC: () => dnsResolver.resolveTxt("_dmarc." + domain),
    MTA_STS: () => dnsResolver.resolveTxt("_mta-sts." + domain),
    TLS_RPT: () => dnsResolver.resolveTxt("_smtp._tls." + domain)
  };
  const types = Object.keys(resolvers);
  const answers = await Promise.all(types.map(async type => {
    try {
      const records = normalizeDnsRecords(type, await resolvers[type]());
      return { type, status: "AVAILABLE", count: records.length, records };
    } catch (error) {
      const status = dnsErrorStatus(error);
      return { type, status, count: status === "NO_RECORD" || status === "NXDOMAIN" ? 0 : null, records: [] };
    }
  }));
  const completed = answers.filter(item =>
    ["AVAILABLE", "NO_RECORD", "NXDOMAIN"].includes(item.status)
  ).length;
  const addressStatuses = answers.filter(item => item.type === "A" || item.type === "AAAA");
  // A resolver may answer NXDOMAIN for the apex while returning NO_RECORD for
  // optional TXT subdomains. Use both apex address lookups to decide host absence.
  const hostnameNxDomain = addressStatuses.length === 2 &&
    addressStatuses.every(item => item.status === "NXDOMAIN");
  const result = {
    provider: "System-configured DNS resolver (Node DNS)",
    status: hostnameNxDomain ? "NOT_FOUND" :
      completed === types.length ? "AVAILABLE" : completed > 0 ? "PARTIAL" : "UNAVAILABLE",
    domain,
    record_counts: Object.fromEntries(answers.map(item => [item.type, item.count])),
    _record_values: Object.fromEntries(answers.map(item => [item.type, item.records || []])),
    query_status: Object.fromEntries(answers.map(item => [item.type, item.status])),
    email_security: buildEmailSecuritySummary(
      Object.fromEntries(answers.map(item => [item.type, item.records || []])),
      Object.fromEntries(answers.map(item => [item.type, item.status]))
    ),
    // The Node system-resolver API does not expose the DNSSEC AD bit. Do not infer
    // DNSSEC validation from ordinary successful DNS answers.
    dnssec_authenticated_data: null,
    dnssec_status: "NOT_CHECKED",
    nxdomain: hostnameNxDomain,
    checked_record_types: types
  };
  if (["AVAILABLE", "NOT_FOUND"].includes(result.status)) cacheSet(key, result, 10 * 60 * 1000);
  return result;
}

function reverseIpv6Nibbles(value) {
  const address = String(value || "").toLowerCase();
  if (address.includes("%") || address.includes(".")) return null;
  const parts = address.split("::");
  if (parts.length > 2) return null;
  const left = parts[0] ? parts[0].split(":") : [];
  const right = parts.length === 2 && parts[1] ? parts[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if ((parts.length === 1 && missing !== 0) || (parts.length === 2 && missing < 1)) return null;
  const groups = parts.length === 1 ? left : [...left, ...Array(missing).fill("0"), ...right];
  if (groups.length !== 8 || groups.some(group => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  const hex = groups.map(group => group.padStart(4, "0")).join("");
  return hex.split("").reverse().join(".");
}

function buildCymruOriginQuery(address) {
  const family = net.isIP(address);
  if (family === 4) return address.split(".").reverse().join(".") + ".origin.asn.cymru.com";
  if (family === 6) {
    const reversed = reverseIpv6Nibbles(address);
    return reversed ? reversed + ".origin6.asn.cymru.com" : null;
  }
  return null;
}

function parseCymruOrigin(txt, address) {
  const fields = String(txt || "").split("|").map(value => value.trim());
  if (fields.length < 5 || !/^\d+$/.test(fields[0])) return null;
  return {
    ip_address: address,
    asn: Number(fields[0]),
    prefix: fields[1] || null,
    country_code: fields[2] || null,
    registry: fields[3] || null,
    allocated: fields[4] || null,
    network_name: null
  };
}

async function queryCymruAsn(address, dnsResolver = DEFAULT_DNS_RESOLVER) {
  const key = "asn:" + address;
  const cached = cacheGet(key);
  if (cached) return cached;
  const queryName = buildCymruOriginQuery(address);
  if (!queryName || !isPublicAddress(address)) {
    return { ip_address: address, status: "NOT_APPLICABLE" };
  }
  try {
    const txt = await dnsResolver.resolveTxt(queryName);
    const first = Array.isArray(txt?.[0]) ? txt[0].join("") : "";
    const origin = parseCymruOrigin(first, address);
    if (!origin) {
      const result = { ip_address: address, status: "NO_MAPPING" };
      cacheSet(key, result, 10 * 60 * 1000);
      return result;
    }
    try {
      const asDetails = await dnsResolver.resolveTxt("AS" + origin.asn + ".asn.cymru.com");
      const detailText = Array.isArray(asDetails?.[0]) ? asDetails[0].join("") : "";
      const detailFields = detailText.split("|").map(value => value.trim());
      if (detailFields.length >= 5 && /^\d+$/.test(detailFields[0])) {
        origin.network_name = detailFields.slice(4).join(" | ").slice(0, 240) || null;
      }
    } catch {
      // Origin ASN remains useful even when the optional ASN description lookup fails.
    }
    const result = { ...origin, status: "AVAILABLE" };
    cacheSet(key, result, 30 * 60 * 1000);
    return result;
  } catch (error) {
    return { ip_address: address, status: dnsErrorStatus(error) };
  }
}

async function queryCymruAsnForAddresses(addresses, dnsResolver = DEFAULT_DNS_RESOLVER) {
  const unique = [...new Set((Array.isArray(addresses) ? addresses : [])
    .filter(address => typeof address === "string" && isPublicAddress(address)))].slice(0, 5);
  if (!unique.length) return {
    provider: "Team Cymru IP-to-ASN DNS",
    method: "DNS TXT lookup; no HTTP API or API key",
    status: "NOT_APPLICABLE",
    records: []
  };
  const records = await Promise.all(unique.map(address => queryCymruAsn(address, dnsResolver)));
  const available = records.filter(record => record.status === "AVAILABLE").length;
  return {
    provider: "Team Cymru IP-to-ASN DNS",
    method: "DNS TXT lookup; no HTTP API or API key",
    status: available === records.length ? "AVAILABLE" : available > 0 ? "PARTIAL" : "UNAVAILABLE",
    records
  };
}

function isPublicAddress(value) {
  const family = net.isIP(value);
  if (family === 4) {
    const octets = value.split(".").map(Number);
    if (octets.length !== 4 || octets.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false;
    const [a, b, c] = octets;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
    if (a === 198 && (b === 18 || b === 19 || b === 51 && c === 100)) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    return true;
  }
  if (family === 6) {
    const ip = value.toLowerCase().split("%")[0];
    if (ip.startsWith("::ffff:")) {
      const mapped = ip.slice(7);
      return net.isIP(mapped) === 4 && isPublicAddress(mapped);
    }
    if (ip === "::" || ip === "::1" || ip.startsWith("fc") || ip.startsWith("fd") ||
        ip.startsWith("fe8") || ip.startsWith("fe9") || ip.startsWith("fea") || ip.startsWith("feb") ||
        ip.startsWith("ff") || ip.startsWith("2001:db8:") || ip.startsWith("2001:10:")) return false;
    const first = Number.parseInt(ip.split(":")[0] || "0", 16);
    return Number.isInteger(first) && first >= 0x2000 && first <= 0x3fff;
  }
  return false;
}

function certificateName(value) {
  if (!value || typeof value !== "object") return null;
  return value.CN || value.O || value.organizationName || value.commonName || null;
}

export function inspectTlsCertificate(host, options = {}) {
  const lookupImpl = options.lookupImpl || dns.lookup;
  const connectImpl = options.connectImpl || tls.connect;
  return new Promise(async resolve => {
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    let addresses;
    try {
      addresses = await lookupImpl(host, { all: true, verbatim: true });
    } catch {
      finish({ provider: "Node TLS", status: "DNS_LOOKUP_FAILED", hostname: host });
      return;
    }
    const publicAddress = (Array.isArray(addresses) ? addresses : []).find(item => item && isPublicAddress(item.address));
    if (!publicAddress) {
      finish({ provider: "Node TLS", status: "NO_PUBLIC_ADDRESS", hostname: host,
        note: "TLS inspection was skipped because the hostname did not resolve to a public IP address." });
      return;
    }
    let socket;
    let timer;
    try {
      socket = connectImpl({ host: publicAddress.address, port: 443, servername: host,
        rejectUnauthorized: false, minVersion: "TLSv1.2" });
      timer = setTimeout(() => {
        try { socket.destroy(); } catch {}
        finish({ provider: "Node TLS", status: "TIMEOUT", hostname: host });
      }, 5000);
      socket.once("secureConnect", () => {
        clearTimeout(timer);
        try {
          const cert = socket.getPeerCertificate(true);
          if (!cert || !Object.keys(cert).length) {
            finish({ provider: "Node TLS", status: "NO_CERTIFICATE", hostname: host });
            socket.destroy();
            return;
          }
          const nameError = tls.checkServerIdentity(host, cert);
          const fromMs = Date.parse(cert.valid_from || "");
          const toMs = Date.parse(cert.valid_to || "");
          const now = Date.now();
          const chain = [];
          const seen = new Set();
          let current = cert;
          while (current && chain.length < 8) {
            const fingerprint = String(current.fingerprint256 || current.fingerprint || "");
            if (!fingerprint || seen.has(fingerprint)) break;
            seen.add(fingerprint);
            chain.push({ subject: certificateName(current.subject), issuer: certificateName(current.issuer),
              fingerprint_sha256: current.fingerprint256 || null });
            if (!current.issuerCertificate || current.issuerCertificate === current) break;
            current = current.issuerCertificate;
          }
          const chainValid = socket.authorized === true;
          const timeValid = Number.isFinite(fromMs) && Number.isFinite(toMs) && fromMs <= now && toMs >= now;
          const status = nameError ? "HOSTNAME_MISMATCH" :
            !timeValid ? (Number.isFinite(toMs) && toMs < now ? "EXPIRED" : "NOT_YET_VALID") :
            chainValid ? "VALID" : "INVALID_CHAIN";
          const rawFingerprint = cert.fingerprint256 || (cert.raw
            ? createHash("sha256").update(cert.raw).digest("hex").toUpperCase().match(/.{2}/g)?.join(":")
            : null);
          finish({
            provider: "Node TLS", status, hostname: host, resolved_ip: publicAddress.address,
            tls_protocol: typeof socket.getProtocol === "function" ? socket.getProtocol() : null,
            cipher: typeof socket.getCipher === "function" ? socket.getCipher()?.name || null : null,
            hostname_match: !nameError, chain_trusted: chainValid,
            authorization_error: socket.authorizationError ? String(socket.authorizationError).slice(0, 160) : null,
            issuer: certificateName(cert.issuer), subject: certificateName(cert.subject),
            subject_alt_names: typeof cert.subjectaltname === "string"
              ? cert.subjectaltname.split(/,\s*/).slice(0, 40).map(value => value.slice(0, 180)) : [],
            valid_from: Number.isFinite(fromMs) ? new Date(fromMs).toISOString() : null,
            valid_to: Number.isFinite(toMs) ? new Date(toMs).toISOString() : null,
            days_until_expiry: Number.isFinite(toMs) ? Math.floor((toMs - now) / 86_400_000) : null,
            fingerprint_sha256: rawFingerprint, chain_length: chain.length, certificate_chain: chain
          });
        } catch {
          finish({ provider: "Node TLS", status: "INSPECTION_FAILED", hostname: host });
        } finally { socket.destroy(); }
      });
      socket.once("error", error => {
        clearTimeout(timer);
        finish({ provider: "Node TLS", status: error?.code === "ETIMEDOUT" ? "TIMEOUT" : "HANDSHAKE_FAILED",
          hostname: host, error_code: typeof error?.code === "string" ? error.code.slice(0, 60) : null });
      });
    } catch {
      if (timer) clearTimeout(timer);
      finish({ provider: "Node TLS", status: "CONNECTION_FAILED", hostname: host });
    }
  });
}

export async function inspectDomainIntelligence(value, options = {}) {
  const host = normalizePublicHostname(value);
  const domain = getRegistrableDomain(value);
  if (!host || !domain) {
    return {
      status: "NOT_APPLICABLE",
      domain: null,
      checked_at: new Date().toISOString(),
      rdap: { provider: "IANA RDAP bootstrap", status: "NOT_APPLICABLE" },
      certificate_transparency: { provider: "crt.sh Certificate Transparency", status: "NOT_APPLICABLE" },
      tls_certificate: { provider: "Node TLS", status: "NOT_APPLICABLE" },
      hosting: { status: "NOT_CHECKED", reason: "No public IP address was available for ASN attribution." },
      independent_audits: { status: "NOT_CHECKED", providers: ["CertiK"] }
    };
  }
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const dnsResolver = options.dnsResolver || DEFAULT_DNS_RESOLVER;
  const tlsInspector = options.tlsInspector || inspectTlsCertificate;
  const [rdap, certificateTransparency, dns, tlsCertificate] = await Promise.all([
    queryRdap(domain, fetchImpl),
    queryCertificateTransparency(domain, fetchImpl),
    queryDns(domain, dnsResolver),
    Promise.resolve().then(() => tlsInspector(host, options.tlsOptions || {}))
      .catch(() => ({ provider: "Node TLS", status: "INSPECTION_FAILED", hostname: host }))
  ]);
  const dnsRecords = dns._record_values || {};
  const publicAddresses = [...(dnsRecords.A || []), ...(dnsRecords.AAAA || [])].slice(0, 10);
  const asnLookup = await queryCymruAsnForAddresses(publicAddresses, dnsResolver);
  const dnsPublic = { ...dns, record_values: dnsRecords };
  delete dnsPublic._record_values;
  const states = [rdap.status, certificateTransparency.status, dns.status];
  const available = states.filter(status =>
    status === "AVAILABLE" || status === "PARTIAL" || status === "NO_CERTIFICATES_RETURNED" || status === "NOT_FOUND"
  ).length;
  return {
    status: available === 3 ? "AVAILABLE" : available > 0 ? "PARTIAL" : "UNAVAILABLE",
    domain,
    registrable_domain_source: PUBLIC_SUFFIX_LIST_SOURCE,
    checked_at: new Date().toISOString(),
    rdap,
    certificate_transparency: certificateTransparency,
    dns: dnsPublic,
    tls_certificate: tlsCertificate,
    hosting: {
      status: asnLookup.status === "AVAILABLE" ? "AVAILABLE" :
        asnLookup.status === "PARTIAL" ? "PARTIAL" : "NOT_CHECKED",
      resolved_ip_addresses: publicAddresses,
      nameservers: dnsRecords.NS || [],
      organisation_status: asnLookup.status,
      asn_lookup: asnLookup,
      note: "ASN records identify the BGP network announcing the resolved IP. CDNs, shared hosting and anycast can show an edge/network operator rather than the website's origin host."
    },
    independent_audits: {
      status: "NOT_CHECKED",
      providers: ["CertiK"],
      note: "Independent smart-contract audit providers are not queried in this domain-intelligence pass."
    },
    interpretation: "Registration age, DNS records, ASN origin, TLS and certificate history are contextual signals, not proof that a website is legitimate or malicious. DNSSEC is not checked by the system resolver. Registrable-domain extraction uses a curated common multi-label public-suffix list and may not cover every private suffix."
  };
}

export function clearDomainIntelligenceCache() {
  cache.clear();
  bootstrapCache = { expiresAt: 0, value: null };
}
