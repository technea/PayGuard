import { createHash } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import net from "node:net";
import { resolve } from "node:path";
import { getRegistrableDomain } from "../src/domain-intelligence.mjs";

const sourcePath = process.argv[2];
const outputPath = process.argv[3] || resolve("data/base_ecosystem_catalog.json");
const SOURCE_URL = "https://raw.githubusercontent.com/base/web/master/apps/web/src/data/ecosystem.json";
const SOURCE_ID = "base_org_ecosystem";
const SOURCE_NAME = "Base official ecosystem directory data";
const TRUST_LEVEL = "first_party_directory_listing_not_security_verification";

function fail(message) {
  process.stderr.write(message + "\n");
  process.exitCode = 1;
}

function normalizeProject(item) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  const rawUrl = typeof item.url === "string" ? item.url.trim() : "";
  if (!rawUrl) return null;

  const candidate = rawUrl.includes("://") ? rawUrl : "https://" + rawUrl;
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(parsed.protocol) ||
      !parsed.hostname || parsed.username || parsed.password) return null;

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || net.isIP(host) !== 0 ||
      /\.(?:localhost|local|test|invalid)$/.test(host)) return null;

  const registeredDomain = getRegistrableDomain(host);
  if (!registeredDomain) return null;

  return {
    registered_domain: registeredDomain,
    host,
    project: {
      name: String(item.name || host).slice(0, 200),
      url: candidate,
      description: String(item.description || "").slice(0, 1000),
      category: String(item.category || "").slice(0, 100),
      subcategory: String(item.subcategory || "").slice(0, 100),
      source_id: SOURCE_ID
    }
  };
}

function compareText(left, right) {
  const a = String(left || "").toLowerCase();
  const b = String(right || "").toLowerCase();
  return a < b ? -1 : a > b ? 1 : 0;
}

function stable(value) {
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ":" + stable(value[key])
    ).join(",") + "}";
  }
  return JSON.stringify(value);
}

function main() {
  if (!sourcePath) throw new Error("Usage: node scripts/sync-base-ecosystem-catalog.mjs <upstream-json> [output-json]");
  const rawBytes = readFileSync(sourcePath);
  const rawHash = createHash("sha256").update(rawBytes).digest("hex");
  const sourcePayload = JSON.parse(rawBytes.toString("utf8"));
  if (!Array.isArray(sourcePayload) || sourcePayload.length === 0) {
    throw new Error("BASE_ECOSYSTEM_SOURCE_SHAPE_INVALID");
  }

  const groups = new Map();
  const uniqueProjects = new Set();
  let accepted = 0;
  let skipped = 0;

  for (const item of sourcePayload) {
    const normalized = normalizeProject(item);
    if (!normalized) {
      skipped += 1;
      continue;
    }
    const { registered_domain, host, project } = normalized;
    const uniqueKey = [SOURCE_ID, project.name.toLowerCase(), project.url.toLowerCase()].join("\u0000");
    if (uniqueProjects.has(uniqueKey)) {
      skipped += 1;
      continue;
    }
    uniqueProjects.add(uniqueKey);
    accepted += 1;

    let entry = groups.get(registered_domain);
    if (!entry) {
      entry = { registered_domain, hosts: [], projects: [], source_ids: [] };
      groups.set(registered_domain, entry);
    }
    if (!entry.hosts.includes(host)) entry.hosts.push(host);
    if (!entry.source_ids.includes(SOURCE_ID)) entry.source_ids.push(SOURCE_ID);
    entry.projects.push(project);
  }

  if (accepted === 0 || !groups.size) throw new Error("BASE_ECOSYSTEM_SOURCE_EMPTY");

  const domains = [...groups.values()].sort((a,b) =>
    a.registered_domain < b.registered_domain ? -1 :
      a.registered_domain > b.registered_domain ? 1 : 0
  );
  for (const entry of domains) {
    entry.hosts.sort();
    entry.source_ids.sort();
    entry.projects.sort((a,b) =>
      compareText(a.source_id, b.source_id) ||
      compareText(a.name, b.name) ||
      compareText(a.url, b.url)
    );
  }
  const hostnameCount = new Set(domains.flatMap(item => item.hosts)).size;
  const source = {
    id: SOURCE_ID,
    name: SOURCE_NAME,
    url: SOURCE_URL,
    trust_level: TRUST_LEVEL,
    source_record_count: sourcePayload.length,
    listed_project_count: accepted,
    skipped_records: skipped,
    domain_count: domains.length,
    sha256: rawHash
  };

  const catalog = {
    schema_version: "1.0.0",
    chain: "Base Mainnet",
    chain_id: 8453,
    purpose: "Discovery catalog only. A source listing is not proof of domain control, endorsement, safety, or legitimacy. No domain in this catalog is auto-promoted to VERIFIED_OFFICIAL.",
    status_semantics: {
      listed: "ECOSYSTEM_LISTED_UNVERIFIED",
      not_listed: "UNKNOWN",
      note: "These statuses describe source coverage only and do not replace the independent phishing verdict."
    },
    sources: [source],
    project_count: uniqueProjects.size,
    domain_count: domains.length,
    hostname_count: hostnameCount,
    skipped_records: skipped,
    domains
  };

  let previous = null;
  try { previous = JSON.parse(readFileSync(outputPath, "utf8")); } catch {}
  const previousSource = previous?.sources?.find(item => item?.id === SOURCE_ID);
  const sameData = previousSource?.sha256 === rawHash &&
    previous.project_count === catalog.project_count &&
    previous.domain_count === catalog.domain_count &&
    previous.hostname_count === catalog.hostname_count;
  catalog.generated_at = sameData && previous.generated_at
    ? previous.generated_at
    : new Date().toISOString();

  const previousCore = previous ? { ...previous } : null;
  if (previousCore) delete previousCore.generated_at;
  const catalogCore = { ...catalog };
  delete catalogCore.generated_at;
  const unchanged = previousCore && stable(previousCore) === stable(catalogCore) &&
    previous.generated_at === catalog.generated_at;
  if (unchanged) {
    process.stdout.write(JSON.stringify({
      changed: false,
      generated_at: catalog.generated_at,
      project_count: catalog.project_count,
      domain_count: catalog.domain_count,
      hostname_count: catalog.hostname_count,
      skipped_records: skipped,
      source_sha256: rawHash
    }, null, 2) + "\n");
    return;
  }

  const resolvedOutput = resolve(outputPath);
  const tempOutput = resolvedOutput + ".tmp";
  writeFileSync(tempOutput, JSON.stringify(catalog, null, 2) + "\n");
  renameSync(tempOutput, resolvedOutput);

  const morpho = domains.find(item => item.registered_domain === "morpho.org");
  if (!morpho) throw new Error("EXPECTED_MORPHO_RECORD_MISSING");
  process.stdout.write(JSON.stringify({
    changed: true,
    generated_at: catalog.generated_at,
    project_count: catalog.project_count,
    domain_count: catalog.domain_count,
    hostname_count: catalog.hostname_count,
    skipped_records: skipped,
    source_sha256: rawHash,
    morpho_project: morpho.projects[0]?.name || null
  }, null, 2) + "\n");
}

try {
  main();
} catch (error) {
  fail(error instanceof Error ? error.message : "BASE_CATALOG_SYNC_FAILED");
}
