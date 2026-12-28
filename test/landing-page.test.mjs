import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const landing = readFileSync(new URL("../public/landing.html", import.meta.url), "utf8");

test("landing page uses the institutional light security theme", () => {
  assert.match(landing, /<html lang="en" data-theme="light">/);
  assert.match(landing, /--canvas:\s*#ffffff/i);
  assert.match(landing, /--surface:\s*#f7f9fc/i);
  assert.match(landing, /--navy:\s*#0f1b3d/i);
  assert.match(landing, /--accent:\s*#3b6fa0/i);
  assert.match(landing, /site-navigation\.css/);
  assert.match(landing, /site-navigation\.js/);
});

test("landing page presents four aligned product capabilities and three steps", () => {
  assert.equal((landing.match(/<article class="feature-card">/g) || []).length, 4);
  assert.equal((landing.match(/<article class="step-card">/g) || []).length, 3);
  for (const href of ["/stockshield", "/dashboard", "/stock-pnl", "/agentic"]) {
    assert.ok(landing.includes(`href="${href}"`), `missing platform destination: ${href}`);
  }
  assert.match(landing, /Illustrative preview only, not a live scan/i);
});

test("landing page avoids unsupported post-quantum claims and legacy glow visuals", () => {
  assert.doesNotMatch(landing, /ML-DSA-65|SLH-DSA|post.?quantum/i);
  assert.doesNotMatch(landing, /matrix-canvas|sphere-canvas|timeline-spine|radial-glow/i);
});
