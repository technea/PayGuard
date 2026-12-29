import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inspectZeroExQuote, evaluateBuyExecutability, BASE_USDC_ADDRESS } from "../src/zeroex-swap.mjs";
import { proveZeroSlippageUniswapV3DirectPayout } from "../src/zeroex-settler-abi.mjs";
import { ZEROEX_ALLOWANCE_HOLDER_BASE, ZEROEX_SELECTORS } from "../src/zeroex-decoder.mjs";
import { ZEROEX_SETTLER_REGISTRY_BASE, ZEROEX_SETTLER_OWNER_OF_SELECTOR, ZEROEX_SETTLER_PREV_SELECTOR } from "../src/zeroex-settler-registry.mjs";

const AAPLC = "0xb200000000000000000000c2e324d24d7eecd1fb";
const TAKER = "0x0881e4c7b81dc36fc4fc1c82ce0e97bbb0134f93";
const SETTLER = "0x7130a552999c7e2cae6b38f9336e90c457abd47d";
const OTHER_SETTLER = "0x1111111111111111111111111111111111111111";
const META = JSON.parse(readFileSync(new URL("./fixtures/aaplc-live-quote-meta.json", import.meta.url), "utf8"));
const pad = address => "0".repeat(24) + address.slice(2).toLowerCase();
const u256hex = value => BigInt(value).toString(16).padStart(64, "0");

function loadInner(label) {
  return readFileSync(new URL(`./fixtures/aaplc-usdc-${label}-settler-execute.hex`, import.meta.url), "utf8").trim();
}

function word(params, byteOffset) {
  return BigInt("0x" + params.slice(byteOffset * 2, byteOffset * 2 + 64));
}

function lastAction(inner) {
  const params = inner.slice(10);
  const actionsOffset = Number(word(params, 96));
  const count = Number(word(params, actionsOffset));
  const headStart = actionsOffset + 32;
  const relative = Number(word(params, headStart + (count - 1) * 32));
  const actionStart = headStart + relative;
  const actionLength = Number(word(params, actionStart));
  const payloadByte = actionStart + 32;
  return { hexStart: 10 + payloadByte * 2, actionLength, lengthWordHex: 10 + actionStart * 2 };
}

function splice(inner, hexStart, hexLength, replacement) {
  return inner.slice(0, hexStart) + replacement + inner.slice(hexStart + hexLength);
}

function exec(innerData, sellAmount, settler = SETTLER) {
  const innerHex = innerData.slice(2);
  const innerLength = innerHex.length / 2;
  return ZEROEX_SELECTORS.ALLOWANCE_HOLDER_EXEC + pad(settler) + pad(BASE_USDC_ADDRESS) + u256hex(sellAmount) + pad(settler) +
    u256hex(160) + u256hex(innerLength) + innerHex.padEnd(Math.ceil(innerHex.length / 64) * 64, "0");
}

function registry(settler = SETTLER) {
  return {
    status: "VERIFIED", verified: true, target: settler,
    registryAddress: ZEROEX_SETTLER_REGISTRY_BASE, featureId: 2, chainId: "0x2105", blockNumber: "0x1234",
    registeredSettlerAddress: settler, matchedBy: "ownerOf", deployment: "CURRENT",
    registryChecks: {
      ownerOf: { selector: ZEROEX_SETTLER_OWNER_OF_SELECTOR, signature: "ownerOf(uint256)", queried: true, result: settler, matchesTarget: true },
      prev: { selector: ZEROEX_SETTLER_PREV_SELECTOR, signature: "prev(uint128)", queried: false, result: null, matchesTarget: false }
    }
  };
}

async function decide(inner, { sellAmount, minBuyAmount, settler = SETTLER } = {}) {
  const body = {
    liquidityAvailable: true,
    sellToken: BASE_USDC_ADDRESS,
    buyToken: AAPLC,
    sellAmount,
    buyAmount: minBuyAmount,
    minBuyAmount,
    allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
    issues: { allowance: null, balance: null, simulationIncomplete: false, invalidSourcesPassed: [] },
    transaction: { to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: exec(inner, sellAmount, settler), value: "0", gas: "250000", gasPrice: "1000000" },
    route: { fills: [{ source: "Uniswap_V3" }], tokens: [{ address: BASE_USDC_ADDRESS }, { address: AAPLC }] }
  };
  const quote = await inspectZeroExQuote(
    { sellToken: BASE_USDC_ADDRESS, buyToken: AAPLC, sellAmount, taker: TAKER },
    { enabled: true, quoteEnabled: true, apiKey: "test-key", fetchImpl: async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), text: async () => JSON.stringify(body), json: async () => body }) }
  );
  const decision = evaluateBuyExecutability({
    stockAddress: AAPLC,
    sellAmount,
    taker: TAKER,
    slippageBps: 100,
    inspection: {
      status: "VERIFIED",
      evidence: {
        authenticity: { status: "VERIFIED", chain_id: 8453, token_address: AAPLC, registered_asset: { address: AAPLC, symbol: "AAPLc", decimals: 8 } },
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
},
        // NAV matches the fixture quote; these tests are about the Settler proofs.
        oracle: { status: "VERIFIED", reference_price_usd: Number(sellAmount) * 100 / Number(minBuyAmount), reference_updated_at: new Date().toISOString() },
        market_manipulation: { status: "VERIFIED" }, executable_exit: { status: "QUOTED", evidence: ["QUOTE_RETURNED_BY_ETH_CALL"] }
      }
    },
    contractSecurity: { status: 200, body: { paused: false, buy_tax_pct: 0, sell_tax_pct: 0, status: "NO_CONTRACT_RISK_SIGNAL_DETECTED", token_address: AAPLC, chain_id: 8453, evidence: ["TEST"] } },
    quote,
    settlerRegistry: registry(settler)
  });
  return { quote, decision };
}

function status(decision, id) {
  return decision.checks.find(check => check.id === id)?.status;
}

const quoteByLabel = Object.fromEntries(META.map(item => [item.label, item]));

for (const label of ["001", "002"]) {
  const meta = quoteByLabel[label];
  test(`real AAPLc ${Number(meta.sellAmount) / 1e6} USDC zero-slippage quote reaches an unsigned transaction`, async () => {
    const inner = loadInner(label);
    const proof = proveZeroSlippageUniswapV3DirectPayout(inner, {
      settler: SETTLER, taker: TAKER, buyToken: AAPLC, minBuyAmount: meta.minBuyAmount
    });
    assert.equal(proof.ok, true, proof.reason);
    assert.equal(proof.forkId, 0);
    assert.equal(proof.recipient, TAKER);
    assert.equal(proof.buyToken, AAPLC);
    assert.equal(proof.amountOutMin, meta.minBuyAmount);
    assert.equal(proof.payloadBytes, 228);
    const { quote, decision } = await decide(inner, meta);
    assert.equal(quote.reasonCodes.includes("QUOTE_PARAM_MISMATCH"), false);
    assert.equal(quote.reasonCodes.includes("SETTLER_EXECUTION_ENVELOPE_UNVERIFIED"), false);
    assert.equal(decision.executable, true, JSON.stringify(decision.checks.filter(check => check.status !== "PASS")));
    assert.equal(decision.decision, "READY_FOR_USER_SIGNATURE");
    assert.equal(decision.transaction.to, ZEROEX_ALLOWANCE_HOLDER_BASE);
    assert.match(decision.transaction.data, /^0x[0-9a-f]+$/);
    assert.equal(decision.transaction.value, "0");
    for (const check of decision.checks) assert.equal(check.status, "PASS", check.id + " " + check.detail);
  });
}

test("real AAPLc 1 USDC quote keeps the filled AllowedSlippage and does not use the direct-payout exception", async () => {
  const meta = quoteByLabel["100"];
  const inner = loadInner("100");
  const proof = proveZeroSlippageUniswapV3DirectPayout(inner, {
    settler: SETTLER, taker: TAKER, buyToken: AAPLC, minBuyAmount: meta.minBuyAmount
  });
  assert.equal(proof.ok, false);
  assert.equal(proof.reason, "NOT_ZERO_TUPLE");
  const { quote, decision } = await decide(inner, meta);
  assert.equal(quote.decodedTransaction.decoded.settlerExecute.directPayout, null);
  assert.equal(quote.decodedTransaction.decoded.settlerExecute.recipient, TAKER);
  assert.equal(quote.decodedTransaction.decoded.settlerExecute.buyToken, AAPLC);
  assert.equal(quote.decodedTransaction.decoded.settlerExecute.minAmountOut, meta.minBuyAmount);
  assert.equal(status(decision, "settler_output"), "PASS");
  assert.equal(status(decision, "quote_consistency"), "PASS");
  assert.equal(decision.executable, true, JSON.stringify(decision.checks.filter(check => check.status !== "PASS")));
  assert.ok(decision.transaction?.data);
});

test("fork 49, wrong recipient, low minimum, wrong stock, inexact length and a non-allowlisted settler stay blocked", async () => {
  const meta = quoteByLabel["001"];
  const inner = loadInner("001");
  const span = lastAction(inner);
  const cases = [
    ["fork 49", splice(inner, span.hexStart + 184 * 2, 2, "31"), "FORK_NOT_ALLOWLISTED"],
    ["recipient", splice(inner, span.hexStart + 4 * 2 + 24, 40, "2222222222222222222222222222222222222222"), "RECIPIENT_MISMATCH"],
    ["minimum", splice(inner, span.hexStart + 100 * 2, 64, u256hex(1)), "MIN_OUTPUT_BELOW_QUOTE"],
    ["stock", splice(inner, span.hexStart + 208 * 2, 40, "4200000000000000000000000000000000000006"), "BUY_TOKEN_MISMATCH"],
    ["path length", splice(inner, span.hexStart + 132 * 2, 64, u256hex(63)), "PATH_LENGTH_NOT_EXACT"]
  ];
  for (const [name, tampered, reason] of cases) {
    const proof = proveZeroSlippageUniswapV3DirectPayout(tampered, {
      settler: SETTLER, taker: TAKER, buyToken: AAPLC, minBuyAmount: meta.minBuyAmount
    });
    assert.equal(proof.ok, false, name);
    assert.equal(proof.reason, reason, name);
    const { quote, decision } = await decide(tampered, meta);
    assert.equal(quote.reasonCodes.includes("QUOTE_PARAM_MISMATCH"), true, name);
    assert.equal(status(decision, "settler_output"), "FAIL", name);
    assert.equal(status(decision, "quote_consistency"), "FAIL", name);
    assert.equal(decision.executable, false, name);
    assert.equal(decision.transaction, null, name);
  }

  const foreign = proveZeroSlippageUniswapV3DirectPayout(inner, {
    settler: OTHER_SETTLER, taker: TAKER, buyToken: AAPLC, minBuyAmount: meta.minBuyAmount
  });
  assert.equal(foreign.reason, "SETTLER_NOT_ALLOWLISTED");
  const { decision } = await decide(inner, { ...meta, settler: OTHER_SETTLER });
  assert.equal(status(decision, "settler_output"), "FAIL");
  assert.equal(decision.executable, false);
  assert.equal(decision.transaction, null);
});
