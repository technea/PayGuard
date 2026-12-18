import test from "node:test";
import assert from "node:assert/strict";
import {
  getLocalBaseEcosystemCatalogMetadata,
  lookupLocalBaseEcosystem
} from "../src/base-ecosystem-catalog.mjs";

test("uses the bundled Base catalog to resolve Morpho without network access", () => {
  const result = lookupLocalBaseEcosystem("https://morpho.org/");
  assert.equal(result.status, "ECOSYSTEM_LISTED_UNVERIFIED");
  assert.equal(result.registered_domain, "morpho.org");
  assert.equal(result.verified_official, false);
  assert.equal(result.source, "BUNDLED_LOCAL_SNAPSHOT");
  assert.equal(result.lookup_method, "bundled_json_no_runtime_network");
  assert.equal(result.matched_projects[0].name, "Morpho");
  assert.equal(result.matched_projects[0].url, "https://morpho.org/");
  assert.equal(result.source_ids.includes("base_org_ecosystem"), true);
});

test("returns UNKNOWN for a domain absent from the bundled catalog, never malicious", () => {
  const result = lookupLocalBaseEcosystem("https://example.com/");
  assert.equal(result.status, "UNKNOWN");
  assert.equal(result.verified_official, false);
  assert.deepEqual(result.matched_projects, []);
  assert.match(result.note, /UNKNOWN does not mean malicious/i);
});

test("catalog snapshot metadata exposes its provenance and coverage", () => {
  const result = getLocalBaseEcosystemCatalogMetadata();
  assert.equal(result.lookup_method, "bundled_json_no_runtime_network");
  assert.equal(result.project_count, 596);
  assert.equal(result.domain_count, 585);
  assert.ok(result.generated_at);
});
