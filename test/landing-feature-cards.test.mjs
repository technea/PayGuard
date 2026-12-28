import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const landing = readFileSync(new URL("../public/landing.html", import.meta.url), "utf8");
const cards = [...landing.matchAll(/<article class="product-card">([\s\S]*?)<\/article>/g)].map((match) => match[1]);

test("landing page presents the four PayGuard tools with consistent card structure", () => {
  assert.equal(cards.length, 4);
  const expected = [
    ["Stock security", "StockShield", "/stockshield", "Review stock security"],
    ["Wallet trading", "Buy &amp; sell with your wallet", "/stock-pnl", "Open trading workspace"],
    ["URL threat analysis", "URL Analysis", "/dashboard", "Analyze a URL"],
    ["AI agent access", "MCP for AI agents", "/agentic", "Explore MCP tools"]
  ];

  for (const [index, [label, heading, href, action]] of expected.entries()) {
    assert.match(cards[index], new RegExp(label, "i"));
    assert.ok(cards[index].includes(heading), `card ${index + 1} is missing its heading`);
    assert.ok(cards[index].includes(`href="${href}"`), `card ${index + 1} has the wrong destination`);
    assert.ok(cards[index].includes(action), `card ${index + 1} is missing its action label`);
    assert.match(cards[index], /product-card-content/);
    assert.match(cards[index], /product-kicker/);
  }
});

test("landing feature cards use a four-column desktop grid and aligned full-width actions", () => {
  assert.match(landing, /grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(landing, /\.card-btn\s*\{[\s\S]*?width:\s*100%[\s\S]*?margin-top:\s*auto/);
  assert.match(landing, /\.product-card\s*\{[\s\S]*?min-height:\s*344px/);
  assert.match(landing, /@media\s*\(max-width:\s*1024px\)[\s\S]*?\.product-grid\s*\{\s*grid-template-columns:\s*repeat\(2,/);
  assert.match(landing, /@media\s*\(max-width:\s*760px\)[\s\S]*?\.product-grid\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
});
