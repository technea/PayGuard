import test from "node:test";
import assert from "node:assert/strict";
import { routes } from "../server.mjs";

async function withMl(handler, fn, endpoint = "https://ml.example.test/analyze-v2") {
  const saved = { url: process.env.PAYGUARD_ML_API_URL, token: process.env.PAYGUARD_ML_API_TOKEN, fetch: globalThis.fetch };
  process.env.PAYGUARD_ML_API_URL = endpoint;
  process.env.PAYGUARD_ML_API_TOKEN = "test-only-bearer-token";
  globalThis.fetch = async (request, options = {}) => {
    const target = new URL(request);
    assert.equal(target.origin, "https://ml.example.test");
    return handler(options, target);
  };
  try { return await fn(); } finally {
    globalThis.fetch = saved.fetch;
    for (const [k, v] of [["PAYGUARD_ML_API_URL", saved.url], ["PAYGUARD_ML_API_TOKEN", saved.token]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const v2 = (over = {}) => ({
  model_version: "url_model_v2", verdict: "VERIFIED_OFFICIAL",
  headline: "Verified official domain (registry match)", target_label: 0, malicious_probability: 0.0105,
  decision_score: null, score_type: "uncalibrated_logistic_probability_hostname_model",
  model_status: "url_model_v2 - experimental, advisory only", ...over
});

test("v2 headline is shown as the ML label and never changes the primary verdict", async () => {
  const withV2 = await withMl(() => json(200, v2()), () => routes.get("/api/analyze-url")({ url: "https://base.org" }));
  assert.equal(withV2.ml.status, "AVAILABLE");
  assert.equal(withV2.ml.label, "Verified official domain (registry match)");
  assert.equal(withV2.ml.prediction, 0);
  const baseline = await routes.get("/api/analyze-url")({ url: "https://base.org" });
  assert.equal(withV2.verdict, baseline.verdict);
});

test("legacy configured /predict URL is routed to the v2 /analyze-v2 endpoint", async () => {
  const requestedPaths = [];
  const r = await withMl(
    (_options, target) => {
      requestedPaths.push(target.pathname);
      return json(200, v2());
    },
    () => routes.get("/api/analyze-url")({ url: "https://base.org" }),
    "https://ml.example.test/predict"
  );
  assert.deepEqual(requestedPaths, ["/analyze-v2"]);
  assert.equal(r.ml.status, "AVAILABLE");
  assert.equal(r.ml.label, "Verified official domain (registry match)");
});

test("v2 invalid URL is DEGRADED, not a 0% prediction", async () => {
  const r = await withMl(() => json(200, v2({ verdict: "INVALID_URL", headline: "Not a valid website URL", malicious_probability: null })),
    () => routes.get("/api/analyze-url")({ url: "https://base.org" }));
  assert.equal(r.ml.status, "DEGRADED");
  assert.equal(r.ml.probability, null);
});

test("fallback when v2 is unavailable keeps the primary result and marks ML DEGRADED", async () => {
  const baseline = await routes.get("/api/analyze-url")({ url: "https://base.org" });
  for (const handler of [() => json(503, { detail: "unavailable" }), () => { throw new TypeError("fetch failed"); }]) {
    const r = await withMl(handler, () => routes.get("/api/analyze-url")({ url: "https://base.org" }));
    assert.equal(r.ml.status, "DEGRADED");
    assert.equal(r.verdict, baseline.verdict);
  }
});

test("legacy v1-style response keeps the old PHISHING/BENIGN wording", async () => {
  const r = await withMl(() => json(200, { target_label: 1, malicious_probability: 0.9, headline: "ignored", model_version: "other" }),
    () => routes.get("/api/analyze-url")({ url: "https://base.org" }));
  assert.equal(r.ml.label, "PHISHING");
});
