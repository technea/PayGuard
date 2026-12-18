import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(new URL("../scripts/sync-base-ecosystem-catalog.mjs", import.meta.url));

test("rebuilds a deterministic, reviewable Base catalog from a public source snapshot", () => {
  const temp = mkdtempSync(join(tmpdir(), "payguard-base-catalog-"));
  try {
    const sourcePath = join(temp, "ecosystem.json");
    const outputPath = join(temp, "catalog.json");
    const source = [
      { name: "Morpho", url: "https://morpho.org/", category: "defi", description: "Lending" },
      { name: "Morpho App", url: "https://app.morpho.org/", category: "defi" },
      { name: "Invalid URL", url: "javascript:alert(1)" },
      { name: "Morpho", url: "https://morpho.org/", category: "defi", description: "Lending" }
    ];
    writeFileSync(sourcePath, JSON.stringify(source));

    const first = spawnSync(process.execPath, [scriptPath, sourcePath, outputPath], {
      encoding: "utf8",
      timeout: 15_000
    });
    assert.equal(first.status, 0, first.stderr || first.stdout);
    const catalog = JSON.parse(readFileSync(outputPath, "utf8"));
    assert.equal(catalog.chain_id, 8453);
    assert.equal(catalog.project_count, 2);
    assert.equal(catalog.domain_count, 1);
    assert.equal(catalog.hostname_count, 2);
    assert.equal(catalog.skipped_records, 2);
    assert.equal(catalog.sources[0].id, "base_org_ecosystem");
    assert.equal(catalog.sources[0].trust_level, "first_party_directory_listing_not_security_verification");
    assert.equal(catalog.sources[0].source_record_count, 4);
    assert.equal(catalog.domains[0].registered_domain, "morpho.org");
    assert.deepEqual(catalog.domains[0].hosts, ["app.morpho.org", "morpho.org"]);
    assert.equal(catalog.domains[0].source_ids.includes("base_org_ecosystem"), true);
    assert.equal(catalog.domains[0].projects.length, 2);
    assert.match(catalog.generated_at, /^\d{4}-\d{2}-\d{2}T/);

    const generatedAt = catalog.generated_at;
    const second = spawnSync(process.execPath, [scriptPath, sourcePath, outputPath], {
      encoding: "utf8",
      timeout: 15_000
    });
    assert.equal(second.status, 0, second.stderr || second.stdout);
    const report = JSON.parse(second.stdout);
    const repeated = JSON.parse(readFileSync(outputPath, "utf8"));
    assert.equal(report.changed, false);
    assert.equal(repeated.generated_at, generatedAt);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("rejects an empty or malformed upstream Base directory without writing a catalog", () => {
  const temp = mkdtempSync(join(tmpdir(), "payguard-base-catalog-invalid-"));
  try {
    const sourcePath = join(temp, "ecosystem.json");
    const outputPath = join(temp, "catalog.json");
    writeFileSync(sourcePath, JSON.stringify({ unexpected: true }));
    const result = spawnSync(process.execPath, [scriptPath, sourcePath, outputPath], {
      encoding: "utf8",
      timeout: 15_000
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /BASE_ECOSYSTEM_SOURCE_SHAPE_INVALID/);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
