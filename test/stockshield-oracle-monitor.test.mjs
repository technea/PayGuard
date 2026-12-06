import test from "node:test";
import assert from "node:assert/strict";
import { inspectStockOracleRisk } from "../src/stockshield/oracle-monitor.mjs";

const TOKEN = "0xb20000000000000000000078ee7ce2fE4908108C";
const FEED = "0x04689a41629776563E6822F76f2e57D148d28513";
const NOW = 1_798_000_000;

function word(value) {
  return BigInt(value).toString(16).padStart(64, "0");
}

function mockFetch({ price = 120, dexPrice = 120, liquidity = 50000, updatedAt = NOW - 60, chainId = "0x2105", failCoinbase = false, failDex = false, paused = false, registryMultiplier = 1000000000000000000n, tokenMultiplier = 1000000000000000000n } = {}) {
  return async (url, init) => {
    if (url === "https://api.coinbase.com/v1/tokenized-stocks/nav-feeds") {
      if (failCoinbase) return { ok: false, status: 503, json: async () => ({}) };
      return { ok: true, json: async () => ({ nav_feeds: [{ contract_address: TOKEN, nav_feed_address: FEED }] }) };
    }
    if (url.startsWith("https://api.dexscreener.com/token-pairs/v1/base/")) {
      if (failDex) return { ok: false, status: 503, json: async () => ({}) };
      return { ok: true, json: async () => ([{
        pairAddress: "0x2222222222222222222222222222222222222222",
        dexId: "aerodrome",
        baseToken: { address: TOKEN },
        priceUsd: String(dexPrice),
        liquidity: { usd: liquidity }
      }]) };
    }
    const request = JSON.parse(init.body);
    if (request.method === "eth_chainId") return { ok: true, json: async () => ({ result: chainId }) };
    const data = request.params[0].data;
    if (data.startsWith("0xd4197e82")) return { ok: true, json: async () => ({ result: "0x" + word(registryMultiplier) + word(paused ? 1 : 0) }) };
    if (data === "0x1b3ed722") return { ok: true, json: async () => ({ result: "0x" + word(tokenMultiplier) }) };
    if (data === "0xfeaf968c") {
      const answer = BigInt(Math.round(price * 1e8));
      const encoded = "0x" + [100n, answer, BigInt(updatedAt), BigInt(updatedAt), 100n].map(word).join("");
      return { ok: true, json: async () => ({ result: encoded }) };
    }
    if (data === "0x313ce567") return { ok: true, json: async () => ({ result: "0x" + word(8) }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
}

test("rejects unknown token addresses before querying providers", async () => {
  const result = await inspectStockOracleRisk({ contractAddress: "0x1111111111111111111111111111111111111111" }, { fetchImpl: mockFetch(), nowMs: NOW * 1000 });
  assert.equal(result.status, "UNVERIFIED");
  assert.ok(result.reasonCodes.includes("TOKEN_NOT_IN_OFFICIAL_REGISTRY"));
});

test("detects a liquid-pool divergence from the Chainlink NAV reference", async () => {
  const result = await inspectStockOracleRisk({ contractAddress: TOKEN }, { fetchImpl: mockFetch({ dexPrice: 132 }), nowMs: NOW * 1000 });
  assert.equal(result.status, "PRICE_ORACLE_RISK");
  assert.ok(result.divergencePct > 3);
  assert.equal(result.oracle.navPrice, 120);
});

test("does not flag low liquidity as oracle manipulation", async () => {
  const result = await inspectStockOracleRisk({ contractAddress: TOKEN }, { fetchImpl: mockFetch({ liquidity: 1000, dexPrice: 180 }), nowMs: NOW * 1000 });
  assert.equal(result.status, "LOW_LIQUIDITY");
  assert.equal(result.divergencePct, null);
});

test("does not compare a potentially stale feed without market-calendar context", async () => {
  const result = await inspectStockOracleRisk({ contractAddress: TOKEN }, { fetchImpl: mockFetch({ updatedAt: NOW - 48 * 3600 }), nowMs: NOW * 1000 });
  assert.equal(result.status, "UNVERIFIED");
  assert.ok(result.reasonCodes.includes("ORACLE_FRESHNESS_REQUIRES_MARKET_CONTEXT"));
});

test("fails closed when Coinbase feed mapping is unavailable", async () => {
  const result = await inspectStockOracleRisk({ contractAddress: TOKEN }, { fetchImpl: mockFetch({ failCoinbase: true }), nowMs: NOW * 1000 });
  assert.equal(result.status, "UNVERIFIED");
  assert.ok(result.reasonCodes.includes("NAV_FEED_DIRECTORY_UNAVAILABLE"));
});

test("fails closed on unsupported chain", async () => {
  const result = await inspectStockOracleRisk({ contractAddress: TOKEN }, { fetchImpl: mockFetch({ chainId: "0x1" }), nowMs: NOW * 1000 });
  assert.equal(result.status, "UNVERIFIED");
  assert.ok(result.reasonCodes.includes("UNSUPPORTED_CHAIN"));
});

test("does not compare prices while the Coinbase OracleRegistry pause flag is active", async () => {
  const result = await inspectStockOracleRisk({ contractAddress: TOKEN }, { fetchImpl: mockFetch({ paused: true }), nowMs: NOW * 1000 });
  assert.equal(result.status, "UNVERIFIED");
  assert.ok(result.reasonCodes.includes("ORACLE_PAUSED_CORPORATE_ACTION"));
  assert.equal(result.oracle, null);
});

test("detects a mismatch between B20 multiplier and Coinbase OracleRegistry", async () => {
  const result = await inspectStockOracleRisk({ contractAddress: TOKEN }, { fetchImpl: mockFetch({ registryMultiplier: 2000000000000000000n, tokenMultiplier: 1000000000000000000n }), nowMs: NOW * 1000 });
  assert.equal(result.status, "PRICE_ORACLE_RISK");
  assert.ok(result.reasonCodes.includes("MULTIPLIER_MISMATCH"));
});
