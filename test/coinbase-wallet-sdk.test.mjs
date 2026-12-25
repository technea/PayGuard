import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const build = readFileSync(new URL("../scripts/build.mjs", import.meta.url), "utf8");
const html = readFileSync(new URL("../public/stock-pnl.html", import.meta.url), "utf8");
const client = readFileSync(new URL("../public/assets/js/stock-pnl.js", import.meta.url), "utf8");

test("PayGuard pins the official Coinbase Wallet SDK", () => {
  assert.equal(pkg.dependencies["@base-org/account"], "2.6.0");
});

test("official browser bundle is copied into PayGuard same-origin public assets", () => {
  assert.ok(build.includes("node_modules/@base-org/account/dist/base-account.min.js"));
  assert.ok(build.includes("public/assets/js/base-account.min.js"));
  assert.ok(html.includes('/assets/js/base-account.min.js?v=coinbase-wallet-sdk-2.6.0'));
});

test("Coinbase provider initializes only on explicit connect and is restricted to Base Mainnet", () => {
  assert.ok(client.includes("window.createBaseAccountSDK"));
  assert.ok(client.includes('appName: "PayGuard"'));
  assert.ok(client.includes("appChainIds: [8453]"));
  assert.ok(client.includes("preference: { telemetry: false }"));
  assert.ok(client.includes('provider.request({ method: "eth_requestAccounts" })'));
  assert.ok(client.includes("wallet_switchEthereumChain"));
  assert.ok(!client.includes("window.ethereum"));
  assert.doesNotMatch(client, /privateKey|mnemonic|seedPhrase/i);
  assert.ok(client.includes("Connect Coinbase Wallet"));
  assert.ok(client.includes("disconnectBaseWallet"));
});
