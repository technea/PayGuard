import test from "node:test";
import assert from "node:assert/strict";
import { inspectStockLiquidityRisk } from "../src/stockshield/liquidity-monitor.mjs";

const TOKEN = "0xb20000000000000000000078ee7ce2fE4908108C";
const NOW_UNUSED = 0;

function word(value) {
  return BigInt(value).toString(16).padStart(64, "0");
}

function mockFetch({ liquidity = 120000, buy = true, sell = true, impact = 0.5, failKyber = false } = {}) {
  return async (url, init) => {
    if (url === "https://mainnet.base.org/") {
      const request = JSON.parse(init.body);
      if (request.method === "eth_chainId") return { ok: true, json: async () => ({ result: "0x2105" }) };
      if (request.method === "eth_call") return { ok: true, json: async () => ({ result: "0x" + word(8) }) };
    }
    if (url.startsWith("https://api.dexscreener.com/token-pairs/v1/base/")) {
      return { ok: true, json: async () => ([{
        pairAddress: "0x2222222222222222222222222222222222222222",
        dexId: "aerodrome",
        baseToken: { address: TOKEN },
        priceUsd: "120",
        liquidity: { usd: liquidity },
        volume: { h24: 25000 },
        txns: { h24: { buys: 50, sells: 40 } }
      }]) };
    }
    if (url.startsWith("https://aggregator-api.kyberswap.com/base/api/v1/routes")) {
      if (failKyber) return { ok: false, status: 503, json: async () => ({}) };
      const params = new URL(url).searchParams;
      const isBuy = params.get("tokenOut")?.toLowerCase() === TOKEN.toLowerCase();
      if ((isBuy && !buy) || (!isBuy && !sell)) return { ok: false, status: 422, json: async () => ({ code: 1, message: "No route" }) };
      const amountInUsd = 100;
      const amountOutUsd = amountInUsd * (1 - impact / 100);
      return { ok: true, json: async () => ({ code: 0, data: { routeSummary: { amountInUsd: String(amountInUsd), amountOutUsd: String(amountOutUsd), amountOut: "100000000", swaps: [[]] } } }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
}

test("rejects unknown stock tokens", async () => {
  const result = await inspectStockLiquidityRisk({ contractAddress: "0x1111111111111111111111111111111111111111" }, { fetchImpl: mockFetch() });
  assert.equal(result.status, "UNVERIFIED");
  assert.ok(result.reasonCodes.includes("TOKEN_NOT_IN_OFFICIAL_REGISTRY"));
});

test("reports low liquidity without calling the asset fake", async () => {
  const result = await inspectStockLiquidityRisk({ contractAddress: TOKEN }, { fetchImpl: mockFetch({ liquidity: 1000 }), minimumTotalLiquidityUsd: 50000 });
  assert.equal(result.status, "LOW_LIQUIDITY");
  assert.ok(result.reasonCodes.includes("INSUFFICIENT_POOL_DEPTH"));
});

test("requires both buy and sell route probes for a clean liquidity assessment", async () => {
  const result = await inspectStockLiquidityRisk({ contractAddress: TOKEN }, { fetchImpl: mockFetch(), minimumTotalLiquidityUsd: 50000 });
  assert.equal(result.status, "NO_MATERIAL_LIQUIDITY_RISK");
  assert.equal(result.routes.buy.status, "AVAILABLE");
  assert.equal(result.routes.sell.status, "AVAILABLE");
});

test("flags high route price impact as liquidity risk", async () => {
  const result = await inspectStockLiquidityRisk({ contractAddress: TOKEN }, { fetchImpl: mockFetch({ impact: 7 }) });
  assert.equal(result.status, "LOW_LIQUIDITY");
  assert.ok(result.reasonCodes.includes("HIGH_ROUTE_PRICE_IMPACT"));
});

test("does not infer no route from a provider outage", async () => {
  const result = await inspectStockLiquidityRisk({ contractAddress: TOKEN }, { fetchImpl: mockFetch({ failKyber: true }) });
  assert.equal(result.status, "UNVERIFIED");
  assert.ok(result.reasonCodes.includes("ROUTE_PROVIDER_UNAVAILABLE"));
});
