import test from "node:test";
import assert from "node:assert/strict";
import { buildUrlV2Diagnostics } from "../src/url-analysis-checks.mjs";

test("keeps URL v2 backend checks separate from primary URL security findings", () => {
  const diagnostics = buildUrlV2Diagnostics({
    status: "AVAILABLE",
    baseEcosystem: { status: "ECOSYSTEM_LISTED_UNVERIFIED" },
    checks: [
      { id: "base_ecosystem_directory", severity: "info", status: "ECOSYSTEM_LISTED_UNVERIFIED", detail: "Matched in the Base directory." },
      { id: "official_domain_registry", severity: "info", status: "NO_MATCH", detail: "No reviewed registry match." }
    ]
  });
  assert.equal(diagnostics.length, 3);
  assert.equal(diagnostics.some(item => item.id === "base_ecosystem_directory"), true);
  assert.equal(diagnostics.some(item => item.id === "official_domain_registry"), true);
  assert.equal(diagnostics.some(item => item.id === "url_v2_analysis_service"), true);
});

test("surfaces an unavailable backend and Base catalog without inventing a negative verdict", () => {
  const diagnostics = buildUrlV2Diagnostics({
    status: "NOT_CONFIGURED",
    reason: "The VM-hosted ML endpoint and its access token are not configured.",
    baseEcosystem: null
  });
  assert.equal(diagnostics.length, 2);
  assert.equal(diagnostics.find(item => item.id === "url_v2_analysis_service").status, "unavailable");
  assert.match(diagnostics.find(item => item.id === "url_v2_analysis_service").detail, /NOT_CONFIGURED/);
  assert.equal(diagnostics.find(item => item.id === "base_ecosystem_directory").status, "unavailable");
  assert.doesNotMatch(diagnostics.map(item => item.detail).join(" "), /malicious|phishing/i);
});

test("limits URL v2 diagnostics and ignores malformed entries", () => {
  const diagnostics = buildUrlV2Diagnostics({
    status: "AVAILABLE",
    baseEcosystem: { status: "UNKNOWN" },
    checks: Array.from({ length: 50 }, (_, index) => ({ id: "check_" + index, status: "unknown" })).concat([null, "bad"])
  });
  assert.equal(diagnostics.length, 40);
  assert.ok(diagnostics.every(item => item && typeof item === "object"));
});
