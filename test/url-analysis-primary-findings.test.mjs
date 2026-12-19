import test from "node:test";
import assert from "node:assert/strict";
import { analyzeUrlSecurity } from "../src/plugin.mjs";

test("clean HTTPS URL returns neutral primary findings instead of an empty findings list", async () => {
  const result = await analyzeUrlSecurity({ url: "https://aave.com/" });
  assert.equal(result.verdict, "UNVERIFIED");
  assert.equal(result.riskLevel, "UNKNOWN");
  assert.ok(result.checks.some(check => check.id === "url_syntax_valid" && check.status === "pass"));
  assert.ok(result.checks.some(check => check.id === "hostname_format_valid" && check.status === "pass"));
  assert.ok(result.checks.some(check => check.id === "https_scheme_present" && check.status === "pass"));
});

test("neutral URL findings do not mark a website safe or verified", async () => {
  const result = await analyzeUrlSecurity({ url: "https://example.com/" });
  assert.equal(result.verdict, "UNVERIFIED");
  assert.equal(result.riskLevel, "UNKNOWN");
});
