import dns from "node:dns/promises";
import tls from "node:tls";
import net from "node:net";
import { createHash } from "node:crypto";

const IANA_RDAP_BOOTSTRAP = "https://data.iana.org/rdap/dns.json";
const CRT_SH_ENDPOINT = "https://crt.sh/";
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
  if (labels.length <= 2) return host;
  const suffix2 = labels.slice(-2).join(".");
  return MULTI_LABEL_SUFFIXES.has(suffix2) ? labels.slice(-3).join(".") : suffix2;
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

async function queryCertificateTransparency(domain, fetchImpl) {
  const key = "ct:" + domain;
  const cached = cacheGet(key);
  if (cached) return cached;
  const endpoint = new URL(CRT_SH_ENDPOINT);
  endpoint.searchParams.set("q", "%." + domain);
  endpoint.searchParams.set("output", "json");
  const fetched = await readJson(endpoint.toString(), fetchImpl, {
    timeoutMs: 6000,
    maxBytes: 2_000_000,
    headers: { accept: "application/json" }
  });
  const result = fetched.status === "OK"
    ? parseCertificateTransparency(fetched.response, domain)
    : { provider: "crt.sh Certificate Transparency", status: fetched.status, domain };
  if (result.status === "AVAILABLE" || result.status === "NO_CERTIFICATES_RETURNED") cacheSet(key, result, 30 * 60 * 1000);
  return result;
}


async function queryDns(domain, fetchImpl) {
  const key = "dns:" + domain;
  const cached = cacheGet(key);
  if (cached) return cached;
  const types = ["A", "AAAA", "MX", "NS", "CAA"];
  const answers = await Promise.all(types.map(async type => {
    const endpoint = new URL("https://cloudflare-dns.com/dns-query");
    endpoint.searchParams.set("name", domain);
    endpoint.searchParams.set("type", type);
    const fetched = await readJson(endpoint.toString(), fetchImpl, {
      timeoutMs: 5000,
      maxBytes: 256_000,
      headers: { accept: "application/dns-json" }
    });
    if (fetched.status !== "OK") return { type, status: fetched.status, count: null, authenticated: false };
    const dnsResponse = fetched.response;
    if (!Number.isInteger(dnsResponse?.Status)) return { type, status: "INVALID_RESPONSE", count: null, authenticated: false };
    if (dnsResponse.Status === 3) return { type, status: "NOT_FOUND", count: 0, authenticated: dnsResponse.AD === true };
    if (dnsResponse.Status !== 0) return { type, status: "DNS_ERROR", count: null, authenticated: dnsResponse.AD === true };
    const matching = Array.isArray(dnsResponse.Answer)
      ? dnsResponse.Answer.filter(record => Number(record?.type) === ({ A: 1, NS: 2, CAA: 257, MX: 15, AAAA: 28 }[type]))
      : [];
    return { type, status: "AVAILABLE", count: matching.length, authenticated: dnsResponse.AD === true,
      records: matching.slice(0, 10).map(record => String(record.data || "").slice(0, 240)) };
  }));
  const completed = answers.filter(item => item.status === "AVAILABLE" || item.status === "NOT_FOUND").length;
  const result = {
    provider: "Cloudflare DNS over HTTPS",
    status: completed === types.length ? "AVAILABLE" : completed > 0 ? "PARTIAL" : "UNAVAILABLE",
    domain,
    record_counts: Object.fromEntries(answers.map(item => [item.type, item.count])),
    _record_values: Object.fromEntries(answers.map(item => [item.type, item.records || []])),
    query_status: Object.fromEntries(answers.map(item => [item.type, item.status])),
    dnssec_authenticated_data: answers.some(item => item.authenticated),
    nxdomain: answers.length > 0 && answers.every(item => item.status === "NOT_FOUND"),
    checked_record_types: types
  };
  if (result.status === "AVAILABLE") cacheSet(key, result, 10 * 60 * 1000);
  return result;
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
              ? cert.subjectaltname.split(/,\\s*/).slice(0, 40).map(value => value.slice(0, 180)) : [],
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
      hosting: { status: "NOT_CHECKED", reason: "IP network/hosting attribution is not configured." },
      independent_audits: { status: "NOT_CHECKED", providers: ["CertiK"] }
    };
  }
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const tlsInspector = options.tlsInspector || inspectTlsCertificate;
  const [rdap, certificateTransparency, dns, tlsCertificate] = await Promise.all([
    queryRdap(domain, fetchImpl),
    queryCertificateTransparency(domain, fetchImpl),
    queryDns(domain, fetchImpl),
    Promise.resolve().then(() => tlsInspector(host, options.tlsOptions || {}))
      .catch(() => ({ provider: "Node TLS", status: "INSPECTION_FAILED", hostname: host }))
  ]);
  const dnsRecords = dns._record_values || {};
  const dnsPublic = { ...dns, record_values: dnsRecords };
  delete dnsPublic._record_values;
  const states = [rdap.status, certificateTransparency.status, dns.status];
  const available = states.filter(status =>
    status === "AVAILABLE" || status === "PARTIAL" || status === "NO_CERTIFICATES_RETURNED" || status === "NOT_FOUND"
  ).length;
  return {
    status: available === 3 ? "AVAILABLE" : available > 0 ? "PARTIAL" : "UNAVAILABLE",
    domain,
    checked_at: new Date().toISOString(),
    rdap,
    certificate_transparency: certificateTransparency,
    dns: dnsPublic,
    tls_certificate: tlsCertificate,
    hosting: {
      status: "PARTIAL",
      resolved_ip_addresses: [...(dnsRecords.A || []), ...(dnsRecords.AAAA || [])].slice(0, 10),
      nameservers: dnsRecords.NS || [],
      organisation_status: "NOT_CHECKED",
      note: "DNS IP and nameserver records are shown. Hosting organisation/ASN attribution requires a separate IP registration lookup."
    },
    independent_audits: {
      status: "NOT_CHECKED",
      providers: ["CertiK"],
      note: "Independent smart-contract audit providers are not queried in this domain-intelligence pass."
    },
    interpretation: "Registration age, DNS records and certificate history are contextual signals, not proof that a website is legitimate or malicious. Registrable-domain extraction uses a curated common multi-label public-suffix list and may not cover every private suffix."
  };
}

export function clearDomainIntelligenceCache() {
  cache.clear();
  bootstrapCache = { expiresAt: 0, value: null };
}
