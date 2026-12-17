import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../public/assets/url-analysis.html", import.meta.url), "utf8");
const polish = readFileSync(new URL("../public/assets/css/url-analysis-visual-polish.css", import.meta.url), "utf8");
const dashboard = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const dashboardPolish = readFileSync(new URL("../public/assets/css/dashboard-visual-clarity.css", import.meta.url), "utf8");

test("URL Analysis loads the visual polish after its desktop layout rules", () => {
  const layoutEnd = page.indexOf('id="payguard-desktop-url-layout"');
  const polishLink = page.indexOf('href="/assets/css/url-analysis-visual-polish.css');
  assert.ok(layoutEnd >= 0);
  assert.ok(polishLink > layoutEnd);
});

test("URL Analysis empty state includes concise guidance and an accessible icon", () => {
  assert.match(page, /class="empty-icon"/);
  assert.match(page, /class="empty-copy"/);
  assert.match(page, /role="status" aria-live="polite"/);
  assert.match(polish, /min-height:\s*104px/);
});

test("URL Analysis disclosure cards and status legend have explicit visual structure", () => {
  assert.match(page, /class="disclosure-heading"/);
  assert.match(page, /class="disclosure-chevron"/);
  assert.match(page, /class="details-intro"/);
  assert.match(polish, /#p-url details\.card > summary/);
  assert.match(polish, /#p-url \.leg > div/);
});

test("privacy and limitations remain two-column information blocks on desktop", () => {
  assert.match(page, /class="privacy-block"/);
  assert.match(page, /class="privacy-list/);
  assert.match(polish, /#p-url \.privacy-block/);
  assert.match(polish, /grid-template-columns: minmax\(0, 1fr\)/);
});

test("dashboard light mode strengthens network pills and helper copy without changing dark mode", () => {
  const legacyCssLink = dashboard.indexOf('href="/assets/css/afterbook-dashboard.css"');
  const clarityCssLink = dashboard.indexOf('href="/assets/css/dashboard-visual-clarity.css');
  assert.ok(legacyCssLink >= 0);
  assert.ok(clarityCssLink > legacyCssLink);
  assert.match(dashboardPolish, /--pg-muted:\s*#3f4d62/);
  assert.match(dashboardPolish, /\.tele-stat-pill > span/);
  assert.match(dashboardPolish, /:root:not\(\[data-theme="dark"\]\)/);
});
