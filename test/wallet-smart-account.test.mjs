import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertTradableWallet } from "../public/assets/js/wallet-connect.mjs";
import { fetchBaseTransactionReceipt } from "../src/zeroex-settler-registry.mjs";

const wallet = "0x" + "1".repeat(40);
const holder = "0x0000000000001ff3684f28c67538d4d072c22734";
const hash = "0x" + "a".repeat(64);
const providerWithCode = code => ({ request: async () => code });

test("plain and 7702-delegated accounts may trade", async () => {
  await assertTradableWallet(providerWithCode("0x"), wallet);
  await assertTradableWallet(providerWithCode("0xef0100" + "2".repeat(40)), wallet);
});

test("contract wallets and unknown wallet types are refused", async () => {
  await assert.rejects(assertTradableWallet(providerWithCode("0x6080"), wallet), /UNSUPPORTED_SMART_WALLET/);
  for (const bad of [null, undefined, "zz"]) {
    await assert.rejects(assertTradableWallet(providerWithCode(bad), wallet), /could not be checked/);
  }
});

test("the x402 signer checks the wallet type before asking for a signature", () => {
  const source = readFileSync(new URL("../public/assets/js/zeroex-x402-wallet.mjs", import.meta.url), "utf8");
  const check = source.indexOf("await assertTradableWallet(provider, wallet)");
  assert.ok(check > 0 && check < source.indexOf('method: "eth_signTypedData_v4"'));
});

test("a bundled smart-account receipt is never accepted as the wallet's own swap", async () => {
  const bundler = "0x" + "3".repeat(40);
  const entryPoint = "0x5ff137d4b0fdcd49dca30c7cf57e578a026d2789";
  const results = {
    eth_chainId: "0x2105",
    eth_getTransactionByHash: { from: bundler, to: entryPoint },
    eth_getTransactionReceipt: { transactionHash: hash, status: "0x1", logs: [] }
  };
  const fetchImpl = async (_url, init) => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: results[JSON.parse(init.body).method] }));
  const out = await fetchBaseTransactionReceipt(hash, { fetchImpl, expectedFrom: wallet, expectedTo: holder });
  assert.equal(out.status, "MISMATCH");
  assert.equal(out.verified, false);
});
