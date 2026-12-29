import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  inspectZeroExQuote, evaluateBuyExecutability,
  BASE_USDC_ADDRESS
} from "../src/zeroex-swap.mjs";
import { decodeZeroExSettlerExecute } from "../src/zeroex-settler-abi.mjs";
import { ZEROEX_ALLOWANCE_HOLDER_BASE, ZEROEX_SELECTORS } from "../src/zeroex-decoder.mjs";
import { ZEROEX_SETTLER_REGISTRY_BASE, ZEROEX_SETTLER_OWNER_OF_SELECTOR, ZEROEX_SETTLER_PREV_SELECTOR } from "../src/zeroex-settler-registry.mjs";

// Real Base AllowanceHolder -> Settler execute() calldata observed on chain
// (tx 0xfac9b29d749175321ec374615d4c2b52d589d8209b550842ae92d77935070fbd).
// Layout: execute((address recipient, address buyToken, uint256 minAmountOut), bytes[] actions, bytes32 zid)
// selector 0x1fff991f, static AllowedSlippage inline, actions offset 160.
const REAL_INNER = readFileSync(new URL("./fixtures/base-settler-allowance-holder-execute.hex", import.meta.url), "utf8").trim();
const REAL_ZERO_SLIPPAGE = readFileSync(new URL("./fixtures/base-settler-zero-slippage-execute.hex", import.meta.url), "utf8").trim();

const AAPLC = "0xb200000000000000000000c2e324d24d7eecd1fb";
const TAKER = "0x3333333333333333333333333333333333333333";
const SETTLER = "0x7130a552999c7e2cae6b38f9336e90c457abd47d";
const AMOUNT = "25000000";
const MIN_BUY = "99000000000000000";
const pad = a => "0".repeat(24) + a.slice(2).toLowerCase();
const u256 = v => BigInt(v).toString(16).padStart(64, "0");

function withSlippage(inner, { recipient, buyToken, minAmountOut } = {}) {
  let hex = inner.slice(2).toLowerCase();
  const params = hex.slice(8);
  const replaceWord = (wordIndex, word) => {
    const start = 8 + wordIndex * 64;
    hex = hex.slice(0, start) + word + hex.slice(start + 64);
  };
  if (recipient) replaceWord(0, pad(recipient));
  if (buyToken) replaceWord(1, pad(buyToken));
  if (minAmountOut !== undefined) replaceWord(2, u256(minAmountOut));
  return "0x" + hex;
}

function exec(innerData) {
  const innerHex = innerData.slice(2);
  const innerLength = innerHex.length / 2;
  return ZEROEX_SELECTORS.ALLOWANCE_HOLDER_EXEC + pad(SETTLER) + pad(BASE_USDC_ADDRESS) + u256(AMOUNT) + pad(SETTLER) +
    u256(160) + u256(innerLength) + innerHex.padEnd(Math.ceil(innerHex.length / 64) * 64, "0");
}

const verifiedRegistry = () => ({
  status: "VERIFIED", verified: true, target: SETTLER,
  registryAddress: ZEROEX_SETTLER_REGISTRY_BASE, featureId: 2, chainId: "0x2105", blockNumber: "0x1234",
  registeredSettlerAddress: SETTLER, matchedBy: "ownerOf", deployment: "CURRENT",
  registryChecks: {
    ownerOf: { selector: ZEROEX_SETTLER_OWNER_OF_SELECTOR, signature: "ownerOf(uint256)", queried: true, result: SETTLER, matchesTarget: true },
    prev: { selector: ZEROEX_SETTLER_PREV_SELECTOR, signature: "prev(uint128)", queried: false, result: null, matchesTarget: false }
  }
});

function payload(innerData) {
  return {
    liquidityAvailable: true,
    sellToken: BASE_USDC_ADDRESS,
    buyToken: AAPLC,
    sellAmount: AMOUNT,
    buyAmount: "100000000000000000",
    minBuyAmount: MIN_BUY,
    allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
    issues: { allowance: { actual: "0", spender: ZEROEX_ALLOWANCE_HOLDER_BASE }, balance: null, simulationIncomplete: false, invalidSourcesPassed: [] },
    transaction: { to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: exec(innerData), value: "0", gas: "250000", gasPrice: "1000000" },
    route: { fills: [{ source: "Uniswap_V3" }], tokens: [{ address: BASE_USDC_ADDRESS }, { address: AAPLC }] }
  };
}

async function decide(innerData) {
  const body = payload(innerData);
  const quote = await inspectZeroExQuote(
    { sellToken: BASE_USDC_ADDRESS, buyToken: AAPLC, sellAmount: AMOUNT, taker: TAKER },
    { enabled: true, quoteEnabled: true, apiKey: "test-key", fetchImpl: async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), text: async () => JSON.stringify(body), json: async () => body }) }
  );
  const decision = evaluateBuyExecutability({
    stockAddress: AAPLC,
    sellAmount: AMOUNT,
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
        oracle: { status: "VERIFIED", reference_price_usd: Number(AMOUNT) * 100 / Number("100000000000000000"), reference_updated_at: new Date().toISOString() },
        market_manipulation: { status: "VERIFIED" }, executable_exit: { status: "QUOTED", evidence: ["QUOTE_RETURNED_BY_ETH_CALL"] }
      }
    },
    contractSecurity: { status: 200, body: { paused: false, buy_tax_pct: 0, sell_tax_pct: 0, status: "NO_CONTRACT_RISK_SIGNAL_DETECTED", token_address: AAPLC, chain_id: 8453, evidence: ["TEST"] } },
    quote,
    settlerRegistry: verifiedRegistry()
  });
  return { quote, decision };
}

const status = (d, id) => d.checks.find(c => c.id === id)?.status;
const passingInner = () => withSlippage(REAL_INNER, { recipient: TAKER, buyToken: AAPLC, minAmountOut: MIN_BUY });

test("real Base Settler execute shape decodes AllowedSlippage for an AAPLc buy", () => {
  const decoded = decodeZeroExSettlerExecute(REAL_INNER);
  assert.equal(decoded.ok, true, decoded.code);
  assert.equal(decoded.decoded.selector, "0x1fff991f");
  assert.equal(decoded.decoded.recipient, "0x329a795fd7037132a1ae0fc74b5bc3aa6458b44b");
  assert.equal(decoded.decoded.buyToken, "0x3ec2156d4c0a9cbdab4a016633b7bcf6a8d68ea2");
  assert.equal(decoded.decoded.minAmountOut, "292691528449485339886");
  assert.ok(decoded.decoded.actionsCount >= 1);
});

test("real Settler shape with a 20-byte AllowanceHolder sender appendix still decodes the same tuple", () => {
  const withAppendix = REAL_INNER + TAKER.slice(2);
  const decoded = decodeZeroExSettlerExecute(withAppendix);
  assert.equal(decoded.ok, true, decoded.code);
  assert.equal(decoded.decoded.allowanceHolderSenderAppendix, true);
  assert.equal(decoded.decoded.recipient, "0x329a795fd7037132a1ae0fc74b5bc3aa6458b44b");
  assert.equal(decoded.decoded.buyToken, "0x3ec2156d4c0a9cbdab4a016633b7bcf6a8d68ea2");
  assert.equal(decodeZeroExSettlerExecute(REAL_INNER + "00".repeat(32)).code, "TRAILING_SETTLER_CALLDATA");
  assert.equal(decodeZeroExSettlerExecute(REAL_INNER + "00".repeat(19)).code, "TRAILING_SETTLER_CALLDATA");
  assert.equal(decodeZeroExSettlerExecute(REAL_INNER + "00".repeat(21)).code, "TRAILING_SETTLER_CALLDATA");
});

test("prepare_stock_buy_intent AAPLc passes Settler proofs on the real quote shape", async () => {
  const { quote, decision } = await decide(passingInner());
  assert.equal(quote.decodedTransaction.decoded.settlerExecute.recipient, TAKER);
  assert.equal(quote.decodedTransaction.decoded.settlerExecute.buyToken, AAPLC);
  assert.equal(quote.decodedTransaction.decoded.settlerExecute.minAmountOut, MIN_BUY);
  assert.equal(quote.reasonCodes.includes("SETTLER_EXECUTION_ENVELOPE_UNVERIFIED"), false);
  assert.equal(status(decision, "settler_output"), "PASS");
  assert.equal(status(decision, "quote_consistency"), "PASS");
  assert.equal(decision.executable, true, JSON.stringify(decision.checks.filter(c => c.status !== "PASS")));
  assert.equal(decision.decision, "READY_FOR_USER_SIGNATURE");
});

test("bad recipient stays BLOCKED", async () => {
  const inner = withSlippage(REAL_INNER, { recipient: "0x4444444444444444444444444444444444444444", buyToken: AAPLC, minAmountOut: MIN_BUY });
  const { decision } = await decide(inner);
  assert.equal(decision.executable, false);
  assert.equal(decision.decision, "BLOCKED");
  assert.ok(decision.blockedBy.includes("settler_output"));
});

test("wrong buyToken stays BLOCKED", async () => {
  const inner = withSlippage(REAL_INNER, { recipient: TAKER, buyToken: "0x5555555555555555555555555555555555555555", minAmountOut: MIN_BUY });
  const { decision } = await decide(inner);
  assert.equal(decision.executable, false);
  assert.equal(decision.decision, "BLOCKED");
  assert.ok(decision.blockedBy.includes("settler_output"));
});

test("insufficient minAmountOut stays BLOCKED", async () => {
  const inner = withSlippage(REAL_INNER, { recipient: TAKER, buyToken: AAPLC, minAmountOut: "1" });
  const { decision } = await decide(inner);
  assert.equal(decision.executable, false);
  assert.equal(decision.decision, "BLOCKED");
  assert.ok(decision.blockedBy.includes("settler_output"));
});

test("tampered recipient in real Settler calldata stays BLOCKED", async () => {
  const good = passingInner();
  const tampered = withSlippage(good, { recipient: "0x6666666666666666666666666666666666666666" });
  assert.notEqual(tampered, good);
  const decoded = decodeZeroExSettlerExecute(tampered);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.decoded.recipient, "0x6666666666666666666666666666666666666666");
  const { decision } = await decide(tampered);
  assert.equal(decision.executable, false);
  assert.equal(decision.decision, "BLOCKED");
  assert.ok(decision.blockedBy.includes("settler_output"));
  assert.notEqual(status(decision, "settler_output"), "PASS");
});

test("real zero AllowedSlippage envelope decodes but cannot pass the buy proofs", async () => {
  const decoded = decodeZeroExSettlerExecute(REAL_ZERO_SLIPPAGE);
  assert.equal(decoded.ok, true, decoded.code);
  assert.equal(decoded.decoded.minAmountOut, "0");
  const { decision } = await decide(REAL_ZERO_SLIPPAGE);
  assert.equal(decision.executable, false);
  assert.equal(decision.decision, "BLOCKED");
  assert.ok(decision.blockedBy.includes("settler_output"));
});

test("minAmountOut = 0 is BLOCKED when 0x minBuyAmount is higher (even with matching recipient and buyToken)", async () => {
  const inner = withSlippage(REAL_INNER, { recipient: TAKER, buyToken: AAPLC, minAmountOut: "0" });
  const decoded = decodeZeroExSettlerExecute(inner);
  assert.equal(decoded.ok, true, decoded.code);
  assert.equal(decoded.decoded.recipient, TAKER);
  assert.equal(decoded.decoded.buyToken, AAPLC);
  assert.equal(decoded.decoded.minAmountOut, "0");
  const { quote, decision } = await decide(inner);
  assert.ok(quote.reasonCodes.includes("QUOTE_PARAM_MISMATCH"));
  assert.equal(status(decision, "settler_output"), "FAIL");
  assert.equal(status(decision, "quote_consistency"), "FAIL");
  assert.equal(decision.executable, false);
  assert.equal(decision.decision, "BLOCKED");
  assert.ok(decision.blockedBy.includes("settler_output"));
  assert.ok(decision.blockedBy.includes("quote_consistency"));
});

test("exact 20-byte trailing sender equal to taker is accepted on the real quote shape", async () => {
  const innerWithTaker = passingInner() + TAKER.slice(2);
  const decoded = decodeZeroExSettlerExecute(innerWithTaker, { expectedTaker: TAKER });
  assert.equal(decoded.ok, true, decoded.code);
  assert.equal(decoded.decoded.allowanceHolderSenderAppendix, true);
  assert.equal(decoded.decoded.trailingSender, TAKER);
  const { quote, decision } = await decide(innerWithTaker);
  assert.equal(quote.decodedTransaction.decoded.settlerExecute.trailingSender, TAKER);
  assert.equal(quote.reasonCodes.includes("SETTLER_EXECUTION_ENVELOPE_UNVERIFIED"), false);
  assert.equal(status(decision, "settler_output"), "PASS");
  assert.equal(status(decision, "quote_consistency"), "PASS");
  assert.equal(decision.executable, true, JSON.stringify(decision.checks.filter(c => c.status !== "PASS")));
  assert.equal(decision.decision, "READY_FOR_USER_SIGNATURE");
});

test("20-byte trailing sender that does not match taker is rejected and BLOCKED", async () => {
  const wrongSender = "0x7777777777777777777777777777777777777777";
  const innerWithWrongSender = passingInner() + wrongSender.slice(2);
  const decodedWithCheck = decodeZeroExSettlerExecute(innerWithWrongSender, { expectedTaker: TAKER });
  assert.equal(decodedWithCheck.ok, false);
  assert.equal(decodedWithCheck.code, "TRAILING_SETTLER_SENDER_MISMATCH");

  const { quote, decision } = await decide(innerWithWrongSender);
  assert.ok(quote.reasonCodes.includes("SETTLER_EXECUTION_ENVELOPE_UNVERIFIED"));
  assert.equal(status(decision, "settler_output"), "FAIL");
  assert.equal(status(decision, "quote_consistency"), "FAIL");
  assert.equal(decision.executable, false);
  assert.equal(decision.decision, "BLOCKED");
  assert.ok(decision.blockedBy.includes("settler_output"));
  assert.ok(decision.blockedBy.includes("quote_consistency"));
});

test("trailing sender appendices of non-20-byte lengths (1, 19, 21, 32 bytes) are rejected and BLOCKED", async () => {
  for (const byteLen of [1, 19, 21, 32]) {
    const innerWithBadLen = passingInner() + "aa".repeat(byteLen);
    const decoded = decodeZeroExSettlerExecute(innerWithBadLen, { expectedTaker: TAKER });
    assert.equal(decoded.ok, false, `expected length ${byteLen} to fail`);
    assert.equal(decoded.code, "TRAILING_SETTLER_CALLDATA");

    const { quote, decision } = await decide(innerWithBadLen);
    assert.ok(quote.reasonCodes.includes("SETTLER_EXECUTION_ENVELOPE_UNVERIFIED"), `expected unverified for ${byteLen} bytes`);
    assert.equal(status(decision, "settler_output"), "FAIL");
    assert.equal(status(decision, "quote_consistency"), "FAIL");
    assert.equal(decision.executable, false);
    assert.equal(decision.decision, "BLOCKED");
    assert.ok(decision.blockedBy.includes("settler_output"));
    assert.ok(decision.blockedBy.includes("quote_consistency"));
  }
});
