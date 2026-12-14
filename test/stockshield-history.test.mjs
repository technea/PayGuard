import test from "node:test";
import assert from "node:assert/strict";
import { getStockShieldHistory } from "../src/stockshield-history.mjs";

const NOW = Date.parse("2026-12-14T12:00:00.000Z");
const ADDRESS = "0xb20000000000000000000078ee7ce2fE4908108C";
const POOL = "0x1111111111111111111111111111111111111111";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bdA02913";
const response = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json" },
});
const token = (overrides = {}) => ({
  symbol: "NVDAc", name: "NVIDIA Corporation", contract_address: ADDRESS,
  decimals: 8, multiplier: "1.025", icon_url: "https://assets.example.test/nvda.svg",
  nav_price: "140.25", nav_price_updated_at: "2026-12-14T10:00:00.000Z", ...overrides,
});
const poolData = {
  data: [{
    id: `base_${POOL}`,
    attributes: { address: POOL, reserve_in_usd: "1250000" },
    relationships: {
      base_token: { data: { id: `base_${ADDRESS.toLowerCase()}` } },
      quote_token: { data: { id: `base_${USDC.toLowerCase()}` } },
      dex: { data: { id: "aerodrome-slipstream" } },
    },
  }],
};
const ohlcvData = {
  data: { attributes: { ohlcv_list: [
    [NOW / 1000 - 30 * 86400, 100, 103, 99, 102, 1000],
    [NOW / 1000 - 8 * 86400, 102, 106, 101, 105, 2000],
    [NOW / 1000 - 24 * 3600, 105, 108, 104, 107, 3000],
    [NOW / 1000 - 3600, 107, 110, 106, 109, 4000],
  ] } },
};

test("history uses paginated Coinbase identity and real GeckoTerminal hourly candles", async () => {
  const requests = [];
  const result = await getStockShieldHistory({
    symbol: "NVDAc", now: NOW,
    fetchImpl: async (url, options) => {
      const parsed = new URL(url);
      requests.push({ url: parsed, options });
      if (parsed.hostname === "api.coinbase.com") {
        if (!parsed.searchParams.has("page_token")) return response({ tokens: [], next_page_token: "cursor-2" });
        return response({ tokens: [token()], next_page_token: null });
      }
      if (parsed.pathname.endsWith("/pools")) return response(poolData);
      if (parsed.pathname.endsWith("/ohlcv/hour")) return response(ohlcvData);
      throw new Error(`Unexpected request: ${url}`);
    },
  });

  assert.equal(result.status, "AVAILABLE");
  assert.equal(result.source, "GeckoTerminal Base pool OHLCV");
  assert.equal(result.contract_address, ADDRESS);
  assert.equal(result.icon_url, "https://assets.example.test/nvda.svg");
  assert.equal(result.multiplier, 1.025);
  assert.equal(result.reference.nav_status, "FRESH");
  assert.equal(result.reference.effective_nav_usd, 143.75625);
  assert.equal(result.pool.address, POOL);
  assert.deepEqual(Object.keys(result.intervals), ["24h", "7d", "1m"]);
  assert.equal(result.intervals["24h"].length, 2);
  assert.equal(result.intervals["7d"].length, 2);
  assert.equal(result.intervals["1m"].length, 4);
  assert.equal(result.metrics["24h"].volume_usd, 7000);
  assert.equal(result.metrics["7d"].volume_usd, 7000);
  assert.equal(result.metrics["1m"].sample_count, 4);
  assert.deepEqual(result.intervals["24h"].map(point => point.timestamp), [NOW - 24 * 3600 * 1000, NOW - 3600 * 1000]);
  assert.equal(requests[1].url.searchParams.get("page_token"), "cursor-2");
  assert.equal(requests[3].url.searchParams.get("limit"), "720");
  assert.equal(requests[3].url.searchParams.get("currency"), "usd");
});

test("stale Coinbase NAV is withheld from reference calculations while real chart data remains", async () => {
  const fetchImpl = async url => {
    const parsed = new URL(url);
    if (parsed.hostname === "api.coinbase.com") return response({ tokens: [token({ nav_price_updated_at: "2026-12-12T10:00:00.000Z" })] });
    if (parsed.pathname.endsWith("/pools")) return response(poolData);
    return response(ohlcvData);
  };
  const result = await getStockShieldHistory({ symbol: "NVDAc", now: NOW, fetchImpl });
  assert.equal(result.reference.nav_status, "STALE");
  assert.equal(result.reference.nav_price_usd, null);
  assert.equal(result.reference.effective_nav_usd, null);
  assert.ok(result.intervals["24h"].length > 0);
});

test("missing Base/USDC pool returns explicit no-data intervals without inventing candles", async () => {
  let ohlcvRequested = false;
  const fetchImpl = async url => {
    const parsed = new URL(url);
    if (parsed.hostname === "api.coinbase.com") return response({ tokens: [token()] });
    if (parsed.pathname.endsWith("/pools")) return response({ data: [] });
    ohlcvRequested = true;
    return response(ohlcvData);
  };
  const result = await getStockShieldHistory({ symbol: "NVDAc", now: NOW, fetchImpl });
  assert.equal(result.status, "NO_REAL_DATA");
  assert.equal(ohlcvRequested, false);
  assert.deepEqual(result.intervals, { "24h": [], "7d": [], "1m": [] });
  assert.deepEqual(result.metrics["24h"], {
    volume_usd: null, latest_price_usd: null, high_usd: null, low_usd: null,
    average_close_usd: null, sample_count: 0,
  });
});

test("unknown ticker and GeckoTerminal provider failures return explicit errors", async () => {
  await assert.rejects(
    getStockShieldHistory({ symbol: "NOPEc", now: NOW, fetchImpl: async url => {
      if (String(url).startsWith("https://api.coinbase.com")) return response({ tokens: [] });
      throw new Error("unexpected request");
    } }),
    error => error.status === 404,
  );
  await assert.rejects(
    getStockShieldHistory({ symbol: "NVDAc", now: NOW, fetchImpl: async url => {
      const parsed = new URL(url);
      if (parsed.hostname === "api.coinbase.com") return response({ tokens: [token()] });
      if (parsed.pathname.endsWith("/pools")) return response(poolData);
      return response({ error: "rate limited" }, 429);
    } }),
    error => error.status === 503,
  );
});
