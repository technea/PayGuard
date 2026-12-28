import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../public/agentic.html", import.meta.url), "utf8");
const navigationJs = await readFile(new URL("../public/assets/site-navigation.js", import.meta.url), "utf8");
const navigationCss = await readFile(new URL("../public/assets/site-navigation.css", import.meta.url), "utf8");

test("Agentic page uses the shared PayGuard public-site navigation", () => {
  assert.match(html, /<nav class="pg-site-nav" aria-label="Primary navigation">/);
  assert.match(html, /class="brand-link"[^>]*aria-label="PayGuard home"/);
  assert.match(html, /class="nav-links" id="siteNavLinks"/);
  assert.match(html, /href="\/agentic">Connect an AI agent<\/a>/);
  assert.match(html, /class="nav-status".*Base Mainnet/s);
  assert.match(html, /id="site-nav-launch-app" class="nav-cta".*Launch App/s);
  assert.match(html, /\/assets\/site-navigation\.css\?v=20261228/);
  assert.match(html, /\/assets\/site-navigation\.js\?v=20261228/);
});

test("Shared navigation toggle is accessible and supports responsive menu behavior", () => {
  assert.match(html, /class="mobile-menu-toggle" type="button" aria-label="Open navigation menu" aria-expanded="false" aria-controls="siteNavLinks"/);
  assert.match(navigationCss, /@media\s*\(max-width:\s*1100px\)/);
  assert.match(navigationCss, /\.pg-site-nav\.menu-open \.nav-links\s*\{[^}]*display:flex/s);
  assert.match(navigationJs, /toggle\.setAttribute\("aria-expanded", String\(open\)\)/);
  assert.match(navigationJs, /event\.key === "Escape"/);
  assert.match(navigationJs, /!nav\.contains\(event\.target\)/);
  assert.match(navigationJs, /window\.innerWidth > 1100/);
});

test("Agentic page is dark by default without a local theme toggle or saved-theme override", () => {
  assert.match(html, /<html lang="en" data-theme="dark">/);
  assert.match(html, /html\[data-theme="dark"\]/);
  assert.doesNotMatch(html, /id="theme-toggle"|class="theme-toggle/);
  assert.doesNotMatch(html, /payguard-dashboard-theme|payguard-theme/);
  assert.match(html, /id="copy-url"/);
  assert.match(html, /https:\/\/pay-guard-orcin\.vercel\.app\/mcp/);
});
