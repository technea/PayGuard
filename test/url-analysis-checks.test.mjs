import test from "node:test";
import assert from "node:assert/strict";
import { mergeUrlAnalysisChecks } from "../src/url-analysis-checks.mjs";

test("merges backend URL v2 checks and prefers richer Base directory evidence", () => {
  const checks = mergeUrlAnalysisChecks(
    [{ id: "local_check", severity: "info", status: "warning", detail: "Local check." },
     { id: "base_ecosystem_directory", severity: "info", status: "unknown", detail: "Older local directory detail." }],
    {
      status: "AVAILABLE",
      baseEcosystem: { status: "ECOSYSTEM_LISTED_UNVERIFIED" },
      checks: [
        { id: "base_ecosystem_directory", severity: "info", status: "ECOSYSTEM_LISTED_UNVERIFIED", detail: "Matched by the imported Base catalog." },
        { id: "official_domain_registry", severity: "info", status: "NO_MATCH", detail: "No reviewed official registry match." }
      ]
    }
  );
  assert.equal(checks.length, 4);
  assert.equal(checks[0].id, "local_check");
  assert.equal(checks.find(item => item.id === "base_ecosystem_directory").detail, "Matched by the imported Base catalog.");
  assert.equal(checks.find(item => item.id === "official_domain_registry").status, "NO_MATCH");
  assert.equal(checks.find(item => item.id === "url_v2_analysis_service").status, "unknown");
});

test("surfaces an unavailable backend and Base catalog without inventing a negative verdict", () => {
  const checks = mergeUrlAnalysisChecks([], {
    status: "NOT_CONFIGURED",
    reason: "The VM-hosted ML endpoint and its access token are not configured.",
    baseEcosystem: null
  });
  assert.equal(checks.length, 2);
  assert.equal(checks.find(item => item.id === "url_v2_analysis_service").status, "unavailable");
  assert.match(checks.find(item => item.id === "url_v2_analysis_service").detail, /NOT_CONFIGURED/);
  assert.equal(checks.find(item => item.id === "base_ecosystem_directory").status, "unavailable");
  assert.doesNotMatch(checks.map(item => item.detail).join(" "), /malicious|phishing/i);
});

test("limits returned diagnostics and ignores malformed entries", () => {
  const checks = mergeUrlAnalysisChecks(
    Array.from({ length: 50 }, (_, index) => ({ id: "local_" + index, status: "unknown" })).concat([null, "bad"]),
    { status: "AVAILABLE", checks: [], baseEcosystem: { status: "UNKNOWN" } }
  );
  assert.equal(checks.length, 40);
  assert.ok(checks.every(item => item && typeof item === "object"));
});
