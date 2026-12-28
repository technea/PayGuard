import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const landing = readFileSync(new URL("../public/landing.html", import.meta.url), "utf8");
const cards = [...landing.matchAll(/<article class="product-card">([\s\S]*?)<\/article>/g)];

test("landing drops the old generic product-card markup", () => {
  assert.equal(cards.length, 0);
  assert.doesNotMatch(landing, /What you can do/);
});

test("landing keeps the globe, logo, and purchase steps", () => {
  assert.match(landing, /id="sphere-canvas"/);
  assert.match(landing, /src="\/assets\/payguard-mark\.svg"/);
  assert.match(landing, /Choose a stock/);
  assert.match(landing, /Review the checks/);
  assert.match(landing, /Approve in your wallet/);
  assert.match(landing, /lottie_maps\.lottie/);
  assert.match(landing, /lottie_protects\.lottie/);
});

test("landing typography follows the Base.org rhythm", () => {
  assert.match(landing, /family=Geist/);
  assert.match(landing, /\.hero-title, \.section-title[\s\S]*?font-weight:\s*500/);
  assert.match(landing, /word-spacing:\s*normal/);
});

test("landing adds eight coverage cards and a Claude MCP flow", () => {
  assert.equal([...landing.matchAll(/class="pg-cap"/g)].length, 8);
  assert.match(landing, /id="mcp"/);
  assert.match(landing, /https:\/\/pay-guard-orcin\.vercel\.app\/mcp/);
  assert.match(landing, /gsap@3\.12\.7/);
  assert.match(landing, /Streamable HTTP/);
  assert.match(landing, /Your wallet is outside the session/);
});
