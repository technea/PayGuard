import test from "node:test";
import assert from "node:assert/strict";
import { createReadOnlyBaseTools, READONLY_BASE_TOOL_NAMES } from "../src/mcp/readonly-base-tools.mjs";

const WALLET = "0x1111111111111111111111111111111111111111";
const PAYTO = "0x2222222222222222222222222222222222222222";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const STOCK = "0xb200000000000000000000c2e324d24d7eecd1fb";
const TX = "0x" + "a".repeat(64);
const TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const AUTHORIZATION_TOPIC = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
const NONCE = "0x" + "4".repeat(64);
const pad = value => "0x" + "0".repeat(24) + value.slice(2);
const encoded = value => Buffer.from(JSON.stringify(value)).toString("base64");

test("read-only Base tool inventory is explicit", () => {
  assert.deepEqual([...READONLY_BASE_TOOL_NAMES], [
    "simulate_base_transaction", "inspect_zeroex_x402_challenge", "verify_zeroex_x402_settlement"
  ]);
});

test("simulate_base_transaction runs only Base eth_call and returns no execution capability", async () => {
  const calls = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    return { ok: true, json: async () => ({ result: body.method === "eth_chainId" ? "0x2105" : body.method === "eth_blockNumber" ? "0x123" : "0xabcdef" }) };
  };
  const tool = createReadOnlyBaseTools({ fetchImpl }).find(item => item.name === "simulate_base_transaction");
  const result = await tool.run({ from: WALLET, to: STOCK, data: "0x1234" });
  assert.equal(result.status, "SIMULATED");
  assert.equal(result.data.chainId, 8453);
  assert.equal(result.data.returnData, "0xabcdef");
  assert.equal(result.signing_enabled, false);
  assert.equal(result.payment_executed, false);
  assert.deepEqual(calls.map(call => call.method).sort(), ["eth_blockNumber", "eth_call", "eth_chainId"]);
  assert.ok(calls.every(call => !String(call.method).startsWith("eth_send")));
});

test("simulate_base_transaction refuses non-Base RPC and malformed calldata", async () => {
  const tool = createReadOnlyBaseTools({ fetchImpl: async (_url, init) => ({
    ok: true, json: async () => ({ result: "0x14a34" })
  }) }).find(item => item.name === "simulate_base_transaction");
  const wrongChain = await tool.run({ from: WALLET, to: STOCK, data: "0x1234" });
  assert.equal(wrongChain.status, "BLOCKED");
  const invalid = await tool.run({ from: WALLET, to: STOCK, data: "0x123" });
  assert.equal(invalid.status, "INVALID_INPUT");
});

test("inspect_zeroex_x402_challenge validates exact Base USDC EIP-3009 option without paying", async () => {
  const challenge = {
    x402Version: 2,
    resource: { url: "https://agent.api.0x.org/v1/x402/swap-allowance-holder-price/?chainId=8453&sellToken=" + USDC + "&buyToken=" + STOCK + "&sellAmount=1000000" },
    accepts: [{
      scheme: "exact", network: "eip155:8453", amount: "10000", asset: USDC, payTo: PAYTO,
      maxTimeoutSeconds: 300, extra: { name: "USD Coin", version: "2", assetTransferMethod: "eip3009" }
    }]
  };
  const tool = createReadOnlyBaseTools({ fetchImpl: async () => ({
    status: 402, headers: { get: name => name.toLowerCase() === "payment-required" ? encoded(challenge) : null }
  }) }).find(item => item.name === "inspect_zeroex_x402_challenge");
  const result = await tool.run({ kind: "price", sellToken: USDC, buyToken: STOCK, sellAmount: "1000000" });
  assert.equal(result.status, "CHALLENGE_VALIDATED");
  assert.equal(result.data.amountAtomic, "10000");
  assert.equal(result.payment_executed, false);
});

test("inspect_zeroex_x402_challenge reports provider token restrictions as blocked", async () => {
  const tool = createReadOnlyBaseTools({ fetchImpl: async () => ({ status: 422, headers: { get: () => null } }) })
    .find(item => item.name === "inspect_zeroex_x402_challenge");
  const result = await tool.run({ kind: "price", sellToken: USDC, buyToken: STOCK, sellAmount: "1000000" });
  assert.equal(result.status, "PROVIDER_BLOCKED");
  assert.equal(result.payment_executed, false);
});

test("verify_zeroex_x402_settlement succeeds only with configured recipient and matching EIP-3009 nonce", async () => {
  let receivedHash, options;
  const receiptVerifier = async (hash, opts) => {
    receivedHash = hash; options = opts;
    return {
      status: "CONFIRMED", verified: true, chainId: 8453, transferLogsComplete: true,
      blockNumber: "0x456", receiptStatus: "0x1",
      authorizationLogs: [{ address: USDC, topics: [AUTHORIZATION_TOPIC, pad(WALLET), NONCE] }],
      transferLogs: [{
        address: USDC,
        topics: [TOPIC, pad(WALLET), pad(PAYTO)],
        data: "0x" + BigInt(10000).toString(16).padStart(64, "0")
      }]
    };
  };
  const tool = createReadOnlyBaseTools({
    receiptVerifier,
    env: { PAYGUARD_ZEROEX_X402_TRUSTED_PAY_TO: PAYTO }
  }).find(item => item.name === "verify_zeroex_x402_settlement");
  const result = await tool.run({
    paymentResponse: encoded({ success: true, network: "eip155:8453", payer: WALLET, transaction: TX }),
    walletAddress: WALLET, nonce: NONCE
  });
  assert.equal(result.status, "SETTLEMENT_VERIFIED");
  assert.equal(result.data.transaction, TX);
  assert.equal(receivedHash, TX);
  assert.deepEqual(options, { expectedTo: USDC });
  assert.equal(result.data.payToTrust, "CONFIGURED_TRUSTED");
  assert.equal(result.data.nonceVerified, true);
  assert.equal(result.payment_executed, false);
});

test("verify_zeroex_x402_settlement rejects a receipt without the exact transfer", async () => {
  const tool = createReadOnlyBaseTools({ receiptVerifier: async () => ({
    status: "CONFIRMED", verified: true, chainId: 8453, transferLogsComplete: true, authorizationLogs: [], transferLogs: []
  }), env: { PAYGUARD_ZEROEX_X402_TRUSTED_PAY_TO: PAYTO } }).find(item => item.name === "verify_zeroex_x402_settlement");
  const result = await tool.run({ paymentResponse: encoded({ success: true, network: "eip155:8453", payer: WALLET, transaction: TX }), walletAddress: WALLET, nonce: NONCE });
  assert.equal(result.status, "NOT_VERIFIED");
});

test("settlement verification refuses an untrusted recipient and an unused nonce", async () => {
  const pad = value => "0x" + "0".repeat(24) + value.slice(2);
  const receiptVerifier = async () => ({
    status: "CONFIRMED", verified: true, chainId: 8453, transferLogsComplete: true,
    authorizationLogs: [{ address: USDC, topics: [AUTHORIZATION_TOPIC, pad(WALLET), NONCE] }],
    transferLogs: [{ address: USDC, topics: [TOPIC, pad(WALLET), pad(PAYTO)], data: "0x" + BigInt(10000).toString(16).padStart(64, "0") }]
  });
  const args = { paymentResponse: encoded({ success: true, network: "eip155:8453", payer: WALLET, transaction: TX }), walletAddress: WALLET, nonce: NONCE };
  const find = env => createReadOnlyBaseTools({ receiptVerifier, env }).find(item => item.name === "verify_zeroex_x402_settlement");
  const untrusted = await find({ PAYGUARD_ZEROEX_X402_TRUSTED_PAY_TO: "0x" + "9".repeat(40) }).run(args);
  assert.equal(untrusted.status, "NOT_VERIFIED");
  const badNonce = await find({ PAYGUARD_ZEROEX_X402_TRUSTED_PAY_TO: PAYTO }).run({ ...args, nonce: "0x" + "5".repeat(64) });
  assert.equal(badNonce.status, "NOT_VERIFIED");
});


test("settlement verification refuses to run without an operator-verified recipient", async () => {
  let receiptCalls = 0;
  const tool = createReadOnlyBaseTools({ env: {}, receiptVerifier: async () => { receiptCalls++; return {}; } })
    .find(item => item.name === "verify_zeroex_x402_settlement");
  const result = await tool.run({ paymentResponse: encoded({ success: true, network: "eip155:8453", payer: WALLET, transaction: TX }), walletAddress: WALLET, nonce: NONCE });
  assert.equal(result.status, "NOT_VERIFIED");
  assert.match(result.errors[0], /No independently verified 0x x402 payTo is configured/);
  assert.equal(receiptCalls, 0);
});

test("settlement verification requires an EIP-3009 nonce even when recipient is trusted", async () => {
  let receiptCalls = 0;
  const tool = createReadOnlyBaseTools({ env: { PAYGUARD_ZEROEX_X402_TRUSTED_PAY_TO: PAYTO }, receiptVerifier: async () => { receiptCalls++; return {}; } })
    .find(item => item.name === "verify_zeroex_x402_settlement");
  const result = await tool.run({ paymentResponse: encoded({ success: true, network: "eip155:8453", payer: WALLET, transaction: TX }), walletAddress: WALLET });
  assert.equal(result.status, "INVALID_INPUT");
  assert.match(result.errors[0], /nonce is required/);
  assert.equal(receiptCalls, 0);
});


test("settlement schema requires nonce and excludes caller-supplied payTo", () => {
  const tool = createReadOnlyBaseTools({ env: { PAYGUARD_ZEROEX_X402_TRUSTED_PAY_TO: PAYTO } })
    .find(item => item.name === "verify_zeroex_x402_settlement");
  assert.deepEqual(tool.inputSchema.required, ["paymentResponse", "walletAddress", "nonce"]);
  assert.equal(Object.hasOwn(tool.inputSchema.properties, "payTo"), false);
  assert.equal(tool.inputSchema.additionalProperties, false);
});

test("settlement verification rejects ambiguous trusted recipient configuration", async () => {
  let receiptCalls = 0;
  const second = "0x3333333333333333333333333333333333333333";
  const tool = createReadOnlyBaseTools({
    env: { PAYGUARD_ZEROEX_X402_TRUSTED_PAY_TO: PAYTO + "," + second },
    receiptVerifier: async () => { receiptCalls++; return {}; }
  }).find(item => item.name === "verify_zeroex_x402_settlement");
  const result = await tool.run({
    paymentResponse: encoded({ success: true, network: "eip155:8453", payer: WALLET, transaction: TX }),
    walletAddress: WALLET, nonce: NONCE
  });
  assert.equal(result.status, "NOT_VERIFIED");
  assert.match(result.errors[0], /More than one trusted x402 payTo is configured/);
  assert.equal(receiptCalls, 0);
});
