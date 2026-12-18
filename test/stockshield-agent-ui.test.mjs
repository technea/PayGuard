import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../public/assets/stockshield-agent.html", import.meta.url), "utf8");
const section = readFileSync(new URL("../dashboard/client/src/pages/AgentSection.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../dashboard/client/src/index.css", import.meta.url), "utf8");

test("dedicated StockShield Agent uses responsive Base-inspired light and dark presentation", () => {
  for (const token of [
    "Investigate a token.", "Understand the evidence.", "workspace-grid", "telemetry",
    "agent-theme-toggle", "data-theme=\\"dark\\"", "--blue:#0000ff", "--blue:#60a5fa",
    "max-width:1050px", "max-width:760px", "max-width:480px", "prefers-reduced-motion:reduce"
  ]) assert.ok(page.includes(token), "Missing Agent UI token " + token);
  assert.match(page, /background:var\(--blue\)/);
  assert.match(page, /color:#fff/);
});

test("StockShield Agent preserves all existing live search, inspection and chat workflows", () => {
  for (const id of [
    'id="address"', 'id="inspect"', 'id="status"', 'id="search-results"',
    'id="progress"', 'id="report"', 'id="verdict"', 'id="findings"', 'id="sources"',
    'id="chatlog"', 'id="chatform"', 'id="question"', 'id="send"', 'id="chatmeta"'
  ]) assert.ok(page.includes(id), "Missing live workflow control " + id);
  for (const route of [
    "/api/stockshield/suggest", "/api/stockshield/search",
    "/api/stockshield/inspect", "/api/stockshield/contract-security",
    "/api/stockshield/chat"
  ]) assert.ok(page.includes(route), "Missing existing API route " + route);
  assert.match(page, /\$\("inspect"\)\.addEventListener\("click",\s*\(\)\s*=>\s*inspect\(\)\)/);
  assert.match(page, /\$\("inspect-form"\)\.addEventListener\("submit"/);
  assert.match(page, /\$\("chatform"\)\.addEventListener\("submit"/);
  assert.match(page, /data-prompt/);
  assert.match(page, /renderInspection\(data\)/);
});

test("Agent telemetry uses returned inspection fields and does not preload fabricated demo scores", () => {
  for (const id of ["agent-active-target", "agent-top-verdict", "agent-finding-total", "agent-source-total"]) {
    assert.ok(page.includes(id));
  }
  assert.match(page, /data\.status\|\|"UNVERIFIED"/);
  assert.match(page, /Object\.keys\(data\.evidence\|\|\{\}\)\.length/);
  assert.doesNotMatch(page, /TOKEN_DB|96 \/ 100|38ms|100\.2% Chainlink PoR|0x4e2b8f3c/);
});

test("dashboard Agent catalog retains search, category filters and expandable profile details", () => {
  for (const token of [
    "useMemo", "useState", "setQuery", "setCategory", "setExpandedId",
    "categories.map", "visibleAgents.map", "agent.checks.map",
    "agent.output", "agent.limits", "aria-expanded={isExpanded}",
    "onClick={() => setCategory(item.value)}",
    "onClick={() => setExpandedId(isExpanded ? null : agent.id)}"
  ]) assert.ok(section.includes(token), "Missing existing Agent behavior " + token);
  assert.match(section, /Catalog preview/);
  assert.match(section, /agent-directory-hero/);
  assert.match(section, /agent-directory-telemetry/);
  assert.match(section, /agent-card-grid/);
});

test("dashboard Agent catalog has responsive blue-accent card styles", () => {
  for (const token of [
    ".agent-directory-hero", ".agent-directory-telemetry", ".agent-directory-notice",
    ".agent-directory-filters", ".agent-profile-card", ".agent-profile-details",
    ".agent-blue", "--agent-blue: #0000ff", "--agent-blue: #60a5fa",
    "@media (max-width: 900px)", "@media (max-width: 640px)"
  ]) assert.ok(css.includes(token), "Missing Agent UI style " + token);
  assert.match(css, /\.agent-filter\.active\s*\{[^}]*background:\s*var\(--agent-blue\)/s);
  assert.match(css, /\.agent-details-toggle\s*\{[^}]*color:\s*var\(--agent-blue\)/s);
});
