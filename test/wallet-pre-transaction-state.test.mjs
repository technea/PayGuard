import test from "node:test";
import assert from "node:assert/strict";
import { readBasePreTransactionState } from "../src/wallet-token-scanner.mjs";

const WALLET = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const WETH = "0x4200000000000000000000000000000000000006";
const SPENDER = "0x0000000000001ff3684f28c67538d4d072c22734";
const MAX_UINT = ((1n << 256n) - 1n).toString(16).padStart(64, "0");

function rpcFetch({ chainId = "0x2105", fail = [] } = {}) {
  return async (_url, init) => {
    const request = JSON.parse(init.body);
    const { method, params } = request;
    let result;
    if (method === "eth_chainId") result = chainId;
    else if (method === "eth_gasPrice") result = "0x3b9aca00";
    else if (method === "eth_getBalance") result = "0xde0b6b3a7640000";
    else if (method === "eth_getCode") result = "0x60016000";
    else if (method === "eth_call") {
      const data = params[0].data;
      if (fail.includes(data.slice(0, 10))) {
        return { ok: true, json: async () => ({ jsonrpc: "2.0", id: 1, error: { message: "fixture RPC failure" } }) };
      }
      if (data === "0x313ce567") result = params[0].to.toLowerCase() === USDC ? "0x6" : "0x12";
      else if (data.startsWith("0x70a08231")) result = "0x1dcd6500";
      else if (data.startsWith("0xdd62ed3e")) result = "0x" + MAX_UINT;
      else result = "0x0";
    } else throw new Error("Unexpected RPC method " + method);
    return { ok: true, json: async () => ({ jsonrpc: "2.0", id: 1, result }) };
  };
}

test("Base pre-transaction state returns exact on-chain balances, allowance, gas price and spender code", async () => {
  const result = await readBasePreTransactionState({
    walletAddress: WALLET, tokenAddress: USDC, outputTokenAddress: WETH, spenderAddress: SPENDER
  }, { fetchImpl: rpcFetch() });
  assert.equal(result.status, "OBSERVED");
  assert.equal(result.chainId, 8453);
  assert.equal(result.inputTokenDecimals, 6);
  assert.equal(result.outputTokenDecimals, 18);
  assert.equal(result.nativeBalance.amount, 1);
  assert.equal(result.inputTokenBalance.amount, 500);
  assert.equal(result.allowance.unlimited, true);
  assert.equal(result.spender.hasCode, true);
  assert.equal(result.gasPrice.gwei, 1);
});

test("Base pre-transaction state fails closed for wrong chain and RPC errors", async () => {
  const wrongChain = await readBasePreTransactionState({ tokenAddress: USDC }, { fetchImpl: rpcFetch({ chainId: "0x1" }) });
  assert.equal(wrongChain.status, "UNAVAILABLE");
  assert.equal(wrongChain.chainId, "0x1");
  const failedBalance = await readBasePreTransactionState({
    walletAddress: WALLET, tokenAddress: USDC
  }, { fetchImpl: rpcFetch({ fail: ["0x70a08231"] }) });
  assert.equal(failedBalance.inputTokenBalance.status, "UNAVAILABLE");
  assert.equal(failedBalance.inputTokenBalance.amount, null);
  assert.ok(failedBalance.errors.some(error => /balance unavailable/i.test(error)));
});

test("spender code can be verified without a wallet address", async () => {
  const result = await readBasePreTransactionState({ tokenAddress: USDC, spenderAddress: SPENDER }, { fetchImpl: rpcFetch() });
  assert.equal(result.nativeBalance, null);
  assert.equal(result.allowance, null);
  assert.equal(result.spender.hasCode, true);
});
