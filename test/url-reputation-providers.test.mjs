import test from "node:test";
import assert from "node:assert/strict";
import { analyzeUrlSecurity } from "../src/plugin.mjs";

const json = body => new Response(JSON.stringify(body), {
  status: 200,
  headers: { "content-type": "application/json" }
});

test("PhishTank phishing matches and URLhaus malware no-matches remain separately attributed", async () => {
  const requests = [];
  const fetchImpl = async (url, options = {}) => {
    const target = String(url);
    requests.push({ target, options });
    if (target === "https://checkurl.phishtank.com/checkurl/") {
      const params = new URLSearchParams(options.body);
      assert.equal(params.get("format"), "json");
      assert.equal(params.get("app_key"), "test-phishtank-key");
      assert.equal(params.get("url"), "https://login.brand.example/account");
      return json({ results: { in_database: true, verified: true, valid: true, phish_id: 12345 } });
    }
    if (target === "https://urlhaus-api.abuse.ch/v1/url/") {
      assert.equal(options.headers["Auth-Key"], "test-urlhaus-key");
      assert.equal(new URLSearchParams(options.body).get("url"), "https://login.brand.example/account");
      return json({ query_status: "no_results" });
    }
    throw new Error("Unexpected provider request: " + target);
  };

  const result = await analyzeUrlSecurity(
    { url: "https://login.brand.example/account?token=sensitive-value", checkReputation: true },
    { phishTankApiKey: "test-phishtank-key", urlhausAuthKey: "test-urlhaus-key", fetchImpl }
  );
  assert.equal(result.reputation.status, "MATCH");
  assert.deepEqual(result.reputation.sources, ["PhishTank"]);
  assert.equal(result.reputation.providers.find(p => p.provider === "PhishTank").status, "MATCH");
  assert.equal(result.reputation.providers.find(p => p.provider === "URLhaus").status, "NO_MATCH");
  assert.equal(result.verdict, "KNOWN_MALICIOUS");
  assert.ok(result.checks.some(check => check.id === "threat_intelligence_match"));
  assert.ok(requests.every(request => request.options.redirect === "manual"));
  assert.equal(result.privacy.queryParametersSentToReputationProvider, false);
});

test("URLhaus malware match is independently confirmed even when PhishTank has no match", async () => {
  const fetchImpl = async (url, options = {}) => {
    if (String(url) === "https://checkurl.phishtank.com/checkurl/") {
      return json({ results: { in_database: false } });
    }
    if (String(url) === "https://urlhaus-api.abuse.ch/v1/url/") {
      return json({
        query_status: "ok",
        id: "123456",
        url: "https://files.example/bad.exe",
        url_status: "online",
        date_added: "2026-12-18 09:00:00 UTC",
        threat: "malware_download",
        tags: ["exe", "payload"]
      });
    }
    throw new Error("Unexpected provider request");
  };
  const result = await analyzeUrlSecurity(
    { url: "https://files.example/bad.exe", checkReputation: true },
    { phishTankApiKey: "test-phishtank-key", urlhausAuthKey: "test-urlhaus-key", fetchImpl }
  );
  assert.equal(result.reputation.status, "MATCH");
  assert.deepEqual(result.reputation.sources, ["URLhaus"]);
  const provider = result.reputation.providers.find(p => p.provider === "URLhaus");
  assert.equal(provider.threatCategory, "malware_distribution");
  assert.equal(provider.threat, "malware_download");
  assert.equal(provider.urlStatus, "online");
  assert.equal(result.verdict, "KNOWN_MALICIOUS");
});

test("a failed provider and a no-match provider produce PARTIAL, not a clean result", async () => {
  const fetchImpl = async url => {
    if (String(url) === "https://checkurl.phishtank.com/checkurl/") {
      return json({ results: { in_database: false } });
    }
    if (String(url) === "https://urlhaus-api.abuse.ch/v1/url/") {
      return new Response("upstream error", { status: 503 });
    }
    throw new Error("Unexpected provider request");
  };
  const result = await analyzeUrlSecurity(
    { url: "https://ordinary.example", checkReputation: true },
    { phishTankApiKey: "test-phishtank-key", urlhausAuthKey: "test-urlhaus-key", fetchImpl }
  );
  assert.equal(result.reputation.status, "PARTIAL");
  assert.equal(result.verdict, "UNVERIFIED");
  assert.equal(result.reputation.providers.find(p => p.provider === "URLhaus").status, "UNAVAILABLE");
  assert.equal(result.reputation.providers.find(p => p.provider === "PhishTank").status, "NO_MATCH");
});

test("unconfigured reputation providers do not produce a clean result or outbound requests", async () => {
  const result = await analyzeUrlSecurity(
    { url: "https://ordinary.example", checkReputation: true },
    {
      phishTankApiKey: "",
      urlhausAuthKey: "",
      fetchImpl: async () => { throw new Error("must not fetch without configured keys"); }
    }
  );
  assert.equal(result.reputation.status, "NOT_CONFIGURED");
  assert.equal(result.verdict, "UNVERIFIED");
  assert.deepEqual(result.reputation.providers.map(p => p.status), ["NOT_CONFIGURED", "NOT_CONFIGURED"]);
});

test("an unverified PhishTank record remains REVIEW and cannot create a malicious verdict", async () => {
  const result = await analyzeUrlSecurity(
    { url: "https://review.example/path", checkReputation: true },
    {
      phishTankApiKey: "test-phishtank-key",
      urlhausAuthKey: "",
      fetchImpl: async url => {
        if (String(url) === "https://checkurl.phishtank.com/checkurl/") {
          return json({ results: { in_database: true, verified: false, valid: true, phish_id: 98 } });
        }
        throw new Error("URLhaus should not be queried without its key");
      }
    }
  );
  assert.equal(result.reputation.status, "PARTIAL");
  assert.equal(result.reputation.providers[0].status, "REVIEW");
  assert.equal(result.reputation.providers[1].status, "NOT_CONFIGURED");
  assert.notEqual(result.verdict, "KNOWN_MALICIOUS");
  assert.notEqual(result.verdict, "NO_KNOWN_THREAT");
});

test("lookalike heuristics remain active independently of external provider availability", async () => {
  const typosquat = await analyzeUrlSecurity({ url: "https://paypa1.com" });
  assert.ok(typosquat.checks.some(check => check.id === "known_brand_impersonation"));
  assert.equal(typosquat.verdict, "SUSPICIOUS");

  const unicodeLookalike = await analyzeUrlSecurity({ url: "https://раураl.com" });
  assert.ok(unicodeLookalike.checks.some(check => check.id === "known_brand_impersonation"));
  assert.equal(unicodeLookalike.verdict, "SUSPICIOUS");

  const officialSubdomain = await analyzeUrlSecurity({ url: "https://login.paypal.com" });
  assert.equal(officialSubdomain.checks.some(check => check.id === "known_brand_impersonation"), false);
});
