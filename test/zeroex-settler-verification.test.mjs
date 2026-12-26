import test from "node:test";
import assert from "node:assert/strict";
import { decodeZeroExSettlerExecute, ZEROEX_SETTLER_EXECUTE_SELECTOR } from "../src/zeroex-settler-abi.mjs";
import {
  verifyZeroExSettlerTarget,
  fetchBaseTransactionReceipt,
  ZEROEX_SETTLER_REGISTRY_BASE,
  ZEROEX_SETTLER_OWNER_OF_SELECTOR,
  ZEROEX_SETTLER_PREV_SELECTOR
} from "../src/zeroex-settler-registry.mjs";
import { isVerifiedZeroExSettlerRegistryEvidence } from "../src/zeroex-swap.mjs";

const TAKER = "0x1111111111111111111111111111111111111111";
const STOCK = "0x2222222222222222222222222222222222222222";
const CURRENT = "0x3333333333333333333333333333333333333333";
const PREVIOUS = "0x4444444444444444444444444444444444444444";
const padAddress = value => "0".repeat(24) + value.slice(2).toLowerCase();
const word = value => BigInt(value).toString(16).padStart(64, "0");

function encodeSettlerExecute({
  recipient = TAKER,
  buyToken = STOCK,
  minAmountOut = "1000",
  actionsCount = 1,
  actionSelectors
} = {}) {
  const selectors = Array.isArray(actionSelectors)
    ? actionSelectors
    : Array.from({ length: actionsCount }, () => "deadbeef");
  const offsets = [];
  const tails = [];
  let nextOffset = selectors.length * 32;
  for (const selector of selectors) {
    if (typeof selector !== "string" || !/^[0-9a-f]{8}$/i.test(selector)) {
      throw new TypeError("Action selectors must be exactly four bytes of hex.");
    }
    offsets.push(word(nextOffset));
    const paddedSelector = selector.toLowerCase().padEnd(64, "0");
    tails.push(word(4) + paddedSelector);
    nextOffset += 64;
  }
  const actions = word(selectors.length) + offsets.join("") + tails.join("");
  return ZEROEX_SETTLER_EXECUTE_SELECTOR + padAddress(recipient) + padAddress(buyToken) +
    word(minAmountOut) + word(160) + word(0) + actions;
}
const addressResult = address => "0x" + padAddress(address);
const response = result => ({ ok: true, json: async () => ({ jsonrpc: "2.0", id: 1, result }) });

test("decodes stable Settler AllowedSlippage envelope without interpreting unstable DEX action selectors", () => {
  const decoded = decodeZeroExSettlerExecute(encodeSettlerExecute());
  assert.equal(decoded.ok, true);
  assert.equal(decoded.decoded.recipient, TAKER);
  assert.equal(decoded.decoded.buyToken, STOCK);
  assert.equal(decoded.decoded.minAmountOut, "1000");
  assert.equal(decoded.decoded.actionsCount, 1);
  assert.deepEqual(decoded.decoded.actions, [{ index: 0, selector: "0xdeadbeef", payloadLengthBytes: 4, payloadDecoded: false }]);
  assert.equal(decoded.decoded.actionPayloadsDecoded, false);
  assert.equal(decoded.decoded.actionAnalysisStatus, "SELECTORS_ONLY_UNSTABLE_ACTION_ABI");
});

test("exposes selector metadata for each action without interpreting unstable DEX payload layouts", () => {
  const decoded = decodeZeroExSettlerExecute(encodeSettlerExecute({
    actionsCount: 4,
    actionSelectors: ["deadbeef", "cafebabe", "11223344", "aabbccdd"]
  }));
  assert.equal(decoded.ok, true);
  assert.equal(decoded.decoded.actionsCount, 4);
  assert.deepEqual(decoded.decoded.actions.map(action => action.selector), [
    "0xdeadbeef", "0xcafebabe", "0x11223344", "0xaabbccdd"
  ]);
  assert.ok(decoded.decoded.actions.every(action => action.payloadDecoded === false));
});

test("rejects wrong entrypoint and malformed action offsets, and decodes a zero minimum output", () => {
  assert.equal(decodeZeroExSettlerExecute("0xdeadbeef" + "00".repeat(160)).ok, false);
  const zeroMin = decodeZeroExSettlerExecute(encodeSettlerExecute({ minAmountOut: "0" }));
  assert.equal(zeroMin.ok, true);
  assert.equal(zeroMin.decoded.minAmountOut, "0");
  const malformed = encodeSettlerExecute().slice(0, 10) + padAddress(TAKER) + padAddress(STOCK) +
    word(1000) + word(159) + word(0) + encodeSettlerExecute().slice(10 + 64 * 5);
  assert.equal(decodeZeroExSettlerExecute(malformed).ok, false);
});

test("rejects truncation and unexpected trailing bytes", () => {
  const valid = encodeSettlerExecute();
  assert.equal(decodeZeroExSettlerExecute(valid.slice(0, -64)).ok, false);
  assert.equal(decodeZeroExSettlerExecute(valid + "00".repeat(32)).code, "TRAILING_SETTLER_CALLDATA");
});

test("verifies current Settler from Base registry at a single block", async () => {
  const calls = [];
  const fetchImpl = async (_url, options) => {
    const request = JSON.parse(options.body);
    calls.push(request);
    if (request.method === "eth_chainId") return response("0x2105");
    if (request.method === "eth_blockNumber") return response("0x1234");
    if (request.method === "eth_call") return response(addressResult(CURRENT));
    throw new Error("unexpected RPC method");
  };
  const result = await verifyZeroExSettlerTarget(CURRENT, { fetchImpl });
  assert.equal(result.status, "VERIFIED");
  assert.equal(result.deployment, "CURRENT");
  assert.equal(result.registryAddress, ZEROEX_SETTLER_REGISTRY_BASE);
  assert.equal(result.registeredSettlerAddress, CURRENT);
  assert.equal(result.matchedBy, "ownerOf");
  assert.equal(result.registryChecks.ownerOf.queried, true);
  assert.equal(result.registryChecks.ownerOf.result, CURRENT);
  assert.equal(result.registryChecks.ownerOf.matchesTarget, true);
  assert.equal(result.registryChecks.prev.queried, false, "prev must not be queried when ownerOf already matches");
  assert.equal(result.registryChecks.prev.result, null);
  assert.equal(isVerifiedZeroExSettlerRegistryEvidence(result, CURRENT), true);
  assert.equal(isVerifiedZeroExSettlerRegistryEvidence({
    ...result, registryAddress: CURRENT
  }, CURRENT), false, "the Settler address must never be accepted as the registry contract");
  assert.equal(calls.filter(call => call.method === "eth_call").length, 1);
  assert.equal(calls.at(-1).params[0].to, ZEROEX_SETTLER_REGISTRY_BASE);
  assert.equal(calls.at(-1).params[0].data, ZEROEX_SETTLER_OWNER_OF_SELECTOR + word(2));
});

test("supports the previous Settler only for 0x API deployment dwell time", async () => {
  let ethCall = 0;
  const fetchImpl = async (_url, options) => {
    const request = JSON.parse(options.body);
    if (request.method === "eth_chainId") return response("0x2105");
    if (request.method === "eth_blockNumber") return response("0x1234");
    if (request.method === "eth_call") {
      ethCall += 1;
      return response(addressResult(ethCall === 1 ? CURRENT : PREVIOUS));
    }
    throw new Error("unexpected RPC method");
  };
  const result = await verifyZeroExSettlerTarget(PREVIOUS, { fetchImpl });
  assert.equal(result.status, "VERIFIED");
  assert.equal(result.deployment, "PREVIOUS_DWELL_TIME");
  assert.equal(result.registryAddress, ZEROEX_SETTLER_REGISTRY_BASE);
  assert.equal(result.registeredSettlerAddress, PREVIOUS);
  assert.equal(result.matchedBy, "prev");
  assert.equal(result.registryChecks.ownerOf.queried, true);
  assert.equal(result.registryChecks.ownerOf.result, CURRENT);
  assert.equal(result.registryChecks.ownerOf.matchesTarget, false);
  assert.equal(result.registryChecks.prev.queried, true);
  assert.equal(result.registryChecks.prev.result, PREVIOUS);
  assert.equal(result.registryChecks.prev.matchesTarget, true);
  assert.equal(isVerifiedZeroExSettlerRegistryEvidence(result, PREVIOUS), true);
  assert.equal(ethCall, 2);
});

test("fails closed for wrong chain, paused feature, RPC errors and counterfeit Settler", async () => {
  const wrongChain = await verifyZeroExSettlerTarget(CURRENT, { fetchImpl: async () => response("0x1") });
  assert.equal(wrongChain.status, "UNKNOWN");

  let calledPrev = false;
  const paused = await verifyZeroExSettlerTarget(CURRENT, { fetchImpl: async (_url, options) => {
    const request = JSON.parse(options.body);
    if (request.method === "eth_chainId") return response("0x2105");
    if (request.method === "eth_blockNumber") return response("0x123");
    if (request.method === "eth_call") return { ok: true, json: async () => ({ error: { message: "paused" } }) };
    calledPrev = request.params?.[0]?.data?.startsWith(ZEROEX_SETTLER_PREV_SELECTOR);
    throw new Error("unexpected RPC method");
  } });
  assert.equal(paused.status, "UNKNOWN");
  assert.equal(calledPrev, false);

  const counterfeit = await verifyZeroExSettlerTarget(PREVIOUS, { fetchImpl: async (_url, options) => {
    const request = JSON.parse(options.body);
    if (request.method === "eth_chainId") return response("0x2105");
    if (request.method === "eth_blockNumber") return response("0x123");
    if (request.method === "eth_call") return response(addressResult(CURRENT));
    throw new Error("unexpected RPC method");
  } });
  assert.equal(counterfeit.status, "BLOCKED");
  assert.equal(counterfeit.verified, false);

  const unavailable = await verifyZeroExSettlerTarget(CURRENT, { fetchImpl: async () => { throw new Error("network down"); } });
  assert.equal(unavailable.status, "UNKNOWN");
});

test("independently verifies Base transaction sender, target and successful receipt", async () => {
  const txHash = "0x" + "a".repeat(64);
  const calls = [];
  const fetchImpl = async (_url, options) => {
    const request = JSON.parse(options.body);
    calls.push(request.method);
    if (request.method === "eth_chainId") return response("0x2105");
    if (request.method === "eth_getTransactionByHash") return response({ hash: txHash, from: TAKER, to: CURRENT, value: "0x0" });
    if (request.method === "eth_getTransactionReceipt") return response({ transactionHash: txHash, status: "0x1", blockNumber: "0x123", gasUsed: "0x5208" });
    throw new Error("unexpected RPC method");
  };
  const result = await fetchBaseTransactionReceipt(txHash, { fetchImpl, expectedFrom: TAKER, expectedTo: CURRENT });
  assert.equal(result.status, "CONFIRMED");
  assert.equal(result.verified, true);
  assert.equal(result.from, TAKER);
  assert.equal(result.to, CURRENT);
  assert.deepEqual(calls.sort(), ["eth_chainId", "eth_getTransactionByHash", "eth_getTransactionReceipt"].sort());
});

test("keeps missing receipts pending and rejects sender or target mismatches", async () => {
  const txHash = "0x" + "b".repeat(64);
  const pending = await fetchBaseTransactionReceipt(txHash, { fetchImpl: async (_url, options) => {
    const method = JSON.parse(options.body).method;
    if (method === "eth_chainId") return response("0x2105");
    return response(null);
  } });
  assert.equal(pending.status, "PENDING");
  const mismatch = await fetchBaseTransactionReceipt(txHash, { fetchImpl: async (_url, options) => {
    const method = JSON.parse(options.body).method;
    if (method === "eth_chainId") return response("0x2105");
    if (method === "eth_getTransactionByHash") return response({ hash: txHash, from: PREVIOUS, to: CURRENT });
    return response({ transactionHash: txHash, status: "0x1" });
  }, expectedFrom: TAKER, expectedTo: CURRENT });
  assert.equal(mismatch.status, "MISMATCH");
  assert.equal(mismatch.verified, false);
});

test("marks reverted receipts failed and unknown RPC states remain unknown", async () => {
  const txHash = "0x" + "c".repeat(64);
  const failed = await fetchBaseTransactionReceipt(txHash, { fetchImpl: async (_url, options) => {
    const method = JSON.parse(options.body).method;
    if (method === "eth_chainId") return response("0x2105");
    if (method === "eth_getTransactionByHash") return response({ hash: txHash, from: TAKER, to: CURRENT });
    return response({ transactionHash: txHash, status: "0x0" });
  } });
  assert.equal(failed.status, "FAILED");
  const unknown = await fetchBaseTransactionReceipt(txHash, { fetchImpl: async (_url, options) => {
    const method = JSON.parse(options.body).method;
    if (method === "eth_chainId") return response("0x2105");
    if (method === "eth_getTransactionByHash") return response({ hash: txHash, from: TAKER, to: CURRENT });
    return response({ transactionHash: txHash });
  } });
  assert.equal(unknown.status, "UNKNOWN");
});

test("returns bounded sanitized ERC-20 transfer logs from an independently verified Base receipt", async () => {
  const txHash = "0x" + "d".repeat(64);
  const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const padTopic = address => "0x" + address.slice(2).toLowerCase().padStart(64, "0");
  const transfer = {
    address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    topics: [transferTopic, padTopic(TAKER), padTopic(STOCK)],
    data: "0x" + word("25000000")
  };
  const fetchImpl = async (_url, options) => {
    const method = JSON.parse(options.body).method;
    if (method === "eth_chainId") return response("0x2105");
    if (method === "eth_getTransactionByHash") return response({ hash: txHash, from: TAKER, to: CURRENT });
    if (method === "eth_getTransactionReceipt") return response({
      transactionHash: txHash, status: "0x1", logs: [transfer, { address: CURRENT, topics: ["0x1234"], data: "0x" }]
    });
    throw new Error("unexpected RPC method");
  };
  const result = await fetchBaseTransactionReceipt(txHash, { fetchImpl, expectedFrom: TAKER, expectedTo: CURRENT });
  assert.equal(result.status, "CONFIRMED");
  assert.equal(result.transferLogsComplete, true);
  assert.equal(result.transferLogs.length, 1);
  assert.equal(result.transferLogs[0].address, transfer.address);
  assert.deepEqual(result.transferLogs[0].topics, transfer.topics.slice(0, 3));
  assert.equal(result.transferLogs[0].data, transfer.data);
});

test("withholds P&L receipt logs when Transfer topics are not canonical ERC-20 ABI shape", async () => {
  const txHash = "0x" + "e".repeat(64);
  const paddedWallet = "0x" + "1".repeat(24) + TAKER.slice(2);
  const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const fetchImpl = async (_url, options) => {
    const method = JSON.parse(options.body).method;
    if (method === "eth_chainId") return response("0x2105");
    if (method === "eth_getTransactionByHash") return response({ hash: txHash, from: TAKER, to: CURRENT });
    return response({
      transactionHash: txHash, status: "0x1",
      logs: [{
        address: CURRENT,
        topics: [transferTopic, paddedWallet, "0x" + padAddress(STOCK).slice(2), "0x" + word("1")],
        data: "0x" + word("1")
      }]
    });
  };
  const result = await fetchBaseTransactionReceipt(txHash, { fetchImpl, expectedFrom: TAKER, expectedTo: CURRENT });
  assert.equal(result.status, "CONFIRMED");
  assert.equal(result.transferLogsComplete, false);
  assert.deepEqual(result.transferLogs, []);
});
