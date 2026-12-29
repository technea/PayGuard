import test from "node:test";
import assert from "node:assert/strict";
import { createStockShieldTools } from "../src/mcp/stockshield-tools.mjs";
import { calculatePreTransactionSafety } from "../src/mcp/pre-transaction-calculator.mjs";

const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const AAPLC = "0x1111111111111111111111111111111111111111";
const OTHER = "0x2222222222222222222222222222222222222222";

const goodSecurity = { verdict: "PASS", riskLevel: "LOW", dataStatus: "AVAILABLE", findings: [] };
const unindexed = { verdict: "UNVERIFIED", riskLevel: "UNKNOWN", dataStatus: "EMPTY_RESULT", reasonCodes: ["UNINDEXED_TOKEN"], findings: [] };

function build({ searchFor, priceInspector, security = () => goodSecurity, market = { status: 200, body: { status: "AVAILABLE", price_usd: 1, price_source: "fixture" } },
  oracle = { status: "NO_DIVERGENCE_DETECTED", reference_source: "Coinbase NAV", reference_updated_at: "2026-12-22T10:00:00Z",
    freshness: { classification: "CURRENT", blocking_reason: null, age_seconds: 0, open_market_seconds_since_update: 0, heartbeat_seconds: 86400, grace_seconds: 300 } },
  inspectStatus = 200 } = {}) {
  const quotes = [];
  const tool = createStockShieldTools({
    now: () => new Date("2026-12-22T10:00:00Z"),
    proxy: async args => {
      if (args.operation === "search") return searchFor(args.query);
      if (args.operation === "authenticity") return { status: 200, body: { status: "VERIFIED", chain_id: 8453, token_address: args.address, registered_asset: { address: args.address } } };
      if (args.operation === "market") return market;
      if (args.operation === "inspect") return { status: inspectStatus, body: inspectStatus === 200 ? { evidence: { oracle } } : {} };
      return { status: 404, body: {} };
    },
    priceInspector: priceInspector || (async args => { quotes.push(args); return { provider: "0x-v2", dataStatus: "UNAVAILABLE", reasonCodes: ["PROVIDER_REJECTED_REQUEST"], normalized: null }; }),
    walletStateReader: async () => ({ status: "OBSERVED", chainId: 8453, inputTokenDecimals: 6, outputTokenDecimals: 18, gasPrice: { gwei: 0.001, status: "OBSERVED" }, errors: [] }),
    tokenSecurityInspector: async args => security(args),
    spotPriceFetcher: async () => ({ status: "UNAVAILABLE" })
  }).find(item => item.name === "calculate_pre_transaction_safety");
  return { tool, quotes };
}

const stockSearch = query => query === "AAPLc"
  ? { status: 200, body: { status: "MATCH_FOUND", matches: [{ symbol: "AAPLc", name: "Apple (Coinbase)", contract_address: AAPLC, chain_id: 8453 }] } }
  : { status: 200, body: { status: "NOT_FOUND", matches: [] } };

const swap = { transactionType: "swap", chainId: 8453, inputAmount: 1, inputAssetSymbol: "USDC", outputAssetSymbol: "AAPLc" };

test("a missing quote stays fail-closed and is never reported as safe", async () => {
  const { tool } = build({ searchFor: stockSearch });
  const result = await tool.run(swap);
  assert.equal(result.safety_assessment, "REVIEW");
  assert.equal(result.execution_performed, false);
  assert.equal(result.live_observations.zeroExPrice.dataStatus, "UNAVAILABLE");
  assert.equal(result.decision, "BLOCK");
  assert.ok(result.extra.blocking_reasons.includes("OUTPUT_QUOTE_NOT_PROVIDED"));
  assert.ok(result.sources.some(source => source.operation === "zeroex_live_price" && source.state !== "OBSERVED"));
});

test("an incomplete provider response is not treated as a live quote", async () => {
  const { tool } = build({ searchFor: stockSearch, priceInspector: async args => ({
    provider: "0x-v2", dataStatus: "AVAILABLE",
    normalized: { sellToken: args.sellToken, buyToken: args.buyToken, sellAmount: args.sellAmount, liquidityAvailable: true }
  }) });
  const result = await tool.run(swap);
  assert.ok(result.sources.some(source => source.operation === "zeroex_live_price" && source.state === "AVAILABLE"));
  assert.ok(!result.sources.some(source => source.operation === "zeroex_live_price" && source.state === "OBSERVED"));
  assert.equal(result.safety_assessment, "REVIEW");
});

test("missing GoPlus coverage is labelled unknown and forces REVIEW", async () => {
  const { tool } = build({ searchFor: stockSearch, security: args => args.contractAddress === AAPLC ? unindexed : goodSecurity });
  const result = await tool.run(swap);
  const aapl = result.live_observations.tokenSecurity.find(item => item.tokenAddress === AAPLC);
  assert.equal(aapl.coverage, "NOT_COVERED_BY_PROVIDER");
  assert.equal(aapl.missingEvidenceIsNotSafe, true);
  assert.equal(aapl.verdict, "UNVERIFIED");
  assert.equal(result.safety_assessment, "REVIEW");
  assert.ok(result.extra.warnings.includes("TOKEN_SECURITY_EVIDENCE_INCOMPLETE"));
  assert.ok(result.limitations.some(text => /missing security evidence is unknown, not safe/.test(text)));
});

test("caller-supplied audit evidence is labelled and cannot override missing security evidence", async () => {
  const { tool } = build({ searchFor: stockSearch, security: () => unindexed });
  const result = await tool.run({ ...swap, contractAuditStatus: "VERIFIED" });
  assert.equal(result.live_observations.evidenceProvenance.contractAudit, "CALLER_SUPPLIED");
  assert.ok(result.sources.some(source => source.operation === "contract_audit" && source.state === "CALLER_SUPPLIED"));
  assert.ok(result.limitations.some(text => /caller-supplied and was not independently verified/.test(text)));
  assert.equal(result.safety_assessment, "REVIEW");
});

test("without caller audit evidence the audit stays NOT_CHECKED", async () => {
  const { tool } = build({ searchFor: stockSearch });
  const result = await tool.run(swap);
  assert.equal(result.live_observations.evidenceProvenance.contractAudit, "NOT_CHECKED");
});

test("stale or missing NAV reference prices never become a verified price", async () => {
  const { tool } = build({ searchFor: stockSearch, market: { status: 200, body: { status: "STALE", price_usd: 190, price_source: "chainlink-nav" } } });
  const result = await tool.run(swap);
  assert.notEqual(result.safety_assessment, "SAFE");
  assert.ok(!result.sources.some(source => source.operation === "output_asset_usd_price" && source.state === "OBSERVED" && source.evidence_status === "STALE"));
  assert.equal(result.execution_performed, false);
});


test("calculator decision is PASS only with complete evidence, and BLOCKs a position over budget", () => {
  const clean = { transactionType: "transfer", chainId: 8453, inputAmount: 100, inputAssetSymbol: "USDC", inputAssetPriceUsd: 1,
    gasUnits: 50000, gasPriceGwei: 0.01, nativeTokenPriceUsd: 3000, protocolFeeUsd: 0,
    tokenIdentityStatus: "VERIFIED", contractAuditStatus: "NO_CONTRACT_RISK_SIGNAL_DETECTED", spenderStatus: "VERIFIED" };
  assert.equal(calculatePreTransactionSafety(clean).decision, "PASS");
  assert.equal(calculatePreTransactionSafety({ ...clean, spenderStatus: "UNKNOWN" }).decision, "REVIEW");
  const over = calculatePreTransactionSafety({ ...clean, riskBudgetUsd: 5, stopLossPct: 3, gapRiskPct: 10 });
  assert.equal(over.decision, "BLOCK");
  assert.equal(over.position_risk.estimated_loss_usd, 10);
  assert.equal(over.position_risk.max_position_usd, 50);
  assert.equal(calculatePreTransactionSafety({ ...clean, stopLossPct: 3 }).decision, "REVIEW");
});


test("Coinbase tokenized-stock swaps require a current clean issuer NAV oracle", async () => {
  const { tool } = build({ searchFor: stockSearch });
  const result = await tool.run(swap);
  assert.equal(result.live_observations.stockOracle.status, "NO_DIVERGENCE_DETECTED");
  assert.equal(result.live_observations.stockOracle.classification, "CURRENT");
  assert.equal(result.live_observations.stockOracle.verified, true);
  assert.ok(!result.extra.warnings.includes("STOCK_ORACLE_NOT_VERIFIED"));
});

test("overdue Coinbase NAV is a warning while the missing executable quote still blocks", async () => {
  const { tool } = build({ searchFor: stockSearch, oracle: {
    status: "ORACLE_STALE", reference_source: "Coinbase NAV", reference_updated_at: "2026-12-20T10:00:00Z",
    freshness: { classification: "OVERDUE", blocking_reason: "COINBASE_NAV_STALE", age_seconds: 259200, open_market_seconds_since_update: 172800, heartbeat_seconds: 86400, grace_seconds: 300 }
  }});
  const result = await tool.run(swap);
  assert.equal(result.decision, "BLOCK");
  assert.ok(result.extra.warnings.includes("STOCK_ORACLE_STALE"));
  assert.ok(!result.extra.blocking_reasons.includes("STOCK_ORACLE_STALE"));
  assert.equal(result.live_observations.stockOracle.verified, false);
});

test("market-closed held NAV is a warning while the missing executable quote still blocks", async () => {
  const { tool } = build({ searchFor: stockSearch, oracle: {
    status: "UNVERIFIED", reference_source: "Coinbase NAV", reference_updated_at: "2026-12-22T10:00:00Z",
    freshness: { classification: "HELD_MARKET_CLOSED", blocking_reason: "COINBASE_NAV_HELD_MARKET_CLOSED", age_seconds: 3600, open_market_seconds_since_update: 0, heartbeat_seconds: 86400, grace_seconds: 300 }
  }});
  const result = await tool.run(swap);
  assert.equal(result.decision, "BLOCK");
  assert.ok(result.extra.warnings.includes("STOCK_ORACLE_NOT_VERIFIED"));
  assert.ok(!result.extra.blocking_reasons.includes("STOCK_ORACLE_NOT_VERIFIED"));
});

test("missing StockShield oracle response is a warning while the missing quote blocks", async () => {
  const { tool } = build({ searchFor: stockSearch, inspectStatus: 503 });
  const result = await tool.run(swap);
  assert.equal(result.decision, "BLOCK");
  assert.ok(result.extra.warnings.includes("STOCK_ORACLE_EVIDENCE_UNAVAILABLE"));
  assert.ok(!result.extra.blocking_reasons.includes("STOCK_ORACLE_EVIDENCE_UNAVAILABLE"));
});


test("legacy ORACLE_STALE response maps read marker to COINBASE_NAV_STALE and derives timestamp age only", async () => {
  const { tool } = build({ searchFor: stockSearch, oracle: {
    status: "ORACLE_STALE", reference_source: "Coinbase Tokenized Stocks API (Official NAV)",
    reference_updated_at: "2026-12-22T09:59:00Z", evidence: ["COINBASE_NAV_READ"]
  }});
  const result = await tool.run(swap);
  const oracle = result.live_observations.stockOracle;
  assert.equal(result.decision, "BLOCK"); // The missing executable 0x quote remains a hard block.
  assert.ok(result.extra.warnings.includes("STOCK_ORACLE_STALE"));
  assert.ok(!result.extra.blocking_reasons.includes("STOCK_ORACLE_STALE"));
  assert.equal(oracle.status, "ORACLE_STALE");
  assert.equal(oracle.classification, "UNKNOWN");
  assert.equal(oracle.freshnessMetadataStatus, "MISSING");
  assert.equal(oracle.ageSeconds, 60);
  assert.equal(oracle.ageSecondsSource, "REFERENCE_TIMESTAMP_DELTA");
  assert.equal(oracle.blockingReason, "COINBASE_NAV_STALE");
  assert.equal(oracle.verified, false);
  assert.ok(result.review_reasons.includes("STOCK_ORACLE_STALE"));
});

test("missing schedule freshness never turns a nominal clean oracle into a PASS", async () => {
  const { tool } = build({ searchFor: stockSearch, oracle: {
    status: "NO_DIVERGENCE_DETECTED", reference_source: "Coinbase NAV",
    reference_updated_at: "2026-12-22T09:00:00Z", evidence: ["PRICE_DIVERGENCE_WITHIN_CONFIGURED_THRESHOLD"]
  }});
  const result = await tool.run(swap);
  const oracle = result.live_observations.stockOracle;
  assert.equal(result.decision, "BLOCK"); // The missing executable 0x quote remains a hard block.
  assert.ok(result.extra.warnings.includes("STOCK_ORACLE_NOT_VERIFIED"));
  assert.ok(!result.extra.blocking_reasons.includes("STOCK_ORACLE_NOT_VERIFIED"));
  assert.equal(oracle.classification, "UNKNOWN");
  assert.equal(oracle.freshnessMetadataStatus, "MISSING");
  assert.equal(oracle.verified, false);
  assert.equal(oracle.ageSeconds, 3600);
  assert.ok(result.review_reasons.includes("STOCK_ORACLE_NOT_VERIFIED"));
});
