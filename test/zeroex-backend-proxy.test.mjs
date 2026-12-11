import test from "node:test";
import assert from "node:assert/strict";
import { proxyZeroExInspection } from "../src/zeroex-backend-proxy.mjs";

const sellToken = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const buyToken = "0x4200000000000000000000000000000000000006";
const taker = "0x0881e4c7b81dC36Fc4Fc1c82cE0e97bBB0134F93";

const env = {
  PAYGUARD_ZEROX_ENABLED: "true",
  PAYGUARD_ZEROX_PRICE_ENABLED: "true",
  PAYGUARD_ZEROX_QUOTE_ENABLED: "true",
  STOCKSHIELD_BACKEND_URL: "https://payguard-ml.eastasia.cloudapp.azure.com",
  STOCKSHIELD_API_KEY: "server-side-test-key"
};

function providerPayload(overrides = {}) {
  return {
    sellToken: sellToken.toLowerCase(),
    buyToken: buyToken.toLowerCase(),
    sellAmount: "1000000",
    buyAmount: "694604921392595",
    minBuyAmount: "687658872178669",
    liquidityAvailable: true,
    allowanceTarget: "0x0000000000001ff3684f28c67538d4d072c22734",
    issues: {
      allowance: null,
      balance: null,
      simulationIncomplete: false,
      invalidSourcesPassed: []
    },
    tokenMetadata: {
      sellToken: { buyTaxBps: "0", sellTaxBps: "0" },
      buyToken: { buyTaxBps: "0", sellTaxBps: "0" }
    },
    fees: { zeroExFee: null, integratorFee: null, gasFee: null },
    ...overrides
  };
}

test("price request is sent to Azure with service auth, then normalized", async () => {
  let requestUrl;
  let requestOptions;
  const result = await proxyZeroExInspection("price", {
    chainId: 8453, sellToken, buyToken, sellAmount: "1000000"
  }, {
    env,
    fetchImpl: async (url, options) => {
      requestUrl = new URL(url);
      requestOptions = options;
      return new Response(JSON.stringify(providerPayload()), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
  });

  assert.equal(requestUrl.pathname, "/zeroex/price");
  assert.equal(requestUrl.searchParams.get("chainId"), "8453");
  assert.equal(requestUrl.searchParams.get("sellAmount"), "1000000");
  assert.equal(requestOptions.headers["X-API-Key"], env.STOCKSHIELD_API_KEY);
  assert.equal(requestOptions.headers["0x-api-key"], undefined);
  assert.equal(result.provider, "0x-v2");
  assert.equal(result.normalized.buyAmount, "694604921392595");
  assert.equal(result.readOnly, true);
});

test("quote requests are sent to Azure with the taker and return normalized quote data", async () => {
  let requestUrl;
  const result = await proxyZeroExInspection("quote", {
    chainId: 8453, sellToken, buyToken, sellAmount: "1000000", taker
  }, {
    env,
    fetchImpl: async url => {
      requestUrl = new URL(url);
      return new Response(JSON.stringify(providerPayload({
        transaction: { to: "0x0000000000001ff3684f28c67538d4d072c22734", data: "0x", value: "0" }
      })), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
  });

  assert.equal(requestUrl.pathname, "/zeroex/quote");
  assert.equal(requestUrl.searchParams.get("taker"), taker.toLowerCase());
  assert.equal(result.endpoint, "/swap/allowance-holder/quote");
  assert.equal(result.readOnly, true);
  assert.equal(result.executionBlocked, true);
});

test("quote without taker fails closed without calling Azure", async () => {
  let called = false;
  const result = await proxyZeroExInspection("quote", {
    chainId: 8453, sellToken, buyToken, sellAmount: "1000000"
  }, { env, fetchImpl: async () => { called = true; } });

  assert.equal(called, false);
  assert.equal(result.verdict, "UNVERIFIED");
  assert.equal(result.reasonCodes[0], "MISSING_TAKER_ADDRESS");
});

test("missing Azure configuration fails closed and does not call upstream", async () => {
  let called = false;
  const result = await proxyZeroExInspection("price", {
    chainId: 8453, sellToken, buyToken, sellAmount: "1000000"
  }, {
    env: { ...env, STOCKSHIELD_API_KEY: "" },
    fetchImpl: async () => { called = true; }
  });

  assert.equal(called, false);
  assert.equal(result.dataStatus, "NOT_CONFIGURED");
  assert.equal(result.reasonCodes[0], "ZEROEX_BACKEND_NOT_CONFIGURED");
});

test("upstream authentication failures are not leaked to callers", async () => {
  const result = await proxyZeroExInspection("price", {
    chainId: 8453, sellToken, buyToken, sellAmount: "1000000"
  }, {
    env,
    fetchImpl: async () => new Response("secret details", { status: 401 })
  });

  assert.equal(result.verdict, "UNVERIFIED");
  assert.equal(result.reasonCodes[0], "AZURE_BACKEND_AUTH_FAILED");
  assert.equal(JSON.stringify(result).includes("server-side-test-key"), false);
});
