import {
  BASE_USDC_ADDRESS,
  normalizeZeroExPriceResponse,
  normalizeZeroExQuoteResponse
} from "./zeroex-swap.mjs";
import { fetchBaseTransactionReceipt } from "./zeroex-settler-registry.mjs";
import { buildZeroExX402UpstreamUrl } from "./zeroex-x402-proxy.mjs";
import { verifyZeroExX402ResponseAttestation } from "./zeroex-x402-response-attestation.mjs";

export const STOCKSHIELD_X402_NETWORK = "eip155:8453";
export const STOCKSHIELD_X402_PAYMENT_ATOMIC = "10000";
export const STOCKSHIELD_X402_PAIR_ATOMIC = "20000";
const ADDRESS_RE = /^0x[0-9a-f]{40}$/i;
const HASH_RE = /^0x[0-9a-f]{64}$/i;
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const AUTHORIZATION_USED_TOPIC = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";

function address(value) {
  const normalized = String(value || "").toLowerCase();
  return ADDRESS_RE.test(normalized) ? normalized : null;
}

function addressTopic(value) {
  return "0x" + value.slice(2).padStart(64, "0");
}

function decodeAddressTopic(value) {
  if (typeof value !== "string" || !/^0x0{24}[0-9a-f]{40}$/i.test(value)) return null;
  return "0x" + value.slice(-40).toLowerCase();
}

function blocked(code, message) {
  return { verified: false, code, error: message, quote: null, price: null };
}

async function verifyPaymentSettlement(settlement, receiptEvidence, {
  wallet,
  trustedPayTo,
  receiptVerifier
} = {}) {
  const txHash = typeof settlement?.transaction === "string" ? settlement.transaction.toLowerCase() : "";
  const nonce = typeof receiptEvidence?.nonce === "string" ? receiptEvidence.nonce.toLowerCase() : "";
  const payToFromClient = address(receiptEvidence?.payTo);
  if (settlement?.success !== true || settlement?.network !== STOCKSHIELD_X402_NETWORK ||
      address(settlement?.payer) !== wallet || !HASH_RE.test(txHash) ||
      receiptEvidence?.verified !== true || receiptEvidence?.chainId !== 8453 ||
      String(receiptEvidence?.transaction || "").toLowerCase() !== txHash ||
      address(receiptEvidence?.payer) !== wallet || receiptEvidence?.asset?.toLowerCase() !== BASE_USDC_ADDRESS ||
      String(receiptEvidence?.amountAtomic || "") !== STOCKSHIELD_X402_PAYMENT_ATOMIC ||
      !HASH_RE.test(nonce) || !payToFromClient || !trustedPayTo.has(payToFromClient)) {
    throw new Error("The x402 settlement metadata does not match the expected wallet, Base USDC amount, or trusted recipient.");
  }

  const receipt = await receiptVerifier(txHash, { expectedTo: BASE_USDC_ADDRESS });
  if (receipt?.status !== "CONFIRMED" || receipt?.verified !== true ||
      receipt?.chainId !== 8453 || String(receipt?.transactionHash || "").toLowerCase() !== txHash ||
      address(receipt?.to) !== BASE_USDC_ADDRESS) {
    throw new Error("Base RPC did not independently confirm the x402 USDC settlement transaction.");
  }

  const transfers = (Array.isArray(receipt.transferLogs) ? receipt.transferLogs : []).filter(log => {
    const topics = Array.isArray(log?.topics) ? log.topics : [];
    return address(log?.address) === BASE_USDC_ADDRESS &&
      String(topics[0] || "").toLowerCase() === TRANSFER_TOPIC &&
      decodeAddressTopic(topics[1]) === wallet &&
      decodeAddressTopic(topics[2]) === payToFromClient &&
      /^0x[0-9a-f]{64}$/i.test(String(log?.data || "")) &&
      BigInt(log.data).toString() === STOCKSHIELD_X402_PAYMENT_ATOMIC;
  });
  const nonceTopic = "0x" + nonce.slice(2);
  const authorizations = (Array.isArray(receipt.authorizationLogs) ? receipt.authorizationLogs : []).filter(log => {
    const topics = Array.isArray(log?.topics) ? log.topics : [];
    return address(log?.address) === BASE_USDC_ADDRESS &&
      String(topics[0] || "").toLowerCase() === AUTHORIZATION_USED_TOPIC &&
      String(topics[1] || "").toLowerCase() === addressTopic(wallet) &&
      String(topics[2] || "").toLowerCase() === nonceTopic;
  });
  if (transfers.length !== 1 || authorizations.length !== 1) {
    throw new Error("Base receipt does not prove exactly one 0.01 USDC EIP-3009 payment for this wallet, recipient and nonce.");
  }
  return { transaction: txHash, payer: wallet, payTo: payToFromClient, nonce, amountAtomic: STOCKSHIELD_X402_PAYMENT_ATOMIC };
}

/**
 * Verify the browser's paid 0x x402 Price + Quote pair against Base receipts.
 * The returned firm quote is normalized again by each StockShield preparation
 * function against its independently verified request amount and token pair.
 */
export async function verifyStockShieldX402QuoteProof(proof, {
  sellToken,
  buyToken,
  taker,
  trustedPayTo = [],
  receiptVerifier = fetchBaseTransactionReceipt,
  attestationSecret = process.env.ZEROEX_API_KEY,
  now = Date.now(),
  maxAgeMs = 60_000
} = {}) {
  const wallet = address(taker);
  const expectedSell = address(sellToken);
  const expectedBuy = address(buyToken);
  const trusted = new Set((Array.isArray(trustedPayTo) ? trustedPayTo : []).map(address).filter(Boolean));
  if (!wallet || !expectedSell || !expectedBuy || expectedSell === expectedBuy) {
    return blocked("INVALID_INTENT", "A valid Base wallet and distinct Base token pair are required for the paid quote.");
  }
  if (!proof || typeof proof !== "object" || Array.isArray(proof) ||
      proof.service !== "0x-x402-price-and-quote" ||
      proof.paymentNetwork !== STOCKSHIELD_X402_NETWORK ||
      address(proof.paymentAsset) !== BASE_USDC_ADDRESS ||
      address(proof.wallet) !== wallet ||
      String(proof.totalPaidAtomic || "") !== STOCKSHIELD_X402_PAIR_ATOMIC ||
      String(proof.totalPaidUsdc || "") !== "0.02" ||
      proof.quoteIntentVerified !== true || proof.noTradeExecuted !== true ||
      !Number.isFinite(proof.quoteGeneratedAt) ||
      proof.quoteGeneratedAt > now + 5_000 || now - proof.quoteGeneratedAt > maxAgeMs ||
      trusted.size === 0) {
    return blocked("INVALID_X402_PROOF", "A recent, complete, paid 0x x402 quote pair and independently trusted payment recipient are required.");
  }
  const quoteBody = proof.quote;
  const priceBody = proof.price;
  const quotedSell = address(quoteBody?.sellToken);
  const quotedBuy = address(quoteBody?.buyToken);
  const quotedAmount = String(quoteBody?.sellAmount || "");
  if (quotedSell !== expectedSell || quotedBuy !== expectedBuy ||
      !/^[1-9]\d*$/.test(quotedAmount) ||
      address(priceBody?.sellToken) !== expectedSell ||
      address(priceBody?.buyToken) !== expectedBuy ||
      String(priceBody?.sellAmount || "") !== quotedAmount) {
    return blocked("X402_QUOTE_INTENT_MISMATCH", "The paid 0x Price and firm Quote must match the exact requested Base token pair and sell amount.");
  }

  const requestParams = {
    chainId: "8453",
    sellToken: expectedSell,
    buyToken: expectedBuy,
    sellAmount: quotedAmount,
    taker
  };
  const price = normalizeZeroExPriceResponse(priceBody, requestParams);
  const quote = normalizeZeroExQuoteResponse(quoteBody, requestParams);
  if (price.provider !== "0x-v2" || price.dataStatus !== "AVAILABLE" ||
      price.normalized?.liquidityAvailable !== true ||
      quote.provider !== "0x-v2" || quote.dataStatus !== "AVAILABLE" ||
      quote.normalized?.liquidityAvailable !== true) {
    return blocked("X402_QUOTE_INCOMPLETE", "The paid 0x Price and firm Quote must contain complete Base liquidity, issue and simulation evidence.");
  }

  const settlements = proof.settlements || {};
  const evidence = proof.verifiedPaymentReceipts || {};
  const attestations = proof.responseAttestations || {};
  const kinds = ["price", "quote"];
  const signedBodies = { price: priceBody, quote: quoteBody };
  for (const kind of kinds) {
    const params = new URLSearchParams({
      chainId: "8453",
      sellToken: expectedSell,
      buyToken: expectedBuy,
      sellAmount: quotedAmount
    });
    if (kind === "quote") params.set("taker", wallet);
    let upstreamUrl;
    try {
      upstreamUrl = buildZeroExX402UpstreamUrl(kind, params).href;
    } catch {
      return blocked("X402_UPSTREAM_URL_INVALID", "The expected paid 0x upstream URL could not be reconstructed from the requested swap.");
    }
    if (!verifyZeroExX402ResponseAttestation({
      kind,
      url: upstreamUrl,
      status: 200,
      body: signedBodies[kind],
      settlement: settlements[kind]
    }, attestations[kind], attestationSecret)) {
      return blocked("X402_RESPONSE_ATTESTATION_INVALID", "The paid 0x " + kind + " response is not attested by PayGuard's trusted server proxy or was altered after delivery.");
    }
  }
  const txs = new Set();
  const nonces = new Set();
  const verifiedPayments = {};
  try {
    for (const kind of kinds) {
      const settlement = settlements[kind];
      const paymentEvidence = evidence[kind];
      const tx = String(settlement?.transaction || "").toLowerCase();
      const nonce = String(paymentEvidence?.nonce || "").toLowerCase();
      if (txs.has(tx) || nonces.has(nonce)) {
        throw new Error("The x402 price and quote settlements must use separate Base transactions and unique EIP-3009 nonces.");
      }
      const verified = await verifyPaymentSettlement(settlement, paymentEvidence, {
        wallet,
        trustedPayTo: trusted,
        receiptVerifier
      });
      txs.add(verified.transaction);
      nonces.add(verified.nonce);
      if (kind === "price") verifiedPayments.price = verified;
      else verifiedPayments.quote = verified;
    }
    if (verifiedPayments.price.payTo !== verifiedPayments.quote.payTo) {
      throw new Error("The x402 Price and Quote payments must settle to the same independently trusted 0x recipient.");
    }
  } catch (error) {
    return blocked("X402_SETTLEMENT_UNVERIFIED", error?.message || "The two x402 USDC settlement receipts could not be verified.");
  }

  return {
    verified: true,
    network: STOCKSHIELD_X402_NETWORK,
    paymentAsset: BASE_USDC_ADDRESS,
    totalPaidAtomic: STOCKSHIELD_X402_PAIR_ATOMIC,
    totalPaidUsdc: "0.02",
    wallet,
    quoteGeneratedAt: proof.quoteGeneratedAt,
    verifiedPayments,
    price,
    quote
  };
}
