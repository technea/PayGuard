import test from "node:test";
import assert from "node:assert/strict";
import { inspectZeroExQuote, evaluateBuyExecutability, BASE_USDC_ADDRESS } from "../src/zeroex-swap.mjs";
import { ZEROEX_ALLOWANCE_HOLDER_BASE, ZEROEX_SELECTORS } from "../src/zeroex-decoder.mjs";
import { ZEROEX_SETTLER_REGISTRY_BASE, ZEROEX_SETTLER_OWNER_OF_SELECTOR, ZEROEX_SETTLER_PREV_SELECTOR } from "../src/zeroex-settler-registry.mjs";
import { prepareStockBuyQuote } from "../src/stockshield-buy-preparation.mjs";

// Regression coverage: unknown liquidity is a visible warning, not a liquidity-only buy block.
// A firm 0x quote is still required, and both market-closed and liquidity warnings need acknowledgement.
const TAKER = "0x3333333333333333333333333333333333333333";
const SETTLER = "0x2222222222222222222222222222222222222222";
const AMOUNT = "20000000"; // 20 USDC
const NOW = Date.parse("2026-12-25T15:00:00Z"); // Christmas Day, US market closed
const STOCKS = {
  NVDAc: "0x1111111111111111111111111111111111111aaa",
  AAPLc: "0x4444444444444444444444444444444444444bbb"
};
const pad = a => "0".repeat(24) + a.slice(2).toLowerCase();
const u256 = v => BigInt(v).toString(16).padStart(64, "0");
const settlerExecute = (buyToken, minAmountOut) => {
  const actionArray = u256(1) + u256(32) + u256(4) + "deadbeef".padEnd(64, "0");
  return "0x1fff991f" + pad(TAKER) + pad(buyToken) + u256(minAmountOut) + u256(160) + u256(0) + actionArray;
};
const exec = (buyToken, amount, minAmountOut) => {
  const inner = settlerExecute(buyToken, minAmountOut).slice(2);
  return ZEROEX_SELECTORS.ALLOWANCE_HOLDER_EXEC + pad(SETTLER) + pad(BASE_USDC_ADDRESS) + u256(amount) + pad(SETTLER) +
    u256(160) + u256(inner.length / 2) + inner.padEnd(Math.ceil(inner.length / 64) * 64, "0");
};
const registry = () => ({
  status: "VERIFIED", verified: true, target: SETTLER,
  registryAddress: ZEROEX_SETTLER_REGISTRY_BASE, featureId: 2, chainId: "0x2105", blockNumber: "0x1234",
  registeredSettlerAddress: SETTLER, matchedBy: "ownerOf", deployment: "CURRENT",
  registryChecks: {
    ownerOf: { selector: ZEROEX_SETTLER_OWNER_OF_SELECTOR, signature: "ownerOf(uint256)", queried: true, result: SETTLER, matchesTarget: true },
    prev: { selector: ZEROEX_SETTLER_PREV_SELECTOR, signature: "prev(uint128)", queried: false, result: null, matchesTarget: false }
  }
});

// NAV 200 USD, 8 stock decimals. buyAmount chosen so the firm quote price is priceUsd.
const buyAmountFor = priceUsd => (BigInt(AMOUNT) * 10n ** 8n * 100n / (BigInt(Math.round(priceUsd * 100)) * 10n ** 6n)).toString();
async function quoteAt(stock, priceUsd) {
  const buyAmount = buyAmountFor(priceUsd);
  const minimum = (BigInt(buyAmount) * 99n / 100n).toString();
  const payload = {
    liquidityAvailable: true, sellToken: BASE_USDC_ADDRESS, buyToken: stock, sellAmount: AMOUNT,
    buyAmount, minBuyAmount: minimum, allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
    issues: { allowance: { actual: "0", spender: ZEROEX_ALLOWANCE_HOLDER_BASE }, balance: null, simulationIncomplete: false, invalidSourcesPassed: [] },
    transaction: { to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: exec(stock, AMOUNT, minimum), value: "0", gas: "250000", gasPrice: "1000000" },
    route: { fills: [{ source: "Uniswap_V3" }], tokens: [{ address: BASE_USDC_ADDRESS }, { address: stock }] }
  };
  return inspectZeroExQuote(
    { sellToken: BASE_USDC_ADDRESS, buyToken: stock, sellAmount: AMOUNT, taker: TAKER },
    { enabled: true, quoteEnabled: true, apiKey: "test-key", fetchImpl: async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), text: async () => JSON.stringify(payload), json: async () => payload }) }
  );
}

const heldFreshness = (over = {}) => ({
  classification: "HELD_MARKET_CLOSED", blocking_reason: "COINBASE_NAV_HELD_MARKET_CLOSED",
  age_seconds: 64800, open_market_seconds_since_update: 0, heartbeat_seconds: 86400, grace_seconds: 300,
  feed_window_open: false, ...over
});
function inspection(symbol, { liquidity = "VERIFIED", oracle, ...rest } = {}) {
  const stock = STOCKS[symbol];
  return { status: "VERIFIED", evidence: {
    authenticity: { status: "VERIFIED", chain_id: 8453, token_address: stock, registered_asset: { address: stock, symbol, decimals: 8 } },
    liquidity: typeof liquidity === "string"
      ? (liquidity === "VERIFIED" ? {"status":"VERIFIED","eligible_total_liquidity_usd":250000,"source":"Aerodrome Base on-chain","verification_status":"ON_CHAIN_VERIFIED","policy":{"normal_min_usd":200000,"medium_min_usd":100000,"high_min_usd":10000,"low_min_usd":0,"low_tier_max_usdc":1000,"normal_max_slippage_bps":300,"low_tier_max_slippage_bps":300}} : { status: liquidity })
      : liquidity,
    oracle: oracle || { status: "UNVERIFIED", reference_source: "Coinbase NAV", reference_updated_at: "2026-12-24T21:00:00Z", reference_price_usd: 200, freshness: heldFreshness() },
    market_manipulation: { status: "VERIFIED" }, executable_exit: { status: "QUOTED", evidence: ["QUOTE_RETURNED_BY_ETH_CALL"] },
    ...rest
  } };
}
const audit = (symbol, status = "NO_CONTRACT_RISK_SIGNAL_DETECTED") => ({
  status: 200, body: { paused: false, buy_tax_pct: 0, sell_tax_pct: 0, status, token_address: STOCKS[symbol], chain_id: 8453, evidence: ["TEST_CONTRACT_AUDIT_EVIDENCE"] }
});

async function decide(symbol, { priceUsd = 202, ack = false, insp = inspection(symbol), contractSecurity = audit(symbol) } = {}) {
  return evaluateBuyExecutability({
    stockAddress: STOCKS[symbol], sellAmount: AMOUNT, taker: TAKER, slippageBps: 100,
    inspection: insp, contractSecurity, quote: await quoteAt(STOCKS[symbol], priceUsd), settlerRegistry: registry(),
    marketClosedPriceAcknowledged: ack, lowLiquidityAcknowledged: ack, marketClosedPriceEnv: {}, now: NOW
  });
}
async function prepare(symbol, { priceUsd = 202, ack = false, insp = inspection(symbol), contractSecurity = audit(symbol) } = {}) {
  const calls = [];
  const result = await prepareStockBuyQuote(
    { stockAddress: STOCKS[symbol], taker: TAKER, usdcAmount: "20", marketClosedPriceAcknowledged: ack, riskWarningsAcknowledged: ack, lowLiquidityAcknowledged: ack },
    {
      proxy: async args => { calls.push(args.operation); return args.operation === "contractSecurity" ? contractSecurity : { status: 200, body: insp }; },
      quoteInspector: async () => { calls.push("quote"); return quoteAt(STOCKS[symbol], priceUsd); },
      settlerVerifier: async () => registry(),
      featureFlags: { buyExecutionEnabled: true },
      env: {}
    }
  );
  return { ...result, calls };
}
const status = (d, id) => d.checks.find(c => c.id === id)?.status;

for (const symbol of ["NVDAc", "AAPLc"]) {
  test(`${symbol} holiday + liquidity UNKNOWN: quote is available but both warnings need acknowledgement`, async () => {
    const r = await prepare(symbol, { insp: inspection(symbol, { liquidity: "UNVERIFIED" }) });
    assert.ok(r.calls.includes("quote"), "quote preparation must continue to a real 0x quote");
    assert.equal(r.body.phase, "quote-and-risk-gate");
    assert.equal(r.body.marketClosedPriceCheck?.status, "WARNING");
    assert.equal(r.body.marketClosedPriceCheck.navPriceUsd, 200);
    assert.equal(r.body.marketClosedPriceCheck.openMarketSecondsSinceUpdate, 0);
    assert.ok(r.body.requiredAcknowledgements.includes("MARKET_CLOSED_NAV_PRICE_WARNING"));
    assert.ok(r.body.requiredAcknowledgements.includes("LOW_LIQUIDITY_WARNING"));
    assert.ok(["LOW", "WARNING"].includes(status(r.body, "stock_liquidity")));
    assert.equal(r.body.decision, "WARNING", JSON.stringify({ blockedBy: r.body.blockedBy, checks: r.body.checks.filter(item => ["UNKNOWN", "FAIL", "WARNING"].includes(item.status)) }));
    assert.equal(r.body.executable, false);
    assert.equal(r.body.transaction, null);
    assert.ok(!r.body.blockedBy.includes("stock_liquidity"));
  });

  test(`${symbol} holiday + liquidity UNKNOWN: both explicit acknowledgements permit wallet review`, async () => {
    const r = await prepare(symbol, { ack: true, insp: inspection(symbol, { liquidity: "UNVERIFIED" }) });
    assert.equal(r.body.marketClosedPriceCheck?.status, "WARNING");
    assert.equal(r.body.marketClosedPriceCheck.acknowledged, true);
    assert.equal(status(r.body, "market_closed_nav_price_confirmation"), "PASS");
    assert.equal(status(r.body, "stock_liquidity"), "LOW");
    assert.deepEqual(r.body.requiredAcknowledgements, []);
    assert.equal(r.body.decision, "READY_FOR_USER_SIGNATURE");
    assert.equal(r.body.executable, true);
    assert.ok(r.body.transaction);
    assert.deepEqual(r.body.approval, { required: true, token: BASE_USDC_ADDRESS, spender: ZEROEX_ALLOWANCE_HOLDER_BASE, amount: AMOUNT, note: r.body.approval.note });
    assert.ok(!r.body.blockedBy.includes("stock_liquidity"));
  });

  test(`${symbol} holiday + liquidity PASS: unchanged WARNING then READY after acknowledgement`, async () => {
    const warn = await decide(symbol);
    assert.equal(warn.decision, "WARNING");
    assert.deepEqual(warn.requiredAcknowledgements, ["MARKET_CLOSED_NAV_PRICE_WARNING"]);
    const ready = await decide(symbol, { ack: true });
    assert.equal(ready.decision, "READY_FOR_USER_SIGNATURE", JSON.stringify(ready.checks.filter(c => c.status !== "PASS")));
    assert.equal(ready.executable, true);
  });

  test(`${symbol} holiday + liquidity UNKNOWN: excessive price deviation warns while unknown liquidity remains blocked`, async () => {
    for (const ack of [false, true]) {
      const d = await decide(symbol, { priceUsd: 212, ack, insp: inspection(symbol, { liquidity: "UNVERIFIED" }) });
      assert.equal(d.marketClosedPriceCheck.status, "WARNING");
      assert.equal(d.marketClosedPriceCheck.code, "MARKET_CLOSED_PRICE_DIFFERENCE_EXCEEDED");
      assert.equal(d.decision, ack ? "READY_FOR_USER_SIGNATURE" : "WARNING", JSON.stringify({ blockedBy: d.blockedBy, checks: d.checks.filter(item => ["UNKNOWN", "FAIL", "WARNING"].includes(item.status)) }));
      assert.equal(d.executable, ack);
      assert.equal(d.transaction === null, !ack);
      assert.ok(!d.blockedBy.includes("stock_liquidity"));
      if (!ack) {
        assert.ok(d.requiredAcknowledgements.includes("MARKET_CLOSED_NAV_PRICE_WARNING"));
        assert.ok(d.requiredAcknowledgements.includes("LOW_LIQUIDITY_WARNING"));
      } else assert.deepEqual(d.requiredAcknowledgements, []);
    }
  });

  test(`${symbol} holiday + liquidity UNKNOWN: stale NAV warns while unknown liquidity remains blocked`, async () => {
    const stale = inspection(symbol, { liquidity: "UNVERIFIED", oracle: {
      status: "UNVERIFIED", reference_source: "Coinbase NAV", reference_updated_at: "2026-12-18T21:00:00Z", reference_price_usd: 200,
      freshness: heldFreshness({ open_market_seconds_since_update: 90000 })
    } });
    const r = await prepare(symbol, { ack: true, insp: stale });
    assert.equal(r.body.marketClosedPriceCheck?.status, "WARNING");
    assert.equal(r.body.marketClosedPriceCheck.code, "MARKET_CLOSED_NAV_STALE_SINCE_LAST_SESSION");
    assert.equal(r.body.decision, "READY_FOR_USER_SIGNATURE");
    assert.equal(r.body.executable, true);
    assert.ok(!r.body.blockedBy.includes("stock_liquidity"));
  });

  test(`${symbol} holiday: missing last-session freshness evidence requires confirmation`, async () => {
    const noSession = inspection(symbol, { oracle: {
      status: "UNVERIFIED", reference_source: "Coinbase NAV", reference_updated_at: "2026-12-24T21:00:00Z", reference_price_usd: 200,
      freshness: { classification: "HELD_MARKET_CLOSED", blocking_reason: "COINBASE_NAV_HELD_MARKET_CLOSED" }
    } });
    const d = await decide(symbol, { ack: true, insp: noSession });
    assert.equal(d.marketClosedPriceCheck.status, "WARNING");
    assert.equal(d.marketClosedPriceCheck.code, "MARKET_CLOSED_NAV_SESSION_FRESHNESS_UNVERIFIED");
    assert.equal(d.executable, true);
    assert.equal(d.decision, "READY_FOR_USER_SIGNATURE");
  });

  test(`${symbol} market open: verified oracle and liquidity behave as before`, async () => {
    const open = inspection(symbol, { oracle: { status: "VERIFIED", reference_price_usd: 200, reference_updated_at: "2026-12-24T21:00:00Z", freshness: { classification: "CURRENT" },
      freshness: { classification: "CURRENT", blocking_reason: null, open_market_seconds_since_update: 0 } } });
    const d = await decide(symbol, { insp: open });
    assert.equal(d.decision, "READY_FOR_USER_SIGNATURE", JSON.stringify(d.checks.filter(c => c.status !== "PASS")));
    assert.equal(d.marketClosedPriceCheck, null);
    const unknownLiq = await prepare(symbol, { insp: inspection(symbol, { liquidity: "UNVERIFIED", oracle: { status: "VERIFIED" } }) });
    assert.equal(unknownLiq.calls.includes("quote"), true, "market-open liquidity UNKNOWN must still reach a real 0x quote");
    assert.equal(unknownLiq.body.decision, "WARNING");
    assert.ok(["LOW", "WARNING"].includes(status(unknownLiq.body, "stock_liquidity")));
  });

  test(`${symbol} holiday + liquidity UNKNOWN does not bypass liquidity risk, contract or manipulation checks`, async () => {
    const lowLiq = await prepare(symbol, { ack: true, insp: inspection(symbol, { liquidity: "LOW_LIQUIDITY" }) });
    assert.equal(lowLiq.calls.includes("quote"), true);
    assert.equal(lowLiq.body.decision, "READY_FOR_USER_SIGNATURE");
    assert.ok(!lowLiq.body.blockedBy.includes("stock_liquidity"));

    const badContract = await prepare(symbol, { ack: true, insp: inspection(symbol, { liquidity: "UNVERIFIED" }), contractSecurity: audit(symbol, "CONTRACT_SECURITY_RISK") });
    assert.equal(badContract.calls.includes("quote"), false);
    assert.ok(badContract.body.blockedBy.includes("stock_contract_security"));

    const missingContract = await prepare(symbol, { ack: true, insp: inspection(symbol, { liquidity: "UNVERIFIED" }), contractSecurity: { status: 503, body: {} } });
    assert.equal(missingContract.calls.includes("quote"), false);
    assert.ok(!missingContract.body.blockedBy.includes("stock_liquidity"));
    assert.ok(missingContract.body.blockedBy.includes("stock_contract_security"));
    assert.equal(status(missingContract.body, "stock_contract_security"), "UNKNOWN");

    const manipulation = await prepare(symbol, { ack: true, insp: inspection(symbol, { liquidity: "UNVERIFIED", market_manipulation: { status: "UNVERIFIED" } }) });
    assert.equal(manipulation.calls.includes("quote"), true);
    assert.ok(!manipulation.body.blockedBy.includes("stock_liquidity"));
    assert.equal(status(manipulation.body, "stock_market_manipulation"), "WARNING");

    const staleOracle = await decide(symbol, { ack: true, insp: inspection(symbol, { liquidity: "UNVERIFIED", oracle: {
      status: "ORACLE_STALE", reference_updated_at: "2026-12-24T21:00:00Z", reference_price_usd: 200, freshness: heldFreshness()
    } }) });
    assert.equal(staleOracle.executable, true);
    assert.ok(!staleOracle.blockedBy.includes("stock_liquidity"));
    // Held NAV is covered by the dedicated confirmation, not a duplicate risk acknowledgement.
    assert.equal(status(staleOracle, "stock_oracle"), "PASS");
    assert.equal(status(staleOracle, "market_closed_nav_price_confirmation"), "PASS");
  });
}
