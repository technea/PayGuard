import test from "node:test";
import assert from "node:assert/strict";
import { prepareStockBuyQuote } from "../src/stockshield-buy-preparation.mjs";
import { assertReadyBuyGate } from "../public/assets/js/stock-buy-wallet.mjs";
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
// --- Market-closed buy. Route fills use the real 0x v2 shape: { from, to, source, proportionBps }. ---
const NAV = 200;
const units = usdc => String(Math.round(usdc * 1e6));

function payload(amount, { price = 201 } = {}) {
  const buy = BigInt(amount) * 10n ** 12n * 1000n / BigInt(Math.round(price * 1000));
  return {
    liquidityAvailable: true, sellToken: BASE_USDC_ADDRESS, buyToken: STOCK, sellAmount: amount,
    buyAmount: String(buy), minBuyAmount: String(buy * 99n / 100n),
    allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
    issues: { allowance: { actual: "0", spender: ZEROEX_ALLOWANCE_HOLDER_BASE }, balance: null, simulationIncomplete: false, invalidSourcesPassed: [] },
    transaction: { to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: exec(BASE_USDC_ADDRESS, amount, settlerExecute({ minAmountOut: buy * 99n / 100n })), value: "0", gas: "250000", gasPrice: "1000000" },
    route: {
      fills: [{ from: BASE_USDC_ADDRESS, to: STOCK, source: "Aerodrome_V3", proportionBps: "10000" }],
      tokens: [{ address: BASE_USDC_ADDRESS, symbol: "USDC" }, { address: STOCK, symbol: "TEST" }]
    }
  };
}

const held = (over = {}) => ({
  status: "UNVERIFIED", reference_price_usd: NAV, reference_updated_at: "2026-12-24T21:00:00Z",
  freshness: { classification: "HELD_MARKET_CLOSED", blocking_reason: "COINBASE_NAV_HELD_MARKET_CLOSED" }, ...over
});

async function buy({ usdc = "50", price, oracle = held(), ack = false, allow = true, evidence = {}, quoteFails = false, slippageBps, env = {}, decimals = 18 } = {}) {
  let quoteCalls = 0;
  const result = await prepareStockBuyQuote(
    { stockAddress: STOCK, taker: TAKER, usdcAmount: usdc, ...(slippageBps === undefined ? {} : { slippageBps }), ...(ack ? { marketClosedAcknowledged: true } : {}) },
    {
      env, allowMarketClosedBuy: allow, featureFlags: { buyExecutionEnabled: true },
      proxy: async args => args.operation === "inspect"
        ? { status: 200, body: { evidence: {
            authenticity: { status: "VERIFIED", registered_asset: { address: STOCK, symbol: "TEST", decimals } },
            liquidity: { status: "VERIFIED" }, market_manipulation: { status: "VERIFIED" }, oracle, ...evidence } } }
        : { status: 200, body: { status: "NO_CONTRACT_RISK_SIGNAL_DETECTED", token_address: STOCK, chain_id: 8453, evidence: ["TEST_CONTRACT_AUDIT_EVIDENCE"] } },
      quoteInspector: async params => {
        quoteCalls += 1;
        const body = quoteFails ? { name: "TOKEN_NOT_AUTHORIZED_BY_PROVIDER" } : payload(params.sellAmount, { price });
        return inspectZeroExQuote(params, { enabled: true, quoteEnabled: true, apiKey: "test-key",
          fetchImpl: async () => ({ ok: !quoteFails, status: quoteFails ? 422 : 200, headers: new Headers({ "content-type": "application/json" }), text: async () => JSON.stringify(body), json: async () => body }) });
      },
      settlerVerifier: async () => verifiedRegistry()
    }
  );
  return { ...result, quoteCalls };
}
const oracleCheck = body => body.checks.find(c => c.id === "stock_oracle");

test("market closed without confirmation: warns with NAV, quote price and difference, and returns no transaction", async () => {
  const { body } = await buy();
  assert.equal(body.decision, "CONFIRMATION_REQUIRED");
  assert.equal(body.executable, false);
  assert.equal(body.transaction, null);
  assert.equal(body.approval.required, false);
  assert.equal(body.securityGate.status, "WARNING");
  assert.equal(body.marketClosed.referencePriceUsd, 200);
  assert.equal(body.marketClosed.referenceUpdatedAt, "2026-12-24T21:00:00Z");
  assert.ok(Math.abs(body.marketClosed.quotePriceUsd - 201) < 0.001);
  assert.ok(Math.abs(body.marketClosed.differencePct - 0.5) < 0.001);
  assert.equal(body.marketClosed.maxDifferencePct, 5);
  assert.match(body.marketClosed.message, /market is closed.*stale.*may differ/i);
});

for (const usdc of ["0.1", "0.5", "50"]) {
  test(`market closed with confirmation: ${usdc} USDC is parsed exactly and can be signed with a warning`, async () => {
    const { body } = await buy({ usdc, ack: true });
    assert.equal(body.decision, "READY_FOR_USER_SIGNATURE", JSON.stringify(body.blockedBy));
    assert.equal(body.quote.sellAmount, units(Number(usdc)));
    assert.equal(oracleCheck(body).status, "WARNING");
    assert.equal(body.marketClosed.acknowledged, true);
    assert.deepEqual(body.warnings, ["MARKET_CLOSED_STALE_REFERENCE"]);
    assertReadyBuyGate(body, { walletAddress: TAKER, stockAddress: STOCK, sellAmountAtomic: units(Number(usdc)) });
  });
}

test("market closed: 5,000,000 USDC is over the per-order cap", async () => {
  const result = await buy({ usdc: "5000000", ack: true });
  assert.equal(result.statusCode, 400);
  assert.match(result.body.error, /1000 USDC/);
  assert.equal(result.quoteCalls, 0);
});

test("market closed: the slippage cap and the 100 bps default are unchanged", async () => {
  assert.equal((await buy({ ack: true, slippageBps: 301 })).statusCode, 400);
  assert.equal((await buy({ ack: true })).body.quote.slippageBps, 100);
});

for (const price of [211, 189]) {
  test(`market closed: a quote price of ${price} against NAV 200 is over the limit and blocks even when confirmed`, async () => {
    const { body } = await buy({ price, ack: true });
    assert.equal(body.decision, "BLOCKED");
    assert.equal(body.transaction, null);
    assert.equal(oracleCheck(body).status, "FAIL");
    assert.match(oracleCheck(body).detail, /limit/);
  });
}

test("market closed: the limit is configurable and an invalid value falls back to 5%", async () => {
  const at = async value => (await buy({ price: 206, ack: true, env: { STOCKSHIELD_MARKET_CLOSED_MAX_PRICE_DIFF_PCT: value } })).body.decision;
  assert.equal(await at("2"), "BLOCKED");
  assert.equal(await at("4"), "READY_FOR_USER_SIGNATURE");
  for (const bad of ["abc", "-1", "0", "11"]) assert.equal(await at(bad), "READY_FOR_USER_SIGNATURE", bad);
});

test("market closed: a missing reference price, quote or token decimals still blocks", async () => {
  for (const options of [{ oracle: held({ reference_price_usd: null }) }, { oracle: held({ reference_updated_at: null }) }, { quoteFails: true }, { decimals: null }]) {
    const { body } = await buy({ ack: true, ...options });
    assert.equal(body.decision, "BLOCKED", JSON.stringify(options));
    assert.equal(body.transaction, null);
  }
});

test("market closed: every other check still hard-blocks before a quote is requested", async () => {
  for (const evidence of [{ liquidity: { status: "UNVERIFIED" } }, { market_manipulation: { status: "RISK_DETECTED" } }]) {
    const result = await buy({ ack: true, evidence });
    assert.equal(result.body.decision, "BLOCKED");
    assert.equal(result.quoteCalls, 0);
  }
});

test("only a held reference qualifies, and only for callers that opt in", async () => {
  for (const oracle of [held({ status: "ORACLE_STALE" }), held({ status: "PRICE_ORACLE_RISK" }),
    held({ freshness: { classification: "CARRIED_OVER_CLOSURE" } }), held({ freshness: { classification: "OVERDUE" } })]) {
    assert.equal((await buy({ ack: true, oracle })).body.decision, "BLOCKED");
  }
  assert.equal((await buy({ ack: true, allow: false })).body.decision, "BLOCKED");
});

test("an open market is unaffected", async () => {
  const oracle = { status: "NO_DIVERGENCE_DETECTED", reference_price_usd: NAV };
  const { body } = await buy({ oracle });
  assert.equal(body.decision, "READY_FOR_USER_SIGNATURE");
  assert.equal(body.marketClosed, null);
  assert.deepEqual(body.warnings, []);
});

test("the wallet helper refuses an unconfirmed or unrelated warning", async () => {
  const { body } = await buy({ ack: true });
  const expected = { walletAddress: TAKER, stockAddress: STOCK, sellAmountAtomic: units(50) };
  assert.throws(() => assertReadyBuyGate({ ...body, marketClosed: { ...body.marketClosed, acknowledged: false } }, expected), /Every critical/);
  assert.throws(() => assertReadyBuyGate({ ...body, checks: [...body.checks, { id: "simulation", status: "WARNING" }] }, expected), /Every critical/);
});
