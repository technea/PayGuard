import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateMarketClosedFallback,
  isHeldMarketClosedReference
} from "../src/stockshield-market-fallback.mjs";

const STOCK = "0x1111111111111111111111111111111111111111";

function heldInspection(overrides = {}) {
  return {
    evidence: {
      oracle: {
        status: "UNVERIFIED",
        reference_price_usd: 200,
        dex_price_usd: 201,
        freshness: {
          classification: "HELD_MARKET_CLOSED",
          blocking_reason: "COINBASE_NAV_HELD_MARKET_CLOSED"
        },
        ...overrides
      }
    }
  };
}

function routePriceQuote(mainRoute = true) {
  return {
    dataStatus: "AVAILABLE",
    normalized: {
      route: {
        fills: [
          { source: "pool-a", liquidityUsd: 100_000, priceUsd: 199.5 },
          { source: "pool-b", liquidityUsd: 75_000, priceUsd: 200.5 },
          ...(mainRoute ? [{ source: "main-pool", liquidityUsd: 500_000, priceUsd: 201 }] : [])
        ]
      }
    }
  };
}

test("normal held-market fallback passes with deep route pools and explicit confirmation", () => {
  const inspection = heldInspection();
  assert.equal(isHeldMarketClosedReference(inspection), true);
  const pending = evaluateMarketClosedFallback({
    inspection,
    quote: routePriceQuote(),
    sellAmount: "50000000",
    slippageBps: 25,
    fallbackAcknowledged: false
  });
  assert.equal(pending.status, "CONFIRMATION_REQUIRED");
  assert.match(pending.reason, /explicit user confirmation/i);

  const warning = evaluateMarketClosedFallback({
    inspection,
    quote: routePriceQuote(),
    sellAmount: "50000000",
    slippageBps: 25,
    fallbackAcknowledged: true
  });
  assert.equal(warning.status, "WARNING");
  assert.equal(warning.deepPoolCount, 3);
  assert.equal(warning.maxOrderUsd, 100);
  assert.equal(warning.maxSlippageBps, 50);
});

test("manipulated main pool is blocked and thin route pools are ignored", () => {
  const inspection = heldInspection({ dex_price_usd: 240 });
  const result = evaluateMarketClosedFallback({
    inspection,
    quote: routePriceQuote(),
    sellAmount: "50000000",
    slippageBps: 25,
    fallbackAcknowledged: true
  });
  assert.equal(result.status, "BLOCKED");
  assert.match(result.reason, /manipulated|disagrees/);

  const thinInspection = heldInspection();
  const thinQuote = {
    dataStatus: "AVAILABLE",
    normalized: { route: { fills: [
      { source: "pool-a", liquidityUsd: 49_999, priceUsd: 199 },
      { source: "pool-b", liquidityUsd: 10_000, priceUsd: 200 }
    ] } }
  };
  const thin = evaluateMarketClosedFallback({ inspection: thinInspection, quote: thinQuote, sellAmount: "1000000", slippageBps: 25, fallbackAcknowledged: true });
  assert.equal(thin.status, "BLOCKED");
  assert.match(thin.reason, /fewer than two real deep pools|thin or implausibly priced/);
});

test("provider outage is retryable and unavailable rather than a manipulation signal", () => {
  const inspection = heldInspection({ provider_error_type: "GOPLUS_RATE_LIMIT" });
  const result = evaluateMarketClosedFallback({
    inspection,
    quote: routePriceQuote(),
    sellAmount: "50000000",
    slippageBps: 25,
    fallbackAcknowledged: true
  });
  assert.equal(result.status, "UNAVAILABLE");
  assert.equal(result.retryable, true);
  assert.doesNotMatch(result.reason, /manipulated|risk detected/i);
  assert.match(result.reason, /retry/i);
});
