import test from "node:test";
import assert from "node:assert/strict";
import { routes } from "../server.mjs";
import { clearDomainIntelligenceCache } from "../src/domain-intelligence.mjs";
import { clearUrlhausCache } from "../src/urlhaus-reputation.mjs";

const json = body => new Response(JSON.stringify(body), {
  status: 200,
  headers: { "content-type": "application/json" }
});

test("Stock URL Analysis combines live domain intelligence and reputation without promoting candidate domains", async () => {
  const oldFetch = globalThis.fetch;
  const oldPhishTank = process.env.PHISHTANK_API_KEY;
  const oldUrlhaus = process.env.URLHAUS_AUTH_KEY;
  process.env.PHISHTANK_API_KEY = "test-phishtank-key";
  process.env.URLHAUS_AUTH_KEY = "test-urlhaus-key";
  clearDomainIntelligenceCache();
  clearUrlhausCache();
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target === "https://data.iana.org/rdap/dns.json") {
      return json({ services: [[["com"], ["https://rdap.verisign.com/com/v1/"]]] });
    }
    if (target.startsWith("https://rdap.verisign.com/")) {
      return json({ events: [{ eventAction: "registration", eventDate: "2000-01-01T00:00:00Z" }], nameservers: [] });
    }
    if (target.startsWith("https://crt.sh/")) {
      return json([{ id: 1, not_before: "2020-01-01T00:00:00Z", name_value: "microsoft.com" }]);
    }
    if (target.startsWith("https://cloudflare-dns.com/dns-query")) {
      const type = new URL(target).searchParams.get("type");
      return json({ Status: 0, AD: true, Answer: [{ type: { A: 1, AAAA: 28, MX: 15, NS: 2, CAA: 257 }[type], data: "record.example" }] });
    }
    if (target === "https://checkurl.phishtank.com/checkurl/") {
      return json({ results: { in_database: false } });
    }
    if (target === "https://urlhaus-api.abuse.ch/v1/url/") {
      assert.equal(options.headers["Auth-Key"], "test-urlhaus-key");
      return json({
        query_status: "ok",
        id: "777",
        url: "https://microsoft.com/",
        url_status: "online",
        date_added: "2026-12-18 09:00:00 UTC",
        threat: "malware_download",
        tags: ["exe"]
      });
    }
    throw new Error("Unexpected provider destination: " + target);
  };
  try {
    const result = await routes.get("/api/stock-url-analysis")({
      url: "https://microsoft.com",
      checkReputation: true,
      checkDomainIntelligence: true
    });
    assert.equal(result.verdict, "THREAT_MATCH");
    assert.equal(result.domain_verification.status, "UNVERIFIED_CANDIDATE");
    assert.equal(result.domain_verification.company, "Microsoft");
    assert.equal(result.threat_intelligence.status, "MATCH");
    assert.equal(result.domain_intelligence.status, "AVAILABLE");
    assert.equal(result.domain_intelligence.rdap.status, "AVAILABLE");
    assert.equal(result.domain_intelligence.certificate_transparency.certificate_count, 1);
    assert.equal(result.domain_intelligence.dns.status, "AVAILABLE");
    assert.equal(result.reputation.status, "MATCH");
    const general = await routes.get("/api/analyze-url")({
      url: "https://microsoft.com",
      checkDomainIntelligence: true
    });
    assert.equal(general.domainIntelligence.status, "AVAILABLE");
    assert.equal(general.domainIntelligence.dns.status, "AVAILABLE");
    assert.equal(general.verdict, "UNVERIFIED");
  } finally {
    globalThis.fetch = oldFetch;
    if (oldPhishTank === undefined) delete process.env.PHISHTANK_API_KEY;
    else process.env.PHISHTANK_API_KEY = oldPhishTank;
    if (oldUrlhaus === undefined) delete process.env.URLHAUS_AUTH_KEY;
    else process.env.URLHAUS_AUTH_KEY = oldUrlhaus;
    clearDomainIntelligenceCache();
    clearUrlhausCache();
  }
});
