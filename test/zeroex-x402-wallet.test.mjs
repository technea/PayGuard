import test from "node:test";
import assert from "node:assert/strict";
import {
  ZEROEX_X402_AMOUNT,
  ZEROEX_X402_MAX_PAIR_AMOUNT,
  ZEROEX_X402_NETWORK,
  ZEROEX_X402_USDC,
  ZEROEX_X402_ALLOWANCE_HOLDER,
  buildZeroExX402Urls,
  validateZeroExX402Challenge,
  decodeZeroExX402Settlement,
  validateZeroExX402QuoteIntent,
  verifyZeroExX402SettlementReceipt,
  createInjectedWalletEvmSigner,
  zeroExX402AttemptKey,
  readZeroExX402Attempt,
  clearZeroExX402Attempt,
  requestZeroExX402PriceAndQuote
} from "../public/assets/js/zeroex-x402-wallet.mjs";

const WALLET = "0x1111111111111111111111111111111111111111";
const STOCK = "0x2222222222222222222222222222222222222222";
const RECIPIENT = "0x3333333333333333333333333333333333333333";
const TX_HASH = "0x" + "ab".repeat(32);
const NONCE = "0x" + "22".repeat(32);

function upstreamResource(proxyUrl, kind) {
  const proxy = new URL(proxyUrl);
  const upstream = new URL(kind === "price" ? "/v1/x402/swap-allowance-holder-price/" : "/v1/x402/swap-allowance-holder-quote/", "https://agent.api.0x.org");
  upstream.search = proxy.search;
  return upstream.href;
}
function challenge(resourceUrl, overrides = {}) {
  return {
    x402Version: 2,
    resource: { url: resourceUrl, description: "0x paid swap API" },
    accepts: [{
      scheme: "exact",
      network: ZEROEX_X402_NETWORK,
      amount: ZEROEX_X402_AMOUNT,
      asset: ZEROEX_X402_USDC,
      payTo: RECIPIENT,
      maxTimeoutSeconds: 60,
      extra: { name: "USD Coin", version: "2", assetTransferMethod: "eip3009" }
    }],
    ...overrides
  };
}

test("0x x402 URL builder creates only the official Base price and firm-quote endpoints", () => {
  const urls = buildZeroExX402Urls({
    sellToken: STOCK, buyToken: ZEROEX_X402_USDC, sellAmount: "125000000", taker: WALLET
  });
  const price = new URL(urls.priceUrl);
  const quote = new URL(urls.quoteUrl);
  assert.equal(price.origin, "https://pay-guard-orcin.vercel.app");
  assert.equal(price.pathname, "/api/zeroex-x402/price/");
  assert.equal(price.searchParams.get("chainId"), "8453");
  assert.equal(price.searchParams.get("sellToken"), STOCK);
  assert.equal(price.searchParams.get("buyToken"), ZEROEX_X402_USDC);
  assert.equal(price.searchParams.get("sellAmount"), "125000000");
  assert.equal(price.searchParams.has("taker"), false);
  assert.equal(quote.pathname, "/api/zeroex-x402/quote/");
  assert.equal(quote.searchParams.get("taker"), WALLET);
  assert.equal(urls.perRequestAtomic, "10000");
  assert.equal(urls.pairMaximumAtomic, "20000");
  const buyUrls = buildZeroExX402Urls({
    sellToken: ZEROEX_X402_USDC, buyToken: STOCK, sellAmount: "1000000", taker: WALLET
  });
  assert.equal(new URL(buyUrls.priceUrl).searchParams.get("sellToken"), ZEROEX_X402_USDC);
  assert.equal(new URL(buyUrls.priceUrl).searchParams.get("buyToken"), STOCK);
  assert.equal(new URL(buyUrls.quoteUrl).searchParams.get("taker"), WALLET);
  assert.equal(ZEROEX_X402_MAX_PAIR_AMOUNT, "20000");
  assert.throws(() => buildZeroExX402Urls({
    sellToken: STOCK, buyToken: STOCK, sellAmount: "1", taker: WALLET
  }));
});

test("x402 price challenge must be v2, Base, exactly $0.01 USDC and EIP-3009", () => {
  const url = buildZeroExX402Urls({
    sellToken: STOCK, buyToken: ZEROEX_X402_USDC, sellAmount: "125000000", taker: WALLET
  }).priceUrl;
  const valid = validateZeroExX402Challenge({
    paymentRequired: challenge(upstreamResource(url, "price")), requestUrl: upstreamResource(url, "price"), walletAddress: WALLET, expectedKind: "price"
  });
  assert.equal(valid.payTo, RECIPIENT);
  assert.equal(valid.amount, "10000");
  for (const bad of [
    challenge(upstreamResource(url, "price"), { x402Version: 1 }),
    challenge(upstreamResource(url, "price"), { accepts: [{ ...challenge(upstreamResource(url, "price")).accepts[0], amount: "20000" }] }),
    challenge(upstreamResource(url, "price"), { accepts: [{ ...challenge(upstreamResource(url, "price")).accepts[0], network: "eip155:84532" }] }),
    challenge(upstreamResource(url, "price"), { accepts: [{ ...challenge(upstreamResource(url, "price")).accepts[0], asset: STOCK }] }),
    challenge(upstreamResource(url, "price"), { accepts: [{ ...challenge(upstreamResource(url, "price")).accepts[0], extra: { name: "USD Coin", version: "2", assetTransferMethod: "permit2" } }] }),
    challenge(upstreamResource(url, "price"), { accepts: [{ ...challenge(upstreamResource(url, "price")).accepts[0], payTo: "0x0000000000000000000000000000000000000000" }] }),
    challenge(upstreamResource(url, "price"), { accepts: [challenge(upstreamResource(url, "price")).accepts[0], challenge(upstreamResource(url, "price")).accepts[0]] })
  ]) {
    assert.throws(() => validateZeroExX402Challenge({
      paymentRequired: bad, requestUrl: upstreamResource(url, "price"), walletAddress: WALLET, expectedKind: "price"
    }));
  }
});

test("x402 quote challenge is bound to exact wallet, official URL and stable recipient", () => {
  const urls = buildZeroExX402Urls({
    sellToken: STOCK, buyToken: ZEROEX_X402_USDC, sellAmount: "125000000", taker: WALLET
  });
  const result = validateZeroExX402Challenge({
    paymentRequired: challenge(upstreamResource(urls.quoteUrl, "quote")), requestUrl: upstreamResource(urls.quoteUrl, "quote"),
    walletAddress: WALLET, expectedKind: "quote", expectedPayTo: RECIPIENT
  });
  assert.equal(result.expectedKind, "quote");
  assert.throws(() => validateZeroExX402Challenge({
    paymentRequired: challenge(upstreamResource(urls.quoteUrl, "quote")), requestUrl: upstreamResource(urls.quoteUrl, "quote"),
    walletAddress: STOCK, expectedKind: "quote"
  }));
  assert.throws(() => validateZeroExX402Challenge({
    paymentRequired: challenge(upstreamResource(urls.quoteUrl, "quote")), requestUrl: upstreamResource(urls.quoteUrl, "quote"),
    walletAddress: WALLET, expectedKind: "quote", expectedPayTo: STOCK
  }));
  assert.throws(() => validateZeroExX402Challenge({
    paymentRequired: challenge(upstreamResource(urls.quoteUrl, "quote"), { resource: { url: "https://attacker.invalid/steal" } }),
    requestUrl: upstreamResource(urls.quoteUrl, "quote"), walletAddress: WALLET, expectedKind: "quote"
  }));
});

test("PAYMENT-RESPONSE must prove settlement on Base for this payer", () => {
  const encoded = value => Buffer.from(JSON.stringify(value)).toString("base64");
  const settlement = {
    success: true, network: ZEROEX_X402_NETWORK, payer: WALLET, transaction: TX_HASH
  };
  assert.deepEqual(decodeZeroExX402Settlement(encoded(settlement), WALLET), {
    success: true, network: ZEROEX_X402_NETWORK, payer: WALLET, transaction: TX_HASH
  });
  for (const bad of [
    { ...settlement, success: false },
    { ...settlement, network: "eip155:84532" },
    { ...settlement, payer: STOCK },
    { ...settlement, transaction: "0x1234" }
  ]) assert.throws(() => decodeZeroExX402Settlement(encoded(bad), WALLET));
  assert.throws(() => decodeZeroExX402Settlement("", WALLET));
});

test("paid firm quote must match the exact requested wallet, token pair and sell amount", () => {
  const valid = {
    sellToken: STOCK, buyToken: ZEROEX_X402_USDC, sellAmount: "125000000",
    taker: WALLET, buyAmount: "500000", minBuyAmount: "495000",
    transaction: { to: ZEROEX_X402_ALLOWANCE_HOLDER }
  };
  assert.equal(validateZeroExX402QuoteIntent(valid, {
    sellToken: STOCK, buyToken: ZEROEX_X402_USDC, sellAmount: "125000000", taker: WALLET
  }).verified, true);
  for (const bad of [
    { ...valid, sellToken: RECIPIENT },
    { ...valid, buyToken: STOCK },
    { ...valid, sellAmount: "125000001" },
    { ...valid, taker: RECIPIENT },
    { ...valid, transaction: { to: RECIPIENT } },
    { ...valid, minBuyAmount: "500001" },
    { ...valid, buyAmount: "0" }
  ]) {
    assert.throws(() => validateZeroExX402QuoteIntent(bad, {
      sellToken: STOCK, buyToken: ZEROEX_X402_USDC, sellAmount: "125000000", taker: WALLET
    }));
  }
});

test("wallet signer permits only exact Base USDC EIP-3009 authorization to the challenge recipient", async () => {
  const requests = [];
  let active = { payTo: RECIPIENT };
  const provider = { request: async request => {
    if (request.method === "eth_getCode") return "0x"; // a plain (EOA) wallet
    requests.push(request);
    return "0x" + "11".repeat(65);
  }};
  const signer = createInjectedWalletEvmSigner(provider, WALLET, () => active);
  const typedData = {
    domain: { name: "USD Coin", version: "2", chainId: 8453, verifyingContract: ZEROEX_X402_USDC },
    types: { TransferWithAuthorization: [{ name: "from", type: "address" }] },
    primaryType: "TransferWithAuthorization",
    message: {
      from: WALLET, to: RECIPIENT, value: "10000", validAfter: "0",
      validBefore: String(Math.floor(Date.now() / 1000) + 60), nonce: "0x" + "22".repeat(32)
    }
  };
  const signature = await signer.signTypedData(typedData);
  assert.match(signature, /^0x[0-9a-f]{130}$/i);
  assert.equal(requests[0].method, "eth_signTypedData_v4");
  assert.equal(requests[0].params[0], WALLET);
  await assert.rejects(() => signer.signTypedData({
    ...typedData, message: { ...typedData.message, value: "20000" }
  }));
  await assert.rejects(() => signer.signTypedData({
    ...typedData, domain: { ...typedData.domain, verifyingContract: STOCK }
  }));
  active = null;
  await assert.rejects(() => signer.signTypedData(typedData));
});


test("x402 payment guard blocks duplicate unresolved pairs and requires wallet-history confirmation to clear", () => {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  };
  const key = zeroExX402AttemptKey({
    walletAddress: WALLET, sellToken: STOCK, buyToken: ZEROEX_X402_USDC, sellAmount: "125000000"
  });
  assert.equal(readZeroExX402Attempt(storage, key), null);
  storage.setItem(key, JSON.stringify({ state: "IN_PROGRESS", startedAt: Date.now(), signedKinds: ["price"] }));
  assert.equal(readZeroExX402Attempt(storage, key).state, "IN_PROGRESS");
  assert.throws(() => clearZeroExX402Attempt(storage, key), /after the user confirms/);
  assert.equal(clearZeroExX402Attempt(storage, key, { walletHistoryChecked: true }), true);
  assert.equal(readZeroExX402Attempt(storage, key), null);
  storage.setItem(key, "{broken");
  assert.equal(readZeroExX402Attempt(storage, key).state, "UNCERTAIN");
  assert.throws(() => zeroExX402AttemptKey({
    walletAddress: "bad", sellToken: STOCK, buyToken: ZEROEX_X402_USDC, sellAmount: "1"
  }));
});


test("x402 PAYMENT-RESPONSE transaction must independently prove exact Base USDC Transfer logs", async () => {
  const encoded = value => Buffer.from(JSON.stringify(value)).toString("base64");
  const settlement = decodeZeroExX402Settlement(encoded({
    success: true, network: ZEROEX_X402_NETWORK, payer: WALLET, transaction: TX_HASH
  }), WALLET);
  const addressTopic = value => "0x" + value.slice(2).toLowerCase().padStart(64, "0");
  const receipt = {
    status: "0x1",
    transactionHash: TX_HASH,
    to: ZEROEX_X402_USDC,
    blockNumber: "0x123",
    logs: [{
      address: ZEROEX_X402_USDC,
      topics: [
        "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
        addressTopic(WALLET),
        addressTopic(RECIPIENT)
      ],
      data: "0x" + BigInt(ZEROEX_X402_AMOUNT).toString(16).padStart(64, "0")
    }, {
      address: ZEROEX_X402_USDC,
      topics: ["0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5", addressTopic(WALLET), NONCE]
    }]
  };
  const provider = { request: async request => {
    if (request.method === "eth_chainId") return "0x2105";
    if (request.method === "eth_getTransactionReceipt") return receipt;
    throw new Error("unexpected request");
  }};
  const verified = await verifyZeroExX402SettlementReceipt(provider, settlement, {
    walletAddress: WALLET, payTo: RECIPIENT, nonce: NONCE
  });
  assert.equal(verified.verified, true);
  for (const nonce of [undefined, "0x" + "33".repeat(32)]) {
    await assert.rejects(() => verifyZeroExX402SettlementReceipt(provider, settlement, {
      walletAddress: WALLET, payTo: RECIPIENT, nonce
    }), /nonce/);
  }
  assert.equal(verified.amountAtomic, "10000");
  assert.equal(verified.asset, ZEROEX_X402_USDC);
  assert.equal(verified.blockNumber, "0x123");

  for (const badReceipt of [
    { ...receipt, status: "0x0" },
    { ...receipt, to: STOCK },
    { ...receipt, logs: [] },
    { ...receipt, logs: [{ ...receipt.logs[0], data: "0x" + "0".repeat(63) + "1" }] },
    { ...receipt, logs: [{ ...receipt.logs[0], topics: [
      receipt.logs[0].topics[0], addressTopic(STOCK), addressTopic(RECIPIENT)
    ] }] }
  ]) {
    const badProvider = { request: async request =>
      request.method === "eth_chainId" ? "0x2105" : badReceipt
    };
    await assert.rejects(() => verifyZeroExX402SettlementReceipt(badProvider, settlement, {
      walletAddress: WALLET, payTo: RECIPIENT, nonce: NONCE
    }));
  }
  const wrongChain = { request: async request =>
    request.method === "eth_chainId" ? "0x1" : receipt
  };
  await assert.rejects(() => verifyZeroExX402SettlementReceipt(wrongChain, settlement, {
    walletAddress: WALLET, payTo: RECIPIENT, nonce: NONCE
  }));
});

test("real 0x multi-option challenge selects only the exact Base USDC EIP-3009 option", () => {
  const proxy = buildZeroExX402Urls({ sellToken: STOCK, buyToken: ZEROEX_X402_USDC, sellAmount: "125000000", taker: WALLET }).priceUrl;
  const resourceUrl = upstreamResource(proxy, "price");
  const base = { ...challenge(resourceUrl).accepts[0], maxTimeoutSeconds: 300 };
  const realOptions = [
    base,
    { scheme: "exact", network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", amount: "10000", asset: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", payTo: RECIPIENT, maxTimeoutSeconds: 300 },
    { ...base, extra: { name: "GatewayWalletBatched", version: "1" } },
    { ...base, scheme: "batch-settlement" }
  ];
  const result = validateZeroExX402Challenge({
    paymentRequired: challenge(resourceUrl, { accepts: realOptions }),
    requestUrl: resourceUrl, walletAddress: WALLET, expectedKind: "price"
  });
  assert.equal(result.payTo, RECIPIENT);
  assert.equal(result.maxTimeoutSeconds, 300);
});

test("a challenge for different swap parameters is refused", () => {
  const url = buildZeroExX402Urls({ sellToken: STOCK, buyToken: ZEROEX_X402_USDC, sellAmount: "125000000", taker: WALLET }).priceUrl;
  const altered = upstreamResource(url, "price").replace("sellAmount=125000000", "sellAmount=999000000");
  assert.throws(() => validateZeroExX402Challenge({
    paymentRequired: challenge(altered), requestUrl: altered, walletAddress: WALLET, expectedKind: "price",
    expectedParams: new URL(url).search
  }), /different swap parameters/);
});

test("without a configured trusted recipient nothing is prompted, requested or signed", async () => {
  let touched = 0;
  const provider = { request: async ({ method }) => method === "eth_chainId" ? "0x2105" : method === "eth_accounts" ? [WALLET] : (touched++, null) };
  await assert.rejects(() => requestZeroExX402PriceAndQuote({
    provider, walletAddress: WALLET, sellToken: STOCK, buyToken: ZEROEX_X402_USDC, sellAmount: "1",
    confirmPayment: async () => { touched++; return true; }, fetchImpl: async () => { touched++; }, storage: {}
  }), /No trusted 0x x402 payment recipient/);
  assert.equal(touched, 0);
});
