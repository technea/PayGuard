import test from "node:test";
import assert from "node:assert/strict";
import {
  clearDomainIntelligenceCache,
  getRegistrableDomain,
  inspectDomainIntelligence
} from "../src/domain-intelligence.mjs";

const response = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json" }
});

test("extracts a registrable domain from common multi-label public suffixes", () => {
  assert.equal(getRegistrableDomain("investor.example.co.uk"), "example.co.uk");
  assert.equal(getRegistrableDomain("login.example.com"), "example.com");
  assert.equal(getRegistrableDomain("localhost"), null);
  assert.equal(getRegistrableDomain("127.0.0.1"), null);
  assert.equal(getRegistrableDomain("wallet.internal"), null);
});

test("returns RDAP registration events and Certificate Transparency evidence", async () => {
  clearDomainIntelligenceCache();
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url) === "https://data.iana.org/rdap/dns.json") {
      return response({ services: [[["com"], ["https://rdap.verisign.com/com/v1/"]]] });
    }
    if (String(url).startsWith("https://rdap.verisign.com/com/v1/domain/example.com")) {
      return response({
        objectClassName: "domain",
        events: [
          { eventAction: "registration", eventDate: "2010-01-02T00:00:00Z" },
          { eventAction: "expiration", eventDate: "2030-01-02T00:00:00Z" },
          { eventAction: "last changed", eventDate: "2025-01-02T00:00:00Z" }
        ],
        nameservers: [{ ldhName: "ns1.example.com" }, { ldhName: "ns2.example.com" }],
        status: ["active"]
      });
    }
    if (String(url).startsWith("https://cloudflare-dns.com/dns-query")) {\n      const type = new URL(String(url)).searchParams.get("type");\n      const recordType = { A: 1, AAAA: 28, MX: 15, NS: 2, CAA: 257 }[type];\n      return response({ Status: 0, AD: true, Answer: [{ type: recordType, data: "record.example" }] });\n    }\n    if (String(url).startsWith("https://crt.sh/")) {
      assert.match(new URL(String(url)).searchParams.get("q"), /^%\.example\.com$/);
      return response([
        { id: 101, not_before: "2015-01-01T00:00:00Z", name_value: "example.com\nwww.example.com" },
        { id: 102, not_before: "2025-01-01T00:00:00Z", name_value: "*.example.com" }
      ]);
    }
    throw new Error("Unexpected outbound destination: " + url);
  };

  const result = await inspectDomainIntelligence("login.example.com", { fetchImpl });
  assert.equal(result.status, "AVAILABLE");
  assert.equal(result.domain, "example.com");
  assert.equal(result.rdap.status, "AVAILABLE");
  assert.equal(result.rdap.registration_date, "2010-01-02T00:00:00.000Z");
  assert.ok(result.rdap.age_days >= 1);
  assert.equal(result.rdap.nameserver_count, 2);
  assert.equal(result.certificate_transparency.status, "AVAILABLE");
  assert.equal(result.certificate_transparency.certificate_count, 2);
  assert.equal(result.certificate_transparency.unique_name_count, 2);
  assert.equal(result.certificate_transparency.wildcard_names_present, true);\n  assert.equal(result.dns.status, "AVAILABLE");\n  assert.deepEqual(result.dns.record_counts, { A: 1, AAAA: 1, MX: 1, NS: 1, CAA: 1 });\n  assert.equal(result.dns.dnssec_authenticated_data, true);
  assert.equal(calls.every(call => call.options.redirect === "manual"), true);
  assert.equal(calls.some(call => new URL(call.url).hostname === "example.com"), false);
});

test("provider failures are reported as partial or unavailable, never as clean", async () => {
  clearDomainIntelligenceCache();
  const fetchImpl = async url => {
    if (String(url) === "https://data.iana.org/rdap/dns.json") {
      return response({ services: [[["com"], ["https://rdap.verisign.com/com/v1/"]]] });
    }
    if (String(url).startsWith("https://rdap.verisign.com/")) return response({}, 404);
    if (String(url).startsWith("https://crt.sh/")) return response({ error: "temporarily unavailable" }, 503);\n    if (String(url).startsWith("https://cloudflare-dns.com/dns-query")) return response({ error: "temporarily unavailable" }, 503);
    throw new Error("Unexpected destination");
  };
  const result = await inspectDomainIntelligence("not-registered.example.com", { fetchImpl });
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.rdap.status, "NOT_FOUND");
  assert.equal(result.certificate_transparency.status, "UNAVAILABLE");
  assert.match(result.interpretation, /not proof/i);
});

test("does not perform public domain lookups for private or invalid hosts", async () => {
  let calls = 0;
  const result = await inspectDomainIntelligence("http://127.0.0.1", {
    fetchImpl: async () => { calls += 1; throw new Error("must not fetch"); }
  });
  assert.equal(result.status, "NOT_APPLICABLE");
  assert.equal(calls, 0);
});
