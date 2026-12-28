import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const docs = readFileSync(new URL("../public/docs.html", import.meta.url), "utf8");
const stockshieldWorkstation = readFileSync(new URL("../public/stockshield-workstation.html", import.meta.url), "utf8");

test("Whitepaper theme switch uses the same icon-only sun/moon control as the dashboard", () => {
  const button = docs.match(/<button type="button" id="whitepaper-theme-toggle"[^>]*>([\\s\\S]*?)<\\/button>/);
  assert.ok(button, "Whitepaper theme control must remain present.");
  assert.match(button[1], /pg-theme-icon-sun/);
  assert.doesNotMatch(button[1], /(?:Light|Dark) mode/);
  assert.match(docs, /pg-theme-icon-moon/);
  assert.match(docs, /themeToggle\\.innerHTML = icon/);
  assert.match(docs, /themeToggle\\.setAttribute\\('title', label\\)/);
  assert.doesNotMatch(docs, /themeToggle\\.textContent = nextLabel/);
});

test("StockShield workstation theme switch uses the same icon-only sun/moon control", () => {
  const button = stockshieldWorkstation.match(/<button id="themeToggle" class="theme-toggle"[^>]*>([\\s\\S]*?)<\\/button>/);
  assert.ok(button, "StockShield workstation theme control must remain present.");
  assert.match(button[1], /pg-theme-icon-sun/);
  assert.doesNotMatch(button[1], /(?:Light|Dark) mode/);
  assert.match(stockshieldWorkstation, /pg-theme-icon-moon/);
  assert.match(stockshieldWorkstation, /themeToggle\\.innerHTML = next === "dark"/);
  assert.doesNotMatch(stockshieldWorkstation, /label\\.textContent = next === "dark"/);
});
