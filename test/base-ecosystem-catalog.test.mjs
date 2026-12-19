import test from "node:test";
import assert from "node:assert/strict";
import {
  getLocalBaseEcosystemCatalogMetadata,
  lookupLocalBaseEcosystem,
  selectBaseEcosystemRecord
} from "../src/base-ecosystem-catalog.mjs";

test("uses the bundled Base catalog to resolve Morpho without network access", () => {
  const result = lookupLocalBaseEcosystem("https://morpho.org/");
  assert.equal(result.status, "BASE_ECOSYSTEM_VERIFIED");
  assert.equal(result.registered_domain, "morpho.org");
  assert.equal(result.hostname, "morpho.org");
  assert.equal(result.exact_hostname_match, true);
  assert.equal(result.base_directory_verified, true);
  assert.equal(result.is_part_of_base_ecosystem, true);
  assert.equal(result.verification_scope, "BASE_ECOSYSTEM_DIRECTORY_MEMBERSHIP");
  assert.equal(result.verified_official, false);
  assert.equal(result.source, "BUNDLED_LOCAL_SNAPSHOT");
  assert.equal(result.lookup_method, "bundled_json_no_runtime_network");
  assert.equal(result.matched_projects[0].name, "Morpho");
  assert.equal(result.matched_projects[0].url, "https://morpho.org/");
  assert.equal(result.source_ids.includes("base_org_ecosystem"), true);
});

test("marks subdomains of a catalogued Base project as ecosystem members without claiming exact-host listing", () => {
  const result = lookupLocalBaseEcosystem("https://random.morpho.org/");
  assert.equal(result.status, "BASE_ECOSYSTEM_VERIFIED");
  assert.equal(result.exact_hostname_match, false);
  assert.equal(result.base_directory_verified, true);
  assert.equal(result.is_part_of_base_ecosystem, true);
  assert.equal(result.verified_official, false);
});

test("marks Aave root domain as Base ecosystem membership when app.aave.com is the listed host", () => {
  const result = lookupLocalBaseEcosystem("https://aave.com/");
  assert.equal(result.status, "BASE_ECOSYSTEM_VERIFIED");
  assert.equal(result.is_part_of_base_ecosystem, true);
  assert.equal(result.registered_domain, "aave.com");
  assert.equal(result.exact_hostname_match, false);
  assert.equal(result.matched_projects[0].name, "Aave");
  assert.equal(result.verified_official, false);
});

test("returns NOT_LISTED_IN_BASE_ECOSYSTEM_DIRECTORY for a domain absent from the bundled catalog", () => {
  const result = lookupLocalBaseEcosystem("https://example.com/");
  assert.equal(result.status, "NOT_LISTED_IN_BASE_ECOSYSTEM_DIRECTORY");
  assert.equal(result.is_listed_in_base_ecosystem_directory, false);
  assert.equal(result.directory_membership_status, "NOT_LISTED");
  assert.equal(result.verified_official, false);
  assert.deepEqual(result.matched_projects, []);
  assert.match(result.note, /directory absence does not establish/i);
});

test("catalog snapshot metadata exposes its provenance and coverage", () => {
  const result = getLocalBaseEcosystemCatalogMetadata();
  assert.equal(result.lookup_method, "bundled_json_no_runtime_network");
  assert.equal(result.project_count, 596);
  assert.equal(result.domain_count, 585);
  assert.ok(result.generated_at);
});

test("prefers the newest catalog snapshot and reports where it came from", () => {
  const backend = { status: "UNKNOWN", catalog_generated_at: "2026-12-17T00:00:00Z" };
  const local = { status: "ECOSYSTEM_LISTED_UNVERIFIED", catalog_generated_at: "2026-12-18T00:00:00Z" };
  const selected = selectBaseEcosystemRecord(backend, local);
  assert.equal(selected.record, local);
  assert.equal(selected.source, "BUNDLED_LOCAL_SNAPSHOT");

  const newerBackend = { status: "UNKNOWN", catalog_generated_at: "2026-12-19T00:00:00Z" };
  const backendSelected = selectBaseEcosystemRecord(newerBackend, local);
  assert.equal(backendSelected.record, newerBackend);
  assert.equal(backendSelected.source, "BACKEND_URL_V2");

  const exactLocal = lookupLocalBaseEcosystem("https://morpho.org/");
  const newerBackendForExactHost = {
    status: "ECOSYSTEM_LISTED_UNVERIFIED",
    catalog_generated_at: "2026-12-20T00:00:00Z"
  };
  const verifiedSelection = selectBaseEcosystemRecord(newerBackendForExactHost, exactLocal);
  assert.equal(verifiedSelection.record, exactLocal);
  assert.equal(verifiedSelection.record.status, "BASE_ECOSYSTEM_VERIFIED");
  assert.equal(verifiedSelection.source, "BUNDLED_LOCAL_SNAPSHOT");
});
