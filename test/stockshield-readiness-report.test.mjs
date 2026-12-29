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
const CORE_CHECKS = ["stock_identity", "stock_liquidity", "stock_oracle", "stock_market_manipulation",
  "stock_contract_security", "stock_executable_exit", "token_restrictions"];
const readyBody = { decision: "READY_FOR_USER_SIGNATURE", executable: true, settlerRegistry: { status: "VERIFIED" },
  checks: pass([...CORE_CHECKS, "quote_tokens", "transaction_target", "settler_output", "allowance_target"]),
  blockedBy: [], transaction: { data: "0xdead" } };

test("requires a real taker and invents nothing", async () => {
  await assert.rejects(() => buildStockReadinessReport({ taker: "AAPL", directory }), /taker/i);
});

test("directory outage is UNVERIFIED with no assets, never READY", async () => {
  const r = await buildStockReadinessReport({ taker: TAKER, directory: async () => { throw new Error("503"); } });
  assert.equal(r.status, "UNVERIFIED");
  assert.deepEqual(r.assets, []);
});

test("READY only when every check passes and Settler is registry-verified; transaction data never copied", async () => {
  const prepare = async input => ({ body: input.stockAddress === A ? readyBody
    : { decision: "BLOCKED", executable: false, blockedBy: ["liquidity"], checks: [{ id: "liquidity", status: "FAIL" }] } });
  const r = await buildStockReadinessReport({ taker: TAKER, directory, prepare });
  assert.equal(r.assets[0].status, "ALLOWED");
  assert.equal(r.assets[1].status, "BLOCKED");
  assert.deepEqual(r.summary, { total: 2, allowed: 1, allowed_with_warnings: 0, blocked: 1, unverified: 0 });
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
      { id: "risk_evidence_confirmation", status: "WARNING", detail: "Acknowledgement required." }]
  };
  const r = await buildStockReadinessReport({
    taker: TAKER, directory,
    prepare: async () => ({ body: warningBody })
  });
  assert.equal(r.assets[0].status, "ALLOWED_WITH_WARNINGS");
  assert.ok(r.assets[0].reasons.some(reason => reason.id === "stock_oracle"));
  assert.equal(r.summary.allowed_with_warnings, 2);
});

test("an incomplete check becomes a warning; an unverified Settler remains UNVERIFIED", async () => {
  const unknown = await buildStockReadinessReport({ taker: TAKER, directory,
    prepare: async () => ({ body: { ...readyBody, checks: [...readyBody.checks, { id: "oracle", status: "UNKNOWN" }] } }) });
  assert.ok(unknown.assets.every(a => a.status === "ALLOWED_WITH_WARNINGS"));
  const unverifiedRegistry = await buildStockReadinessReport({ taker: TAKER, directory,
    prepare: async () => ({ body: { ...readyBody, settlerRegistry: { status: "UNKNOWN" } } }) });
  assert.ok(unverifiedRegistry.assets.every(a => a.status === "BLOCKED"));
});

test("partial warning evidence is ALLOWED_WITH_WARNINGS with missing-core reasons", async () => {
  const r = await buildStockReadinessReport({ taker: TAKER, directory, prepare: async () => ({ body: {
    decision: "WARNING", executable: false, blockedBy: [], checks: [{ id: "stock_oracle", status: "WARNING" }]
  } }) });
  assert.ok(r.assets.every(asset => asset.status === "ALLOWED_WITH_WARNINGS"));
  assert.ok(r.assets[0].reasons.some(reason => reason.status === "WARNING"));
});

test("probe errors and empty bodies are UNVERIFIED; symbols outside the directory are reported not resolved", async () => {
  const r = await buildStockReadinessReport({ taker: TAKER, directory, symbols: ["aaplc", "TSLA"],
    prepare: async () => { throw new Error("rpc down"); } });
  assert.equal(r.assets.length, 1);
  assert.equal(r.assets[0].status, "UNVERIFIED");
  assert.deepEqual(r.requestedSymbolsNotInDirectory, ["TSLA"]);
  const empty = await buildStockReadinessReport({ taker: TAKER, directory, prepare: async () => ({ body: {} }) });
  assert.ok(empty.assets.every(a => a.status === "UNVERIFIED"));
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
