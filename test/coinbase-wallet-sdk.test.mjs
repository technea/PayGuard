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
  assert.match(build, /node_modules\\/@base-org\\/account\\/dist\\/base-account\\.min\\.js/);
  assert.match(build, /public\\/assets\\/js\\/base-account\\.min\\.js/);
  assert.match(html, /src="\\/assets\\/js\\/base-account\\.min\\.js\\?v=coinbase-wallet-sdk-2\\.6\\.0"/);
});

test("Coinbase provider initializes only on explicit connect and is restricted to Base Mainnet", () => {
  assert.match(client, /window\\.createBaseAccountSDK/);
  assert.match(client, /appName: "PayGuard"/);
  assert.match(client, /appChainIds: \\[8453\\]/);
  assert.match(client, /preference: \\{ telemetry: false \\}/);
  assert.match(client, /provider\\.request\\(\\{ method: "eth_requestAccounts" \\}\\)/);
  assert.match(client, /wallet_switchEthereumChain/);
  assert.doesNotMatch(client, /window\\.ethereum/);
  assert.doesNotMatch(client, /privateKey|mnemonic|seedPhrase/i);
  assert.match(client, /Connect Coinbase Wallet/);
  assert.match(client, /disconnectBaseWallet/);
});
