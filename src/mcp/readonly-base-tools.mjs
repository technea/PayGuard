/**
 * Read-only Base Mainnet RPC and 0x x402 evidence tools for MCP.
 * These tools inspect/simulate only: they never sign, pay, approve or broadcast.
 */
import { fetchBaseTransactionReceipt } from "../zeroex-settler-registry.mjs";

const BASE_CHAIN_ID = "0x2105";
const BASE_RPC_URL = process.env.BASE_RPC_URL || process.env.STOCKSHIELD_BASE_RPC_URL || "https://mainnet.base.org";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const X402_ORIGIN = "https://agent.api.0x.org";
const NETWORK = "eip155:8453";
const AMOUNT = "10000";
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const ADDRESS_RE = /^0x[0-9a-f]{40}$/i;
const HASH_RE = /^0x[0-9a-f]{64}$/i;
const DATA_RE = /^0x(?:[0-9a-f]{2})*$/i;

function envelope(tool, status, data = null, errors = [], limitations = []) {
  return { tool, status, read_only: true, advisory_only: true, chain_id: 8453, observed_at: new Date().toISOString(), data, errors, limitations,
    signing_enabled: false, payment_executed: false, approval_granted: false, transaction_broadcast: false };
}
function decodeBase64Json(value, label) {
  if (typeof value !== "string" || value.length < 8 || value.length > 65536) throw new Error(label + " header is missing or oversized.");
  try { return JSON.parse(Buffer.from(value, "base64").toString("utf8")); }
  catch { throw new Error(label + " header is not valid base64 JSON."); }
}
function normalizeAddress(value) {
  return typeof value === "string" && ADDRESS_RE.test(value) ? value.toLowerCase() : null;
}
function validX402Requirement(challenge, url) {
  if (challenge?.x402Version !== 2 || !Array.isArray(challenge.accepts) || challenge.resource?.url !== url.href) {
    throw new Error("0x did not return a matching x402 v2 challenge.");
  }
  const eligible = challenge.accepts.filter(item =>
    item?.scheme === "exact" && item?.network === NETWORK &&
    String(item?.amount || "") === AMOUNT &&
    normalizeAddress(item?.asset) === USDC &&
    item?.extra?.name === "USD Coin" && String(item?.extra?.version || "") === "2" &&
    (item?.extra?.assetTransferMethod === undefined || item.extra.assetTransferMethod === "eip3009") &&
    normalizeAddress(item?.payTo) && Number.isInteger(item?.maxTimeoutSeconds) &&
    item.maxTimeoutSeconds >= 15 && item.maxTimeoutSeconds <= 600
  );
  if (eligible.length !== 1) throw new Error("Challenge must contain exactly one eligible Base USDC EIP-3009 exact-payment option for 0.01 USDC.");
  return eligible[0];
}
async function rpc(fetchImpl, method, params) {
  const response = await fetchImpl(BASE_RPC_URL, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error("Base RPC returned HTTP " + response.status + ".");
  const payload = await response.json();
  if (payload?.error || payload?.result === undefined) throw new Error("Base RPC " + method + " failed: " + String(payload?.error?.message || "missing result").slice(0, 180));
  return payload.result;
}

export const READONLY_BASE_TOOL_NAMES = Object.freeze([
  "simulate_base_transaction", "inspect_zeroex_x402_challenge", "verify_zeroex_x402_settlement"
]);

export function createReadOnlyBaseTools({ fetchImpl = globalThis.fetch, receiptVerifier = fetchBaseTransactionReceipt } = {}) {
  return [
    {
      name: "simulate_base_transaction",
      title: "Simulate unsigned transaction on Base Mainnet",
      description: "Run a read-only eth_call for an unsigned transaction on Base Mainnet (8453). Requires from, to and calldata. Does not sign, submit, approve or broadcast. A successful eth_call is not a guarantee that a later transaction will execute.",
      inputSchema: { type: "object", additionalProperties: false, required: ["from", "to", "data"], properties: {
        from: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$" },
        to: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$" },
        data: { type: "string", pattern: "^0x([a-fA-F0-9]{2})*$", maxLength: 200002 },
        value: { type: "string", pattern: "^0x[0-9a-fA-F]+$", default: "0x0" },
        gas: { type: "string", pattern: "^0x[0-9a-fA-F]+$" }
      } },
      async run(input = {}) {
        const from = normalizeAddress(input.from), to = normalizeAddress(input.to);
        if (!from || !to || typeof input.data !== "string" || !DATA_RE.test(input.data) || input.data.length > 200002) {
          return envelope("simulate_base_transaction", "INVALID_INPUT", null, ["Valid from/to addresses and even-length hex calldata are required."]);
        }
        const value = input.value ?? "0x0";
        if (typeof value !== "string" || !/^0x[0-9a-f]+$/i.test(value)) return envelope("simulate_base_transaction", "INVALID_INPUT", null, ["value must be a hex quantity."]);
        const call = { from, to, data: input.data, value };
        if (input.gas !== undefined) {
          if (typeof input.gas !== "string" || !/^0x[0-9a-f]+$/i.test(input.gas) || BigInt(input.gas) <= 0n || BigInt(input.gas) > 3000000n) {
            return envelope("simulate_base_transaction", "INVALID_INPUT", null, ["gas must be a positive hex quantity no greater than 3,000,000."]);
          }
          call.gas = input.gas;
        }
        try {
          if (typeof fetchImpl !== "function") throw new Error("Base RPC fetch is unavailable.");
          const chainId = await rpc(fetchImpl, "eth_chainId", []);
          if (String(chainId).toLowerCase() !== BASE_CHAIN_ID) throw new Error("Configured RPC is not Base Mainnet (8453).");
          const [blockNumber, returnData] = await Promise.all([
            rpc(fetchImpl, "eth_blockNumber", []),
            rpc(fetchImpl, "eth_call", [call, "latest"])
          ]);
          if (typeof returnData !== "string" || !DATA_RE.test(returnData)) throw new Error("Base RPC returned malformed eth_call data.");
          return envelope("simulate_base_transaction", "SIMULATED", { chainId: 8453, blockNumber, method: "eth_call", returnData, transaction: call },
            [], ["Read-only simulation at the latest observed block; chain state may change before any later wallet transaction."]);
        } catch (error) {
          return envelope("simulate_base_transaction", "BLOCKED", { chainId: 8453, method: "eth_call", transaction: call },
            [String(error?.message || "Base eth_call failed.").slice(0, 240)]);
        }
      }
    },
    {
      name: "inspect_zeroex_x402_challenge",
      title: "Inspect 0x x402 payment challenge (no payment)",
      description: "Fetch and validate the 0x x402 v2 challenge for a Base Mainnet price or firm-quote request. Does not sign or pay. Requires exactly one 0.01 Base USDC EIP-3009 exact-payment option.",
      inputSchema: { type: "object", additionalProperties: false, required: ["kind", "sellToken", "buyToken", "sellAmount"], properties: {
        kind: { type: "string", enum: ["price", "quote"] },
        sellToken: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$" },
        buyToken: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$" },
        sellAmount: { type: "string", pattern: "^[1-9][0-9]{0,77}$" },
        taker: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$" }
      } },
      async run(input = {}) {
        const sellToken = normalizeAddress(input.sellToken), buyToken = normalizeAddress(input.buyToken);
        const taker = input.kind === "quote" ? normalizeAddress(input.taker) : null;
        if (!["price", "quote"].includes(input.kind) || !sellToken || !buyToken || sellToken === buyToken ||
            !/^[1-9][0-9]{0,77}$/.test(String(input.sellAmount || "")) || (input.kind === "quote" && !taker) ||
            (input.kind === "price" && input.taker !== undefined)) {
          return envelope("inspect_zeroex_x402_challenge", "INVALID_INPUT", null, ["Provide a valid Base token pair, positive atomic sell amount, and taker only for firm quotes."]);
        }
        const path = input.kind === "price" ? "/v1/x402/swap-allowance-holder-price/" : "/v1/x402/swap-allowance-holder-quote/";
        const url = new URL(path, X402_ORIGIN);
        url.searchParams.set("chainId", "8453"); url.searchParams.set("sellToken", sellToken);
        url.searchParams.set("buyToken", buyToken); url.searchParams.set("sellAmount", String(BigInt(input.sellAmount)));
        if (taker) url.searchParams.set("taker", taker);
        try {
          const response = await fetchImpl(url, { method: "GET", headers: { accept: "application/json" }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12000) });
          const header = response.headers.get("payment-required");
          if (response.status !== 402 || !header) {
            return envelope("inspect_zeroex_x402_challenge", response.status === 422 ? "PROVIDER_BLOCKED" : "UNAVAILABLE",
              { providerHttpStatus: response.status, provider: "0x x402", resourceUrl: url.href },
              [response.status === 422 ? "0x rejected this token pair under its provider restrictions." : "Expected an HTTP 402 response with PAYMENT-REQUIRED; no payment was attempted."]);
          }
          const challenge = decodeBase64Json(header, "PAYMENT-REQUIRED");
          const requirement = validX402Requirement(challenge, url);
          return envelope("inspect_zeroex_x402_challenge", "CHALLENGE_VALIDATED", {
            provider: "0x x402", providerHttpStatus: 402, x402Version: 2, kind: input.kind,
            resourceUrl: url.href, network: NETWORK, asset: USDC, amountAtomic: AMOUNT,
            payTo: normalizeAddress(requirement.payTo), scheme: "exact", assetTransferMethod: "eip3009",
            maxTimeoutSeconds: requirement.maxTimeoutSeconds, eligibleOptions: 1
          }, [], ["Challenge inspection only. No wallet signature, USDC payment or quote settlement occurred."]);
        } catch (error) {
          return envelope("inspect_zeroex_x402_challenge", "UNAVAILABLE", null, [String(error?.message || "Unable to inspect 0x x402 challenge.").slice(0, 240)]);
        }
      }
    },
    {
      name: "verify_zeroex_x402_settlement",
      title: "Verify 0x x402 Base USDC settlement",
      description: "Read-only verification of a supplied PAYMENT-RESPONSE and independently fetched 0x Base x402 challenge. The recipient is derived from the live provider challenge, never accepted from the caller. Confirms the payer, exact 0.01 USDC transfer and successful Base receipt. Does not initiate or retry payment.",
      inputSchema: { type: "object", additionalProperties: false, required: ["paymentResponse", "walletAddress", "kind", "sellToken", "buyToken", "sellAmount"], properties: {
        paymentResponse: { type: "string", minLength: 8, maxLength: 65536, description: "Base64 PAYMENT-RESPONSE header value returned by 0x." },
        walletAddress: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$" },
        kind: { type: "string", enum: ["price", "quote"] },
        sellToken: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$" },
        buyToken: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$" },
        sellAmount: { type: "string", pattern: "^[1-9][0-9]{0,77}$" },
        taker: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$", description: "Required for quote verification and must equal walletAddress. Must be omitted for price verification." }
      } },
      async run(input = {}) {
        const wallet = normalizeAddress(input.walletAddress);
        const sellToken = normalizeAddress(input.sellToken);
        const buyToken = normalizeAddress(input.buyToken);
        const amount = String(input.sellAmount || "");
        const taker = input.kind === "quote" ? normalizeAddress(input.taker) : null;
        if (!wallet || !sellToken || !buyToken || sellToken === buyToken ||
            !["price", "quote"].includes(input.kind) || !/^[1-9][0-9]{0,77}$/.test(amount) ||
            (input.kind === "quote" && taker !== wallet) ||
            (input.kind === "price" && input.taker !== undefined)) {
          return envelope("verify_zeroex_x402_settlement", "INVALID_INPUT", null, [
            "Provide a valid Base swap intent. Quote taker must equal walletAddress; price verification must omit taker."
          ]);
        }
        try {
          if (typeof fetchImpl !== "function") throw new Error("0x x402 challenge fetch is unavailable.");
          const path = input.kind === "price" ? "/v1/x402/swap-allowance-holder-price/" : "/v1/x402/swap-allowance-holder-quote/";
          const resourceUrl = new URL(path, X402_ORIGIN);
          resourceUrl.searchParams.set("chainId", "8453");
          resourceUrl.searchParams.set("sellToken", sellToken);
          resourceUrl.searchParams.set("buyToken", buyToken);
          resourceUrl.searchParams.set("sellAmount", String(BigInt(amount)));
          if (taker) resourceUrl.searchParams.set("taker", taker);

          // Re-fetch the unpaid 402 challenge from the fixed 0x origin. This
          // prevents a caller-supplied payTo from being treated as trusted.
          const challengeResponse = await fetchImpl(resourceUrl, {
            method: "GET",
            headers: { accept: "application/json" },
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.timeout(12000)
          });
          const paymentRequired = challengeResponse.headers?.get("payment-required");
          if (challengeResponse.status !== 402 || !paymentRequired) {
            throw new Error("0x did not return an unpaid HTTP 402 challenge for the exact settlement intent.");
          }
          const challenge = decodeBase64Json(paymentRequired, "PAYMENT-REQUIRED");
          const requirement = validX402Requirement(challenge, resourceUrl);
          const payTo = normalizeAddress(requirement.payTo);
          if (!payTo || /^0x0{40}$/i.test(payTo)) {
            throw new Error("0x challenge did not provide a valid settlement recipient.");
          }

          const settlement = decodeBase64Json(input.paymentResponse, "PAYMENT-RESPONSE");
          const payer = normalizeAddress(settlement?.payer);
          const txHash = typeof settlement?.transaction === "string" ? settlement.transaction.toLowerCase() : "";
          if (settlement?.success !== true || settlement?.network !== NETWORK || payer !== wallet || !HASH_RE.test(txHash)) {
            throw new Error("PAYMENT-RESPONSE does not prove successful settlement for this wallet on Base Mainnet.");
          }
          const receipt = await receiptVerifier(txHash, { expectedFrom: wallet, expectedTo: USDC });
          if (receipt?.status !== "CONFIRMED" || receipt?.verified !== true || receipt?.chainId !== 8453 || receipt?.transferLogsComplete !== true) {
            return envelope("verify_zeroex_x402_settlement", "NOT_VERIFIED", { settlement, receipt, payTo },
              ["Base receipt is pending, failed, mismatched or incomplete."]);
          }
          const matches = (receipt.transferLogs || []).filter(log => {
            const topics = log.topics || [];
            return normalizeAddress(log.address) === USDC && String(topics[0] || "").toLowerCase() === TRANSFER_TOPIC &&
              ("0x" + String(topics[1] || "").slice(-40)).toLowerCase() === wallet &&
              ("0x" + String(topics[2] || "").slice(-40)).toLowerCase() === payTo &&
              /^0x[0-9a-f]{64}$/i.test(String(log.data || "")) && BigInt(log.data).toString() === AMOUNT;
          });
          if (matches.length !== 1) throw new Error("Base receipt does not prove exactly one 0.01 USDC transfer from the payer to the recipient independently returned by 0x.");
          return envelope("verify_zeroex_x402_settlement", "SETTLEMENT_VERIFIED", {
            chainId: 8453, network: NETWORK, payer: wallet, payTo, asset: USDC, amountAtomic: AMOUNT,
            transaction: txHash, blockNumber: receipt.blockNumber, receiptStatus: receipt.receiptStatus,
            resourceUrl: resourceUrl.href, kind: input.kind, sellToken, buyToken, sellAmount: amount
          }, [], ["Receipt verification only. The 0x challenge was fetched without payment; no payment was initiated by this tool."]);
        } catch (error) {
          return envelope("verify_zeroex_x402_settlement", "NOT_VERIFIED", null, [String(error?.message || "Settlement verification failed.").slice(0, 240)]);
        }
      }
    }
  ];
}
