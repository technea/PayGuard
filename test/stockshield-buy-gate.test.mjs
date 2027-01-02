import test from "node:test";
import assert from "node:assert/strict";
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
function zeroExPayload(over = {}) {
  return {
    liquidityAvailable: true, sellToken: BASE_USDC_ADDRESS, buyToken: STOCK, sellAmount: AMOUNT,
    buyAmount: "100000000000000000", minBuyAmount: "99000000000000000",
    allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
    issues: { allowance: { actual: "0", spender: ZEROEX_ALLOWANCE_HOLDER_BASE }, balance: null, simulationIncomplete: false, invalidSourcesPassed: [] },
    transaction: { to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: exec(), value: "0", gas: "250000", gasPrice: "1000000" },
    route: { fills: [{ source: "Uniswap_V3" }], tokens: [{ address: BASE_USDC_ADDRESS }, { address: STOCK }] },
    ...over
  };
}
const quoteFor = async (payload, amount = AMOUNT) => inspectZeroExQuote(
  { sellToken: BASE_USDC_ADDRESS, buyToken: STOCK, sellAmount: amount, taker: TAKER },
  { enabled: true, quoteEnabled: true, apiKey: "test-key", fetchImpl: async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), text: async () => JSON.stringify(payload), json: async () => payload }) }
);
const verifiedInspection = (over = {}) => ({
  status: "VERIFIED",
  evidence: {
    authenticity: { status: "VERIFIED", chain_id: 8453, token_address: STOCK, registered_asset: { address: STOCK, symbol: "TEST", decimals: 18 } },
    // 25 USDC buys 0.1 token in the fixture quote, so NAV 250 matches it.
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
}, oracle: { status: "VERIFIED", reference_price_usd: 250, reference_updated_at: "2026-12-24T21:00:00Z", freshness: { classification: "CURRENT" } }, market_manipulation: { status: "VERIFIED" }, executable_exit: { status: "QUOTED", evidence: ["QUOTE_RETURNED_BY_ETH_CALL"] },
    ...over
  }
});
const contractAudit = (status = "NO_CONTRACT_RISK_SIGNAL_DETECTED", tokenAddress = STOCK, chainId = 8453) => ({
  status: 200,
  body: { paused: false, buy_tax_pct: 0, sell_tax_pct: 0, status, token_address: tokenAddress, chain_id: chainId, evidence: ["TEST_CONTRACT_AUDIT_EVIDENCE"] }
});
async function decide({
  payload = zeroExPayload(), inspection = verifiedInspection(), contractSecurity = contractAudit(),
  ack = false, settlerRegistry = verifiedRegistry(), slippageBps = 100, amount = AMOUNT,
  marketClosedPriceAcknowledged = false, marketClosedPriceEnv = process.env, lowLiquidityAcknowledged = false, riskWarningsAcknowledged
} = {}) {
  return evaluateBuyExecutability({
    stockAddress: STOCK, sellAmount: amount, taker: TAKER, slippageBps,
    inspection, contractSecurity, quote: await quoteFor(payload, amount), settlerRegistry,
    riskWarningsAcknowledged: riskWarningsAcknowledged ?? ack, marketClosedPriceAcknowledged, marketClosedPriceEnv, lowLiquidityAcknowledged
  });
}
const status = (d, id) => d.checks.find(c => c.id === id)?.status;

test("parseDecimalAmount converts strictly and rejects bad input", () => {
  assert.equal(parseDecimalAmount("25", 6), "25000000");
  assert.equal(parseDecimalAmount("0.000001", 6), "1");
  for (const bad of ["", "0", "0.0", "-1", "1e3", "1.1234567", "abc", null, "1,5"]) assert.throws(() => parseDecimalAmount(bad, 6), bad);
});

test("all hard checks pass: READY_FOR_USER_SIGNATURE with exact-amount approval and the unsigned transaction", async () => {
  const d = await decide();
  assert.equal(d.executable, true, JSON.stringify(d.checks.filter(c => c.status !== "PASS")));
  assert.equal(d.decision, "READY_FOR_USER_SIGNATURE");
  assert.deepEqual(d.blockedBy, []);
  assert.equal(d.transaction.to, ZEROEX_ALLOWANCE_HOLDER_BASE);
  assert.equal(d.transaction.value, "0");
  assert.deepEqual(d.approval, { required: true, token: BASE_USDC_ADDRESS, spender: ZEROEX_ALLOWANCE_HOLDER_BASE, amount: AMOUNT, note: d.approval.note });
  assert.deepEqual(d.requiredAcknowledgements, []);
  assert.equal(status(d, "settler_output"), "PASS");
  assert.equal(status(d, "settler_registry"), "PASS");
  assert.equal(d.safetyProof, false);
  assert.ok(Date.parse(d.expiresAt) > Date.parse(d.quotedAt));
});

test("AllowanceHolder.exec operator is the verified Settler, not the taker", async () => {
  const normal = await decide();
  assert.equal(status(normal, "transaction_decoded"), "PASS");
  assert.equal(normal.executable, true);

  const wrongOperator = await decide({
    payload: zeroExPayload({
      transaction: {
        to: ZEROEX_ALLOWANCE_HOLDER_BASE,
        data: exec(BASE_USDC_ADDRESS, AMOUNT, settlerExecute(), TAKER),
        value: "0",
        gas: "250000"
      }
    })
  });
  assert.equal(status(wrongOperator, "transaction_decoded"), "FAIL");
  assert.equal(wrongOperator.executable, false);
});

test("unverified or mismatching stock contract blocks", async () => {
  for (const inspection of [null, verifiedInspection({ authenticity: { status: "UNVERIFIED" } }), verifiedInspection({ authenticity: { status: "VERIFIED", registered_asset: { address: "0x" + "9".repeat(40) } } })]) {
    const d = await decide({ inspection });
    assert.equal(d.executable, false);
    assert.equal(d.transaction, null);
    assert.ok(d.blockedBy.includes("stock_identity"));
  }
});

test("liquidity evidence is warning-only; NAV and manipulation signals require acknowledgement", async () => {
  const liquidity = await decide({
    inspection: verifiedInspection({ liquidity: { status: "RISK_DETECTED" } }),
    lowLiquidityAcknowledged: true,
    riskWarningsAcknowledged: true
  });
  assert.equal(liquidity.executable, true);
  assert.equal(status(liquidity, "stock_liquidity"), "LOW");
  assert.ok(!liquidity.blockedBy.includes("stock_liquidity"));
  for (const dim of ["oracle", "market_manipulation"]) {
    const d = await decide({ inspection: verifiedInspection({ [dim]: { status: "RISK_DETECTED" } }), ack: false });
    assert.equal(d.decision, "WARNING", dim);
    assert.ok(d.requiredAcknowledgements.includes("STOCKSHIELD_RISK_WARNINGS"));
    const acknowledged = await decide({ inspection: verifiedInspection({ [dim]: { status: "RISK_DETECTED" } }), ack: true });
    assert.equal(acknowledged.executable, true, dim);
  }
});

test("missing NAV and manipulation evidence warn; explicit acknowledgement permits wallet review", async () => {
  const inspection = verifiedInspection({ oracle: { status: "UNVERIFIED" }, market_manipulation: undefined });
  const pending = await decide({ inspection, ack: false });
  assert.equal(pending.executable, false);
  assert.equal(pending.decision, "WARNING");
  assert.equal(pending.transaction, null);
  assert.equal(status(pending, "stock_oracle"), "WARNING");
  assert.equal(status(pending, "stock_market_manipulation"), "WARNING");
  assert.ok(pending.requiredAcknowledgements.includes("STOCKSHIELD_RISK_WARNINGS"));

  const acknowledged = await decide({ inspection, ack: true });
  assert.equal(acknowledged.executable, true, JSON.stringify(acknowledged.checks.filter(c => c.status !== "PASS")));
  assert.equal(acknowledged.decision, "READY_FOR_USER_SIGNATURE");
  assert.equal(status(acknowledged, "risk_evidence_confirmation"), "PASS");
});

test("quote problems block: no liquidity, incomplete, tampered target, wrong token/amount, ETH value, insufficient balance", async () => {
  const cases = {
    quote_liquidity: zeroExPayload({ liquidityAvailable: false }),
    transaction_target: zeroExPayload({ transaction: { to: "0x" + "7".repeat(40), data: exec(), value: "0", gas: "1" } }),
    transaction_value: zeroExPayload({ transaction: { to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: exec(), value: "1000", gas: "1" } }),
    transaction_decoded: zeroExPayload({ transaction: { to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: exec(BASE_USDC_ADDRESS, "99999999"), value: "0", gas: "1" } }),
    quote_tokens: zeroExPayload({ buyToken: "0x" + "8".repeat(40) }),
    min_buy_amount: zeroExPayload({ minBuyAmount: "0" }),
    taker_balance: zeroExPayload({ issues: { allowance: null, balance: { token: BASE_USDC_ADDRESS, actual: "0", expected: AMOUNT }, simulationIncomplete: false, invalidSourcesPassed: [] } }),
    allowance_target: zeroExPayload({ allowanceTarget: "0x" + "6".repeat(40) })
  };
  for (const [id, payload] of Object.entries(cases)) {
    const d = await decide({ payload, ack: true });
    assert.equal(d.executable, false, id);
    assert.equal(d.transaction, null, id);
    assert.ok(d.blockedBy.length > 0, id);
    assert.ok(d.checks.some(c => c.status === "FAIL"), id);
  }
  const incomplete = await decide({ payload: zeroExPayload({ issues: { allowance: null, balance: null, simulationIncomplete: true, invalidSourcesPassed: [] } }) });
  assert.equal(incomplete.executable, false);
  assert.equal(status(incomplete, "simulation"), "UNKNOWN");
});

test("Settler recipient, buy token and minimum output are independently checked", async () => {
  const wrongRecipient = await decide({ payload: zeroExPayload({ transaction: { to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: exec(BASE_USDC_ADDRESS, AMOUNT, settlerExecute("0x4444444444444444444444444444444444444444")), value: "0", gas: "250000" } }) });
  assert.equal(wrongRecipient.executable, false);
  assert.ok(wrongRecipient.blockedBy.includes("settler_output"));

  const wrongBuyToken = await decide({ payload: zeroExPayload({ transaction: { to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: exec(BASE_USDC_ADDRESS, AMOUNT, settlerExecute(TAKER, "0x5555555555555555555555555555555555555555")), value: "0", gas: "250000" } }) });
  assert.equal(wrongBuyToken.executable, false);
  assert.ok(wrongBuyToken.blockedBy.includes("settler_output"));

  const weakMinOut = await decide({ payload: zeroExPayload({ transaction: { to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: exec(BASE_USDC_ADDRESS, AMOUNT, settlerExecute(TAKER, STOCK, "1")), value: "0", gas: "250000" } }) });
  assert.equal(weakMinOut.executable, false);
  assert.ok(weakMinOut.blockedBy.includes("settler_output"));
});

test("missing or unverified Settler registry evidence always blocks", async () => {
  for (const settlerRegistry of [null, { status: "UNKNOWN", verified: false, target: SETTLER }, { status: "BLOCKED", verified: false, target: SETTLER }]) {
    const result = await decide({ settlerRegistry });
    assert.equal(result.executable, false);
    assert.ok(result.blockedBy.includes("settler_registry"));
  }
});

test("a quote that omits the allowance property is incomplete and blocked", async () => {
  const payload = zeroExPayload({ issues: { balance: null, simulationIncomplete: false, invalidSourcesPassed: [] } });
  const quote = await quoteFor(payload);
  assert.equal(quote.normalized.issues.allowanceStatus, "MISSING");
  assert.ok(quote.reasonCodes.includes("MISSING_ALLOWANCE_ISSUE_INFO"));
  assert.equal(quote.dataStatus, "INCOMPLETE");
  const d = await decide({ payload, ack: true });
  assert.equal(d.executable, false);
  assert.ok(d.blockedBy.includes("quote_data"));
});

test("an unavailable quote provider fails closed", async () => {
  const quote = await inspectZeroExQuote({ sellToken: BASE_USDC_ADDRESS, buyToken: STOCK, sellAmount: AMOUNT, taker: TAKER }, { enabled: true, quoteEnabled: true, apiKey: "k", fetchImpl: async () => { throw new Error("network down"); } });
  const d = evaluateBuyExecutability({ stockAddress: STOCK, sellAmount: AMOUNT, taker: TAKER, slippageBps: 100, inspection: verifiedInspection(), quote, acknowledgeIncompleteEvidence: true });
  assert.equal(d.executable, false);
  assert.equal(d.transaction, null);
});

test("invalid inputs and excessive slippage block", async () => {
  assert.equal((await decide({ slippageBps: BUY_MAX_SLIPPAGE_BPS + 1 })).executable, false);
  assert.equal((await decide({ slippageBps: 1.5 })).executable, false);
  assert.equal((await decide({ amount: "0" })).executable, false);
  assert.equal(evaluateBuyExecutability({}).executable, false);
});

test("the gate never signs or sends: it is a pure function with no wallet or network access", () => {
  assert.equal(evaluateBuyExecutability.length <= 1, true);
  assert.equal(evaluateBuyExecutability({}).readOnly, true);
});

// ----- route: POST /api/stockshield/buy-quote -----
import http from "node:http";
import { requestHandler } from "../server.mjs";
async function post(body) {
  const server = http.createServer(requestHandler);
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/stockshield/buy-quote`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  } finally { await new Promise(r => server.close(r)); }
}

test("route validates input before any provider call", async () => {
  for (const body of [
    { stockAddress: STOCK, taker: TAKER, usdcAmount: "0" },
    { stockAddress: STOCK, taker: TAKER, usdcAmount: "1001" },
    { stockAddress: STOCK, taker: TAKER, usdcAmount: "5", slippageBps: 301 },
    { stockAddress: STOCK, taker: TAKER, usdcAmount: "5", slippageBps: "100" },
    { stockAddress: "nope", taker: TAKER, usdcAmount: "5" },
    { stockAddress: STOCK, taker: "0x123", usdcAmount: "5" }
  ]) {
    const r = await post(body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.body.decision, "BLOCKED");
  }
});

test("route needs no x402 payment and still returns no transaction without evidence", async () => {
  const saved = { a: process.env.STOCKSHIELD_BACKEND_URL, b: process.env.STOCKSHIELD_API_KEY, c: process.env.ZEROEX_API_KEY };
  delete process.env.STOCKSHIELD_BACKEND_URL; delete process.env.STOCKSHIELD_API_KEY; delete process.env.ZEROEX_API_KEY;
  try {
    const r = await post({ stockAddress: STOCK, taker: TAKER, usdcAmount: "5", acknowledgeIncompleteEvidence: true });
    assert.notEqual(r.status, 402);
    assert.equal(r.body.executable, false);
    assert.equal(r.body.decision, "BLOCKED");
    assert.equal(r.body.transaction, null);
    assert.equal(r.body.safetyProof, false);
  } finally {
    for (const [k, v] of [["STOCKSHIELD_BACKEND_URL", saved.a], ["STOCKSHIELD_API_KEY", saved.b], ["ZEROEX_API_KEY", saved.c]]) if (v !== undefined) process.env[k] = v;
  }
});


const heldMarketClosedInspection = (over = {}) => verifiedInspection({
  authenticity: { status: "VERIFIED", chain_id: 8453, token_address: STOCK, registered_asset: { address: STOCK, symbol: "TEST", decimals: 8 } },
  oracle: {
    status: "UNVERIFIED",
    reference_source: "Coinbase NAV",
    reference_updated_at: "2026-12-24T21:00:00Z",
    reference_price_usd: 200,
    freshness: { classification: "HELD_MARKET_CLOSED", blocking_reason: "COINBASE_NAV_HELD_MARKET_CLOSED", open_market_seconds_since_update: 0, heartbeat_seconds: 86400, grace_seconds: 300, feed_window_open: false }
  },
  ...over
});

function marketClosedPayload(sellAmount, buyAmount) {
  const minimum = (BigInt(buyAmount) * 99n / 100n).toString();
  return zeroExPayload({
    sellAmount,
    buyAmount,
    minBuyAmount: minimum,
    transaction: {
      to: ZEROEX_ALLOWANCE_HOLDER_BASE,
      data: exec(BASE_USDC_ADDRESS, sellAmount, settlerExecute(TAKER, STOCK, minimum)),
      value: "0",
      gas: "250000",
      gasPrice: "1000000"
    }
  });
}

test("market closed: firm 0x quote at exactly the 5% NAV limit returns WARNING until explicitly confirmed", async () => {
  const result = await decide({
    payload: marketClosedPayload("21000000", "10000000"),
    inspection: heldMarketClosedInspection(),
    amount: "21000000"
  });
  assert.equal(result.marketClosedPriceCheck.status, "WARNING");
  assert.equal(result.marketClosedPriceCheck.navPriceUsd, 200);
  assert.equal(result.marketClosedPriceCheck.quotePriceUsd, 210);
  assert.equal(result.marketClosedPriceCheck.priceDifferencePct, 5);
  assert.equal(result.marketClosedPriceCheck.maxPriceDifferencePct, 5);
  assert.equal(result.marketClosedPriceCheck.routePoolDataUsed, false);
  assert.equal(result.decision, "WARNING");
  assert.equal(result.executable, false);
  assert.equal(result.transaction, null);
  assert.deepEqual(result.requiredAcknowledgements, ["MARKET_CLOSED_NAV_PRICE_WARNING"]);
  assert.equal(status(result, "stock_oracle"), "PASS");
  assert.equal(status(result, "market_closed_nav_price_confirmation"), "WARNING");
});

test("market closed: a confirmed quote at the 5% boundary can proceed only when every other gate passes", async () => {
  const result = await decide({
    payload: marketClosedPayload("21000000", "10000000"),
    inspection: heldMarketClosedInspection(),
    amount: "21000000",
    marketClosedPriceAcknowledged: true
  });
  assert.equal(result.marketClosedPriceCheck.status, "WARNING");
  assert.equal(result.marketClosedPriceCheck.acknowledged, true);
  assert.equal(result.decision, "READY_FOR_USER_SIGNATURE");
  assert.equal(result.executable, true);
  assert.ok(result.transaction);
  assert.deepEqual(result.requiredAcknowledgements, []);
  assert.equal(status(result, "market_closed_nav_price_confirmation"), "PASS");
});

test("market closed: a firm quote more than 5% from NAV requires explicit confirmation", async () => {
  const result = await decide({
    payload: marketClosedPayload("21100000", "10000000"),
    inspection: heldMarketClosedInspection(),
    amount: "21100000",
    marketClosedPriceAcknowledged: true
  });
  assert.equal(result.marketClosedPriceCheck.status, "WARNING");
  assert.equal(result.marketClosedPriceCheck.code, "MARKET_CLOSED_PRICE_DIFFERENCE_EXCEEDED");
  assert.equal(result.executable, true);
  assert.equal(result.decision, "READY_FOR_USER_SIGNATURE");
});

test("market closed: operator may tighten the 5% setting but cannot configure a looser threshold", async () => {
  const payload = marketClosedPayload("21000000", "10000000");
  const inspection = heldMarketClosedInspection();
  const tighter = await decide({
    payload, inspection, amount: "21000000", marketClosedPriceAcknowledged: true,
    marketClosedPriceEnv: { STOCKSHIELD_MARKET_CLOSED_MAX_PRICE_DIFF_PCT: "4.99" }
  });
  assert.equal(tighter.marketClosedPriceCheck.status, "WARNING");
  const looser = await decide({
    payload, inspection, amount: "21000000", marketClosedPriceAcknowledged: true,
    marketClosedPriceEnv: { STOCKSHIELD_MARKET_CLOSED_MAX_PRICE_DIFF_PCT: "5.01" }
  });
  assert.equal(looser.marketClosedPriceCheck.status, "BLOCKED");
  assert.equal(looser.marketClosedPriceCheck.code, "MARKET_CLOSED_PRICE_LIMIT_INVALID");
});

test("market closed: hard contract security failures remain blocking after NAV acknowledgement", async () => {
  const result = await decide({
    payload: marketClosedPayload("21000000", "10000000"),
    inspection: heldMarketClosedInspection({ liquidity: { status: "LOW_LIQUIDITY" } }),
    contractSecurity: contractAudit("CONTRACT_SECURITY_RISK"),
    amount: "21000000",
    marketClosedPriceAcknowledged: true,
    lowLiquidityAcknowledged: true,
    riskWarningsAcknowledged: true
  });
  assert.equal(result.marketClosedPriceCheck.status, "WARNING");
  assert.equal(result.executable, false);
  assert.equal(result.transaction, null);
  assert.ok(result.blockedBy.includes("stock_contract_security"));
  assert.ok(!result.blockedBy.includes("stock_liquidity"));
  assert.ok(!result.blockedBy.includes("stock_oracle"));
});

test("market closed: stale/risk oracle status is a warning and explicit confirmation permits review", async () => {
  const result = await decide({
    payload: marketClosedPayload("21000000", "10000000"),
    inspection: heldMarketClosedInspection({ oracle: {
      status: "ORACLE_STALE",
      reference_source: "Coinbase NAV",
      reference_updated_at: "2026-12-24T21:00:00Z",
      reference_price_usd: 200,
      freshness: { classification: "HELD_MARKET_CLOSED", blocking_reason: "COINBASE_NAV_HELD_MARKET_CLOSED", open_market_seconds_since_update: 0, heartbeat_seconds: 86400, grace_seconds: 300, feed_window_open: false }
    } }),
    amount: "21000000",
    marketClosedPriceAcknowledged: true
  });
  assert.equal(result.marketClosedPriceCheck.status, "WARNING");
  assert.equal(result.executable, true);
  assert.equal(status(result, "stock_oracle"), "PASS");
});

test("sub-100K liquidity buy is HIGH risk warning-only, has no tier cap, and needs acknowledgement", async () => {
  const policy = {
    normal_min_usd: 100000, medium_min_usd: 100000, high_min_usd: 100000, low_min_usd: 0,
    low_risk_min_usd: 100000, high_risk_max_usd: 100000,
    low_tier_max_usdc: 1000, normal_max_slippage_bps: 300, low_tier_max_slippage_bps: 300
  };
  const buy = "100000000000000000";
  const min = "99500000000000000";
  const inspection = verifiedInspection({
    liquidity: { status: "LIQUIDITY_LOW_TIER", eligible_total_liquidity_usd: 50000, source: "Aerodrome Base on-chain", verification_status: "ON_CHAIN_VERIFIED", policy, evidence: ["LIQUIDITY_TIER_LOW"] }
  });
  const payload = zeroExPayload({
    buyAmount: buy,
    minBuyAmount: min,
    transaction: { to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: exec(BASE_USDC_ADDRESS, AMOUNT, settlerExecute(TAKER, STOCK, min)), value: "0", gas: "250000" }
  });
  const pending = await decide({ payload, inspection, slippageBps: 50 });
  assert.equal(pending.executable, false);
  assert.equal(pending.decision, "WARNING");
  assert.deepEqual(pending.requiredAcknowledgements, ["LOW_LIQUIDITY_WARNING"]);
  assert.equal(pending.transaction, null);
  assert.equal(pending.lowLiquidity.tier, "HIGH_RISK");
  assert.equal(pending.lowLiquidity.slippageBps, 50);
  assert.equal(pending.lowLiquidity.minAmountOut, min);
  assert.equal(pending.lowLiquidity.capUsdc, undefined);
  assert.match(pending.lowLiquidity.warning, /High Risk|Low Liquidity/);

  const ready = await decide({ payload, inspection, slippageBps: 50, lowLiquidityAcknowledged: true });
  assert.equal(ready.executable, true, JSON.stringify(ready.checks.filter(item => item.status !== "PASS" && item.status !== "LOW")));
  assert.equal(ready.decision, "READY_FOR_USER_SIGNATURE");
  assert.deepEqual(ready.requiredAcknowledgements, []);

  const largerSlippage = await decide({ payload, inspection, slippageBps: 100, lowLiquidityAcknowledged: true });
  assert.equal(largerSlippage.executable, true);
  assert.equal(status(largerSlippage, "low_liquidity_confirmation"), "PASS");
});

test("high depth warns on a bad price but blocks paused tokens and high transfer tax", async () => {
  const policy = {
    normal_min_usd: 200000, medium_min_usd: 100000, high_min_usd: 10000, low_min_usd: 0,
    low_tier_max_usdc: 1000, normal_max_slippage_bps: 300, low_tier_max_slippage_bps: 300
  };
  const deep = verifiedInspection({
    liquidity: {
      status: "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS",
      eligible_total_liquidity_usd: 900000,
      source: "Aerodrome Base on-chain", verification_status: "ON_CHAIN_VERIFIED",
      policy,
      evidence: ["REPORTED_LIQUIDITY_MEETS_CONFIGURED_MINIMUMS"]
    }
  });
  const clean = await decide({ inspection: deep, lowLiquidityAcknowledged: true });
  assert.equal(clean.executable, true, JSON.stringify(clean.checks.filter(item => item.status !== "PASS")));
  assert.equal(clean.lowLiquidity, null);

  const badPrice = verifiedInspection({
    liquidity: {
      status: "UNVERIFIED",
      eligible_total_liquidity_usd: 900000,
      failure_code: "PRICE_RATIO_ABOVE_THRESHOLD",
      failure_codes: ["PRICE_RATIO_ABOVE_THRESHOLD"],
      policy,
      evidence: ["PRICE_RATIO_ABOVE_THRESHOLD"]
    }
  });
  const priced = await decide({ inspection: badPrice, lowLiquidityAcknowledged: true });
  assert.equal(priced.executable, false);
  assert.equal(status(priced, "stock_liquidity"), "LOW");
  assert.ok(!priced.blockedBy.includes("stock_liquidity"));
  assert.equal(status(priced, "liquidity_price_gap"), "WARNING");

  const pausedAudit = contractAudit();
  pausedAudit.body.paused = true;
  pausedAudit.body.buy_tax_pct = 0;
  pausedAudit.body.sell_tax_pct = 0;
  const paused = await decide({ inspection: deep, contractSecurity: pausedAudit, lowLiquidityAcknowledged: true });
  assert.equal(paused.executable, false);
  assert.equal(status(paused, "token_restrictions"), "FAIL");

  const taxed = contractAudit();
  taxed.body.paused = false;
  taxed.body.buy_tax_pct = 5;
  taxed.body.sell_tax_pct = 0;
  const tax = await decide({ inspection: deep, contractSecurity: taxed, lowLiquidityAcknowledged: true });
  assert.equal(status(tax, "token_restrictions"), "FAIL");
  assert.equal(tax.executable, false);

  const modestTax = contractAudit();
  modestTax.body.paused = false;
  modestTax.body.buy_tax_pct = 1;
  modestTax.body.sell_tax_pct = 0;
  const pendingTax = await decide({ inspection: deep, contractSecurity: modestTax, lowLiquidityAcknowledged: true, ack: false });
  assert.equal(status(pendingTax, "token_restrictions"), "WARNING");
  assert.ok(pendingTax.requiredAcknowledgements.includes("STOCKSHIELD_RISK_WARNINGS"));
  const acknowledgedTax = await decide({ inspection: deep, contractSecurity: modestTax, lowLiquidityAcknowledged: true, ack: true });
  assert.equal(status(acknowledgedTax, "token_restrictions"), "WARNING");
  assert.equal(acknowledgedTax.executable, true);
});

