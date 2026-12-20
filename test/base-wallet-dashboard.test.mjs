import test from "node:test";
import assert from "node:assert/strict";
import { fetchBaseWalletActivity } from "../src/base-wallet-dashboard.mjs";

const WALLET = "0x1111111111111111111111111111111111111111";
const TOKEN = "0x2222222222222222222222222222222222222222";
const HASH = "0x" + "a".repeat(64);

function mockFetch(routes) {
  const called = [];
  const fetchImpl = async url => {
    called.push(url);
    const key = url.split("?")[0].replace("https://base.blockscout.com/api/v2", "");
    const value = routes[key];
    if (value instanceof Error) return { ok: false, status: 503, json: async () => ({}) };
    return { ok: true, json: async () => value || { items: [], next_page_params: null } };
  };
  fetchImpl.called = called;
  return fetchImpl;
}

test("merges wallet transactions and ERC-20 transfers by transaction hash", async () => {
  const fetchImpl = mockFetch({
    ["/addresses/" + WALLET + "/transactions"]: {
      items: [{ hash: HASH, timestamp: "2026-12-20T08:00:00Z", from: { hash: WALLET }, to: { hash: TOKEN }, method: "swapExactTokensForTokens", status: "ok", value: "0", fee: { value: "100" } }],
      next_page_params: null
    },
    ["/addresses/" + WALLET + "/token-transfers"]: {
      items: [{ transaction_hash: HASH, timestamp: "2026-12-20T08:00:00Z", from: { hash: WALLET }, to: { hash: "0x3333333333333333333333333333333333333333" }, token: { symbol: "USDC", address_hash: TOKEN, decimals: 6 }, total: { value: "25000000", decimals: 6 } }],
      next_page_params: null
    }
  });
  const result = await fetchBaseWalletActivity(WALLET, { fetchImpl, apiBase: "https://base.blockscout.com/api/v2", apiKey: "" });
  assert.equal(result.status, "SUCCESS");
  assert.equal(result.transactionCount, 1);
  assert.equal(result.items[0].hash, HASH);
  assert.equal(result.items[0].transfers.length, 1);
  assert.equal(result.items[0].transfers[0].symbol, "USDC");
  assert.equal(result.items[0].transfers[0].amount, "25");
});

test("returns PARTIAL and keeps available activity when one explorer endpoint fails", async () => {
  const fetchImpl = mockFetch({
    ["/addresses/" + WALLET + "/transactions"]: { items: [{ hash: HASH, timestamp: "2026-12-20T08:00:00Z", status: "ok" }], next_page_params: null },
    ["/addresses/" + WALLET + "/token-transfers"]: new Error("unavailable")
  });
  const result = await fetchBaseWalletActivity(WALLET, { fetchImpl, alchemyApiKey: "" });
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.items.length, 1);
  assert.equal(result.scanCompletionStatus, "PARTIAL");
  assert.equal(result.warnings.length, 1);
});

test("reports pagination so UI never claims a truncated page is complete", async () => {
  const fetchImpl = async url => ({
    ok: true,
    json: async () => url.includes("/transactions")
      ? { items: [{ hash: HASH, timestamp: "2026-12-20T08:00:00Z", status: "ok" }], next_page_params: { block_number: 100, index: 2, items_count: 50 } }
      : { items: [], next_page_params: null }
  });
  const result = await fetchBaseWalletActivity(WALLET, { fetchImpl, maxPages: 1 });
  assert.equal(result.hasMoreTransactions, true);
  assert.equal(result.status, "PARTIAL");
});

test("rejects invalid wallet addresses without contacting the explorer", async () => {
  let called = false;
  const result = await fetchBaseWalletActivity("not-an-address", { fetchImpl: async () => { called = true; } });
  assert.equal(result.status, "ERROR");
  assert.equal(called, false);
});

test("uses safe explorer cursors to load the next page without forwarding arbitrary query keys", async () => {
  const urls = [];
  const fetchImpl = async url => {
    urls.push(new URL(url));
    return { ok: true, json: async () => ({ items: [], next_page_params: null }) };
  };
  await fetchBaseWalletActivity(WALLET, {
    fetchImpl,
    transactionCursor: { block_number: 100, index: 4, items_count: 50, malicious: "no" },
    transferCursor: { block_number: 90, index: 2, items_count: 50, injected: "no" },
    maxPages: 1
  });
  assert.equal(urls.length, 2);
  assert.equal(urls[0].searchParams.get("block_number"), "100");
  assert.equal(urls[0].searchParams.get("index"), "4");
  assert.equal(urls[0].searchParams.has("malicious"), false);
  assert.equal(urls[1].searchParams.get("block_number"), "90");
  assert.equal(urls[1].searchParams.get("index"), "2");
  assert.equal(urls[1].searchParams.get("type"), "ERC-20");
  assert.equal(urls[1].searchParams.has("injected"), false);
});

test("skips already-exhausted explorer streams when paging the other stream", async () => {
  const urls = [];
  const fetchImpl = async url => {
    urls.push(url);
    return {
      ok: true,
      json: async () => ({
        items: [{ transaction_hash: HASH, timestamp: "2026-12-20T08:00:00Z", from: { hash: WALLET }, to: { hash: TOKEN }, token: { symbol: "STOCK", address_hash: TOKEN, decimals: 18 }, total: { value: "1000000000000000000", decimals: 18 } }],
        next_page_params: null
      })
    };
  };
  const result = await fetchBaseWalletActivity(WALLET, {
    fetchImpl,
    skipTransactions: true,
    transferCursor: { block_number: 100, index: 1, items_count: 50 },
    maxPages: 1
  });
  assert.equal(urls.length, 1);
  assert.match(urls[0], /token-transfers/);
  assert.equal(result.items.length, 1);
  assert.equal(result.hasMoreTransactions, false);
});

test("falls back to Alchemy Base transfers when Blockscout is forbidden", async () => {
  const calls = [];
  const destination = "0x3333333333333333333333333333333333333333";
  const stock = "0x4444444444444444444444444444444444444444";
  const fetchImpl = async (url, options = {}) => {
    if (options.method !== "POST") return { ok: false, status: 403, json: async () => ({}) };
    const body = JSON.parse(options.body);
    calls.push(body);
    const query = body.params[0];
    const transfer = query.fromAddress ? {
      category: "erc20", from: WALLET, to: destination, value: 25, asset: "USDC",
      hash: HASH,
      rawContract: { address: TOKEN, decimal: "0x6", value: "0x17d7840" },
      metadata: { blockTimestamp: "2026-12-20T08:00:00Z" }
    } : {
      category: "erc20", from: stock, to: WALLET, value: 0.5, asset: "NVDAc",
      hash: HASH,
      rawContract: { address: stock, decimal: "0x12", value: "0x6f05b59d3b20000" },
      metadata: { blockTimestamp: "2026-12-20T08:00:00Z" }
    };
    return { ok: true, json: async () => ({ result: { transfers: [transfer] } }) };
  };
  const result = await fetchBaseWalletActivity(WALLET, { fetchImpl, alchemyApiKey: "test-key", maxPages: 1 });
  assert.equal(result.status, "SUCCESS");
  assert.equal(result.provider, "Alchemy Base Mainnet");
  assert.equal(result.transactionCount, 1);
  assert.equal(result.items[0].status, "UNKNOWN");
  assert.equal(result.items[0].transfers.length, 2);
  assert.ok(result.items[0].transfers.some(item => item.symbol === "USDC" && item.amount === "25"));
  assert.ok(result.items[0].transfers.some(item => item.symbol === "NVDAc" && item.amount === "0.5"));
  assert.ok(result.warnings.some(item => item.includes("Blockscout was unavailable")));
  assert.equal(calls.length, 2);
});

test("Alchemy wallet activity cursors load only the remaining stream", async () => {
  const calls = [];
  const fetchImpl = async (_url, options = {}) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    return { ok: true, json: async () => ({ result: { transfers: [] } }) };
  };
  const result = await fetchBaseWalletActivity(WALLET, {
    fetchImpl,
    alchemyApiKey: "test-key",
    transactionCursor: "alchemy-next-page",
    skipTransfers: true,
    maxPages: 1
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "alchemy_getAssetTransfers");
  assert.equal(calls[0].params.length, 1);
  assert.equal(calls[0].params[0].pageKey, "alchemy-next-page");
  assert.equal(calls[0].params[0].fromAddress, WALLET);
  assert.deepEqual(calls[0].params[0].category, ["external", "internal", "erc20"]);
  assert.equal(calls[0].params[0].toAddress, undefined);
  assert.equal(result.status, "SUCCESS");
  assert.equal(result.hasMoreTransactions, false);
  assert.equal(result.hasMoreTokenTransfers, false);
});


test("retries Alchemy HTTP 429 with bounded backoff before reporting history unavailable", async () => {
  let alchemyCalls = 0;
  const transfer = {
    category: "erc20",
    from: WALLET,
    to: "0x3333333333333333333333333333333333333333",
    value: 1,
    asset: "USDC",
    hash: HASH,
    rawContract: { address: TOKEN, decimal: "0x6", value: "0xf4240" },
    metadata: { blockTimestamp: "2026-12-20T08:00:00Z" }
  };
  const fetchImpl = async (_url, options = {}) => {
    if (options.method !== "POST") return { ok: false, status: 403, json: async () => ({}) };
    alchemyCalls += 1;
    if (alchemyCalls === 1) {
      return { ok: false, status: 429, headers: { get: () => null }, json: async () => ({}) };
    }
    const query = JSON.parse(options.body).params[0];
    return {
      ok: true,
      json: async () => ({ result: { transfers: query.fromAddress ? [transfer] : [] } })
    };
  };
  const result = await fetchBaseWalletActivity(WALLET, { fetchImpl, alchemyApiKey: "test-key", maxPages: 1 });
  assert.equal(result.status, "SUCCESS");
  assert.equal(result.provider, "Alchemy Base Mainnet");
  assert.equal(alchemyCalls, 3, "one retry plus the second address direction");
  assert.equal(result.transactionCount, 1);
});
