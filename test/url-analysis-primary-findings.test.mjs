import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyzeUrlSecurity } from "../src/plugin.mjs";

test("clean HTTPS URL returns neutral primary findings instead of an empty findings list", async () => {
  const result = await analyzeUrlSecurity({ url: "https://aave.com/" });
  assert.equal(result.verdict, "UNVERIFIED");
  assert.equal(result.riskLevel, "UNKNOWN");
  assert.ok(result.checks.some(check => check.id === "url_syntax_valid" && check.status === "observed"));
  assert.ok(result.checks.some(check => check.id === "hostname_format_valid" && check.status === "observed"));
  assert.ok(result.checks.some(check => check.id === "https_scheme_present" && check.status === "observed"));
});

test("neutral URL findings do not mark a website safe or verified", async () => {
  const result = await analyzeUrlSecurity({ url: "https://example.com/" });
  assert.equal(result.verdict, "UNVERIFIED");
  assert.equal(result.riskLevel, "UNKNOWN");
});


test("exact first-party Base identity supplies SAFE while the directory reference remains informational", async () => {
  const result = await analyzeUrlSecurity({ url: "https://base.org/" });
  const reference = result.checks.find(check => check.id === "base_infrastructure_reference");
  assert.ok(reference);
  assert.equal(reference.severity, "info");
  assert.equal(reference.status, "observed");
  assert.equal(result.verdict, "SAFE");
  assert.equal(result.riskLevel, "LOW");
  assert.ok(result.checks.some(check => check.id === "first_party_base_domain_safe_policy" && check.status === "pass"));
});

test("URL Analysis renders informational PASS values as neutral OBSERVED labels", () => {
  const html = readFileSync(new URL("../public/assets/url-analysis.html", import.meta.url), "utf8");
  assert.match(html, /status === "observed" \|\| \(status === "pass" && severity === "info"\)/);
  assert.match(html, /const shownStatus = status === "OBSERVED" \|\| \(status === "PASS" && severity === "INFO"\) \? "OBSERVED" : status/);
  assert.match(html, /\.s-observed\{/);
  assert.match(html, /\.s-observed\{--sc:#aab4c4/);
});
