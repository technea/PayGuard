import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { proxyStockShieldRequest } from "../src/stockshield-proxy.mjs";

const TOKEN = "0xb20000000000000000000078ee7ce2fE4908108C";
const OTHER = "0x0000000000000000000000000000000000000001";
const ENV = {
  STOCKSHIELD_BACKEND_URL: "https://stockshield.example.com",
  STOCKSHIELD_API_KEY: "secret-key"
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" }
  });
}

test("main dashboard embeds the URL-only scanner and fails closed when live analysis is unavailable", () => {
  const dashboard = readFileSync(path.join(process.cwd(), "public", "index.html"), "utf8");
  const scanner = readFileSync(path.join(process.cwd(), "public", "assets", "url-analysis.html"), "utf8");
  assert.ok(dashboard.includes('id="urlAnalysisPrototypeFrame"'));
  assert.ok(dashboard.includes('src="/assets/url-analysis.html"'));
  assert.ok(scanner.includes('fetch("/api/analyze-url"'));
  assert.ok(scanner.includes('verdict:"UNVERIFIED"'));
  assert.ok(scanner.includes("No local fallback verdict was substituted"));
  assert.doesNotMatch(dashboard, /isKnownPhish|isSafeCanonical|Honeypot transfer trap signature detected/);
  assert.doesNotMatch(dashboard, /\/api\/(assess|inspect-calldata|check-payment|scan-wallet-tokens|near-security)/);
});
test("proxyStockShieldRequest validates address and server config", async () => {
  const badAddr = await proxyStockShieldRequest({ operation: "inspect", address: "0x123", env: ENV });
  assert.equal(badAddr.status, 400);

  const missingCfg = await proxyStockShieldRequest({ operation: "inspect", address: TOKEN, env: {} });
  assert.equal(missingCfg.status, 503);
});

test("proxyStockShieldRequest forwards inspect and verifies advisory schema", async () => {
  const payload = {
    status: "UNVERIFIED",
    token_address: TOKEN,
    symbol: null,
    findings: [],
    data_quality: [],
    recommendation: "Do not treat missing evidence as safe.",
    evidence: {
      authenticity: {
        status: "VERIFIED",
        chain_id: 8453,
        token_address: TOKEN,
        registered_asset: { symbol: "NVDAc", name: "NVIDIA Corporation", address: TOKEN },
        evidence: ["EXACT_CONTRACT_ADDRESS_MATCH"]
      },
      oracle: { status: "UNVERIFIED", evidence: ["OFFICIAL_NAV_PRICE_OR_TIMESTAMP_MISSING"] },
      liquidity: { status: "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS", evidence: [], pool_count: 1 },
      market_manipulation: { status: "NO_ABNORMAL_MARKET_SIGNAL", evidence: [], signals: [] }
    },
    ai_explanation: { status: "DISABLED", text: null },
    agent: {
      mode: "deterministic_evidence_aggregator_with_optional_ai_explanation",
      ai_narrative_enabled: false,
      can_override_deterministic_findings: false
    },
    transaction_protection: {
      advisory_only: true,
      read_only: true,
      signing_enabled: false,
      transaction_execution_enabled: false,
      approval_granted: false
    }
  };

  let seenHeader = null;
  const res = await proxyStockShieldRequest({
    operation: "inspect",
    address: TOKEN,
    env: ENV,
    fetchImpl: async (_url, init) => {
      seenHeader = init.headers["X-API-Key"];
      return jsonResponse(payload);
    }
  });
  assert.equal(res.status, 200);
  assert.equal(seenHeader, "secret-key");
  assert.equal(res.body.evidence.authenticity.status, "VERIFIED");

  const wrongTokenResponse = await proxyStockShieldRequest({
    operation: "inspect",
    address: TOKEN,
    env: ENV,
    fetchImpl: async () => jsonResponse({ ...payload, token_address: OTHER })
  });
  assert.equal(wrongTokenResponse.status, 502, "inspection must be bound to the requested contract");
});

test("proxyStockShieldRequest forwards chat and handles upstream failures", async () => {
  const chatPayload = {
    status: "REVIEW",
    risk_level: "REVIEW",
    token_address: TOKEN,
    reply: "Advisory only: liquidity data is incomplete.",
    findings: [],
    evidence: ["EXACT_CONTRACT_ADDRESS_MATCH"],
    limitations: ["Base DEX liquidity depth is incomplete or unavailable."],
    recommended_next_checks: ["Inspect Base DEX pool reserves."],
    tool_calls: [{ tool: "identify_token", contract_address: TOKEN, status: "VERIFIED" }],
    sources: {},
    transaction_protection: {
      advisory_only: true,
      read_only: true,
      signing_enabled: false,
      transaction_execution_enabled: false,
      approval_granted: false
    }
  };

  const ok = await proxyStockShieldRequest({
    operation: "chat",
    body: { message: "Check NVDAc", token_address: TOKEN },
    env: ENV,
    fetchImpl: async () => jsonResponse(chatPayload)
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.risk_level, "REVIEW");

  const badChat = await proxyStockShieldRequest({
    operation: "chat",
    body: { message: "" },
    env: ENV
  });
  assert.equal(badChat.status, 400);

  const timeoutErr = new Error("aborted");
  timeoutErr.name = "AbortError";
  const timedOut = await proxyStockShieldRequest({
    operation: "chat",
    body: { message: "Check", token_address: TOKEN },
    env: ENV,
    fetchImpl: async () => { throw timeoutErr; }
  });
  assert.equal(timedOut.status, 504);

  const upstream401 = await proxyStockShieldRequest({
    operation: "rpcHealth",
    env: ENV,
    fetchImpl: async () => jsonResponse({ detail: "bad key" }, 401)
  });
  assert.equal(upstream401.status, 401);
});

test("proxyStockShieldRequest rejects contradictory or tampered chat responses and forwards clientIp", async () => {
  const baseChat = {
    status: "UNVERIFIED",
    risk_level: "UNVERIFIED",
    token_address: TOKEN,
    reply: "Advisory only.",
    findings: [],
    evidence: [],
    limitations: [],
    recommended_next_checks: [],
    tool_calls: [{ tool: "identify_token", contract_address: TOKEN, status: "UNVERIFIED" }],
    sources: {},
    transaction_protection: {
      advisory_only: true,
      read_only: true,
      signing_enabled: false,
      transaction_execution_enabled: false,
      approval_granted: false
    }
  };

  let forwardedClientIp = null;
  const ok = await proxyStockShieldRequest({
    operation: "chat",
    body: { message: "Check", token_address: TOKEN },
    clientIp: "203.0.113.10",
    env: ENV,
    fetchImpl: async (_url, init) => {
      forwardedClientIp = init.headers["X-PayGuard-Client-IP"];
      return jsonResponse(baseChat);
    }
  });
  assert.equal(ok.status, 200);
  assert.equal(forwardedClientIp, "203.0.113.10");

  const auditToolResponse = {
    ...baseChat,
    tool_calls: [{ tool: "audit_contract", contract_address: TOKEN, status: "CONTRACT_SECURITY_RISK" }],
    sources: {
      contract_security: {
        status: "CONTRACT_SECURITY_RISK",
        token_address: TOKEN,
        chain_id: 8453,
        evidence: ["GOPLUS_HONEYPOT_REPORTED"],
        hit_risks: ["honeypot"],
        hit_cautions: []
      }
    }
  };
  const auditAccepted = await proxyStockShieldRequest({
    operation: "chat",
    body: { message: "Audit contract", token_address: TOKEN },
    env: ENV,
    fetchImpl: async () => jsonResponse(auditToolResponse)
  });
  assert.equal(auditAccepted.status, 200, "audit_contract tool and its contract-security evidence must pass schema validation");

  const mismatchedTokenResponse = {
    ...baseChat,
    token_address: OTHER,
    tool_calls: baseChat.tool_calls.map(call => ({ ...call, contract_address: OTHER }))
  };
  const badPayloads = [
    mismatchedTokenResponse,
    { ...baseChat, status: "NO_RISK_SIGNAL_DETECTED", findings: ["PRICE_ORACLE_RISK"] },
    { ...baseChat, status: "RISK_DETECTED", findings: [] },
    { ...baseChat, risk_level: "SAFE" },
    { ...baseChat, tool_calls: [{ tool: "unknown_tool", contract_address: TOKEN, status: "VERIFIED" }] },
    { ...baseChat, tool_calls: [{ tool: "identify_token", contract_address: "0x0000000000000000000000000000000000000001", status: "VERIFIED" }] },
    { ...baseChat, transaction_protection: { ...baseChat.transaction_protection, signing_enabled: true } }
  ];

  for (const bad of badPayloads) {
    const res = await proxyStockShieldRequest({
      operation: "chat",
      body: { message: "Check", token_address: TOKEN },
      env: ENV,
      fetchImpl: async () => jsonResponse(bad)
    });
    assert.equal(res.status, 502);
  }
});

test("StockShield UI clears stale results, avoids innerHTML for evidence, and links separate dashboards", () => {
  const html = readFileSync(path.join(process.cwd(), "public", "stockshield-workstation.html"), "utf8");
  assert.match(html, /clearAnalysisResults\(\)/);
  assert.match(html, /analysisRunId/);
  assert.match(html, /chatInFlight/);
  assert.doesNotMatch(html, /\.innerHTML\s*=/);

  const workspaceHtml = readFileSync(path.join(process.cwd(), "public", "security-workspace.html"), "utf8");
  assert.match(workspaceHtml, /href="\/stockshield"/, "legacy workspace must retain its direct StockShield route");

  const dashboardHtml = readFileSync(path.join(process.cwd(), "public", "index.html"), "utf8");
  assert.match(dashboardHtml, /href="\/stockshield"/, "URL dashboard must link to the standalone StockShield page");
  assert.doesNotMatch(dashboardHtml, /href="#stockshield"/, "StockShield must not be a hash-switched in-page view");
});

test("StockShield dashboard renders untrusted values as text, never HTML", async () => {
  const { readFileSync } = await import("node:fs");
  const vm = await import("node:vm");
  const html = readFileSync(new URL("../public/stockshield-workstation.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /\.innerHTML\s*=/, "dynamic rendering must not use innerHTML");

  const script = html.split("<script>")[1]?.split("</script>")[0];
  assert.ok(script, "dashboard script should exist");
  const xss = '<img src=x onerror="globalThis.__xss=1">';

  class MockElement {
    constructor(id = "") {
      this.id = id;
      this.value = id === "addressInput" ? TOKEN : "";
      this.children = [];
      this.handlers = {};
      this.style = {};
      this.classList = { toggle() {} };
      this.className = "";
      this.disabled = false;
      this.scrollHeight = 0;
      this.scrollTop = 0;
      this._textContent = "";
    }
    get textContent() {
      return this._textContent + this.children.map(child => typeof child === "string" ? child : child.textContent || "").join("");
    }
    set textContent(value) {
      this._textContent = String(value ?? "");
      this.children = [];
    }
    append(...nodes) { this.children.push(...nodes); }
    appendChild(node) { this.children.push(node); return node; }
    replaceChildren(...nodes) { this._textContent = ""; this.children = [...nodes]; }
    addEventListener(name, callback) { this.handlers[name] = callback; }
  }

  const ids = ["addressInput", "analyzeBtn", "sampleBtn", "rpcBadge", "summaryCard", "evidenceGrid",
    "chatLog", "chatForm", "chatInput", "summaryTitle", "summaryText", "timestampMeta",
    "summaryLimitations", "overallBadge", "cardAuth", "cardLiq", "cardNav", "cardManip"];
  const elements = Object.fromEntries(ids.map(id => [id, new MockElement(id)]));
  const steps = Array.from({ length: 5 }, () => new MockElement("step"));
  const requests = [];
  const document = {
    getElementById: id => elements[id] || (elements[id] = new MockElement(id)),
    querySelectorAll: () => steps,
    createElement: tag => new MockElement(tag),
    createTextNode: text => ({ textContent: String(text) })
  };
  const fetch = async (url, init = {}) => {
    if (url === "/api/stockshield/rpc-health") {
      return { ok: true, json: async () => ({ status: "VERIFIED", latest_block: 1 }) };
    }
    if (url === "/api/stockshield/chat") {
      const body = JSON.parse(init.body);
      requests.push(body);
      return {
        ok: true,
        json: async () => ({
          status: "REVIEW", risk_level: "REVIEW", reply: xss,
          tool_calls: [], ai_mode: "deterministic_fallback", checked_at: "test"
        })
      };
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  const context = { document, fetch, Date, console, URL, encodeURIComponent, window: { lucide: null } };
  vm.runInNewContext(script, context);

  context.appendMessage("agent", xss, xss);
  const renderedMessage = elements.chatLog.children[0];
  assert.equal(renderedMessage.children[0].textContent, xss);
  assert.equal(renderedMessage.children[1].textContent, xss);
  assert.equal(context.__xss, undefined);

  context.renderCard("cardAuth", "Identity", { status: "UNVERIFIED", evidence: [xss], warnings: [xss] }, [
    { label: "Asset", value: xss }
  ]);
  const cardText = elements.cardAuth.textContent;
  assert.ok(cardText.includes(xss), "malicious-looking strings should remain visible as literal text");
  assert.equal(context.__xss, undefined);
});

test("StockShield chat rejects malformed or multiple message addresses before using the selected sample", () => {
  const html = readFileSync(path.join(process.cwd(), "public", "stockshield-workstation.html"), "utf8");
  assert.match(html, /const addressLike = message\.match\(\/\\b0x\[a-zA-Z0-9\]\{1,64\}\\b\/g\)/);
  assert.match(html, /addressLike\.length && addressLike\.length !== validAddresses\.length/);
  assert.match(html, /validAddresses\.length > 1/);
});

test("StockShield chat prefers an explicit message address and keeps it for follow-ups", async () => {
  const { readFileSync } = await import("node:fs");
  const vm = await import("node:vm");
  const html = readFileSync(new URL("../public/stockshield-workstation.html", import.meta.url), "utf8");
  const script = html.split("<script>")[1]?.split("</script>")[0];
  assert.ok(script, "dashboard script should exist");

  class MockElement {
    constructor(id = "") {
      this.id = id;
      this.value = id === "addressInput" ? TOKEN : "";
      this.children = [];
      this.handlers = {};
      this.style = {};
      this.classList = { toggle() {} };
      this.className = "";
      this.disabled = false;
      this.scrollHeight = 0;
      this.scrollTop = 0;
      this._textContent = "";
    }
    get textContent() { return this._textContent + this.children.map(child => typeof child === "string" ? child : child.textContent || "").join(""); }
    set textContent(value) { this._textContent = String(value ?? ""); this.children = []; }
    append(...nodes) { this.children.push(...nodes); }
    appendChild(node) { this.children.push(node); return node; }
    replaceChildren(...nodes) { this._textContent = ""; this.children = [...nodes]; }
    addEventListener(name, callback) { this.handlers[name] = callback; }
  }

  const ids = ["addressInput", "analyzeBtn", "sampleBtn", "rpcBadge", "summaryCard", "evidenceGrid",
    "chatLog", "chatForm", "chatInput", "summaryTitle", "summaryText", "timestampMeta",
    "summaryLimitations", "overallBadge", "cardAuth", "cardLiq", "cardNav", "cardManip"];
  const elements = Object.fromEntries(ids.map(id => [id, new MockElement(id)]));
  const requests = [];
  const document = {
    getElementById: id => elements[id] || (elements[id] = new MockElement(id)),
    querySelectorAll: () => Array.from({ length: 5 }, () => new MockElement("step")),
    createElement: tag => new MockElement(tag),
    createTextNode: text => ({ textContent: String(text) })
  };
  const fetch = async (url, init = {}) => {
    if (url === "/api/stockshield/rpc-health") {
      return { ok: true, json: async () => ({ status: "VERIFIED", latest_block: 1 }) };
    }
    if (url === "/api/stockshield/chat") {
      requests.push(JSON.parse(init.body));
      return {
        ok: true,
        json: async () => ({
          status: "REVIEW", risk_level: "REVIEW", reply: "Advisory review",
          tool_calls: [], ai_mode: "deterministic_fallback", checked_at: "test"
        })
      };
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  const context = { document, fetch, Date, console, URL, encodeURIComponent, window: { lucide: null } };
  vm.runInNewContext(script, context);

  const otherToken = "0x1111111111111111111111111111111111111111";
  elements.chatInput.value = `Please inspect ${otherToken}`;
  await elements.chatForm.handlers.submit({ preventDefault() {} });
  assert.equal(requests[0].token_address, otherToken);
  assert.equal(elements.addressInput.value, otherToken);

  elements.chatInput.value = "Explain the liquidity findings";
  await elements.chatForm.handlers.submit({ preventDefault() {} });
  assert.equal(requests[1].token_address, otherToken, "follow-up should keep the newly selected contract");
});


test("proxy supports Base stock discovery and per-contract live market snapshots", async () => {
  const discoveryPayload = {
    status: "REFERENCE_DATA_AVAILABLE",
    chain_id: 8453,
    count: 2,
    stocks: [{ symbol: "NVDAc", name: "NVIDIA", contract_address: TOKEN, market: { status: "LIVE_PRICE_AVAILABLE", price_usd: 10, liquidity: { reported_total_liquidity_usd: 100, eligible_total_liquidity_usd: 100 } } }, { symbol: "MISSINGc", name: "Missing market data", contract_address: "0x" + "2".repeat(40), market: { status: "UNVERIFIED", price_usd: null, liquidity: { reported_total_liquidity_usd: null, eligible_total_liquidity_usd: null } } }]
  };
  let discoveryUrl = "";
  const discovery = await proxyStockShieldRequest({
    operation: "discovery",
    env: ENV,
    fetchImpl: async url => { discoveryUrl = String(url); return jsonResponse(discoveryPayload); }
  });
  assert.equal(discovery.status, 200);
  assert.equal(discovery.body.stocks.length, 2);
  assert.equal(discovery.body.stocks[1].market.price_usd, null);
  assert.equal(discovery.body.stocks[1].market.liquidity.reported_total_liquidity_usd, null);
  assert.match(discoveryUrl, /\/stockshield\/discovery\?limit=500$/);

  // A full issuer directory larger than the old 50-record proxy cap must be accepted.
  const expandedStocks = Array.from({ length: 236 }, (_, index) => ({
    ...discoveryPayload.stocks[index % discoveryPayload.stocks.length],
    symbol: `TEST${index}c`,
    name: `Test tokenized stock ${index}`,
    contract_address: `0x${(index + 1).toString(16).padStart(40, "0")}`
  }));
  const expandedDiscovery = await proxyStockShieldRequest({
    operation: "discovery",
    env: ENV,
    fetchImpl: async () => jsonResponse({
      ...discoveryPayload,
      count: expandedStocks.length,
      stocks: expandedStocks
    })
  });
  assert.equal(expandedDiscovery.status, 200, "236 valid records must not trigger the BStocks-only fallback");
  assert.equal(expandedDiscovery.body.stocks.length, 236);

  const malformedDiscovery = await proxyStockShieldRequest({
    operation: "discovery",
    env: ENV,
    fetchImpl: async () => jsonResponse({ ...discoveryPayload, stocks: [{ ...discoveryPayload.stocks[0], contract_address: "bad" }] })
  });
  assert.equal(malformedDiscovery.status, 502);

  const marketPayload = {
    status: "NO_ACTIVE_MARKET",
    token_address: TOKEN,
    chain_id: 8453,
    evidence: ["NO_BASE_DEX_POOL_FOUND_BY_INDEXER"]
  };
  let marketUrl = "";
  const market = await proxyStockShieldRequest({
    operation: "market",
    address: TOKEN,
    env: ENV,
    fetchImpl: async url => { marketUrl = String(url); return jsonResponse(marketPayload); }
  });
  assert.equal(market.status, 200);
  assert.match(marketUrl, new RegExp("/stockshield/market/" + TOKEN));

  const invalidAddress = await proxyStockShieldRequest({
    operation: "market",
    address: "not-an-address",
    env: ENV
  });
  assert.equal(invalidAddress.status, 400);
});

test("contract-security proxy validates exact Base chain and token identity", async () => {
  const payload = {
    status: "UNVERIFIED",
    token_address: TOKEN,
    chain_id: 8453,
    evidence: ["AUDIT_PROVIDER_UNAVAILABLE"],
    reference_source: "Binance Web3 Token Security Audit"
  };
  let requestUrl = "";
  const result = await proxyStockShieldRequest({
    operation: "contractSecurity",
    address: TOKEN,
    env: ENV,
    fetchImpl: async url => { requestUrl = String(url); return jsonResponse(payload); }
  });
  assert.equal(result.status, 200);
  assert.match(requestUrl, new RegExp(`/stockshield/contract-security/${TOKEN}`));

  const mismatch = await proxyStockShieldRequest({
    operation: "contractSecurity",
    address: TOKEN,
    env: ENV,
    fetchImpl: async () => jsonResponse({ ...payload, token_address: OTHER })
  });
  assert.equal(mismatch.status, 502);

  const unsupportedChain = await proxyStockShieldRequest({
    operation: "contractSecurity",
    address: TOKEN,
    env: ENV,
    fetchImpl: async () => jsonResponse({ ...payload, chain_id: 1 })
  });
  assert.equal(unsupportedChain.status, 502);
});

test("StockShield Market uses the full issuer directory endpoint and Stock Market tape", () => {
  const html = readFileSync(path.join(process.cwd(), "public", "stockshield.html"), "utf8");
  const clientScript = readFileSync(path.join(process.cwd(), "public", "assets", "js", "stockshield.js"), "utf8");
  const proxy = readFileSync(path.join(process.cwd(), "src", "stockshield-proxy.mjs"), "utf8");
  assert.match(html, /id="discovery-rows"/);
  assert.match(html, /Base price/);
  assert.match(html, /Pool liquidity/);
  assert.match(clientScript, /\/api\/stockshield\/discovery/);
  assert.match(proxy, /stockshield\/discovery\?limit=500/);
  assert.match(html, /href="\/dashboard"/);
  assert.match(html, /Review Base tokenized stocks, compare Coinbase reference NAV with Base prices/);
  assert.doesNotMatch(html, /eth_requestAccounts|eth_sendTransaction/);
});

test("Market directory retains assets with missing price or liquidity and paginates the full response", () => {
  const html = readFileSync(path.join(process.cwd(), "public", "stockshield.html"), "utf8");
  const clientScript = readFileSync(path.join(process.cwd(), "public", "assets", "js", "stockshield.js"), "utf8");
  const proxy = readFileSync(path.join(process.cwd(), "src", "stockshield-proxy.mjs"), "utf8");
  assert.match(html, /id="discovery-pager"/);
  assert.match(html, /id="discovery-mobile-rows"/);
  assert.match(clientScript, /market\.price_usd/);
  assert.match(clientScript, /reported_total_liquidity_usd/);
  assert.match(clientScript, /DISCOVERY_PAGE_SIZE = 20/);
  assert.match(clientScript, /Liquidity unavailable/);
  assert.match(clientScript, /Base price and pool liquidity unavailable/);
  assert.match(proxy, /parsed\.stocks\.length <= 500/);
  assert.match(proxy, /REFERENCE_DATA_AVAILABLE/);
  assert.doesNotMatch(clientScript, /eligibleStocks/);
});

test("optional contract audit transport and provider failures degrade to UNVERIFIED", async () => {
  const unavailable = await proxyStockShieldRequest({
    operation: "contractSecurity", address: TOKEN, env: ENV,
    fetchImpl: async () => { throw new Error("provider offline"); }
  });
  assert.equal(unavailable.status, 200);
  assert.equal(unavailable.body.status, "UNVERIFIED");
  assert.equal(unavailable.body.reason_code, "OPTIONAL_CONTRACT_AUDIT_UNAVAILABLE");

  const upstreamFailure = await proxyStockShieldRequest({
    operation: "contractSecurity", address: TOKEN, env: ENV,
    fetchImpl: async () => jsonResponse({ error: "temporarily unavailable" }, 503)
  });
  assert.equal(upstreamFailure.status, 200);
  assert.equal(upstreamFailure.body.status, "UNVERIFIED");

  const malformed = await proxyStockShieldRequest({
    operation: "contractSecurity", address: TOKEN, env: ENV,
    fetchImpl: async () => new Response("not-json", { status: 200, headers: { "content-type": "text/plain" } })
  });
  assert.equal(malformed.status, 200);
  assert.equal(malformed.body.status, "UNVERIFIED");
  assert.equal(malformed.body.reason_code, "OPTIONAL_CONTRACT_AUDIT_INVALID_RESPONSE");
});

test("A1: chat accepts the answer for the address typed in the message", async () => {
  const body = {
    status: "UNVERIFIED", risk_level: "UNVERIFIED", token_address: OTHER, reply: "Advisory only.",
    findings: [], evidence: [], limitations: [], recommended_next_checks: [],
    tool_calls: [{ tool: "verify_issuer", contract_address: OTHER, status: "UNVERIFIED" }], sources: {},
    transaction_protection: { advisory_only: true, read_only: true, signing_enabled: false, transaction_execution_enabled: false, approval_granted: false }
  };
  const call = (message, token_address) => proxyStockShieldRequest({
    operation: "chat", body: { message, token_address }, env: ENV, fetchImpl: async () => jsonResponse(body)
  });
  assert.equal((await call(`check ${OTHER}`, TOKEN)).status, 200);
  assert.equal((await call(`check ${OTHER}`, null)).status, 200);
  assert.equal((await call("check this", TOKEN)).status, 502, "no address in message: form address still enforced");
  assert.equal((await call(`compare ${OTHER} and ${TOKEN}`, TOKEN)).status, 502, "two addresses: fall back to form address");
});

test("A2/A3: unknown source status becomes UNVERIFIED, and missing token_address does not crash", async () => {
  const body = {
    status: "UNVERIFIED", risk_level: "UNVERIFIED", token_address: TOKEN, reply: "Advisory only.",
    findings: [], evidence: [], limitations: [], recommended_next_checks: [],
    tool_calls: [], transaction_protection: { advisory_only: true, read_only: true, signing_enabled: false, transaction_execution_enabled: false, approval_granted: false },
    sources: {
      authenticity: { status: "BRAND_NEW_STATUS", evidence: ["X"] },
      contract_security: { status: "UNVERIFIED", token_address: TOKEN, chain_id: 8453, evidence: ["Y"] }
    }
  };
  const res = await proxyStockShieldRequest({
    operation: "chat", body: { message: `inspect ${TOKEN}` }, env: ENV, fetchImpl: async () => jsonResponse(body)
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.sources.authenticity.status, "UNVERIFIED");
  assert.ok(res.body.sources.authenticity.evidence.includes("UNRECOGNIZED_STATUS_FROM_SERVICE"));
});

test("A4/A5/A11: agent page shows provenance, UNVERIFIED label, contract card, and no auto second tool pass", () => {
  const html = readFileSync(path.join(process.cwd(), "public", "assets", "stockshield-agent.html"), "utf8");
  assert.match(html, /Provider not reported by service/);
  assert.match(html, /UNKNOWN:"UNVERIFIED"/);
  assert.match(html, /api\/stockshield\/contract-security/);
  assert.doesNotMatch(html, /await sendQuestion\(ask,true\)/);
});

test("name search: NEEDS_SELECTION, NOT_FOUND and directory-resolved answers are accepted; tampering still rejected", async () => {
  const prot = { advisory_only: true, read_only: true, signing_enabled: false, transaction_execution_enabled: false, approval_granted: false };
  const stock = { symbol: "RKTc", name: "Rocket Companies, Inc.", contract_address: OTHER };
  const base = { risk_level: "REVIEW", reply: "x", findings: [], evidence: ["E"], limitations: [], recommended_next_checks: [], tool_calls: [], sources: {}, transaction_protection: prot };
  const call = (resp, body) => proxyStockShieldRequest({ operation: "chat", body, env: ENV, fetchImpl: async () => jsonResponse(resp) });
  const sel = await call({ ...base, status: "NEEDS_SELECTION", token_address: null, stock_search: { status: "MULTIPLE_MATCHES", matches: [stock] } }, { message: "search rocket" });
  assert.equal(sel.status, 200);
  const nf = await call({ ...base, status: "NOT_FOUND_IN_COINBASE_DIRECTORY", token_address: null, stock_search: { status: "NOT_FOUND", matches: [] } }, { message: "search zzz" });
  assert.equal(nf.status, 200);
  const ok = await call({ ...base, status: "UNVERIFIED", risk_level: "UNVERIFIED", token_address: OTHER, resolved_stock: stock, stock_search: { status: "MATCH_FOUND", stock } }, { message: "inspect Rocket", token_address: TOKEN });
  assert.equal(ok.status, 200, "directory-resolved address accepted");
  const bad = await call({ ...base, status: "UNVERIFIED", risk_level: "UNVERIFIED", token_address: OTHER, stock_search: { status: "MATCH_FOUND" } }, { message: "inspect Rocket", token_address: TOKEN });
  assert.equal(bad.status, 502, "different address without directory resolution still rejected");
  const bad2 = await call({ ...base, status: "NEEDS_SELECTION", token_address: null, stock_search: { status: "MULTIPLE_MATCHES", matches: [{ symbol: "X" }] } }, { message: "search rocket" });
  assert.equal(bad2.status, 502);
});


test("StockShield Agent search proxy validates Coinbase company/ticker results", async () => {
  const stock = {
    name: "Apple Inc.",
    symbol: "AAPLc",
    underlying_ticker: "AAPL",
    contract_address: TOKEN,
    chain_id: 8453,
    match_type: "EXACT_COMPANY_NAME",
    directory_freshness: "FRESH",
    issuer_reference: "COINBASE_DIRECTORY_MATCH"
  };
  const payload = {
    status: "MATCH_FOUND",
    query: "Apple Inc.",
    count: 1,
    matches: [stock],
    stock,
    directory_freshness: "FRESH",
    source: "Coinbase Tokenized Stocks reference directory",
    chain_id: 8453,
    evidence: ["EXACT_DIRECTORY_MATCH"],
    advisory_only: true
  };
  let requestUrl = "";
  let forwardedKey = "";
  const result = await proxyStockShieldRequest({
    operation: "search",
    query: "Apple Inc.",
    env: ENV,
    fetchImpl: async (url, init) => {
      requestUrl = String(url);
      forwardedKey = init.headers["X-API-Key"];
      return jsonResponse(payload);
    }
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.matches[0].symbol, "AAPLc");
  assert.equal(new URL(requestUrl).pathname, "/stockshield/agent/search");
  assert.equal(new URL(requestUrl).searchParams.get("q"), "Apple Inc.");
  assert.equal(forwardedKey, "secret-key");

  const invalidQuery = await proxyStockShieldRequest({ operation: "search", query: "  ", env: ENV });
  assert.equal(invalidQuery.status, 400);

  const malformed = await proxyStockShieldRequest({
    operation: "search",
    query: "Apple Inc.",
    env: ENV,
    fetchImpl: async () => jsonResponse({ ...payload, matches: [{ ...stock, contract_address: "bad" }] })
  });
  assert.equal(malformed.status, 502);
});

test("proxyStockShieldRequest forwards bounded full-directory suggestions as a read-only GET", async () => {
  const stock = { name: "Apple Inc.", symbol: "AAPLc", contract_address: TOKEN, chain_id: 8453 };
  const payload = {
    status: "SUGGESTIONS", query: "A", total: 1, count: 1, truncated: false,
    suggestions: [stock], directory_freshness: "FRESH",
    source: "Coinbase Tokenized Stocks reference directory", chain_id: 8453, advisory_only: true
  };
  let requestUrl = "";
  let method = "";
  const result = await proxyStockShieldRequest({
    operation: "suggest", query: "A", env: ENV,
    fetchImpl: async (url, init) => {
      requestUrl = String(url); method = init.method;
      return jsonResponse(payload);
    }
  });
  assert.equal(result.status, 200);
  assert.equal(method, "GET");
  assert.equal(new URL(requestUrl).pathname, "/stockshield/agent/suggest");
  assert.equal(new URL(requestUrl).searchParams.get("q"), "A");
  assert.equal(new URL(requestUrl).searchParams.get("limit"), "12");
  assert.equal(result.body.suggestions[0].symbol, "AAPLc");

  const malformed = await proxyStockShieldRequest({
    operation: "suggest", query: "A", env: ENV,
    fetchImpl: async () => jsonResponse({ ...payload, suggestions: [{ ...stock, contract_address: "bad" }] })
  });
  assert.equal(malformed.status, 502);
  const invalidQuery = await proxyStockShieldRequest({ operation: "suggest", query: " ", env: ENV });
  assert.equal(invalidQuery.status, 400);
});

test("StockShield Agent header uses a compact, aligned Calculator-style theme icon button", () => {
  const html = readFileSync(path.join(process.cwd(), "public", "assets", "stockshield-agent.html"), "utf8");
  const buttonStart = html.indexOf('<button class="theme-toggle pg-theme-toggle" id="agent-theme-toggle"');
  const buttonEnd = html.indexOf("</button>", buttonStart);
  assert.ok(buttonStart >= 0 && buttonEnd > buttonStart, "Agent header theme button must remain present.");
  const button = html.slice(buttonStart, buttonEnd);
  assert.match(button, /pg-theme-icon-sun/);
  assert.doesNotMatch(button, /(?:Light|Dark) mode/);
  assert.ok(html.includes(".top-actions .theme-toggle{display:inline-flex;align-items:center;justify-content:center;flex:0 0 40px;width:40px;min-width:40px;height:40px;min-height:40px;padding:0;"));
  assert.ok(html.includes('themeButton.innerHTML=value==="dark"?moonThemeIcon:sunThemeIcon'));
  assert.ok(!html.includes("themeButton.textContent=value"));
  assert.ok(html.includes('themeButton.setAttribute("aria-label"'));
  assert.ok(html.includes('localStorage.setItem("payguard-theme",next)'));
});

test("StockShield Agent autocomplete uses the bounded suggestions endpoint and only one dashboard theme toggle", () => {
  const html = readFileSync(path.join(process.cwd(), "public", "assets", "stockshield-agent.html"), "utf8");
  const server = readFileSync(path.join(process.cwd(), "server.mjs"), "utf8");
  const proxy = readFileSync(path.join(process.cwd(), "src", "stockshield-proxy.mjs"), "utf8");
  const dashboard = readFileSync(path.join(process.cwd(), "public", "index.html"), "utf8");
  const shell = readFileSync(path.join(process.cwd(), "public", "assets", "js", "dashboard-shell.js"), "utf8");
  assert.match(html, /\/api\/stockshield\/suggest\?q=/);
  assert.match(html, /setTimeout\(\(\)=>\{suggestTimer=null;fetchSuggestions\(query\);\},250\)/);
  assert.match(server, /parsed\.pathname === "\/api\/stockshield\/suggest"/);
  assert.match(proxy, /suggest: query => `\/stockshield\/agent\/suggest\?q=/);
  assert.doesNotMatch(dashboard, /id="themeToggle"/);
  assert.match(dashboard, /class="url-analysis-prototype-frame pg-stockshield-frame"/);
  assert.match(shell, /addSidebarThemeButton\(sidebar\)/);
});

test("Inspect token accepts company names/tickers, resolves matches, and inspects only the selected Base address", async () => {
  const { readFileSync } = await import("node:fs");
  const vm = await import("node:vm");
  const html = readFileSync(new URL("../public/assets/stockshield-agent.html", import.meta.url), "utf8");
  assert.match(html, /Company name, ticker, or Base contract address/);
  assert.match(html, /\/api\/stockshield\/search\?q=/);
  assert.match(readFileSync(new URL("../server.mjs", import.meta.url), "utf8"), /parsed\.pathname === "\/api\/stockshield\/search"/);

  class MockElement {
    constructor(id = "") {
      this.id = id;
      this.value = id === "address" ? "Apple Inc." : "";
      this.children = [];
      this.handlers = {};
      this.disabled = false;
      this.type = "";
      this.dataset = {};
      this.className = "";
      this.scrollTop = 0;
      this.classList = {
        add: () => {},
        remove: () => {},
        toggle: () => {}
      };
      this._textContent = "";
    }
    get textContent() {
      return this._textContent + this.children.map(child => typeof child === "string" ? child : child.textContent || "").join("");
    }
    set textContent(value) {
      this._textContent = String(value ?? "");
      this.children = [];
    }
    get childElementCount() { return this.children.length; }
    append(...nodes) { this.children.push(...nodes); }
    appendChild(child) { this.children.push(child); return child; }
    replaceChildren(...nodes) { this._textContent = ""; this.children = [...nodes]; }
    addEventListener(name, callback) { this.handlers[name] = callback; }
    setAttribute(name, value) { this[name] = value; }
  }

  const makeHarness = async searchPayload => {
    const ids = ["address", "inspect", "status", "search-results", "report", "verdict", "risk",
      "findingCount", "sourceCount", "recommendation", "findings", "sources", "checkedAt",
      "progress", "chatlog", "send", "chatmeta", "question", "chatform"];
    const elements = Object.fromEntries(ids.map(id => [id, new MockElement(id)]));
    const steps = Array.from({ length: 5 }, () => new MockElement("step"));
    const calls = [];
    const document = {
      getElementById: id => elements[id] || (elements[id] = new MockElement(id)),
      querySelectorAll: () => steps,
      createElement: tag => new MockElement(tag)
    };
    const inspectPayload = {
      status: "UNVERIFIED",
      severity: "UNVERIFIED",
      findings: [],
      finding_details: [],
      recommendation: "Evidence is incomplete.",
      evidence: {},
      transaction_protection: { read_only: true },
      checked_at: "test"
    };
    const fetch = async url => {
      calls.push(String(url));
      if (String(url).startsWith("/api/stockshield/search?")) {
        return { ok: true, status: 200, json: async () => searchPayload };
      }
      if (String(url).startsWith("/api/stockshield/inspect?")) {
        return { ok: true, status: 200, json: async () => inspectPayload };
      }
      if (String(url).startsWith("/api/stockshield/contract-security?")) {
        return { ok: true, status: 200, json: async () => ({
          status: "UNVERIFIED", token_address: TOKEN, chain_id: 8453, evidence: ["TEST_ONLY"]
        }) };
      }
      throw new Error("Unexpected request: " + url);
    };
    const context = {
      document, fetch, Date, console, URL, URLSearchParams, encodeURIComponent,
      location: { search: "" }, window: {}
    };
    const script = html.split("<script>")[1]?.split("</script>")[0];
    assert.ok(script, "Agent page script should exist");
    vm.runInNewContext(script, context);
    return { elements, calls };
  };

  const apple = {
    name: "Apple Inc.", symbol: "AAPLc", contract_address: TOKEN, chain_id: 8453,
    match_type: "EXACT_COMPANY_NAME"
  };
  const single = await makeHarness({
    status: "MATCH_FOUND", query: "Apple Inc.", count: 1, matches: [apple], stock: apple, chain_id: 8453
  });
  await single.elements.inspect.handlers.click();
  assert.ok(single.calls.some(url => url.startsWith("/api/stockshield/search?")), "company name should call the directory search API");
  assert.ok(single.calls.some(url => url.includes("/api/stockshield/inspect?address=" + TOKEN)), "unique result should automatically inspect its exact address");

  const second = { ...apple, name: "Apple B", symbol: "AAPLb", contract_address: OTHER };
  const multiple = await makeHarness({
    status: "MULTIPLE_MATCHES", query: "Apple", count: 2, matches: [apple, second], stock: null, chain_id: 8453
  });
  await multiple.elements.inspect.handlers.click();
  const selectButton = multiple.elements["search-results"].children.find(child => child.type === "button");
  assert.ok(selectButton, "multiple matches should render selectable stock results");
  await selectButton.handlers.click();
  assert.ok(multiple.calls.some(url => url.includes("/api/stockshield/inspect?address=" + TOKEN)), "selected match should be inspected");
});


test("StockShield Agent Inspect click handler does not pass the PointerEvent as a search query", () => {
  const html = readFileSync(path.join(process.cwd(), "public", "assets", "stockshield-agent.html"), "utf8");
  assert.match(html, /\$\("inspect"\)\.addEventListener\("click",\s*\(\)\s*=>\s*inspect\(\)\)/);
  assert.doesNotMatch(html, /\$\("inspect"\)\.addEventListener\("click",\s*inspect\)/);
});

test("StockShield Agent chat proxy timeout fits inside the Vercel function duration", () => {
  const proxy = readFileSync(path.join(process.cwd(), "src", "stockshield-proxy.mjs"), "utf8");
  const apiEntry = readFileSync(path.join(process.cwd(), "api", "index.mjs"), "utf8");
  assert.match(proxy, /const REQUEST_TIMEOUT_MS = 50_000;/);
  assert.match(apiEntry, /maxDuration:\s*60/);
});


test("Afterbook basis stats requires and forwards a symbol argument", async () => {
  let requested;
  const result = await proxyStockShieldRequest({
    operation: "afterbookBasisStats",
    query: "AAPLc",
    env: ENV,
    fetchImpl: async url => {
      requested = new URL(url);
      return jsonResponse({ status: "REFERENCE_AVAILABLE", provider: "Afterbook MCP" });
    }
  });
  assert.equal(result.status, 200);
  assert.equal(requested.pathname, "/stockshield/afterbook/basis-stats");
  assert.equal(requested.searchParams.get("symbol"), "AAPLc");

  const invalid = await proxyStockShieldRequest({
    operation: "afterbookBasisStats", query: "../bad", env: ENV,
    fetchImpl: async () => { throw new Error("must not fetch"); }
  });
  assert.equal(invalid.status, 400);
});
