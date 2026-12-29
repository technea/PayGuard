import test from "node:test";
import assert from "node:assert/strict";
import { prepareStockBuyQuote } from "../src/stockshield-buy-preparation.mjs";
import {
  inspectZeroExQuote, evaluateBuyExecutability, parseDecimalAmount,
  BASE_USDC_ADDRESS, BUY_MAX_SLIPPAGE_BPS
} from "../src/zeroex-swap.mjs";
import { ZEROEX_ALLOWANCE_HOLDER_BASE, ZEROEX_SELECTORS } from "../src/zeroex-decoder.mjs";
import { ZEROEX_SETTLER_REGISTRY_BASE, ZEROEX_SETTLER_OWNER_OF_SELECTOR, ZEROEX_SETTLER_PREV_SELECTOR } from "../src/zeroex-settler-registry.mjs";

const STOCK = "0x1111111111111111111111111111111111111aaa";
const TAKER = "0x3333333333333333333333333333333333333333";
const SETTLER = "0x2222222222222222222222222222222222222222";
const AMOUNT = "25000000"; // 25 USDC
const pad = a => "0".repeat(24) + a.slice(2).toLowerCase();
const u256 = v => BigInt(v).toString(16).padStart(64, "0");
const settlerExecute = (recipient = TAKER, buyToken = STOCK, minAmountOut = "99000000000000000") => {
  // execute((address recipient,address buyToken,uint256 minAmountOut),bytes[] actions,bytes32)
  // The action payload is intentionally opaque; 0x documents DEX-specific action layouts as unstable.
  const actionArray = u256(1) + u256(32) + u256(4) + "deadbeef".padEnd(64, "0");
  return "0x1fff991f" + pad(recipient) + pad(buyToken) + u256(minAmountOut) + u256(160) + u256(0) + actionArray;
};
const exec = (token = BASE_USDC_ADDRESS, amount = AMOUNT, innerData = settlerExecute(), operator = SETTLER) => {
  const innerHex = innerData.slice(2);
  const innerLength = innerHex.length / 2;
  return ZEROEX_SELECTORS.ALLOWANCE_HOLDER_EXEC + pad(operator) + pad(token) + u256(amount) + pad(SETTLER) +
    u256(160) + u256(innerLength) + innerHex.padEnd(Math.ceil(innerHex.length / 64) * 64, "0");
};

const verifiedRegistry = (target = SETTLER) => ({
  status: "VERIFIED", verified: true, target,
  registryAddress: ZEROEX_SETTLER_REGISTRY_BASE, featureId: 2, chainId: "0x2105", blockNumber: "0x1234",
  registeredSettlerAddress: target, matchedBy: "ownerOf", deployment: "CURRENT",
  registryChecks: {
    ownerOf: { selector: ZEROEX_SETTLER_OWNER_OF_SELECTOR, signature: "ownerOf(uint256)", queried: true, result: target, matchesTarget: true },
    prev: { selector: ZEROEX_SETTLER_PREV_SELECTOR, signature: "prev(uint128)", queried: false, result: null, matchesTarget: false }
  }
});
// Open market: the firm 0x quote price must be within 5% of a fresh issuer NAV. NAV = 200.
const current = (over = {}) => ({
  status: "NO_DIVERGENCE_DETECTED", reference_price_usd: 200, reference_updated_at: new Date(Date.now() - 3600_000).toISOString(),
  freshness: { classification: "CURRENT" }, ...over
});

async function buy({ price = 200, oracle = current(), ack = false, decimals = 18 } = {}) {
  const tokens = 10n ** 18n * 1000n / BigInt(Math.round(price * 1000)); // 1 USDC at `price`
  const min = tokens * 99n / 100n;
  const { body } = await prepareStockBuyQuote({ stockAddress: STOCK, taker: TAKER, usdcAmount: "1", marketClosedPriceAcknowledged: ack, riskWarningsAcknowledged: ack }, {
    env: {}, featureFlags: { buyExecutionEnabled: true },
    proxy: async args => args.operation === "inspect"
      ? { status: 200, body: { evidence: { authenticity: { status: "VERIFIED", chain_id: 8453, token_address: STOCK, registered_asset: { address: STOCK, symbol: "TEST", decimals } },
          liquidity: {
  status: "VERIFIED",
  eligible_total_liquidity_usd: 250_000,
  source: "Aerodrome Base on-chain", verification_status: "ON_CHAIN_VERIFIED",
  policy: {
    normal_min_usd: 200_000,
    medium_min_usd: 100_000,
    high_min_usd: 10_000,
    low_min_usd: 0,
    low_tier_max_usdc: 1_000,
    normal_max_slippage_bps: 300,
    low_tier_max_slippage_bps: 300
  }
}, market_manipulation: { status: "VERIFIED" }, executable_exit: { status: "QUOTED", evidence: ["QUOTE_RETURNED_BY_ETH_CALL"] }, oracle } } }
      : { status: 200, body: { paused: false, buy_tax_pct: 0, sell_tax_pct: 0, status: "NO_CONTRACT_RISK_SIGNAL_DETECTED", token_address: STOCK, chain_id: 8453, evidence: ["TEST_CONTRACT_AUDIT_EVIDENCE"] } },
    quoteInspector: async params => {
      const payload = {
        liquidityAvailable: true, sellToken: BASE_USDC_ADDRESS, buyToken: STOCK, sellAmount: params.sellAmount,
        buyAmount: String(tokens), minBuyAmount: String(min), allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
        issues: { allowance: { actual: "0", spender: ZEROEX_ALLOWANCE_HOLDER_BASE }, balance: null, simulationIncomplete: false, invalidSourcesPassed: [] },
        transaction: { to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: exec(BASE_USDC_ADDRESS, params.sellAmount, settlerExecute(TAKER, STOCK, min)), value: "0", gas: "250000", gasPrice: "1000000" },
        route: { fills: [{ from: BASE_USDC_ADDRESS, to: STOCK, source: "Aerodrome_V3", proportionBps: "10000" }], tokens: [] }
      };
      return inspectZeroExQuote(params, { enabled: true, quoteEnabled: true, apiKey: "test-key",
        fetchImpl: async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), text: async () => JSON.stringify(payload), json: async () => payload }) });
    },
    settlerVerifier: async () => verifiedRegistry()
  });
  return body;
}
const navCheck = body => body.checks.find(item => item.id === "open_market_nav_price");

for (const price of [200, 209.9, 190.1]) {
  test(`open market: a quote price of ${price} is within 5% of NAV 200`, async () => {
    const body = await buy({ price });
    assert.equal(body.decision, "READY_FOR_USER_SIGNATURE", JSON.stringify(body.blockedBy));
    assert.equal(navCheck(body).status, "PASS");
  });
}

for (const price of [210.1, 189.9, 300, 100]) {
  test(`open market: a quote price of ${price} requires explicit acknowledgement`, async () => {
    const body = await buy({ price });
    assert.equal(body.decision, "WARNING");
    assert.ok(body.requiredAcknowledgements.includes("STOCKSHIELD_RISK_WARNINGS"));
    assert.ok(body.blockedBy.includes("open_market_nav_price"));
    assert.equal(body.transaction, null);
    assert.equal(body.approval.required, false);
  });
}

test("open market: explicit acknowledgement permits review of a price-gap warning", async () => {
  assert.equal((await buy({ price: 300, ack: true })).decision, "READY_FOR_USER_SIGNATURE");
});

for (const [label, options] of [
  ["missing NAV price", { oracle: current({ reference_price_usd: null }) }],
  ["zero NAV price", { oracle: current({ reference_price_usd: 0 }) }],
  ["missing NAV timestamp", { oracle: current({ reference_updated_at: null }) }],
  ["future NAV timestamp", { oracle: current({ reference_updated_at: new Date(Date.now() + 86400_000).toISOString() }) }],
  ["NAV marked overdue", { oracle: current({ freshness: { classification: "OVERDUE" } }) }],
  ["old NAV without a freshness verdict", { oracle: current({ freshness: undefined, reference_updated_at: new Date(Date.now() - 3 * 86400_000).toISOString() }) }],
  ["unknown token decimals", { decimals: null }]
]) {
  test(`open market: ${label} requires acknowledgement`, async () => {
    const body = await buy(options);
    assert.equal(body.decision, "WARNING");
    assert.equal(navCheck(body).status, "WARNING");
  });
}

test("open market: a stale oracle status is a warning requiring acknowledgement", async () => {
  const body = await buy({ oracle: current({ status: "ORACLE_STALE", freshness: { classification: "OVERDUE" } }) });
  assert.equal(body.decision, "WARNING");
  assert.equal(navCheck(body).status, "WARNING");
  assert.equal(body.transaction, null);
});
