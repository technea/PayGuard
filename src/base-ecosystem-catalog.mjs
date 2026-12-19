import { readFileSync } from "node:fs";
import { getRegistrableDomain } from "./domain-intelligence.mjs";

const CATALOG = JSON.parse(
  readFileSync(new URL("../data/base_ecosystem_catalog.json", import.meta.url), "utf8")
);
const ENTRIES = new Map(
  (Array.isArray(CATALOG.domains) ? CATALOG.domains : [])
    .filter(item => typeof item?.registered_domain === "string")
    .map(item => [item.registered_domain.toLowerCase(), item])
);

function sourceDetails(sourceIds) {
  const selected = new Set(Array.isArray(sourceIds) ? sourceIds : []);
  return (Array.isArray(CATALOG.sources) ? CATALOG.sources : [])
    .filter(source => selected.has(source.id))
    .map(source => ({
      id: source.id,
      name: source.name,
      url: source.url,
      trust_level: source.trust_level
    }));
}

/**
 * Offline Base ecosystem directory lookup. It only reports source listing
 * membership; it does not establish domain control, endorsement or safety.
 */
export function lookupLocalBaseEcosystem(value) {
  let hostname;
  try {
    const parsed = new URL(value);
    if (!["http:", "https:"].includes(parsed.protocol)) return null;
    hostname = parsed.hostname;
  } catch {
    return null;
  }

  const registeredDomain = getRegistrableDomain(hostname);
  if (!registeredDomain) return null;
  const entry = ENTRIES.get(registeredDomain);
  const sourceIds = Array.isArray(entry?.source_ids) ? entry.source_ids : [];
  const projects = Array.isArray(entry?.projects) ? entry.projects.slice(0, 10) : [];
  const listed = Boolean(entry);
  const normalizedHostname = hostname.toLowerCase().replace(/\.$/, "");
  const exactHostnameMatch = Boolean(entry?.hosts?.some(host => String(host).toLowerCase() === normalizedHostname));
  // Ecosystem membership is determined at the registrable-domain level.
  // A listed project domain includes its root and subdomains for membership display;
  // exact hostname presence remains separately exposed as provenance detail.
  const status = listed ? "BASE_ECOSYSTEM_VERIFIED" : "NOT_LISTED_IN_BASE_ECOSYSTEM_DIRECTORY";

  return {
    status,
    registered_domain: registeredDomain,
    hostname: normalizedHostname,
    exact_hostname_match: exactHostnameMatch,
    is_part_of_base_ecosystem: listed,
    is_listed_in_base_ecosystem_directory: listed,
    directory_membership_status: listed ? "LISTED" : "NOT_LISTED",
    base_directory_verified: listed,
    verification_scope: listed ? "BASE_ECOSYSTEM_DIRECTORY_MEMBERSHIP" : null,
    verified_official: false,
    source: "BUNDLED_LOCAL_SNAPSHOT",
    lookup_method: "bundled_json_no_runtime_network",
    catalog_generated_at: CATALOG.generated_at || null,
    source_ids: sourceIds,
    listing_sources: sourceDetails(sourceIds),
    matched_projects: projects.map(project => ({
      name: project.name || null,
      url: project.url || null,
      category: project.category || null,
      source_id: project.source_id || null
    })),
    note: listed
      ? "The registrable domain is listed in the Base ecosystem directory. This status confirms ecosystem membership only; it does not prove domain ownership, endorsement or website safety."
      : "Not listed in the bundled Base ecosystem directory snapshot. Directory absence does not establish whether a domain is outside Base’s first-party infrastructure or whether it is malicious."
  };
}

export function getLocalBaseEcosystemCatalogMetadata() {
  return {
    generated_at: CATALOG.generated_at || null,
    project_count: CATALOG.project_count || 0,
    domain_count: CATALOG.domain_count || ENTRIES.size,
    hostname_count: CATALOG.hostname_count || null,
    source_count: Array.isArray(CATALOG.sources) ? CATALOG.sources.length : 0,
    lookup_method: "bundled_json_no_runtime_network"
  };
}

/**
 * Prefer a fresh backend catalog response; fall back to the bundled snapshot
 * when the service is absent or its generated_at timestamp is older.
 */
export function selectBaseEcosystemRecord(backendRecord, localRecord) {
  const backend = backendRecord && typeof backendRecord === "object" ? backendRecord : null;
  const local = localRecord && typeof localRecord === "object" ? localRecord : null;
  if (!local) return { record: backend, source: backend ? "BACKEND_URL_V2" : "UNAVAILABLE" };
  // Exact hostname membership from the first-party bundled snapshot is the
  // authoritative local verification signal; a newer backend catalog must
  // not downgrade that deterministic exact-host match.
  if (local.base_directory_verified === true) {
    return { record: local, source: "BUNDLED_LOCAL_SNAPSHOT" };
  }
  if (!backend) return { record: local, source: "BUNDLED_LOCAL_SNAPSHOT" };

  const backendTime = Date.parse(backend.catalog_generated_at || "");
  const localTime = Date.parse(local.catalog_generated_at || "");
  if (Number.isFinite(localTime) && (!Number.isFinite(backendTime) || localTime > backendTime)) {
    return { record: local, source: "BUNDLED_LOCAL_SNAPSHOT" };
  }
  return { record: backend, source: "BACKEND_URL_V2" };
}
