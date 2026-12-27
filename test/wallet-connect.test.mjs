import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BASE_CHAIN_ID, CONNECT_PROMPT, loadBaseAccountProvider, assertTradableWallet } from "../public/assets/js/wallet-connect.mjs";

const host = { location: { origin: "https://example.test" } };
const source = readFileSync(new URL("../public/assets/js/stock-pnl.js", import.meta.url), "utf8");
const slice = (from, to) => source.slice(source.indexOf(from), source.indexOf(to));

test("initializes the official SDK for Base and returns its provider", async () => {
  const provider = { request() {} };
  let options;
  const out = await loadBaseAccountProvider({ host, loadSdk: async () => ({ createBaseAccountSDK: o => { options = o; return { getProvider: () => provider }; } }) });
  assert.equal(out, provider);
  assert.deepEqual(options, { appName: "PayGuard", appLogoUrl: "https://example.test/assets/payguard-mark.svg", appChainIds: [8453], subAccounts: { creation: "manual", defaultAccount: "universal", funding: "manual" }, preference: { telemetry: false } });
});

test("the shipped SDK bundle exports the initializer", async () => {
  const bundle = await import("../public/assets/js/vendor/base-account.mjs");
  assert.equal(typeof bundle.createBaseAccountSDK, "function");
});

test("an SDK load failure never silently switches to another wallet", async () => {
  const injected = { request() {} };
  const loadSdk = async () => { throw new Error("blocked"); };
  await assert.rejects(loadBaseAccountProvider({ host: { ...host, ethereum: injected }, loadSdk }), /could not be loaded/);
});

test("a Base Account cannot trade even before it is deployed", async () => {
  const provider = { request: async () => "0x" };
  await loadBaseAccountProvider({ host, loadSdk: async () => ({ createBaseAccountSDK: () => ({ getProvider: () => provider }) }) });
  await assert.rejects(assertTradableWallet(provider, "0x" + "1".repeat(40)), /UNSUPPORTED_SMART_WALLET/);
});

// Runs the dashboard's own connect and event handlers against stubs.
function dashboard(provider, injected = provider) {
  const element = () => ({ textContent: "", disabled: false, classList: { add() {}, remove() {} }, replaceChildren() {} });
  const els = new Map();
  const $ = id => els.get(id) || els.set(id, element()).get(id);
  const body = slice("  function bindWalletEvents(provider)", "  function resetWalletView()") +
    slice("  async function connectBaseWallet(", "  async function connectBaseWallet(").concat(
      source.slice(source.indexOf("  async function connectBaseWallet("), source.indexOf("\n  }\n", source.indexOf("  async function connectBaseWallet(")) + 4));
  return new Function("provider", "$", "window", `
    let walletProvider = null, walletEventsBound = new WeakSet(), connectedWalletAddress = null;
    let latestX402PaidContext = 1, activeX402Intent = 1, latestBuyContext = 1, latestSellContext = 1;
    const BASE_CHAIN_ID = "${BASE_CHAIN_ID}", ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
    const $buy = $("buy"), $sell = $("sell"), $connect = $("connect"), $walletStatus = $("status");
    const shortAddress = a => a;
    const resetWalletView = () => {}, updateControlAvailability = () => {}, setNotice = (el, text) => { el.textContent = text; };
    const refreshWalletDashboard = async () => {};
    ${body}
    return { connect: connectBaseWallet, switchTo: next => { walletProvider = next; }, state: () => ({ connectedWalletAddress, latestBuyContext, latestSellContext, status: $walletStatus.textContent }) };
  `)(provider, $, { ethereum: injected });
}

function fakeProvider(startChain, switches = true) {
  const listeners = {};
  let chain = startChain;
  return {
    calls: [],
    emit: (name, value) => listeners[name]?.(value),
    on(name, fn) { listeners[name] = fn; },
    async request({ method }) {
      this.calls.push(method);
      if (method === "eth_requestAccounts") return ["0x" + "1".repeat(40)];
      if (method === "eth_chainId") return chain;
      if (method === "wallet_switchEthereumChain" && switches) chain = BASE_CHAIN_ID;
      return null;
    }
  };
}

test("connecting switches to Base, and refuses any other network", async () => {
  const ok = fakeProvider("0x1");
  const a = dashboard(ok);
  await a.connect();
  assert.ok(ok.calls.includes("wallet_switchEthereumChain"));
  assert.equal(a.state().connectedWalletAddress, "0x" + "1".repeat(40));
  const stuck = dashboard(fakeProvider("0x1", false));
  await stuck.connect();
  assert.equal(stuck.state().connectedWalletAddress, null);
});

test("account switch, network change and disconnect drop prepared trades", async () => {
  for (const [event, value, address] of [
    ["accountsChanged", ["0x" + "2".repeat(40)], "0x" + "2".repeat(40)],
    ["chainChanged", "0x1", "0x" + "1".repeat(40)],
    ["disconnect", undefined, null]
  ]) {
    const provider = fakeProvider(BASE_CHAIN_ID);
    const page = dashboard(provider);
    await page.connect();
    provider.emit(event, value);
    assert.deepEqual([page.state().connectedWalletAddress, page.state().latestBuyContext, page.state().latestSellContext], [address, null, null], event);
  }
});

test("buy and sell without a wallet point to the dashboard", () => {
  assert.ok(source.includes(CONNECT_PROMPT));
  assert.doesNotMatch(source, /Reconnect your Base wallet\./);
});

test("the default button connects the injected wallet, and stale wallet events are ignored", async () => {
  const injected = fakeProvider(BASE_CHAIN_ID);
  const page = dashboard(injected);
  await page.connect();
  assert.ok(injected.calls.includes("eth_requestAccounts"));
  page.switchTo({});
  injected.emit("disconnect");
  assert.equal(page.state().connectedWalletAddress, "0x" + "1".repeat(40));
});
