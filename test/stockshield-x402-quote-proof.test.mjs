import test from "node:test";
import assert from "node:assert/strict";
import { ZEROEX_SELECTORS, ZEROEX_ALLOWANCE_HOLDER_BASE } from "../src/zeroex-decoder.mjs";
import { buildZeroExX402UpstreamUrl } from "../src/zeroex-x402-proxy.mjs";
import { signZeroExX402ResponseAttestation } from "../src/zeroex-x402-response-attestation.mjs";
import {
  STOCKSHIELD_X402_NETWORK,
  STOCKSHIELD_X402_PAYMENT_ATOMIC,
  STOCKSHIELD_X402_PAIR_ATOMIC,
  verifyStockShieldX402QuoteProof
} from "../src/stockshield-x402-quote-proof.mjs";

const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const STOCK = "0x1111111111111111111111111111111111111111";
const WALLET = "0x2222222222222222222222222222222222222222";
const SETTLER = "0x3333333333333333333333333333333333333333";
const PAY_TO = "0x4444444444444444444444444444444444444444";
const ATTESTATION_SECRET = "test-zeroex-api-key-for-hmac-attestation";
const HASH_PRICE = "0x" + "a".repeat(64);
const HASH_QUOTE = "0x" + "b".repeat(64);
const NONCE_PRICE = "0x" + "1".repeat(64);
const NONCE_QUOTE = "0x" + "2".repeat(64);
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const AUTH_USED = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
const topic = value => "0x" + value.slice(2).toLowerCase().padStart(64, "0");
const word = value => BigInt(value).toString(16).padStart(64, "0");
const bytes = value => value.slice(2).toLowerCase().padEnd(Math.ceil((value.length - 2) / 64) * 64, "0");

function buildSettlerExecuteData() {
  const actions = word(1) + word(32) + word(4) + "deadbeef".padEnd(64, "0");
  return "0x1fff991f" + topic(WALLET).slice(2) + topic(STOCK).slice(2) +
    word("495000") + word(160) + word(0) + actions;
}
function buildQuoteCalldata(amount) {
  const inner = buildSettlerExecuteData();
  const innerBytes = inner.slice(2);
  return ZEROEX_SELECTORS.ALLOWANCE_HOLDER_EXEC +
    topic(SETTLER).slice(2) + topic(USDC).slice(2) + word(amount) +
    topic(SETTLER).slice(2) + word(160) + word(innerBytes.length / 2) + bytes(inner);
}
function payload(amount = "1000000") {
  return {
    liquidityAvailable: true,
    sellToken: USDC,
    buyToken: STOCK,
    sellAmount: amount,
    buyAmount: "500000",
    minBuyAmount: "495000",
    allowanceTarget: ZEROEX_ALLOWANCE_HOLDER_BASE,
    issues: {
      allowance: { actual: "0", spender: ZEROEX_ALLOWANCE_HOLDER_BASE },
      balance: null,
      simulationIncomplete: false,
      invalidSourcesPassed: []
    },
    tokenMetadata: {
      sellToken: { buyTaxBps: "0", sellTaxBps: "0" },
      buyToken: { buyTaxBps: "0", sellTaxBps: "0" }
    },
    transaction: { to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: buildQuoteCalldata(amount), value: "0" }
  };
}
function receipt(hash, nonce) {
  return {
    status: "CONFIRMED", verified: true, transactionHash: hash, chainId: 8453, to: USDC,
    transferLogs: [{
      address: USDC,
      topics: [TRANSFER, topic(WALLET), topic(PAY_TO)],
      data: "0x" + BigInt(STOCKSHIELD_X402_PAYMENT_ATOMIC).toString(16).padStart(64, "0")
    }],
    authorizationLogs: [{ address: USDC, topics: [AUTH_USED, topic(WALLET), nonce] }]
  };
}
function proof(overrides = {}) {
  const body = payload();
  const evidence = (transaction, nonce) => ({
    verified: true, chainId: 8453, transaction, payer: WALLET, payTo: PAY_TO,
    asset: USDC, amountAtomic: STOCKSHIELD_X402_PAYMENT_ATOMIC, nonce
  });
  const settlement = transaction => ({
    success: true, network: STOCKSHIELD_X402_NETWORK, payer: WALLET, transaction
  });
  const settlements = { price: settlement(HASH_PRICE), quote: settlement(HASH_QUOTE) };
  const priceUrl = buildZeroExX402UpstreamUrl("price", new URLSearchParams({
    chainId: "8453", sellToken: USDC, buyToken: STOCK, sellAmount: "1000000"
  })).href;
  const quoteUrl = buildZeroExX402UpstreamUrl("quote", new URLSearchParams({
    chainId: "8453", sellToken: USDC, buyToken: STOCK, sellAmount: "1000000", taker: WALLET
  })).href;
  const responseAttestations = {
    price: signZeroExX402ResponseAttestation({
      kind: "price", url: priceUrl, status: 200, body, settlement: settlements.price
    }, ATTESTATION_SECRET),
    quote: signZeroExX402ResponseAttestation({
      kind: "quote", url: quoteUrl, status: 200, body, settlement: settlements.quote
    }, ATTESTATION_SECRET)
  };
  return {
    service: "0x-x402-price-and-quote",
    quoteGeneratedAt: Date.now(),
    paymentNetwork: STOCKSHIELD_X402_NETWORK,
    paymentAsset: USDC,
    totalPaidAtomic: STOCKSHIELD_X402_PAIR_ATOMIC,
    totalPaidUsdc: "0.02",
    wallet: WALLET,
    price: body,
    quote: body,
    quoteIntentVerified: true,
    noTradeExecuted: true,
    settlements,
    responseAttestations,
    verifiedPaymentReceipts: {
      price: evidence(HASH_PRICE, NONCE_PRICE),
      quote: evidence(HASH_QUOTE, NONCE_QUOTE)
    },
    ...overrides
  };
}
const options = {
  sellToken: USDC, buyToken: STOCK, taker: WALLET, trustedPayTo: [PAY_TO], attestationSecret: ATTESTATION_SECRET,
  receiptVerifier: async (hash) => hash === HASH_PRICE ? receipt(hash, NONCE_PRICE) : receipt(hash, NONCE_QUOTE)
};

test("server accepts x402 quote only after independently verifying both Base USDC settlement receipts", async () => {
  const result = await verifyStockShieldX402QuoteProof(proof(), options);
  assert.equal(result.verified, true);
  assert.equal(result.totalPaidAtomic, "20000");
  assert.equal(result.quote.provider, "0x-v2");
  assert.equal(result.quote.dataStatus, "AVAILABLE");
  assert.equal(result.quote.normalized.sellToken, USDC);
  assert.equal(result.quote.normalized.buyToken, STOCK);
  assert.equal(Object.keys(result.verifiedPayments).length, 2);
});

test("server rejects missing, stale, wrong-wallet, wrong-pair and untrusted x402 proof", async () => {
  const invalidCases = [
    null,
    proof({ quoteGeneratedAt: Date.now() - 120_000 }),
    proof({ wallet: STOCK }),
    proof({ paymentAsset: STOCK }),
    proof({ totalPaidAtomic: "10000" }),
    proof({ quote: { ...payload(), sellToken: STOCK } }),
  ];
  for (const invalid of invalidCases) {
    const result = await verifyStockShieldX402QuoteProof(invalid, options);
    assert.equal(result.verified, false);
  }
  const untrusted = await verifyStockShieldX402QuoteProof(proof(), { ...options, trustedPayTo: [STOCK] });
  assert.equal(untrusted.verified, false);
});

test("server rejects modified paid x402 quote data without a matching server attestation", async () => {
  const altered = proof();
  altered.quote.transaction.data = "0x" + "00".repeat(200);
  const result = await verifyStockShieldX402QuoteProof(altered, options);
  assert.equal(result.verified, false);
  assert.equal(result.code, "X402_RESPONSE_ATTESTATION_INVALID");
});

test("server rejects x402 proof when either Base settlement receipt or nonce evidence is invalid", async () => {
  const invalidReceipt = await verifyStockShieldX402QuoteProof(proof(), {
    ...options, receiptVerifier: async () => ({ status: "FAILED", verified: true })
  });
  assert.equal(invalidReceipt.verified, false);

  const invalidNonceProof = proof();
  invalidNonceProof.verifiedPaymentReceipts.quote.nonce = "0x" + "9".repeat(64);
  const invalidNonce = await verifyStockShieldX402QuoteProof(invalidNonceProof, options);
  assert.equal(invalidNonce.verified, false);
});
