import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const shell = readFileSync(new URL("../public/assets/js/dashboard-shell.js", import.meta.url), "utf8");
const url = readFileSync(new URL("../public/assets/url-analysis.html", import.meta.url), "utf8");
const stock = readFileSync(new URL("../public/stock-url-analysis.html", import.meta.url), "utf8");
const landing = readFileSync(new URL("../public/landing.html", import.meta.url), "utf8");

test("the root dashboard owns the single persisted global theme with light as default", () => {
  assert.match(root, /localStorage\.getItem\("payguard-theme"\)/);
  assert.match(root, /pgTheme="light"/);
  assert.doesNotMatch(root, /payguard-landing-dark-only|dataset\.theme="dark"/);
  assert.match(shell, /localStorage\.getItem\("payguard-theme"\)/);
  assert.match(shell, /return "light"/);
  assert.match(shell, /localStorage\.setItem\("payguard-theme", theme\)/);
  assert.doesNotMatch(shell, /payguard-dashboard-theme/);
  assert.match(shell, /root\.classList\.toggle\("dark", theme === "dark"\)/);
  assert.match(shell, /button\.addEventListener\("click", \(\) => applyTheme\(root\.dataset\.theme === "dark" \? "light" : "dark"\)\)/);
});

test("URL Analysis mirrors the root theme and Stock URL Analysis remains a separate workspace", () => {
  assert.match(shell, /className = "pg-theme-toggle"/);
  assert.match(url, /event\.data\.type === "payguard-theme"/);
  assert.doesNotMatch(url, /tab-stock|p-stock|stockUrlAnalysisFrame|syncStockTheme/);
  assert.match(stock, /event\.source===window\.parent/);
  assert.match(stock, /id="stock-url-theme-toggle"/);
  assert.match(stock, /pg-theme-icon-sun/);
  assert.match(stock, /function applyPageTheme\(theme,persist\)/);
  assert.match(stock, /localStorage\.setItem\("payguard-dashboard-theme",selected\)/);
  assert.match(stock, /localStorage\.setItem\("payguard-theme",selected\)/);
  assert.match(stock, /classList\.toggle\("dark",selected==="dark"\)/);
  assert.match(stock, /\.embedded \.stock-url-theme-toggle\{display:none!important\}/);
  assert.match(shell, /href="\/stock-url-analysis"/);
});

test("mobile root and URL Analysis wrappers use full width and a single 8px gutter", () => {
  assert.match(root, /@media \(max-width:639px\)/);
  assert.match(root, /\.workspace-shell\s*\{[^}]*padding-inline:8px/s);
  assert.match(root, /\.url-security-module\s*\{[^}]*border:0 !important/s);
  assert.match(url, /\.wrap\s*\{[^}]*padding-inline:8px/s);
  assert.match(url, /#p-url/);
  assert.doesNotMatch(url, /#p-stock|stockUrlAnalysisFrame/);
});

test("Stock URL status cards and inputs remain full-width and unclipped on phones", () => {
  assert.match(stock, /@media \(max-width:639px\)/);
  assert.match(stock, /\.embedded \.layout\s*\{[^}]*padding:0 4px 16px/s);
  assert.match(stock, /\.embedded \.input-wrap, \.embedded \.run-btn\s*\{[^}]*width:100%/s);
  assert.match(stock, /\.embedded \.metrics\s*\{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/s);
  assert.match(stock, /\.embedded \.metrics, \.embedded \.detail-grid/);
});


test("the public landing route uses a scoped institutional light theme", () => {
  assert.match(landing, /<html lang="en" data-theme="light">/);
  assert.match(landing, /payguard-design-system\\.css\\?v=[a-z0-9-]+/);
  assert.match(landing, /payguard-landing/);
  assert.match(landing, /--canvas:\\s*#ffffff/i);
  assert.match(landing, /--surface:\\s*#f7f9fc/i);
  assert.match(landing, /--navy:\\s*#0f1b3d/i);
  assert.doesNotMatch(landing, /payguard-landing-black-theme|--pg-design-canvas:\\s*#000000/);
});


test("Stock URL Analysis standalone header uses the exact Calculator sun icon", () => {
  assert.match(stock, /<div class="stock-url-heading-row">[\s\S]*?id="stock-url-theme-toggle"[\s\S]*?pg-theme-icon-sun[\s\S]*?<\/button>/);
  assert.match(stock, /M4\.93 19\.07l1\.42-1\.42m11\.3-11\.3 1\.42-1\.42/);
  assert.match(stock, /aria-label="Switch to dark mode"/);
  assert.match(stock, /themeToggle\.setAttribute\("aria-label"/);
});
