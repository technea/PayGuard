import test from "node:test";
import assert from "node:assert/strict";
import { buildStockReadinessReport, renderStockReadinessMarkdown } from "../src/stockshield-readiness-report.mjs";

const TAKER = "0x1111111111111111111111111111111111111111";
const A = "0x2222222222222222222222222222222222222222";
const B = "0x3333333333333333333333333333333333333333";
const directory = async () => ({ checked_at: "2026-12-22T00:00:00Z", tokens: [
  { symbol: "AAPLc", name: "Apple", contract_address: A },
  { symbol: "XYZc", name: "Xyz", contract_address: B }
] });
const pass = ids => ids.map(id => ({ id, status: "PASS" }));
const CORE_CHECKS = [
  "stock_identity", "stock_liquidity", "stock_oracle", "stock_market_manipulation",
  "stock_contract_security", "stock_executable_exit", "token_restrictions",
  "inputs", "quote_data", "quote_liquidity", "quote_consistency", "quote_tokens", "min_buy_amount",
  "transaction_target", "transaction_value", "transaction_decoded", "settler_registry", "settler_output",
  "allowance_target", "taker_balance", "simulation", "liquidity_hard_stop", "open_market_nav_price"
];
const readyBody = { decision: "READY_FOR_USER_SIGNATURE", executable: true, settlerRegistry: { status: "VERIFIED" },
  requiredAcknowledgements: [],
  checks: pass([...CORE_CHECKS, "quote_tokens", "transaction_target", "settler_output", "allowance_target"]),
  blockedBy: [], transaction: { data: "0xdead" } };

test("requires a real taker and invents nothing", async () => {
  await assert.rejects(() => buildStockReadinessReport({ taker: "AAPL", directory }), /taker/i);
});

test("directory outage is UNVERIFIED with no assets, never READY", async () => {
  const r = await buildStockReadinessReport({ taker: TAKER, directory: async () => { throw new Error("503"); } });
  assert.equal(r.status, "BLOCKED");
  assert.deepEqual(r.assets, []);
});

test("READY only when every check passes and Settler is registry-verified; transaction data never copied", async () => {
  const prepare = async input => ({ body: input.stockAddress === A ? readyBody
    : { decision: "BLOCKED", executable: false, blockedBy: ["liquidity"], checks: [{ id: "liquidity", status: "FAIL" }] } });
  const r = await buildStockReadinessReport({ taker: TAKER, directory, prepare });
  assert.equal(r.assets[0].status, "ALLOWED");
  assert.equal(r.assets[1].status, "BLOCKED");
  assert.deepEqual(r.summary, { total: 2, allowed: 1, allowed_with_warnings: 0, blocked: 1 });
  assert.ok(r.assets.every(a => a.safetyProof === false));
  assert.doesNotMatch(JSON.stringify(r), /0xdead/);
});

test("warning-only evidence is ALLOWED_WITH_WARNINGS and includes reasons", async () => {
  const warningBody = {
    ...readyBody,
    decision: "WARNING",
    executable: false,
    checks: [...readyBody.checks.map(check => check.id === "stock_oracle"
      ? { ...check, status: "WARNING", detail: "NAV check not completed." }
      : check),
      { id: "risk_evidence_confirmation", status: "WARNING", detail: "Acknowledgement required." }],
    blockedBy: ["stock_oracle", "risk_evidence_confirmation"],
    requiredAcknowledgements: ["STOCKSHIELD_RISK_WARNINGS"]
  };
  const r = await buildStockReadinessReport({
    taker: TAKER, directory,
    prepare: async () => ({ body: warningBody })
  });
  assert.equal(r.assets[0].status, "ALLOWED_WITH_WARNINGS");
  assert.ok(r.assets[0].reasons.some(reason => reason.id === "stock_oracle"));
  assert.equal(r.summary.allowed_with_warnings, 2);
});

test("acknowledged low liquidity is ALLOWED_WITH_WARNINGS when every required buy check passes", async () => {
  const lowBody = {
    ...readyBody,
    checks: [
      ...readyBody.checks.map(check => check.id === "stock_liquidity" ? { ...check, status: "LOW", detail: "Low liquidity acknowledged." } : check),
      { id: "low_liquidity_cap", status: "PASS" },
      { id: "low_liquidity_slippage", status: "PASS" },
      { id: "low_liquidity_confirmation", status: "PASS" }
    ]
  };
  const r = await buildStockReadinessReport({ taker: TAKER, directory, prepare: async () => ({ body: lowBody }) });
  assert.equal(r.assets[0].status, "ALLOWED_WITH_WARNINGS");
  assert.ok(r.assets[0].reasons.some(reason => reason.id === "stock_liquidity" && reason.status === "LOW"));
});

test("liquidity price-gap warning uses its dedicated acknowledgement without inventing another check", async () => {
  const body = {
    ...readyBody,
    decision: "WARNING",
    executable: false,
    checks: [...readyBody.checks, { id: "liquidity_price_gap", status: "WARNING", detail: "MISSING_POOL_DEPTH" }],
    blockedBy: ["liquidity_price_gap"],
    requiredAcknowledgements: ["STOCKSHIELD_RISK_WARNINGS"]
  };
  const r = await buildStockReadinessReport({ taker: TAKER, directory, prepare: async () => ({ body }) });
  assert.equal(r.assets[0].status, "ALLOWED_WITH_WARNINGS");
});

test("warning-only readiness still requires every buy-critical check and a verified Settler", async () => {
  const incomplete = {
    ...readyBody,
    decision: "WARNING",
    executable: false,
    checks: readyBody.checks.filter(check => check.id !== "quote_consistency").map(check =>
      check.id === "stock_oracle" ? { ...check, status: "WARNING" } : check),
    blockedBy: ["stock_oracle"]
  };
  const missingQuoteCheck = await buildStockReadinessReport({ taker: TAKER, directory, prepare: async () => ({ body: incomplete }) });
  assert.ok(missingQuoteCheck.assets.every(asset => asset.status === "BLOCKED"));
  const unknownSettler = await buildStockReadinessReport({ taker: TAKER, directory, prepare: async () => ({
    body: { ...incomplete, checks: readyBody.checks.map(check => check.id === "stock_oracle" ? { ...check, status: "WARNING" } : check),
      settlerRegistry: { status: "UNKNOWN" } }
  }) });
  assert.ok(unknownSettler.assets.every(asset => asset.status === "BLOCKED"));
});

test("unknown checks and an unverified Settler are BLOCKED", async () => {
  const unknown = await buildStockReadinessReport({ taker: TAKER, directory,
    prepare: async () => ({ body: { ...readyBody, checks: [...readyBody.checks, { id: "oracle", status: "UNKNOWN" }] } }) });
  assert.ok(unknown.assets.every(a => a.status === "BLOCKED"));
  const unverifiedRegistry = await buildStockReadinessReport({ taker: TAKER, directory,
    prepare: async () => ({ body: { ...readyBody, settlerRegistry: { status: "UNKNOWN" } } }) });
  assert.ok(unverifiedRegistry.assets.every(a => a.status === "BLOCKED"));
});

test("partial warning evidence is BLOCKED with missing-core reasons", async () => {
  const r = await buildStockReadinessReport({ taker: TAKER, directory, prepare: async () => ({ body: {
    decision: "WARNING", executable: false, blockedBy: [], checks: [{ id: "stock_oracle", status: "WARNING" }]
  } }) });
  assert.ok(r.assets.every(asset => asset.status === "BLOCKED"));
  assert.ok(r.assets[0].reasons.some(reason => reason.status === "UNVERIFIED"));
});

test("probe errors and empty bodies are BLOCKED; symbols outside the directory are reported not resolved", async () => {
  const r = await buildStockReadinessReport({ taker: TAKER, directory, symbols: ["aaplc", "TSLA"],
    prepare: async () => { throw new Error("rpc down"); } });
  assert.equal(r.assets.length, 1);
  assert.equal(r.assets[0].status, "BLOCKED");
  assert.deepEqual(r.requestedSymbolsNotInDirectory, ["TSLA"]);
  const empty = await buildStockReadinessReport({ taker: TAKER, directory, prepare: async () => ({ body: {} }) });
  assert.ok(empty.assets.every(a => a.status === "BLOCKED"));
});

test("evidence-only flag is injected without enabling any signing and markdown renders", async () => {
  let seen;
  const r = await buildStockReadinessReport({ taker: TAKER, directory, prepare: async (i, o) => { seen = o; return { body: readyBody }; } });
  assert.equal(seen.featureFlags.buyExecutionEnabled, true);
  assert.match(renderStockReadinessMarkdown(r), /AAPLc/);
});
test("the all-stock report is explicitly read-only", async () => {
  const r = await buildStockReadinessReport({ taker: TAKER, directory, prepare: async () => ({ body: readyBody }) });
  assert.equal(r.mode, "READ_ONLY");
  assert.equal(r.walletConnected, false);
  assert.equal(r.signingPerformed, false);
  assert.equal(r.broadcastPerformed, false);
});
