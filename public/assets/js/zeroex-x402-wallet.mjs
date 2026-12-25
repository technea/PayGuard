export const ZEROEX_X402_BASE_URL = "https://agent.api.0x.org/v1/x402";
import { assertTradableWallet } from "./wallet-connect.mjs";

export const ZEROEX_X402_PRICE_PATH = "/swap-allowance-holder-price/";
export const ZEROEX_X402_QUOTE_PATH = "/swap-allowance-holder-quote/";
export const ZEROEX_X402_NETWORK = "eip155:8453";
export const ZEROEX_X402_AMOUNT = "10000";
export const ZEROEX_X402_MAX_PAIR_AMOUNT = "20000";
export const ZEROEX_X402_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
export const ZEROEX_X402_ALLOWANCE_HOLDER = "0x0000000000001ff3684f28c67538d4d072c22734";
const ADDRESS_RE = /^0x[0-9a-f]{40}$/i;
const HASH_RE = /^0x[0-9a-f]{64}$/i;
const AUTHORIZATION_USED_TOPIC = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
const EXPECTED_USDC_NAME = "USD Coin";
const EXPECTED_USDC_VERSION = "2";

function normalizeAddress(value) {
  const result = String(value || "").toLowerCase();
  return ADDRESS_RE.test(result) ? result : null;
}

function normalizePositiveAtomic(value, label) {
  const amount = String(value ?? "").trim();
  if (!/^\d+$/.test(amount) || BigInt(amount) <= 0n) {
    throw new Error(label + " must be a positive integer atomic amount.");
  }
  return BigInt(amount).toString();
}

export function buildZeroExX402Urls({ sellToken, buyToken, sellAmount, taker }) {
  const sell = normalizeAddress(sellToken);
  const buy = normalizeAddress(buyToken);
  const amount = normalizePositiveAtomic(sellAmount, "Sell amount");
  const wallet = normalizeAddress(taker);
  if (!sell || !buy || sell === buy || !wallet) {
    throw new Error("Valid distinct Base token addresses and the connected wallet are required.");
  }
  const params = new URLSearchParams({
    chainId: "8453",
    sellToken: sell,
    buyToken: buy,
    sellAmount: amount
  });
  const base = globalThis.location?.origin || "https://pay-guard-orcin.vercel.app";
  const priceUrl = new URL("/api/zeroex-x402/price/", base);
  priceUrl.search = params.toString();
  const quoteParams = new URLSearchParams(params);
  quoteParams.set("taker", wallet);
  const quoteUrl = new URL("/api/zeroex-x402/quote/", base);
  quoteUrl.search = quoteParams.toString();
  return {
    priceUrl: priceUrl.href,
    quoteUrl: quoteUrl.href,
    network: ZEROEX_X402_NETWORK,
    perRequestAtomic: ZEROEX_X402_AMOUNT,
    pairMaximumAtomic: ZEROEX_X402_MAX_PAIR_AMOUNT
  };
}

export function validateZeroExX402Challenge({
  paymentRequired,
  requestUrl,
  walletAddress,
  expectedKind,
  expectedPayTo = null,
  expectedParams = null
} = {}) {
  const wallet = normalizeAddress(walletAddress);
  if (!wallet) throw new Error("A connected Base wallet is required for x402 payment.");
  if (!paymentRequired || paymentRequired.x402Version !== 2 || !Array.isArray(paymentRequired.accepts)) {
    throw new Error("0x did not return a valid x402 v2 Payment-Required challenge.");
  }
  const url = new URL(requestUrl);
  if (url.origin !== "https://agent.api.0x.org" ||
      (expectedKind === "price" && url.pathname !== "/v1/x402" + ZEROEX_X402_PRICE_PATH) ||
      (expectedKind === "quote" && url.pathname !== "/v1/x402" + ZEROEX_X402_QUOTE_PATH) ||
      !["price", "quote"].includes(expectedKind)) {
    throw new Error("x402 challenge originated from an unapproved 0x endpoint.");
  }
  if (paymentRequired.resource?.url !== url.href) {
    throw new Error("x402 resource URL does not exactly match the requested 0x price/quote URL.");
  }
  if (url.searchParams.get("chainId") !== "8453" ||
      !normalizeAddress(url.searchParams.get("sellToken")) ||
      !normalizeAddress(url.searchParams.get("buyToken")) ||
      url.searchParams.get("sellToken") === url.searchParams.get("buyToken") ||
      !/^\d+$/.test(url.searchParams.get("sellAmount") || "") ||
      BigInt(url.searchParams.get("sellAmount")) <= 0n ||
      (expectedKind === "quote" && normalizeAddress(url.searchParams.get("taker")) !== wallet) ||
      (expectedKind === "price" && url.searchParams.has("taker"))) {
    throw new Error("0x request URL is not bound to the expected Base swap parameters and wallet.");
  }
  // The resource URL comes from the challenge itself, so bind its parameters to what
  // this client actually requested.
  if (expectedParams) {
    const wanted = new URLSearchParams(expectedParams);
    const normalize = params => [...params].map(([k, v]) => k + "=" + v.toLowerCase()).sort().join("&");
    if (normalize(url.searchParams) !== normalize(wanted)) {
      throw new Error("x402 challenge is for different swap parameters than the ones requested.");
    }
  }
  const eligible = paymentRequired.accepts.filter(item =>
    item?.scheme === "exact" &&
    item?.network === ZEROEX_X402_NETWORK &&
    String(item?.amount || "") === ZEROEX_X402_AMOUNT &&
    normalizeAddress(item?.asset) === ZEROEX_X402_USDC &&
    item?.extra?.name === EXPECTED_USDC_NAME &&
    String(item?.extra?.version || "") === EXPECTED_USDC_VERSION &&
    (item?.extra?.assetTransferMethod === undefined || item.extra.assetTransferMethod === "eip3009")
  );
  if (eligible.length !== 1) {
    throw new Error("0x must provide exactly one unambiguous Base USDC EIP-3009 exact payment option.");
  }
  const requirement = eligible[0];
  const payTo = normalizeAddress(requirement?.payTo);
  if (requirement?.scheme !== "exact" ||
      requirement?.network !== ZEROEX_X402_NETWORK ||
      String(requirement?.amount || "") !== ZEROEX_X402_AMOUNT ||
      normalizeAddress(requirement?.asset) !== ZEROEX_X402_USDC ||
      !payTo || /^0x0{40}$/i.test(payTo) ||
      (expectedPayTo && payTo !== normalizeAddress(expectedPayTo)) ||
      (requirement?.extra?.assetTransferMethod !== undefined &&
       requirement.extra.assetTransferMethod !== "eip3009") ||
      requirement?.extra?.name !== EXPECTED_USDC_NAME ||
      String(requirement?.extra?.version || "") !== EXPECTED_USDC_VERSION ||
      !Number.isInteger(requirement?.maxTimeoutSeconds) ||
      requirement.maxTimeoutSeconds < 15 || requirement.maxTimeoutSeconds > 600) {
    throw new Error("0x x402 challenge must require exactly 0.01 Base USDC via the EIP-3009 exact scheme.");
  }
  const extensions = paymentRequired.extensions || {};
  if (Object.keys(extensions).some(key => /permit2|eip2612|erc20approval/i.test(key))) {
    throw new Error("x402 Permit2 or approval-sponsored payment extensions are not supported.");
  }
  return {
    payTo,
    amount: ZEROEX_X402_AMOUNT,
    asset: ZEROEX_X402_USDC,
    network: ZEROEX_X402_NETWORK,
    scheme: "exact",
    assetTransferMethod: "eip3009",
    maxTimeoutSeconds: requirement.maxTimeoutSeconds,
    expectedKind,
    requestUrl: url.href
  };
}

export function decodeZeroExX402Settlement(headerValue, walletAddress) {
  const wallet = normalizeAddress(walletAddress);
  if (!wallet || typeof headerValue !== "string" || !headerValue.trim()) {
    throw new Error("The x402 PAYMENT-RESPONSE settlement header is missing.");
  }
  let settlement;
  try {
    const binary = atob(headerValue.trim());
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    settlement = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error("The x402 PAYMENT-RESPONSE settlement header is malformed.");
  }
  const payer = normalizeAddress(settlement?.payer);
  const transaction = String(settlement?.transaction || "").toLowerCase();
  if (settlement?.success !== true ||
      settlement?.network !== ZEROEX_X402_NETWORK ||
      payer !== wallet ||
      !HASH_RE.test(transaction)) {
    throw new Error("0x did not confirm settlement for this wallet on Base Mainnet.");
  }
  return {
    success: true,
    network: ZEROEX_X402_NETWORK,
    payer,
    transaction
  };
}

export async function verifyZeroExX402SettlementReceipt(
  provider,
  settlement,
  { walletAddress, payTo, amountAtomic = ZEROEX_X402_AMOUNT, nonce = null } = {}
) {
  const wallet = normalizeAddress(walletAddress);
  const recipient = normalizeAddress(payTo);
  if (!provider || typeof provider.request !== "function" || !wallet || !recipient ||
      settlement?.success !== true || settlement?.network !== ZEROEX_X402_NETWORK ||
      normalizeAddress(settlement?.payer) !== wallet || !HASH_RE.test(String(settlement?.transaction || ""))) {
    throw new Error("A valid x402 Base settlement and connected wallet are required for receipt verification.");
  }
  const expectedAmount = normalizePositiveAtomic(amountAtomic, "Expected x402 transfer amount");
  if (expectedAmount !== ZEROEX_X402_AMOUNT) {
    throw new Error("x402 receipt verification is restricted to exactly 0.01 Base USDC.");
  }
  const chainId = await provider.request({ method: "eth_chainId" });
  if (String(chainId).toLowerCase() !== "0x2105" && String(chainId) !== "8453") {
    throw new Error("x402 settlement receipt can only be checked on Base Mainnet (8453).");
  }
  const receipt = await provider.request({
    method: "eth_getTransactionReceipt",
    params: [String(settlement.transaction).toLowerCase()]
  });
  if (!receipt || !["0x1", "1", 1].includes(receipt.status) ||
      String(receipt.transactionHash || "").toLowerCase() !== String(settlement.transaction).toLowerCase() ||
      normalizeAddress(receipt.to) !== ZEROEX_X402_USDC ||
      !Array.isArray(receipt.logs)) {
    throw new Error("Base has not returned a successful canonical Base USDC receipt for the x402 settlement.");
  }
  const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const matching = receipt.logs.filter(log => {
    const topics = Array.isArray(log?.topics) ? log.topics : [];
    return normalizeAddress(log?.address) === ZEROEX_X402_USDC &&
      String(topics[0] || "").toLowerCase() === transferTopic &&
      /^0x0{24}[0-9a-f]{40}$/i.test(String(topics[1] || "")) &&
      /^0x0{24}[0-9a-f]{40}$/i.test(String(topics[2] || "")) &&
      ("0x" + String(topics[1]).slice(-40)).toLowerCase() === wallet &&
      ("0x" + String(topics[2]).slice(-40)).toLowerCase() === recipient &&
      /^0x[0-9a-f]{64}$/i.test(String(log?.data || "")) &&
      BigInt(log.data).toString() === expectedAmount;
  });
  if (matching.length !== 1) {
    throw new Error("Base USDC receipt does not prove exactly one 0.01 USDC transfer from this wallet to the validated x402 recipient.");
  }
  const signedNonce = String(nonce || "").toLowerCase();
  if (!HASH_RE.test(signedNonce) || !receipt.logs.some(log =>
    normalizeAddress(log?.address) === ZEROEX_X402_USDC &&
    String(log?.topics?.[0] || "").toLowerCase() === AUTHORIZATION_USED_TOPIC &&
    String(log?.topics?.[1] || "").toLowerCase() === "0x" + "0".repeat(24) + wallet.slice(2) &&
    String(log?.topics?.[2] || "").toLowerCase() === signedNonce)) {
    throw new Error("Base receipt does not show that the authorization signed for this request (its EIP-3009 nonce) was used.");
  }
  return {
    verified: true,
    nonce: signedNonce,
    chainId: 8453,
    transaction: String(settlement.transaction).toLowerCase(),
    payer: wallet,
    payTo: recipient,
    asset: ZEROEX_X402_USDC,
    amountAtomic: expectedAmount,
    blockNumber: typeof receipt.blockNumber === "string" ? receipt.blockNumber : null
  };
}

export function validateZeroExX402QuoteIntent(quote, { sellToken, buyToken, sellAmount, taker } = {}) {
  const expectedSell = normalizeAddress(sellToken);
  const expectedBuy = normalizeAddress(buyToken);
  const expectedTaker = normalizeAddress(taker);
  const expectedAmount = normalizePositiveAtomic(sellAmount, "Expected sell amount");
  if (!quote || typeof quote !== "object" || Array.isArray(quote) ||
      !expectedSell || !expectedBuy || !expectedTaker || expectedSell === expectedBuy ||
      normalizeAddress(quote.sellToken) !== expectedSell ||
      normalizeAddress(quote.buyToken) !== expectedBuy ||
      String(quote.sellAmount || "") !== expectedAmount ||
      (quote.taker !== undefined && normalizeAddress(quote.taker) !== expectedTaker) ||
      normalizeAddress(quote.transaction?.to) !== ZEROEX_X402_ALLOWANCE_HOLDER ||
      !/^\d+$/.test(String(quote.buyAmount || "")) ||
      !/^\d+$/.test(String(quote.minBuyAmount || "")) ||
      BigInt(quote.minBuyAmount) <= 0n || BigInt(quote.buyAmount) < BigInt(quote.minBuyAmount)) {
    throw new Error("The paid 0x firm quote does not match the exact wallet, token pair, sell amount or minimum-output fields.");
  }
  return { verified: true, sellToken: expectedSell, buyToken: expectedBuy, sellAmount: expectedAmount, taker: expectedTaker };
}

function toJsonSafe(value) {
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(toJsonSafe);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toJsonSafe(item)]));
  }
  return value;
}

export function createInjectedWalletEvmSigner(provider, walletAddress, getActiveChallenge, onSigned = () => {}) {
  const wallet = normalizeAddress(walletAddress);
  if (!wallet || !provider || typeof provider.request !== "function") {
    throw new Error("A connected EIP-1193 Base wallet provider is required.");
  }
  return {
    address: wallet,
    async signTypedData(typedData) {
      const challenge = getActiveChallenge?.();
      if (!challenge || typedData?.primaryType !== "TransferWithAuthorization") {
        throw new Error("Only the validated x402 EIP-3009 TransferWithAuthorization signature is permitted.");
      }
      const domain = typedData.domain || {};
      const message = typedData.message || {};
      if (Number(domain.chainId) !== 8453 ||
          normalizeAddress(domain.verifyingContract) !== ZEROEX_X402_USDC ||
          domain.name !== EXPECTED_USDC_NAME ||
          String(domain.version) !== EXPECTED_USDC_VERSION ||
          normalizeAddress(message.from) !== wallet ||
          normalizeAddress(message.to) !== challenge.payTo ||
          String(message.value) !== ZEROEX_X402_AMOUNT ||
          String(message.validAfter) !== "0" ||
          !/^\d+$/.test(String(message.validBefore || "")) ||
          BigInt(message.validBefore) <= BigInt(Math.floor(Date.now() / 1000)) ||
          !/^0x[0-9a-f]{64}$/i.test(String(message.nonce || ""))) {
        throw new Error("Refusing to sign x402 data that does not match the exact 0.01 Base USDC authorization.");
      }
      if (!typedData.types?.TransferWithAuthorization) {
        throw new Error("x402 EIP-3009 type definition is missing.");
      }
      const payload = toJsonSafe({
        domain,
        types: typedData.types,
        primaryType: typedData.primaryType,
        message
      });
      await assertTradableWallet(provider, wallet);
      const signature = await provider.request({
        method: "eth_signTypedData_v4",
        params: [wallet, JSON.stringify(payload)]
      });
      if (typeof signature !== "string" || !/^0x[0-9a-f]{130}$/i.test(signature)) {
        throw new Error("Wallet returned an invalid EIP-712 signature.");
      }
      onSigned(challenge.expectedKind, String(message.nonce).toLowerCase());
      return signature;
    }
  };
}

async function loadX402Sdk() {
  const [core, http, evm, fetchModule] = await Promise.all([
    import("https://esm.sh/@x402/core@2.34.0/client"),
    import("https://esm.sh/@x402/core@2.34.0/http"),
    import("https://esm.sh/@x402/evm@2.34.0/exact/client"),
    import("https://esm.sh/@x402/fetch@2.34.0")
  ]);
  if (typeof core.x402Client !== "function" ||
      typeof http.x402HTTPClient !== "function" ||
      typeof evm.ExactEvmScheme !== "function" ||
      typeof fetchModule.wrapFetchWithPayment !== "function") {
    throw new Error("The pinned official x402 v2 browser SDK modules did not expose the expected API.");
  }
  return {
    x402Client: core.x402Client,
    x402HTTPClient: http.x402HTTPClient,
    ExactEvmScheme: evm.ExactEvmScheme,
    wrapFetchWithPayment: fetchModule.wrapFetchWithPayment
  };
}

/**
 * User-initiated paid 0x price + firm quote pair.
 * Each request is exactly 0.01 Base USDC; maximum pair charge is 0.02 USDC.
 * Never retries an uncertain request at the application layer.
 */
export function zeroExX402AttemptKey({ walletAddress, sellToken, buyToken, sellAmount } = {}) {
  const wallet = normalizeAddress(walletAddress);
  const sell = normalizeAddress(sellToken);
  const buy = normalizeAddress(buyToken);
  const amount = normalizePositiveAtomic(sellAmount, "Sell amount");
  if (!wallet || !sell || !buy || sell === buy) throw new Error("Invalid wallet and Base swap intent for x402 payment guard.");
  return "payguard:x402-attempt:v1:" + [wallet, sell, buy, amount].join(":");
}

export function readZeroExX402Attempt(storage, key) {
  if (!storage || typeof storage.getItem !== "function") throw new Error("Persistent browser storage is required to prevent duplicate x402 payments.");
  const raw = storage.getItem(key);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && ["IN_PROGRESS", "UNCERTAIN", "SETTLED"].includes(value.state)
      ? value
      : { state: "UNCERTAIN", startedAt: 0, reason: "Stored payment state is malformed; manual wallet review is required." };
  } catch {
    return { state: "UNCERTAIN", startedAt: 0, reason: "Stored payment state is malformed; manual wallet review is required." };
  }
}

export function clearZeroExX402Attempt(storage, key, { walletHistoryChecked = false } = {}) {
  if (walletHistoryChecked !== true) {
    throw new Error("A pending x402 payment lock can only be cleared after the user confirms Base wallet history was checked.");
  }
  if (!storage || typeof storage.removeItem !== "function") throw new Error("Persistent browser storage is unavailable.");
  storage.removeItem(key);
  return true;
}

export async function requestZeroExX402PriceAndQuote({
  provider,
  walletAddress,
  sellToken,
  buyToken,
  sellAmount,
  confirmPayment,
  trustedPayTo = [],
  fetchImpl = globalThis.fetch,
  storage = globalThis.localStorage
} = {}) {
  const wallet = normalizeAddress(walletAddress);
  if (!wallet || !provider || typeof provider.request !== "function" ||
      typeof fetchImpl !== "function" || typeof confirmPayment !== "function") {
    throw new Error("A connected wallet, browser fetch and explicit payment confirmation are required.");
  }
  const chainId = await provider.request({ method: "eth_chainId" });
  const accounts = await provider.request({ method: "eth_accounts" });
  if ((String(chainId).toLowerCase() !== "0x2105" && String(chainId) !== "8453") ||
      !Array.isArray(accounts) || normalizeAddress(accounts[0]) !== wallet) {
    throw new Error("Reconnect the same wallet on Base Mainnet before paying for a 0x quote.");
  }
  // A recipient that only appears in the 402 challenge is not trusted. Without an
  // independently configured recipient list, nothing is requested or signed.
  const trusted = new Set((Array.isArray(trustedPayTo) ? trustedPayTo : []).map(normalizeAddress).filter(Boolean));
  if (trusted.size === 0) {
    throw new Error("No trusted 0x x402 payment recipient is configured, so paid requests are disabled.");
  }
  const urls = buildZeroExX402Urls({ sellToken, buyToken, sellAmount, taker: wallet });
  const attemptKey = zeroExX402AttemptKey({ walletAddress: wallet, sellToken, buyToken, sellAmount });
  const previousAttempt = readZeroExX402Attempt(storage, attemptKey);
  if (previousAttempt && ["IN_PROGRESS", "UNCERTAIN"].includes(previousAttempt.state)) {
    throw new Error("A previous 0x x402 payment attempt for this exact wallet and swap is unresolved. Check Base wallet activity and the recorded settlement transaction(s) before explicitly clearing its payment lock. No second charge was sent.");
  }
  const accepted = await confirmPayment({
    totalUsd: "0.02",
    perRequestUsd: "0.01",
    paymentNetwork: ZEROEX_X402_NETWORK,
    paymentAsset: ZEROEX_X402_USDC,
    requests: ["Indicative price", "Firm swap quote"],
    signer: "Connected wallet · EIP-3009"
  });
  if (accepted !== true) throw new Error("Paid 0x quote cancelled. No x402 request was sent.");

  const sdk = await loadX402Sdk();
  let activeChallenge = null;
  let expectedPayTo = null;
  const chargedKinds = new Set();
  const signedKinds = new Set();
  const signedNonces = new Map();
  storage.setItem(attemptKey, JSON.stringify({
    state: "IN_PROGRESS",
    startedAt: Date.now(),
    wallet,
    requests: ["price", "quote"],
    signedKinds: []
  }));
  const client = new sdk.x402Client();
  client.register(ZEROEX_X402_NETWORK, new sdk.ExactEvmScheme(
    createInjectedWalletEvmSigner(provider, wallet, () => activeChallenge, (kind, nonce) => {
      if ([...signedNonces.values()].includes(nonce)) {
        throw new Error("x402 authorization nonce was reused; refusing to submit it.");
      }
      signedNonces.set(kind, nonce);
      signedKinds.add(kind);
      storage.setItem(attemptKey, JSON.stringify({
        state: "UNCERTAIN",
        startedAt: Date.now(),
        wallet,
        requests: ["price", "quote"],
        signedKinds: [...signedKinds],
        reason: "An EIP-3009 authorization was signed; settlement must be verified before another request."
      }));
    })
  ));
  client.registerPolicy((_version, requirements) => requirements.filter(item =>
    item?.scheme === "exact" &&
    item?.network === ZEROEX_X402_NETWORK &&
    String(item?.amount || "") === ZEROEX_X402_AMOUNT &&
    normalizeAddress(item?.asset) === ZEROEX_X402_USDC &&
    item?.extra?.name === EXPECTED_USDC_NAME &&
    String(item?.extra?.version || "") === EXPECTED_USDC_VERSION &&
    (item?.extra?.assetTransferMethod === undefined || item.extra.assetTransferMethod === "eip3009")
  ));
  const httpClient = new sdk.x402HTTPClient(client);
  httpClient.onPaymentRequired(async ({ paymentRequired, requestUrl }) => {
    const proxyPath = new URL(requestUrl, globalThis.location?.origin || "https://pay-guard-orcin.vercel.app").pathname;
    const kind = proxyPath.includes("/price/") ? "price" : proxyPath.includes("/quote/") ? "quote" : null;
    if (!kind) throw new Error("Unexpected PayGuard x402 proxy route.");
    if (chargedKinds.has(kind) || chargedKinds.size >= 2) {
      throw new Error("Duplicate x402 charge attempt refused; a price or quote request will never be automatically retried.");
    }
    const validated = validateZeroExX402Challenge({
      paymentRequired,
      requestUrl: paymentRequired?.resource?.url,
      walletAddress: wallet,
      expectedKind: kind,
      expectedPayTo,
      expectedParams: new URL(kind === "price" ? urls.priceUrl : urls.quoteUrl).search
    });
    if (!trusted.has(validated.payTo)) {
      throw new Error("x402 challenge names a payment recipient that is not in the trusted list. Nothing was signed.");
    }
    expectedPayTo = expectedPayTo || validated.payTo;
    activeChallenge = validated;
    chargedKinds.add(kind);
  });
  const paidFetch = sdk.wrapFetchWithPayment(fetchImpl, httpClient);

  async function requestPaid(url, kind) {
    let response;
    try {
      response = await paidFetch(url, {
        method: "GET",
        cache: "no-store",
        redirect: "error",
        credentials: "omit",
        headers: { accept: "application/json" }
      });
    } catch (error) {
      throw new Error(
        "The paid 0x " + kind + " request failed or its settlement is uncertain. Do not retry automatically: " +
        String(error?.message || "unknown x402 transport error").slice(0, 180)
      );
    }
    if (!response.ok) {
      throw new Error("The paid 0x " + kind + " endpoint returned HTTP " + response.status + ". No retry was attempted.");
    }
    const settlement = decodeZeroExX402Settlement(response.headers.get("PAYMENT-RESPONSE"), wallet);
    const receipt = await verifyZeroExX402SettlementReceipt(provider, settlement, {
      walletAddress: wallet,
      payTo: expectedPayTo,
      nonce: signedNonces.get(kind)
    });
    const previousState = readZeroExX402Attempt(storage, attemptKey) || {};
    if ((previousState.settlementTransactions || []).includes(settlement.transaction)) {
      throw new Error("0x reported an already used settlement transaction. Do not repeat the paid request.");
    }
    const settlementTransactions = [...new Set([
      ...(Array.isArray(previousState.settlementTransactions) ? previousState.settlementTransactions : []),
      settlement.transaction
    ])];
    const settlementReceipts = [
      ...(Array.isArray(previousState.settlementReceipts) ? previousState.settlementReceipts : []),
      { transaction: receipt.transaction, blockNumber: receipt.blockNumber, amountAtomic: receipt.amountAtomic }
    ];
    storage.setItem(attemptKey, JSON.stringify({
      state: "UNCERTAIN",
      startedAt: Date.now(),
      wallet,
      signedKinds: [...signedKinds],
      settlementTransactions,
      settlementReceipts,
      reason: "A Base USDC payment receipt was verified; the full two-request pair is not yet complete."
    }));
    let body;
    try { body = await response.json(); } catch {
      throw new Error("0x " + kind + " settled, but its JSON response was malformed. Do not repeat the paid request.");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new Error("0x " + kind + " settled, but its response shape is invalid. Do not repeat the paid request.");
    }
    const responseAttestation = response.headers.get("x-payguard-0x-response-attestation");
    return { body, settlement, receipt, responseAttestation };
  }

  try {
    const price = await requestPaid(urls.priceUrl, "price");
    if (!chargedKinds.has("price") || !signedKinds.has("price")) {
      throw new Error("0x price endpoint did not complete the expected signed $0.01 x402 payment.");
    }
    const quote = await requestPaid(urls.quoteUrl, "quote");
    if (!chargedKinds.has("quote") || !signedKinds.has("quote")) {
      throw new Error("0x quote endpoint did not complete the expected signed $0.01 x402 payment.");
    }
    const quoteIntent = validateZeroExX402QuoteIntent(quote.body, {
      sellToken, buyToken, sellAmount, taker: wallet
    });
    const result = {
      service: "0x-x402-price-and-quote",
      quoteGeneratedAt: Date.now(),
      paymentNetwork: ZEROEX_X402_NETWORK,
      paymentAsset: ZEROEX_X402_USDC,
      totalPaidAtomic: ZEROEX_X402_MAX_PAIR_AMOUNT,
      totalPaidUsdc: "0.02",
      wallet,
      price: price.body,
      quote: quote.body,
      quoteIntentVerified: quoteIntent.verified,
      settlements: {
        price: price.settlement,
        quote: quote.settlement
      },
      verifiedPaymentReceipts: {
        price: price.receipt,
        quote: quote.receipt
      },
      responseAttestations: {
        price: price.responseAttestation,
        quote: quote.responseAttestation
      },
      noTradeExecuted: true,
      note: "These are paid 0x API responses only. They do not authorize or execute a stock transaction."
    };
    storage.setItem(attemptKey, JSON.stringify({
      state: "SETTLED",
      startedAt: Date.now(),
      wallet,
      signedKinds: [...signedKinds],
      settlementTransactions: [price.settlement.transaction, quote.settlement.transaction],
      settlementReceipts: [price.receipt, quote.receipt]
    }));
    return result;
  } catch (error) {
    if (signedKinds.size > 0) {
      const previousState = readZeroExX402Attempt(storage, attemptKey) || {};
      storage.setItem(attemptKey, JSON.stringify({
        ...previousState,
        state: "UNCERTAIN",
        startedAt: Date.now(),
        wallet,
        signedKinds: [...signedKinds],
        reason: String(error?.message || "Payment settlement is uncertain").slice(0, 240)
      }));
    } else {
      storage.removeItem(attemptKey);
    }
    throw error;
  }
}
