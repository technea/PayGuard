import test from "node:test";
import assert from "node:assert/strict";
import { routes } from "../server.mjs";

test("route registry exposes no-network passive website snapshot analysis", async () => {
  const handler = routes.get("/api/scan-website-snapshot");
  assert.equal(typeof handler, "function");
  const report = await handler({
    targetUrl: "https://example.com",
    responseHeaders: { "content-security-policy": "default-src 'self'" }
  });
  assert.equal(report.scanner, "payguard-passive-website-snapshot");
  assert.equal(report.networkRequestsMade, 0);
  assert.equal(report.urlOpened, false);
  assert.equal(report.source, "caller_supplied_snapshot");
});

test("route rejects malformed snapshot input and does not expose a live-fetch proxy", async () => {
  const handler = routes.get("/api/scan-website-snapshot");
  await assert.rejects(handler({ targetUrl: "javascript:alert(1)" }), /HTTP\(S\)/);
  assert.equal(routes.has("/api/scan-website"), false);
});
