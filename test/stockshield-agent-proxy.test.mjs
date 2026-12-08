import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { proxyStockShieldRequest } from "../src/stockshield-proxy.mjs";

const TOKEN = "0xb20000000000000000000078ee7ce2fE4908108C";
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

  const badPayloads = [
    { ...baseChat, status: "NO_RISK_SIGNAL_DETECTED", findings: ["PRICE_ORACLE_RISK"] },
    { ...baseChat, status: "RISK_DETECTED", findings: [] },
    { ...baseChat, risk_level: "SAFE" },
    { ...baseChat, tool_calls: [{ tool: "unknown_tool", contract_address: TOKEN, status: "VERIFIED" }] },
    { ...baseChat, tool_calls: [{ tool: "identify_token", contract_address: "0x0000000000000000000000000000000000000001", status: "VERIFIED" }] },
    { ...baseChat, sources: { authenticity: { status: "BOGUS", evidence: [] } } },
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

test("StockShield UI clears stale results, avoids innerHTML for evidence, and is linked in workspace", () => {
  const html = readFileSync(path.join(process.cwd(), "public", "stockshield.html"), "utf8");
  assert.match(html, /clearAnalysisResults\(\)/);
  assert.match(html, /analysisRunId/);
  assert.match(html, /chatInFlight/);
  assert.doesNotMatch(html, /\.innerHTML\s*=/);

  for (const page of ["security-workspace.html", "index.html"]) {
    const pageHtml = readFileSync(path.join(process.cwd(), "public", page), "utf8");
    assert.match(pageHtml, /href="\/stockshield"/);
  }
});

