import test from "node:test";
import assert from "node:assert/strict";
import { createStockTradeIntent, claimStockTradeIntent, STOCK_INTENT_TTL_SECONDS } from "../src/stockshield-intent-store.mjs";

const ENV = {
  PAYGUARD_INTENT_KV_REST_URL: "https://kv.example.test",
  PAYGUARD_INTENT_KV_REST_TOKEN: "test-token",
  PAYGUARD_ORIGIN: "https://pay-guard-orcin.vercel.app"
};
const STOCK = "0xb200000000000000000000c2e324d24d7eecd1fb";

function redisMock() {
  const values = new Map();
  const calls = [];
  const fetchImpl = async (_url, request) => {
    const command = JSON.parse(request.body);
    calls.push(command);
    if (command[0] === "SET") {
      const [, key, value] = command;
      if (values.has(key)) return new Response(JSON.stringify({ result: null }), { status: 200 });
      values.set(key, value);
      return new Response(JSON.stringify({ result: "OK" }), { status: 200 });
    }
    if (command[0] === "GETDEL") {
      const [, key] = command;
      const value = values.get(key) ?? null;
      values.delete(key);
      return new Response(JSON.stringify({ result: value }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: "unsupported" }), { status: 400 });
  };
  return { values, calls, fetchImpl };
}

test("trade review link carries only a random expiring ID and stores no wallet address", async () => {
  const redis = redisMock();
  const intent = await createStockTradeIntent({
    direction: "BUY", stockAddress: STOCK, amount: "25.5", walletAddress: "0x2222222222222222222222222222222222222222",
    initialDecision: "READY_FOR_USER_REVIEW", reviewOnly: false
  }, { env: ENV, fetchImpl: redis.fetchImpl, now: () => new Date("2026-12-26T10:00:00.000Z") });

  const url = new URL(intent.url);
  assert.equal(url.origin, ENV.PAYGUARD_ORIGIN);
  assert.equal(url.pathname, "/stock-pnl");
  assert.deepEqual([...url.searchParams.keys()], ["intent_id"]);
  assert.match(url.searchParams.get("intent_id"), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(intent.ttlSeconds, STOCK_INTENT_TTL_SECONDS);
  assert.equal(redis.calls[0][3], "EX");
  assert.equal(redis.calls[0][4], String(STOCK_INTENT_TTL_SECONDS));
  assert.equal(redis.calls[0][5], "NX");
  assert.notEqual(redis.calls[0][1], url.searchParams.get("intent_id"), "Redis key must be a digest, not the bearer ID");
  const storedJson = redis.calls[0][2];
  assert.equal(storedJson.includes("0x2222222222222222222222222222222222222222"), false);
  assert.match(JSON.parse(storedJson).walletAddressHash, /^[a-f0-9]{64}$/);
  assert.equal(storedJson.includes("25.5"), true);
});

test("claim is atomic and single-use; result is an allow-listed context", async () => {
  const redis = redisMock();
  const intent = await createStockTradeIntent({
    direction: "SELL", stockAddress: STOCK, amount: "2.75", walletAddress: "0x2222222222222222222222222222222222222222",
    initialDecision: "BLOCKED", reviewOnly: true
  }, { env: ENV, fetchImpl: redis.fetchImpl, now: () => new Date("2026-12-26T10:00:00.000Z") });
  const id = new URL(intent.url).searchParams.get("intent_id");
  const claimed = await claimStockTradeIntent(id, {
    env: ENV, fetchImpl: redis.fetchImpl, now: () => new Date("2026-12-26T10:00:01.000Z")
  });
  assert.deepEqual(claimed, {
    chainId: 8453, direction: "SELL", stockAddress: STOCK, amount: "2.75",
    walletAddressHash: "" + (await import("node:crypto")).createHash("sha256").update("0x2222222222222222222222222222222222222222").digest("hex"),
    initialDecision: "BLOCKED", reviewOnly: true, expiresAt: "2026-12-26T10:10:00.000Z"
  });
  assert.equal(Object.hasOwn(claimed, "taker"), false);
  assert.equal(await claimStockTradeIntent(id, { env: ENV, fetchImpl: redis.fetchImpl }), null);
});

test("expired or malformed IDs cannot be claimed", async () => {
  const redis = redisMock();
  const intent = await createStockTradeIntent({ direction: "BUY", stockAddress: STOCK, amount: "1", walletAddress: "0x2222222222222222222222222222222222222222" }, {
    env: ENV, fetchImpl: redis.fetchImpl, now: () => new Date("2026-12-26T10:00:00.000Z")
  });
  const id = new URL(intent.url).searchParams.get("intent_id");
  assert.equal(await claimStockTradeIntent(id, {
    env: ENV, fetchImpl: redis.fetchImpl, now: () => new Date("2026-12-26T10:10:00.000Z")
  }), null);
  assert.equal(await claimStockTradeIntent("not-an-id", { env: ENV, fetchImpl: redis.fetchImpl }), null);
});

test("link issuance fails closed if durable KV settings are absent", async () => {
  await assert.rejects(
    createStockTradeIntent({ direction: "BUY", stockAddress: STOCK, amount: "1", walletAddress: "0x2222222222222222222222222222222222222222" }, { env: {} }),
    /storage is not configured/
  );
});
