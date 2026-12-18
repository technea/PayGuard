import test from "node:test";
import assert from "node:assert/strict";
import { analyzeUrlSecurity } from "../src/plugin.mjs";

const json = body => new Response(JSON.stringify(body), {
  status: 200,
  headers: { "content-type": "application/json" }
});

test("confirmed PhishTank and Web Risk matches are surfaced as independent provider evidence", async () => {
  const requests = [];
  const fetchImpl = async (url, options = {}) => {
    const target = String(url);
    requests.push({ target, options });
    if (target.startsWith("https://webrisk.googleapis.com/")) {
      return json({ threat: { threatTypes: [] } });
    }
    if (target === "https://checkurl.phishtank.com/checkurl/") {
      const params = new URLSearchParams(options.body);
      assert.equal(params.get("format"), "json");
      assert.equal(params.get("app_key"), "test-phishtank-key");
      assert.ok(!params.get("url").includes("sensitive-value"));
      return json({ results: { in_database: true, verified: true, valid: true, phish_id: 12345 } });
    }
    throw new Error("Unexpected provider request: " + target);
  };

  const result = await analyzeUrlSecurity(
    { url: "https://login.brand.example/account?token=sensitive-value", checkReputation: true },
    { webRiskApiKey: "test-webrisk-key", phishTankApiKey: "test-phishtank-key", fetchImpl }
  );
  assert.equal(result.reputation.status, "MATCH");
  assert.deepEqual(result.reputation.sources, ["PhishTank"]);
  assert.equal(result.reputation.providers.find(p => p.provider === "Google Web Risk").status, "NO_MATCH");
  assert.equal(result.reputation.providers.find(p => p.provider === "PhishTank").status, "MATCH");
  assert.equal(result.verdict, "KNOWN_MALICIOUS");
  assert.ok(result.checks.some(check => check.id === "threat_intelligence_match"));
  assert.ok(requests.every(request => request.options.redirect === "manual"));
  assert.equal(result.privacy.queryParametersSentToReputationProvider, false);
});

test("a failed provider is not treated as NO_MATCH when another source is inconclusive", async () => {
  const fetchImpl = async url => {
    if (String(url).startsWith("https://webrisk.googleapis.com/")) return new Response("upstream error", { status: 503 });
    if (String(url) === "https://checkurl.phishtank.com/checkurl/") return json({ results: { in_database: false } });
    throw new Error("Unexpected provider request");
  };
  const result = await analyzeUrlSecurity(
    { url: "https://ordinary.example", checkReputation: true },
    { webRiskApiKey: "test-webrisk-key", phishTankApiKey: "test-phishtank-key", fetchImpl }
  );
  assert.equal(result.reputation.status, "PARTIAL");
  assert.equal(result.verdict, "UNVERIFIED");
  assert.equal(result.reputation.providers.find(p => p.provider === "Google Web Risk").status, "UNAVAILABLE");
  assert.equal(result.reputation.providers.find(p => p.provider === "PhishTank").status, "NO_MATCH");
});

test("no configured reputation provider returns NOT_CONFIGURED, not a clean result", async () => {
  const result = await analyzeUrlSecurity(
    { url: "https://ordinary.example", checkReputation: true },
    { webRiskApiKey: "", phishTankApiKey: "", fetchImpl: async () => { throw new Error("must not fetch"); } }
  );
  assert.equal(result.reputation.status, "NOT_CONFIGURED");
  assert.equal(result.verdict, "UNVERIFIED");
});


test("flags cross-brand typo domains and Unicode lookalikes without flagging an exact official subdomain", async () => {
  const typosquat = await analyzeUrlSecurity({ url: "https://paypa1.com" });
  assert.ok(typosquat.checks.some(check => check.id === "known_brand_impersonation"));
  assert.equal(typosquat.verdict, "SUSPICIOUS");

  const unicodeLookalike = await analyzeUrlSecurity({ url: "https://раураl.com" });
  assert.ok(unicodeLookalike.checks.some(check => check.id === "known_brand_impersonation"));
  assert.equal(unicodeLookalike.verdict, "SUSPICIOUS");

  const officialSubdomain = await analyzeUrlSecurity({ url: "https://login.paypal.com" });
  assert.equal(officialSubdomain.checks.some(check => check.id === "known_brand_impersonation"), false);
});
