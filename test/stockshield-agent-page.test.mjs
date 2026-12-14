import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { proxyStockShieldRequest } from "../src/stockshield-proxy.mjs";

const HTML = readFileSync(path.join(process.cwd(), "public", "assets", "stockshield-agent.html"), "utf8");
const SCRIPT = HTML.match(/<script>([\s\S]*)<\/script>/)[1];
const ADDR = "0xb200000000000000000000045beafafBE0Dc7664";
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

class El {
  constructor(tag = "div") {
    this.tag = tag; this.children = []; this.handlers = {}; this.attrs = {}; this.value = ""; this.textContent = "";
    this.className = ""; this.disabled = false; this.id = ""; this.style = {}; this.dataset = {};
    const set = new Set();
    this.classList = {
      add: (...c) => c.forEach(x => set.add(x)), remove: (...c) => c.forEach(x => set.delete(x)),
      contains: c => set.has(c), toggle: (c, on) => (on ?? !set.has(c)) ? set.add(c) : set.delete(c)
    };
    this._classes = set;
  }
  append(...items) { this.children.push(...items); }
  appendChild(item) { this.children.push(item); return item; }
  replaceChildren(...items) { this.children = [...items]; }
  addEventListener(type, fn) { (this.handlers[type] ||= []).push(fn); }
  removeEventListener() {}
  setAttribute(k, v) { this.attrs[k] = v; }
  removeAttribute(k) { delete this.attrs[k]; }
  scrollIntoView() {}
  closest() { return null; }
  querySelectorAll(sel) {
    const cls = sel.replace(".", ""); const out = [];
    const walk = el => { for (const c of el.children) { if (c instanceof El) { if (c.className.split(" ").includes(cls)) out.push(c); walk(c); } } };
    walk(this); return out;
  }
  get allText() { return [this.textContent, ...this.children.map(c => (c instanceof El ? c.allText : String(c)))].join(" "); }
  fire(type, event = {}) { for (const fn of this.handlers[type] || []) fn({ preventDefault() {}, target: this, ...event }); }
}

function loadPage(fetchImpl) {
  const els = new Map();
  const get = id => { if (!els.has(id)) { const e = new El(); e.id = id; els.set(id, e); } return els.get(id); };
  const doc = {
    getElementById: get, createElement: tag => new El(tag), addEventListener() {}, body: new El("body"),
    documentElement: new El("html"), querySelector: () => null, querySelectorAll: () => []
  };
  const sandbox = {
    document: doc, fetch: fetchImpl, location: { search: "", origin: "https://x.test" }, parent: { postMessage() {} },
    window: { addEventListener() {}, ResizeObserver: undefined }, URLSearchParams, AbortController, console,
    setTimeout, clearTimeout, requestAnimationFrame: fn => setTimeout(fn, 0), ResizeObserver: undefined,
    localStorage: { getItem() { return null; }, setItem() {} }, history: { replaceState() {} }
  };
  sandbox.window.document = doc;
  vm.runInNewContext(SCRIPT, sandbox);
  return { get, els };
}

const json = (body, ok = true, status = 200) => Promise.resolve({ ok, status, json: async () => body });
const suggestion = (symbol, name, n) => ({ symbol, name, contract_address: "0x" + n.toString(16).padStart(40, "0"), chain_id: 8453 });

test("autocomplete: one character lists matches, labels them, and does NOT inspect", async () => {
  const calls = [];
  const { get } = loadPage(url => {
    calls.push(String(url));
    return json({ status: "SUGGESTIONS", query: "A", total: 2, count: 2, truncated: false,
      suggestions: [suggestion("AAPLc", "Apple Inc.", 1), suggestion("AMZNc", "Amazon.com, Inc.", 2)] });
  });
  const input = get("address"); input.value = "A"; input.fire("input");
  await wait(300);
  assert.deepEqual(calls, ["/api/stockshield/suggest?q=A"]);
  const box = get("suggest-list");
  const labels = box.querySelectorAll("sg").map(b => b.children[0].textContent);
  assert.deepEqual(labels, ["AAPLc — Apple Inc.", "AMZNc — Amazon.com, Inc."]);
  assert.ok(!calls.some(c => c.includes("/inspect")), "no audit on typing");
});

test("autocomplete: debounce coalesces keystrokes into one request", async () => {
  const calls = [];
  const { get } = loadPage(url => { calls.push(String(url)); return json({ status: "NOT_FOUND", suggestions: [] }); });
  const input = get("address");
  for (const v of ["A", "AA", "AAP"]) { input.value = v; input.fire("input"); await wait(40); }
  await wait(300);
  assert.deepEqual(calls, ["/api/stockshield/suggest?q=AAP"]);
});

test("autocomplete: a stale response never overwrites a newer one", async () => {
  const pending = {};
  const { get } = loadPage(url => new Promise(resolve => { pending[new URL(url, "https://x.test").searchParams.get("q")] = resolve; }));
  const input = get("address");
  input.value = "A"; input.fire("input"); await wait(260);
  input.value = "AB"; input.fire("input"); await wait(260);
  pending.AB({ ok: true, status: 200, json: async () => ({ status: "SUGGESTIONS", total: 1, count: 1, truncated: false, suggestions: [suggestion("ABNBc", "Airbnb, Inc.", 5)] }) });
  await wait(20);
  pending.A({ ok: true, status: 200, json: async () => ({ status: "SUGGESTIONS", total: 1, count: 1, truncated: false, suggestions: [suggestion("AAPLc", "Apple Inc.", 1)] }) });
  await wait(20);
  assert.deepEqual(get("suggest-list").querySelectorAll("sg").map(b => b.children[0].textContent), ["ABNBc — Airbnb, Inc."]);
});

test("autocomplete: selecting fills the exact address and starts inspection once", async () => {
  const calls = [];
  const target = suggestion("AAPLc", "Apple Inc.", 1);
  const { get } = loadPage(url => {
    const u = String(url); calls.push(u);
    if (u.includes("/suggest")) return json({ status: "SUGGESTIONS", total: 1, count: 1, truncated: false, suggestions: [target] });
    if (u.includes("/inspect")) return json({ status: "UNVERIFIED", severity: "UNKNOWN", findings: [], finding_details: [], evidence: { liquidity: { status: "UNVERIFIED", evidence: [] } }, transaction_protection: { read_only: true } });
    return json({ status: "UNVERIFIED", chain_id: 8453, evidence: ["X"] });
  });
  const input = get("address"); input.value = "Appl"; input.fire("input"); await wait(300);
  get("suggest-list").querySelectorAll("sg")[0].fire("click");
  await wait(100);
  assert.equal(input.value, target.contract_address);
  assert.equal(calls.filter(c => c.includes("/inspect")).length, 1);
  assert.ok(calls.some(c => c.includes("/inspect?address=" + target.contract_address)));
  assert.ok(get("suggest-list").classList.contains("hidden"));
});

test("autocomplete: typing an address does not request suggestions; failures show a message", async () => {
  const calls = [];
  const { get } = loadPage(() => { calls.push(1); return Promise.reject(new Error("net down")); });
  const input = get("address");
  input.value = ADDR; input.fire("input"); await wait(300);
  assert.equal(calls.length, 0);
  input.value = "Z"; input.fire("input"); await wait(300);
  assert.match(get("suggest-list").allText, /net down|unavailable/i);
});

test("contract security RISK from the provider becomes a finding and raises the verdict (old backend)", async () => {
  const { get } = loadPage(url => {
    const u = String(url);
    if (u.includes("/contract-security")) return json({ status: "CONTRACT_SECURITY_RISK", chain_id: 8453, token_address: ADDR, risk_level_enum: "HIGH",
      hit_risks: ["Honeypot"], hit_cautions: [], evidence: ["CONTRACT_RISK_SIGNALS_DETECTED"] });
    return json({ status: "UNVERIFIED", severity: "UNKNOWN", findings: [], finding_details: [], evidence: {}, transaction_protection: { read_only: true } });
  });
  const input = get("address"); input.value = ADDR; get("inspect").fire("click");
  await wait(150);
  assert.equal(get("findingCount").textContent, "1");
  assert.match(get("findings").allText, /CONTRACT_AUDIT_RISK: Honeypot/);
  assert.equal(get("verdict").textContent, "RISK_DETECTED");
  assert.equal(get("risk").textContent, "HIGH");
  assert.doesNotMatch(get("findings").allText, /No configured finding/);
});

test("risk status without titles is stated without inventing details; unavailable audit adds no finding", async () => {
  const run = async cs => {
    const { get } = loadPage(url => String(url).includes("/contract-security") ? json(cs)
      : json({ status: "UNVERIFIED", findings: [], finding_details: [], evidence: {}, transaction_protection: { read_only: true } }));
    get("address").value = ADDR; get("inspect").fire("click"); await wait(150); return get;
  };
  const risky = await run({ status: "CONTRACT_SECURITY_RISK", chain_id: 8453, token_address: ADDR, risk_level_enum: "HIGH", evidence: ["E"] });
  assert.match(risky("findings").allText, /CONTRACT_AUDIT_RISK_REPORTED \(provider risk level HIGH\)/);
  const down = await run({ status: "UNVERIFIED", chain_id: 8453, token_address: ADDR, evidence: ["OPTIONAL_CONTRACT_AUDIT_UPSTREAM_UNAVAILABLE"] });
  assert.equal(down("findingCount").textContent, "0");
  assert.equal(down("verdict").textContent, "UNVERIFIED");
});

test("liquidity wording follows the data: zero pools is not 'pools were found'; provider falls back to market_source", async () => {
  const inspectBody = {
    status: "UNVERIFIED", severity: "UNKNOWN", findings: [], finding_details: [], transaction_protection: { read_only: true },
    evidence: {
      liquidity: { status: "UNVERIFIED", evidence: ["NO_VALID_POOL_LIQUIDITY_DATA"], pools_total: 0, source_status: "NO_POOLS_RETURNED", market_source: "DexScreener Base token pairs" },
      market_manipulation: { status: "UNVERIFIED", evidence: ["NO_BASE_POOL_FOUND"], market_source: "DexScreener Base token pairs" }
    }
  };
  const { get } = loadPage(url => String(url).includes("/contract-security") ? json({ status: "UNVERIFIED", chain_id: 8453, evidence: ["X"] }) : json(inspectBody));
  get("address").value = ADDR; get("inspect").fire("click"); await wait(150);
  const text = get("sources").allText;
  assert.match(text, /returned no Base pools/);
  assert.doesNotMatch(text, /Pools were found/);
  assert.equal((text.match(/DexScreener Base token pairs/g) || []).length, 2);
});

test("proxy: suggest operation validates the backend response", async () => {
  const env = { STOCKSHIELD_BACKEND_URL: "https://backend.test", STOCKSHIELD_API_KEY: "k" };
  const rec = n => ({ symbol: "S" + n, name: "N" + n, contract_address: "0x" + n.toString(16).padStart(40, "0"), chain_id: 8453 });
  const call = body => proxyStockShieldRequest({ operation: "suggest", query: "A", env,
    fetchImpl: async () => ({ ok: true, status: 200, headers: { get: () => "application/json" }, text: async () => JSON.stringify(body), json: async () => body }) });
  const good = await call({ status: "SUGGESTIONS", total: 2, count: 2, truncated: false, suggestions: [rec(1), rec(2)] });
  assert.equal(good.status, 200);
  assert.equal((await call({ status: "SUGGESTIONS", total: 1, count: 1, truncated: false, suggestions: [{ ...rec(1), contract_address: "nope" }] })).status, 502);
  assert.equal((await call({ status: "NOT_FOUND", suggestions: [rec(1)] })).status, 502);
  assert.equal((await call({ status: "SUGGESTIONS", total: 1, count: 2, truncated: false, suggestions: [rec(1)] })).status, 502);
  assert.equal((await proxyStockShieldRequest({ operation: "suggest", query: "", env })).status, 400);
});
