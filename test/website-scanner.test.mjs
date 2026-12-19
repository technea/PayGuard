import test from "node:test";
import assert from "node:assert/strict";
import { analyzeWebsiteSnapshot } from "../src/website-scanner/index.mjs";

const safeHeaders = {
  "strict-transport-security": "max-age=31536000",
  "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=()"
};

test("passive snapshot analysis never opens the target or returns its query values", () => {
  const report = analyzeWebsiteSnapshot({
    targetUrl: "https://example.com/path?access_token=SECRET",
    responseHeaders: safeHeaders,
    html: "<html><body><h1>Example</h1></body></html>"
  });
  assert.equal(report.scanMode, "passive_snapshot");
  assert.equal(report.networkRequestsMade, 0);
  assert.equal(report.urlOpened, false);
  assert.equal(report.assessment, "NO_OBVIOUS_ISSUES_IN_SUPPLIED_SNAPSHOT");
  assert.ok(!JSON.stringify(report).includes("SECRET"));
  assert.ok(report.limitations.length >= 4);
});

test("detects missing security headers with evidence and remediation", () => {
  const report = analyzeWebsiteSnapshot({ targetUrl: "https://example.com", responseHeaders: {}, html: "" });
  for (const id of ["missing_hsts", "missing_csp", "missing_clickjacking_protection"]) {
    assert.ok(report.findings.some(item => item.id === id));
  }
  assert.ok(report.findings.every(item => item.evidence && item.remediation));
});

test("detects password input on HTTP pages and forms posting from HTTPS to HTTP", () => {
  const report = analyzeWebsiteSnapshot({
    targetUrl: "http://example.com/login",
    html: '<form><input type="password"></form>'
  });
  assert.ok(report.findings.some(item => item.id === "password_input_on_http" && item.severity === "high"));
  const insecure = analyzeWebsiteSnapshot({
    targetUrl: "https://example.com/login",
    html: '<form action="http://collector.example/submit"></form>'
  });
  assert.ok(insecure.findings.some(item => item.id === "https_page_posts_to_http"));
});

test("detects mixed content and records inline scripts as inventory only", () => {
  const report = analyzeWebsiteSnapshot({
    targetUrl: "https://example.com",
    html: '<img src="http://cdn.example/image.png"><script>void 0</script>'
  });
  assert.ok(report.findings.some(item => item.id === "mixed_content_references"));
  assert.ok(report.findings.some(item => item.id === "inline_script_present" && item.severity === "info"));
});

test("reports a supplied cross-origin final URL as a review signal, not verified phishing", () => {
  const report = analyzeWebsiteSnapshot({
    targetUrl: "https://example.com",
    finalUrl: "https://login.example.net/session/abc?secret=TOPSECRET",
    responseHeaders: safeHeaders
  });
  assert.ok(report.findings.some(item => item.id === "cross_origin_redirect"));
  assert.equal(report.assessment, "FINDINGS_OBSERVED");
  assert.ok(!JSON.stringify(report).includes("TOPSECRET"));
});

test("rejects non-HTTP(S) URLs, embedded credentials, oversized HTML and malformed headers", () => {
  assert.throws(() => analyzeWebsiteSnapshot({ targetUrl: "javascript:alert(1)" }), /HTTP\(S\)/);
  assert.throws(() => analyzeWebsiteSnapshot({ targetUrl: "https://user:pass@example.com" }), /credentials/);
  assert.throws(() => analyzeWebsiteSnapshot({
    targetUrl: "https://example.com",
    html: "x".repeat(48 * 1024 + 1)
  }), /analysis limit/);
  assert.throws(() => analyzeWebsiteSnapshot({
    targetUrl: "https://example.com",
    responseHeaders: { "bad header": "value" }
  }), /invalid header name/);
});

test("limits redirect metadata and header counts", () => {
  assert.throws(() => analyzeWebsiteSnapshot({
    targetUrl: "https://example.com",
    redirects: Array(6).fill("https://example.net")
  }), /at most 5/);
  assert.throws(() => analyzeWebsiteSnapshot({
    targetUrl: "https://example.com",
    responseHeaders: Object.fromEntries(Array.from({ length: 101 }, (_, i) => ["x-test-" + i, "ok"]))
  }), /100 entries/);
});
