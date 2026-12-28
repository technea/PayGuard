import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const landing = readFileSync(new URL("../public/landing.html", import.meta.url), "utf8");
const agentSection = readFileSync(new URL("../dashboard/client/src/pages/AgentSection.tsx", import.meta.url), "utf8");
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


test("the eight coverage cards use one responsive full-width grid with even spacing", () => {
  const gridStart = landing.indexOf('<div class="pg-coverage-grid">');
  assert.notEqual(gridStart, -1, "coverage cards must share one grid container");
  const sectionEnd = landing.indexOf("</section>", gridStart);
  assert.ok(sectionEnd > gridStart, "coverage grid must remain inside its section");
  const gridMarkup = landing.slice(gridStart, sectionEnd);
  assert.equal([...gridMarkup.matchAll(/<article class="pg-cap">/g)].length, 8);
  assert.equal([...landing.matchAll(/<div class="pg-coverage-grid">/g)].length, 1);
  assert.match(landing, /\.pg-coverage-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\);[\s\S]*?gap:\s*1px;[\s\S]*?border-radius:\s*16px;/);
  assert.match(landing, /\.pg-cap\s*\{[\s\S]*?padding:\s*1\.25rem;[\s\S]*?border:\s*0;[\s\S]*?border-radius:\s*0;/);
  assert.match(landing, /\.pg-cap-action\s*\{/);
  assert.match(landing, /\.pg-cap:hover\s*\{/);
  assert.equal([...gridMarkup.matchAll(/class="pg-cap-action"/g)].length, 8);
  assert.doesNotMatch(gridMarkup, /class="card-btn"/);
  assert.match(landing, /@media\s*\(max-width:\s*1100px\)[\s\S]*?\.pg-coverage-grid\s*\{\s*grid-template-columns:\s*1fr\s+1fr;\s*\}/);
  assert.match(landing, /@media\s*\(max-width:\s*760px\)[\s\S]*?\.pg-coverage-grid\s*\{\s*grid-template-columns:\s*1fr;\s*\}/);
});

test("the dashboard Agent view does not duplicate the landing coverage-card grid", () => {
  assert.match(agentSection, /className="agent-card-grid"/);
  assert.doesNotMatch(agentSection, /pg-coverage-grid|className="pg-cap"/);
});
