import test from "node:test";
import assert from "node:assert/strict";
import {
  clearDomainIntelligenceCache,
  getRegistrableDomain,
  inspectDomainIntelligence,
  inspectTlsCertificate
} from "../src/domain-intelligence.mjs";

const response = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json" }
});

test("extracts registrable domains using PSL exact, wildcard, exception and private rules", () => {
  assert.equal(getRegistrableDomain("investor.example.co.uk"), "example.co.uk");
  assert.equal(getRegistrableDomain("login.example.com"), "example.com");
  assert.equal(getRegistrableDomain("a.b.kawasaki.jp"), "a.b.kawasaki.jp");
  assert.equal(getRegistrableDomain("www.city.kawasaki.jp"), "city.kawasaki.jp");
  assert.equal(getRegistrableDomain("furqan.github.io"), "furqan.github.io");
  assert.equal(getRegistrableDomain("shop.example.公司.cn"), new URL("https://example.公司.cn").hostname);
  assert.equal(getRegistrableDomain("github.io"), null);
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
        entities: [{ roles: ["registrar"], vcardArray: ["vcard", [["fn", {}, "text", "Example Registrar"]]] }],
        status: ["active"]
      });
    }
    if (String(url).startsWith("https://crt.sh/")) {
      assert.match(new URL(String(url)).searchParams.get("q"), /^%\.example\.com$/);
      return response([
        { id: 101, not_before: "2015-01-01T00:00:00Z", not_after: "2016-01-01T00:00:00Z", issuer_name: "Example Root CA", common_name: "example.com", name_value: "example.com\nwww.example.com" },
        { id: 102, not_before: "2025-01-01T00:00:00Z", not_after: "2026-01-01T00:00:00Z", issuer_name: "Example Issuing CA", common_name: "*.example.com", name_value: "*.example.com" }
      ]);
    }
    throw new Error("Unexpected outbound destination: " + url);
  };

  const dnsResolver = {
    resolve4: async () => ["93.184.216.34"],
    resolve6: async () => { const error = new Error("no AAAA"); error.code = "ENODATA"; throw error; },
    resolveMx: async () => [{ exchange: "mx.example.com", priority: 10 }],
    resolveNs: async () => ["ns1.example.com"],
    resolveCaa: async () => [{ critical: 0, issue: "letsencrypt.org" }],
    resolveTxt: async name => {
      if (name === "example.com") return [["v=spf1 -all"]];
      if (name === "_dmarc.example.com") return [["v=DMARC1; p=reject; rua=mailto:dmarc@example.com"]];
      if (name === "_mta-sts.example.com") return [["v=STSv1; id=2026121801"]];
      if (name === "_smtp._tls.example.com") return [["v=TLSRPTv1; rua=mailto:tlsrpt@example.com"]];
      if (name === "34.216.184.93.origin.asn.cymru.com") return [["15169 | 93.184.216.0/24 | US | arin | 2000-03-30"]];
      if (name === "AS15169.asn.cymru.com") return [["15169 | US | arin | 2000-03-30 | GOOGLE, US"]];
      const error = new Error("no TXT mapping"); error.code = "ENODATA"; throw error;
    }
  };
  const result = await inspectDomainIntelligence("login.example.com", {
    fetchImpl,
    dnsResolver,
    tlsInspector: async host => ({
      provider: "Node TLS", status: "VALID", hostname: host, issuer: "Example Issuing CA",
      hostname_match: true, chain_trusted: true, tls_protocol: "TLSv1.3",
      valid_to: "2027-01-01T00:00:00.000Z", fingerprint_sha256: "AA:BB"
    })
  });
  assert.equal(result.status, "AVAILABLE");
  assert.equal(result.domain, "example.com");
  assert.equal(result.registrable_domain_source, "Bundled Public Suffix List (ICANN and PRIVATE sections)");
  assert.match(result.interpretation, /bundled Public Suffix List \(ICANN and PRIVATE sections\)/);
  assert.equal(result.rdap.status, "AVAILABLE");
  assert.equal(result.rdap.registration_date, "2010-01-02T00:00:00.000Z");
  assert.ok(result.rdap.age_days >= 1);
  assert.equal(result.rdap.age_classification, "LONG_ESTABLISHED");
  assert.equal(result.rdap.registrar, "Example Registrar");
  assert.equal(result.rdap.nameserver_count, 2);
  assert.equal(result.certificate_transparency.status, "AVAILABLE");
  assert.equal(result.certificate_transparency.certificate_count, 2);
  assert.equal(result.certificate_transparency.unique_name_count, 2);
  assert.equal(result.certificate_transparency.wildcard_names_present, true);
  assert.equal(result.certificate_transparency.recent_certificates[0].issuer, "Example Issuing CA");
  assert.equal(result.dns.status, "AVAILABLE");
  assert.deepEqual(result.dns.record_counts, { A: 1, AAAA: 0, MX: 1, NS: 1, CAA: 1, TXT: 1, DMARC: 1, MTA_STS: 1, TLS_RPT: 1 });
  assert.deepEqual(result.dns.record_values.A, ["93.184.216.34"]);
  assert.equal(result.dns.provider, "System-configured DNS resolver (Node DNS)");
  assert.equal(result.dns.dnssec_status, "NOT_CHECKED");
  assert.equal(result.dns.dnssec_authenticated_data, null);
  assert.equal(result.dns.email_security.spf.status, "AVAILABLE");
  assert.equal(result.dns.email_security.spf.record, "v=spf1 -all");
  assert.equal(result.dns.email_security.dmarc.policy, "reject");
  assert.equal(result.dns.email_security.mta_sts.status, "AVAILABLE");
  assert.equal(result.dns.email_security.tls_reporting.status, "AVAILABLE");
  assert.equal(result.hosting.asn_lookup.provider, "Team Cymru IP-to-ASN DNS");
  assert.equal(result.hosting.asn_lookup.status, "AVAILABLE");
  assert.equal(result.hosting.asn_lookup.records[0].asn, 15169);
  assert.equal(result.hosting.asn_lookup.records[0].network_name, "GOOGLE, US");
  assert.equal(result.tls_certificate.status, "VALID");
  assert.equal(result.tls_certificate.hostname_match, true);
  assert.equal(result.tls_certificate.issuer, "Example Issuing CA");
  assert.equal(result.tls_certificate.tls_protocol, "TLSv1.3");
  assert.equal(result.independent_audits.status, "NOT_CHECKED");
  assert.equal(result.dns.dnssec_authenticated_data, null);
  assert.equal(calls.every(call => call.options.redirect === "manual"), true);
  assert.equal(calls.some(call => new URL(call.url).hostname === "example.com"), false);
});

test("Certificate Transparency falls back to SSLMate when crt.sh is unavailable", async () => {
  clearDomainIntelligenceCache();
  const calls = [];
  const fetchImpl = async url => {
    const value = String(url); calls.push(value);
    if (value.startsWith("https://crt.sh/")) return new Response("temporarily unavailable", { status: 503 });
    if (value.startsWith("https://api.certspotter.com/v1/issuances")) return Response.json([{
      id: "cert-123", not_before: "2025-01-01T00:00:00Z", not_after: "2026-01-01T00:00:00Z",
      issuer: { friendly_name: "Example CA" }, dns_names: ["example.com", "www.example.com"]
    }]);
    if (value === "https://data.iana.org/rdap/dns.json") return response({ services: [] });
    throw new Error("Unexpected URL: " + value);
  };
  const result = await inspectDomainIntelligence("example.com", {
    fetchImpl,
    dnsResolver: {
      resolve4: async () => ["93.184.216.34"],
      resolve6: async () => { const e = new Error("no AAAA"); e.code = "ENODATA"; throw e; },
      resolveMx: async () => { const e = new Error("no MX"); e.code = "ENODATA"; throw e; },
      resolveNs: async () => ["ns1.example.com"],
      resolveCaa: async () => { const e = new Error("no CAA"); e.code = "ENODATA"; throw e; },
      resolveTxt: async () => { const e = new Error("no TXT"); e.code = "ENODATA"; throw e; }
    },
    tlsInspector: async host => ({ provider: "Node TLS", status: "VALID", hostname: host })
  });
  assert.equal(result.certificate_transparency.status, "AVAILABLE");
  assert.equal(result.certificate_transparency.provider, "SSLMate Cert Spotter");
  assert.equal(result.certificate_transparency.fallback_used, true);
  assert.equal(result.certificate_transparency.certificate_count, 1);
  assert.equal(result.certificate_transparency.unique_name_count, 2);
  assert.ok(calls.some(url => url.startsWith("https://api.certspotter.com/v1/issuances")));
});

test("provider failures are reported as partial or unavailable, never as clean", async () => {
  clearDomainIntelligenceCache();
  const fetchImpl = async url => {
    if (String(url) === "https://data.iana.org/rdap/dns.json") {
      return response({ services: [[["com"], ["https://rdap.verisign.com/com/v1/"]]] });
    }
    if (String(url).startsWith("https://rdap.verisign.com/")) return response({}, 404);
    if (String(url).startsWith("https://crt.sh/")) return response({ error: "temporarily unavailable" }, 503);
    throw new Error("Unexpected HTTP destination: " + url);
  };
  const dnsResolver = {
    resolve4: async () => { const error = new Error("not found"); error.code = "ENOTFOUND"; throw error; },
    resolve6: async () => { const error = new Error("not found"); error.code = "ENOTFOUND"; throw error; },
    resolveMx: async () => { const error = new Error("not found"); error.code = "ENOTFOUND"; throw error; },
    resolveNs: async () => { const error = new Error("not found"); error.code = "ENOTFOUND"; throw error; },
    resolveCaa: async () => { const error = new Error("not found"); error.code = "ENOTFOUND"; throw error; },
    resolveTxt: async () => { const error = new Error("not found"); error.code = "ENODATA"; throw error; }
  };
  const result = await inspectDomainIntelligence("not-registered.example.com", {
    fetchImpl,
    dnsResolver,
    tlsInspector: async host => ({ provider: "Node TLS", status: "HANDSHAKE_FAILED", hostname: host })
  });
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.rdap.status, "NOT_FOUND");
  assert.equal(result.certificate_transparency.status, "UNAVAILABLE");
  assert.equal(result.dns.status, "NOT_FOUND");
  assert.equal(result.dns.dnssec_status, "NOT_CHECKED");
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


test("native DNS enrichment does not call a third-party DNS-over-HTTPS endpoint", async () => {
  clearDomainIntelligenceCache();
  const httpCalls = [];
  const fetchImpl = async url => {
    httpCalls.push(String(url));
    if (String(url) === "https://data.iana.org/rdap/dns.json") return response({ services: [] });
    if (String(url).startsWith("https://crt.sh/")) return response([]);
    throw new Error("Unexpected HTTP DNS provider call: " + url);
  };
  const dnsResolver = {
    resolve4: async () => ["93.184.216.34"],
    resolve6: async () => { const error = new Error("no AAAA"); error.code = "ENODATA"; throw error; },
    resolveMx: async () => { const error = new Error("no MX"); error.code = "ENODATA"; throw error; },
    resolveNs: async () => ["ns1.example.com"],
    resolveCaa: async () => { const error = new Error("no CAA"); error.code = "ENODATA"; throw error; },
    resolveTxt: async () => { const error = new Error("no mapping"); error.code = "ENODATA"; throw error; }
  };
  const result = await inspectDomainIntelligence("native-dns.example.com", {
    fetchImpl,
    dnsResolver,
    tlsInspector: async host => ({ provider: "Node TLS", status: "VALID", hostname: host })
  });
  assert.equal(result.dns.status, "AVAILABLE");
  assert.equal(result.dns.provider, "System-configured DNS resolver (Node DNS)");
  assert.equal(httpCalls.some(url => url.includes("cloudflare-dns.com")), false);
});

test("TLS inspector refuses private or loopback DNS resolutions before opening a socket", async () => {
  let connected = false;
  const result = await inspectTlsCertificate("example.com", {
    lookupImpl: async () => [{ address: "127.0.0.1", family: 4 }],
    connectImpl: () => { connected = true; throw new Error("must not connect"); }
  });
  assert.equal(result.status, "NO_PUBLIC_ADDRESS");
  assert.equal(connected, false);
});

test("TLS inspector reports certificate identity, chain and expiry from a live-style handshake", async () => {
  const { EventEmitter } = await import("node:events");
  const cert = {
    subject: { CN: "example.com" },
    issuer: { CN: "Example CA" },
    subjectaltname: "DNS:example.com, DNS:www.example.com",
    valid_from: "Jan 01 00:00:00 2025 GMT",
    valid_to: "Jan 01 00:00:00 2035 GMT",
    fingerprint256: "AA:BB:CC",
    issuerCertificate: null
  };
  cert.issuerCertificate = cert;
  const resultPromise = inspectTlsCertificate("example.com", {
    lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
    connectImpl: options => {
      assert.equal(options.host, "93.184.216.34");
      assert.equal(options.servername, "example.com");
      const socket = new EventEmitter();
      socket.authorized = true;
      socket.authorizationError = null;
      socket.getPeerCertificate = () => cert;
      socket.getProtocol = () => "TLSv1.3";
      socket.getCipher = () => ({ name: "TLS_AES_128_GCM_SHA256" });
      socket.destroy = () => {};
      queueMicrotask(() => socket.emit("secureConnect"));
      return socket;
    }
  });
  const result = await resultPromise;
  assert.equal(result.status, "VALID");
  assert.equal(result.hostname_match, true);
  assert.equal(result.chain_trusted, true);
  assert.equal(result.issuer, "Example CA");
  assert.equal(result.tls_protocol, "TLSv1.3");
  assert.equal(result.fingerprint_sha256, "AA:BB:CC");
});
