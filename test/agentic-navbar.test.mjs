import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../public/agentic.html", import.meta.url), "utf8");

test("Agentic page uses the landing-page navigation structure", () => {
  assert.match(html, /<nav class="site-nav" aria-label="Main navigation">/);
  assert.match(html, /class="brand-link"/);
  assert.match(html, /class="nav-links" id="agenticNavLinks"/);
  assert.match(html, /href="\/agentic" aria-current="page">Agent<\/a>/);
  assert.match(html, /class="nav-status".*Base Mainnet/s);
  assert.match(html, /class="nav-cta".*Launch App/s);
});

test("Agentic navigation toggle is accessible and works on mobile", () => {
  assert.match(html, /class="mobile-menu-toggle" type="button" aria-label="Open navigation menu" aria-expanded="false" aria-controls="agenticNavLinks"/);
  assert.match(html, /@media\(max-width:960px\)[\s\S]*?\.mobile-menu-toggle\{display:inline-flex/);
  assert.match(html, /\.site-nav\.menu-open \.nav-links\{display:flex/);
  assert.match(html, /toggle\.setAttribute\("aria-expanded", String\(open\)\)/);
  assert.match(html, /event\.key === "Escape"/);
  assert.match(html, /window\.innerWidth > 960/);
});

test("Agentic page is dark by default and has no local theme toggle", () => {
  assert.match(html, /<html lang="en" data-theme="dark">/);
  assert.match(html, /html\[data-theme="dark"\]/);
  assert.doesNotMatch(html, /id="theme-toggle"|class="theme-toggle/);
  assert.doesNotMatch(html, /payguard-dashboard-theme|payguard-theme/);
});

test("Agentic endpoint copy control remains present", () => {
  assert.match(html, /id="copy-url"/);
  assert.match(html, /https:\/\/pay-guard-orcin\.vercel\.app\/mcp/);
});
