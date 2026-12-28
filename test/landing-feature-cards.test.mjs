import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const landing = readFileSync(new URL("../public/landing.html", import.meta.url), "utf8");
const cards = [...landing.matchAll(/<article class="product-card">([\s\S]*?)<\/article>/g)].map((match) => match[1]);

test("landing page preserves the four PayGuard tools and their original actions", () => {
  assert.equal(cards.length, 4);
  const expected = [
    ["StockShield", "/stockshield", "Open StockShield", "01 / 04"],
    ["Buy and sell with your wallet", "/stock-pnl", "Open Stock P&amp;L", "02 / 04"],
    ["URL Analysis", "/dashboard", "Check a URL", "03 / 04"],
    ["MCP for AI agents", "/agentic", "Connect your agent", "04 / 04"]
  ];

  for (const [index, [heading, href, action, number]] of expected.entries()) {
    assert.ok(cards[index].includes(heading), `card ${index + 1} is missing its heading`);
    assert.ok(cards[index].includes(`href="${href}"`), `card ${index + 1} has the wrong destination`);
    assert.ok(cards[index].includes(action), `card ${index + 1} is missing its original action label`);
    assert.ok(cards[index].includes(number), `card ${index + 1} is missing its position number`);
  }
});

test("four feature cards use a flat, non-gradient visual treatment", () => {
  assert.match(landing, /grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);
  const cardRule = landing.match(/\.product-card\s*\{([^}]+)\}/)?.[1] || "";
  const actionRule = landing.match(/\.card-btn\s*\{([^}]+)\}/)?.[1] || "";
  assert.match(cardRule, /background:\s*#0b1117/);
  assert.doesNotMatch(cardRule, /gradient/i);
  assert.doesNotMatch(actionRule, /gradient/i);
  assert.match(landing, /@media\s*\(max-width:\s*1024px\)[\s\S]*?\.product-grid\s*\{\s*grid-template-columns:\s*repeat\(2,/);
  assert.match(landing, /@media\s*\(max-width:\s*760px\)[\s\S]*?\.product-grid\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
});
