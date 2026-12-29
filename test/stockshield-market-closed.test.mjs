import test from "node:test";
import assert from "node:assert/strict";
import { createStockShieldTools } from "../src/mcp/stockshield-tools.mjs";
import { inspectZeroExPrice } from "../src/zeroex-swap.mjs";
import { ZEROEX_ALLOWANCE_HOLDER_BASE } from "../src/zeroex-decoder.mjs";
import { evaluateStockShieldSecurityGate } from "../src/stockshield-security-gate.mjs";
import { evaluateMarketClosedBuyPrice } from "../src/stockshield-market-closed-buy.mjs";

// A held (market-closed) NAV requires explicit acknowledgement; missing NAV remains a warning
// when a firm 0x quote price is available. 0x route fills do not supply per-pool address,
// price or liquidity: each route fill is only
// { from, to, source, proportionBps }. These tests feed quotes of that shape through the real
// 0x response normalizer.
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const STOCK = "0x1111111111111111111111111111111111111111";

const heldOracle = {
  status: "UNVERIFIED", reference_source: "Coinbase NAV", reference_updated_at: "2026-12-24T21:00:00Z",
  reference_price_usd: 200, dex_price_usd: 201,
  freshness: { classification: "HELD_MARKET_CLOSED", blocking_reason: "COINBASE_NAV_HELD_MARKET_CLOSED",
    age_seconds: 46800, open_market_seconds_since_update: 0, heartbeat_seconds: 86400, grace_seconds: 300 }
};

const response = (status, payload) => async () => ({
  ok: status === 200, status, headers: new Headers({ "content-type": "application/json" }),
  text: async () => JSON.stringify(payload), json: async () => payload
});

const zeroExPrice = (status = 200) => args => inspectZeroExPrice(args, {
  enabled: true, priceEnabled: true, apiKey: "test-key",
  fetchImpl: response(status, status === 200 ? {
    liquidityAvailable: true, sellToken: args.sellToken, buyToken: args.buyToken, sellAmount: args.sellAmount,
    buyAmount: "250000000000000000", minBuyAmount: "248750000000000000",
    allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
    issues: { allowance: { actual: "0", spender: ZEROEX_ALLOWANCE_HOLDER_BASE }, balance: null, simulationIncomplete: false, invalidSourcesPassed: [] },
    route: {
      fills: [
        { from: USDC, to: STOCK, source: "Aerodrome_V3", proportionBps: "6000" },
        { from: USDC, to: STOCK, source: "Aerodrome_V3", proportionBps: "4000" }
      ],
      tokens: [{ address: USDC, symbol: "USDC" }, { address: STOCK, symbol: "AAPLc" }]
    }
  } : { name: "TOKEN_NOT_AUTHORIZED_BY_PROVIDER", message: "rejected" })
});

function calculator(priceInspector) {
  return createStockShieldTools({
    now: () => new Date("2026-12-25T10:00:00Z"),
    proxy: async args => {
      if (args.operation === "search") return { status: 200, body: args.query === "AAPLc"
        ? { status: "MATCH_FOUND", matches: [{ symbol: "AAPLc", name: "Apple (Coinbase)", contract_address: STOCK, chain_id: 8453 }] }
        : { status: "NOT_FOUND", matches: [] } };
      if (args.operation === "authenticity") return { status: 200, body: { status: "VERIFIED", chain_id: 8453, token_address: args.address, registered_asset: { address: args.address } } };
      if (args.operation === "inspect") return { status: 200, body: { evidence: { oracle: heldOracle } } };
      return { status: 200, body: { status: "AVAILABLE", price_usd: 1, price_source: "fixture" } };
    },
    priceInspector,
    walletStateReader: async () => ({ status: "OBSERVED", chainId: 8453, inputTokenDecimals: 6, outputTokenDecimals: 18, gasPrice: { gwei: 0.001, status: "OBSERVED" }, errors: [] }),
    tokenSecurityInspector: async () => ({ verdict: "PASS", riskLevel: "LOW", dataStatus: "AVAILABLE", findings: [] }),
    spotPriceFetcher: async () => ({ status: "UNAVAILABLE" })
  }).find(item => item.name === "calculate_pre_transaction_safety");
}

const swap = { transactionType: "swap", chainId: 8453, inputAmount: 50, inputAssetSymbol: "USDC", outputAssetSymbol: "AAPLc", fallbackAcknowledged: true };

function assertHeldReview(result) {
  assert.equal(result.decision, "REVIEW");
  assert.ok(result.warnings.includes("STOCK_ORACLE_NOT_VERIFIED"), result.warnings.join(","));
  assert.equal(result.live_observations.stockOracle.verified, false);
  assert.equal(result.live_observations.stockOracle.marketClosedFallback, undefined);
}

for (const [label, input] of [
  ["50 USDC", {}],
  ["0.5 USDC", { inputAmount: 0.5 }],
  ["5,000,000 USDC", { inputAmount: 5_000_000 }],
  ["50 USDC with slippage omitted", { slippageBps: undefined }]
]) {
  test(`market closed: ${label} with a real-shape 0x quote is blocked as an unverified oracle`, async () => {
    assertHeldReview(await calculator(zeroExPrice()).run({ ...swap, ...input }));
  });
}

test("market closed: a rejected 0x quote still blocks on the oracle, even with a caller-supplied output", async () => {
  assertHeldReview(await calculator(zeroExPrice(422)).run({ ...swap, quotedOutputAmount: 0.25 }));
});

test("market closed with missing NAV shows the firm 0x quote price and requires acknowledgement", () => {
  const inspection = {
    evidence: {
      oracle: {
        status: "UNVERIFIED",
        reference_source: "Coinbase issuer NAV",
        reference_updated_at: "2026-12-29T12:00:00Z",
        reference_price_usd: null,
        freshness: {
          classification: "HELD_MARKET_CLOSED",
          blocking_reason: "COINBASE_NAV_HELD_MARKET_CLOSED",
          open_market_seconds_since_update: 0,
          heartbeat_seconds: 86400,
          grace_seconds: 300,
          feed_window_open: false
        }
      },
      authenticity: { registered_asset: { address: STOCK, decimals: 8 } }
    }
  };
  const result = evaluateMarketClosedBuyPrice({
    inspection,
    stockAddress: STOCK,
    expectedSellAmount: "200000000",
    quote: { normalized: {
      sellToken: USDC, buyToken: STOCK, sellAmount: "200000000", buyAmount: "100000000"
    } },
    now: Date.parse("2026-12-29T13:00:00Z")
  });
  assert.equal(result.status, "WARNING");
  assert.equal(result.code, "MARKET_CLOSED_NAV_PRICE_UNAVAILABLE");
  assert.equal(result.navPriceUsd, null);
  assert.equal(result.quotePriceUsd, 200);
  assert.equal(result.priceDifferencePct, null);
  assert.equal(result.routePoolDataUsed, false);
});

test("market closed without a valid firm 0x quote remains blocked even when NAV is missing", () => {
  const inspection = {
    evidence: {
      oracle: { status: "UNVERIFIED", reference_price_usd: null,
        freshness: { classification: "HELD_MARKET_CLOSED", blocking_reason: "COINBASE_NAV_HELD_MARKET_CLOSED", open_market_seconds_since_update: 0,
          heartbeat_seconds: 86400, grace_seconds: 300, feed_window_open: false } },
      authenticity: { registered_asset: { address: STOCK, decimals: 8 } }
    }
  };
  const result = evaluateMarketClosedBuyPrice({
    inspection, stockAddress: STOCK, quote: { normalized: {} }, now: Date.parse("2026-12-29T13:00:00Z")
  });
  assert.equal(result.status, "BLOCKED");
  assert.equal(result.code, "MARKET_CLOSED_FIRM_QUOTE_PRICE_UNAVAILABLE");
});

const gate = quote => evaluateStockShieldSecurityGate({
  stockAddress: STOCK,
  inspection: { evidence: {
    authenticity: { status: "VERIFIED", chain_id: 8453, token_address: STOCK, registered_asset: { address: STOCK, symbol: "AAPLc" } },
    liquidity: {
  status: "VERIFIED",
  eligible_total_liquidity_usd: 250_000,
  source: "Aerodrome Base on-chain", verification_status: "ON_CHAIN_VERIFIED",
  policy: {
    normal_min_usd: 200_000,
    low_min_usd: 0,
    low_tier_max_usdc: 100,
    normal_max_slippage_bps: 300,
    low_tier_max_slippage_bps: 50
  }
}, market_manipulation: { status: "VERIFIED" }, executable_exit: { status: "QUOTED", evidence: ["QUOTE_RETURNED_BY_ETH_CALL"] }, oracle: heldOracle
  } },
  contractSecurity: { status: 200, body: { paused: false, buy_tax_pct: 0, sell_tax_pct: 0, status: "NO_CONTRACT_RISK_SIGNAL_DETECTED", token_address: STOCK, chain_id: 8453, evidence: ["TEST_CONTRACT_AUDIT_EVIDENCE"] } },
  quote, sellAmount: "50000000", slippageBps: 50, fallbackAcknowledged: true
});
const oracleCheck = result => result.checks.find(check => check.id === "stock_oracle").status;

test("market closed: the trade gate marks the held oracle as an acknowledgement warning", async () => {
  const result = gate(await zeroExPrice()({ chainId: "8453", sellToken: USDC, buyToken: STOCK, sellAmount: "50000000" }));
  assert.equal(result.status, "WARNING");
  assert.equal(oracleCheck(result), "WARNING");
});

test("market closed: pool figures placed on a quote do not suppress the NAV warning", () => {
  const fill = source => ({ source, liquidityUsd: 100_000, priceUsd: 200 });
  const result = gate({ dataStatus: "AVAILABLE", normalized: { route: { fills: [fill("a"), fill("b")] } } });
  assert.equal(result.status, "WARNING");
  assert.deepEqual(result.warningIds, ["stock_oracle"]);
});
