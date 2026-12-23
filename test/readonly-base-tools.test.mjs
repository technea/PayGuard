import test from "node:test";
import assert from "node:assert/strict";
import { createReadOnlyBaseTools, READONLY_BASE_TOOL_NAMES } from "../src/mcp/readonly-base-tools.mjs";

const WALLET = "0x1111111111111111111111111111111111111111";
const PAYTO = "0x2222222222222222222222222222222222222222";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const STOCK = "0xb200000000000000000000c2e324d24d7eecd1fb";
const TX = "0x" + "a".repeat(64);
const TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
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

function challengeFixture(kind = "price", { sellToken = USDC, buyToken = STOCK, sellAmount = "1000000", taker, payTo = PAYTO } = {}) {
  const path = kind === "price" ? "/v1/x402/swap-allowance-holder-price/" : "/v1/x402/swap-allowance-holder-quote/";
  const url = new URL(path, "https://agent.api.0x.org");
  url.searchParams.set("chainId", "8453");
  url.searchParams.set("sellToken", sellToken.toLowerCase());
  url.searchParams.set("buyToken", buyToken.toLowerCase());
  url.searchParams.set("sellAmount", String(BigInt(sellAmount)));
  if (taker) url.searchParams.set("taker", taker.toLowerCase());
  const challenge = {
    x402Version: 2,
    resource: { url: url.href },
    accepts: [{
      scheme: "exact", network: "eip155:8453", amount: "10000", asset: USDC, payTo,
      maxTimeoutSeconds: 300, extra: { name: "USD Coin", version: "2", assetTransferMethod: "eip3009" }
    }]
  };
  return {
    url,
    fetchImpl: async (actual, init) => {
      assert.equal(String(actual), url.href);
      assert.equal(init.method, "GET");
      return { status: 402, headers: { get: name => name.toLowerCase() === "payment-required" ? encoded(challenge) : null } };
    }
  };
}
function transferLog({ recipient = PAYTO, amount = 10000, token = USDC, payer = WALLET } = {}) {
  return {
    address: token,
    topics: [TOPIC, "0x" + "0".repeat(24) + payer.slice(2), "0x" + "0".repeat(24) + recipient.slice(2)],
    data: "0x" + BigInt(amount).toString(16).padStart(64, "0")
  };
}
function confirmedReceipt(logs = [transferLog()]) {
  return {
    status: "CONFIRMED", verified: true, chainId: 8453, transferLogsComplete: true,
    blockNumber: "0x456", receiptStatus: "0x1", transferLogs: logs
  };
}

test("verify_zeroex_x402_settlement binds the receipt recipient to a fresh 0x challenge", async () => {
  let receivedHash, options;
  const challenge = challengeFixture("price");
  const receiptVerifier = async (hash, opts) => {
    receivedHash = hash; options = opts;
    return confirmedReceipt();
  };
  const tool = createReadOnlyBaseTools({ fetchImpl: challenge.fetchImpl, receiptVerifier })
    .find(item => item.name === "verify_zeroex_x402_settlement");
  const result = await tool.run({
    paymentResponse: encoded({ success: true, network: "eip155:8453", payer: WALLET, transaction: TX }),
    walletAddress: WALLET, kind: "price", sellToken: USDC, buyToken: STOCK, sellAmount: "1000000"
  });
  assert.equal(result.status, "SETTLEMENT_VERIFIED");
  assert.equal(result.data.transaction, TX);
  assert.equal(result.data.payTo, PAYTO);
  assert.equal(receivedHash, TX);
  assert.deepEqual(options, { expectedFrom: WALLET, expectedTo: USDC });
  assert.equal(result.payment_executed, false);
});

test("verify_zeroex_x402_settlement rejects caller wallet mismatch before receipt lookup", async () => {
  const challenge = challengeFixture("price");
  let receiptCalls = 0;
  const tool = createReadOnlyBaseTools({
    fetchImpl: challenge.fetchImpl,
    receiptVerifier: async () => { receiptCalls++; return confirmedReceipt(); }
  }).find(item => item.name === "verify_zeroex_x402_settlement");
  const result = await tool.run({
    paymentResponse: encoded({ success: true, network: "eip155:8453", payer: PAYTO, transaction: TX }),
    walletAddress: WALLET, kind: "price", sellToken: USDC, buyToken: STOCK, sellAmount: "1000000"
  });
  assert.equal(result.status, "NOT_VERIFIED");
  assert.equal(receiptCalls, 0);
});

test("verify_zeroex_x402_settlement requires quote taker to match the payer wallet", async () => {
  let fetchCalls = 0;
  const fixture = challengeFixture("quote", { taker: WALLET });
  const tool = createReadOnlyBaseTools({
    fetchImpl: async (...args) => { fetchCalls++; return fixture.fetchImpl(...args); },
    receiptVerifier: async () => confirmedReceipt()
  }).find(item => item.name === "verify_zeroex_x402_settlement");
  const result = await tool.run({
    paymentResponse: encoded({ success: true, network: "eip155:8453", payer: WALLET, transaction: TX }),
    walletAddress: WALLET, kind: "quote", sellToken: USDC, buyToken: STOCK, sellAmount: "1000000", taker: PAYTO
  });
  assert.equal(result.status, "INVALID_INPUT");
  assert.equal(fetchCalls, 0);
});

test("verify_zeroex_x402_settlement rejects receipt recipient not returned by 0x", async () => {
  const challenge = challengeFixture("price");
  const tool = createReadOnlyBaseTools({
    fetchImpl: challenge.fetchImpl,
    receiptVerifier: async () => confirmedReceipt([transferLog({ recipient: WALLET })])
  }).find(item => item.name === "verify_zeroex_x402_settlement");
  const result = await tool.run({
    paymentResponse: encoded({ success: true, network: "eip155:8453", payer: WALLET, transaction: TX }),
    walletAddress: WALLET, kind: "price", sellToken: USDC, buyToken: STOCK, sellAmount: "1000000"
  });
  assert.equal(result.status, "NOT_VERIFIED");
});

test("verify_zeroex_x402_settlement rejects missing challenge, incomplete receipt and duplicate transfers", async () => {
  const unavailable = createReadOnlyBaseTools({
    fetchImpl: async () => ({ status: 200, headers: { get: () => null } }),
    receiptVerifier: async () => confirmedReceipt()
  }).find(item => item.name === "verify_zeroex_x402_settlement");
  const input = {
    paymentResponse: encoded({ success: true, network: "eip155:8453", payer: WALLET, transaction: TX }),
    walletAddress: WALLET, kind: "price", sellToken: USDC, buyToken: STOCK, sellAmount: "1000000"
  };
  assert.equal((await unavailable.run(input)).status, "NOT_VERIFIED");

  const challenge = challengeFixture("price");
  const incomplete = createReadOnlyBaseTools({
    fetchImpl: challenge.fetchImpl,
    receiptVerifier: async () => ({ ...confirmedReceipt(), transferLogsComplete: false })
  }).find(item => item.name === "verify_zeroex_x402_settlement");
  assert.equal((await incomplete.run(input)).status, "NOT_VERIFIED");

  const duplicate = createReadOnlyBaseTools({
    fetchImpl: challenge.fetchImpl,
    receiptVerifier: async () => confirmedReceipt([transferLog(), transferLog()])
  }).find(item => item.name === "verify_zeroex_x402_settlement");
  assert.equal((await duplicate.run(input)).status, "NOT_VERIFIED");
});
