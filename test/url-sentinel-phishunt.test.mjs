import test from "node:test";
import assert from "node:assert/strict";
import { routes } from "../server.mjs";

test("URL Sentinel surfaces Phishunt feed matches as advisory evidence", async () => {
  const oldUrl = process.env.PAYGUARD_ML_API_URL;
  const oldToken = process.env.PAYGUARD_ML_API_TOKEN;
  const oldFetch = globalThis.fetch;

  process.env.PAYGUARD_ML_API_URL = "https://ml.example.test/predict";
  process.env.PAYGUARD_ML_API_TOKEN = "test-only-bearer-token";

  globalThis.fetch = async (request, options = {}) => {
    assert.equal(new URL(request).origin, "https://ml.example.test");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.authorization, "Bearer test-only-bearer-token");

    return new Response(JSON.stringify({
      target_label: 1,
      decision_score: 0.5469830558510422,
      score_type: "uncalibrated_linear_svc_margin",
      model_status: "Experimental baseline - not production approved",
      threat_intel: {
        provider: "Phishunt",
        status: "MATCH",
        feed_state: "FRESH",
        matched: true,
        match_scope: "DOMAIN",
        domain: "undian-whatsapp58.blogspot.com",
        verdict: "low",
        risk_level: "LOW",
        score: 29,
        source_flags: ["malicious_openphish"],
        top_signals: [
          { signal: "brand_in_title", label: "Brand in title", points: 4.5 }
        ]
      }
    }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };

  try {
    const result = await routes.get("/api/analyze-url")({
      url: "https://undian-whatsapp58.blogspot.com"
    });

    assert.equal(result.ml.status, "AVAILABLE");
    assert.equal(result.ml.prediction, 1);
    assert.equal(result.ml.threatIntel.status, "MATCH");
    assert.equal(result.threatIntel.provider, "Phishunt");
    assert.equal(result.threatIntel.riskLevel, "LOW");
    assert.equal(result.verdict, "CAUTION");
    assert.equal(result.riskLevel, "LOW");

    const finding = result.checks.find(check => check.id === "phishunt_feed_match");
    assert.ok(finding);
    assert.equal(finding.severity, "low");
    assert.equal(finding.status, "match");
    assert.match(finding.detail, /malicious_openphish/);
    assert.match(finding.detail, /not independent confirmation/);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldUrl === undefined) delete process.env.PAYGUARD_ML_API_URL;
    else process.env.PAYGUARD_ML_API_URL = oldUrl;
    if (oldToken === undefined) delete process.env.PAYGUARD_ML_API_TOKEN;
    else process.env.PAYGUARD_ML_API_TOKEN = oldToken;
  }
});
