import test from "node:test";
import assert from "node:assert/strict";
import {
  getFastApiBaseRpcHealth,
  getFastApiProxyConfig,
  inspectFastApiStockToken,
  StockShieldProxyError
} from "../src/stockshield/fastapi-proxy.mjs";

const TOKEN = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const ENV = {
  NODE_ENV: "test",
  STOCKSHIELD_BACKEND_URL: "http://127.0.0.1:8000",
  STOCKSHIELD_API_KEY: "test-server-key"
};

function agentPayload(status = "NO_RISK_SIGNAL_DETECTED") {
  return {
    status,
    token_address: TOKEN,
    findings: [],
    data_quality: [],
    recommendation: "Review evidence before interacting.",
    evidence: {
      authenticity: { status: "VERIFIED" },
      oracle: { status: "NO_DIVERGENCE_DETECTED" },
      liquidity: { status: "LIQUIDITY_WITHIN_CONFIGURED_THRESHOLDS" },
      market_manipulation: { status: "NO_ABNORMAL_MARKET_SIGNAL" }
    },
    transaction_protection: {
      advisory_only: true,
      read_only: true,
      signing_enabled: false,
      transaction_execution_enabled: false,
      approval_granted: false
    }
  };
}

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => typeof body === "string" ? body : JSON.stringify(body)
  };
}

test("proxy forwards only to the fixed FastAPI route with X-API-Key", async () => {
  let captured;
  const result = await inspectFastApiStockToken(
    { contractAddress: TOKEN, symbol: "NVDAc", chainId: 8453 },
    {
      env: ENV,
      fetchImpl: async (url, init) => {
        captured = { url: String(url), init };
        return response(agentPayload());
      }
    }
  );

  assert.equal(result.status, "NO_RISK_SIGNAL_DETECTED");
  assert.equal(captured.url, `http://127.0.0.1:8000/stockshield/agent/inspect/${TOKEN}?symbol=NVDAc`);
  assert.equal(captured.init.method, "GET");
  assert.equal(captured.init.headers["x-api-key"], "test-server-key");
  assert.equal(captured.init.redirect, "error");
});

test("proxy refuses missing URL or API key without making a request", async () => {
  assert.equal(getFastApiProxyConfig({}).configured, false);
  await assert.rejects(
    inspectFastApiStockToken({ contractAddress: TOKEN }, { env: { NODE_ENV: "test" }, fetchImpl: async () => { throw new Error("must not run"); } }),
    error => error instanceof StockShieldProxyError && error.code === "FASTAPI_NOT_CONFIGURED" && error.statusCode === 503
  );
});

test("proxy rejects malformed contract addresses locally", async () => {
  await assert.rejects(
    inspectFastApiStockToken({ contractAddress: "0x123" }, { env: ENV, fetchImpl: async () => { throw new Error("must not run"); } }),
    error => error.code === "INVALID_CONTRACT_ADDRESS" && error.statusCode === 422
  );
});

test("proxy rejects incomplete evidence schemas", async () => {
  const invalid = agentPayload();
  delete invalid.evidence.market_manipulation;
  await assert.rejects(
    inspectFastApiStockToken({ contractAddress: TOKEN }, { env: ENV, fetchImpl: async () => response(invalid) }),
    error => error.code === "FASTAPI_SCHEMA_INVALID" && error.statusCode === 502
  );
});

test("proxy rejects responses that do not explicitly confirm read-only operation", async () => {
  const invalid = agentPayload();
  invalid.transaction_protection.signing_enabled = true;
  await assert.rejects(
    inspectFastApiStockToken({ contractAddress: TOKEN }, { env: ENV, fetchImpl: async () => response(invalid) }),
    error => error.code === "FASTAPI_SCHEMA_INVALID"
  );
});

test("proxy sanitizes authentication failures and does not expose upstream body", async () => {
  await assert.rejects(
    inspectFastApiStockToken({ contractAddress: TOKEN }, {
      env: ENV,
      fetchImpl: async () => response({ detail: "secret key invalid" }, 401)
    }),
    error => error.code === "FASTAPI_AUTHENTICATION_FAILED" &&
      error.statusCode === 502 &&
      !error.message.includes("secret key")
  );
});

test("proxy maps request timeouts to HTTP 504", async () => {
  await assert.rejects(
    inspectFastApiStockToken({ contractAddress: TOKEN }, {
      env: ENV,
      fetchImpl: async () => { const error = new Error("timeout"); error.name = "TimeoutError"; throw error; }
    }),
    error => error.code === "FASTAPI_TIMEOUT" && error.statusCode === 504
  );
});

test("proxy rejects malformed JSON", async () => {
  await assert.rejects(
    inspectFastApiStockToken({ contractAddress: TOKEN }, { env: ENV, fetchImpl: async () => response("{") }),
    error => error.code === "FASTAPI_JSON_INVALID" && error.statusCode === 502
  );
});

test("Base RPC health response must confirm Base chain identity when verified", async () => {
  const health = await getFastApiBaseRpcHealth({
    env: ENV,
    fetchImpl: async url => {
      assert.equal(String(url), "http://127.0.0.1:8000/stockshield/base/rpc-health");
      return response({
        status: "VERIFIED",
        rpc_available: true,
        expected_chain_id: 8453,
        chain_id: 8453,
        latest_block: 123,
        read_only: true
      });
    }
  });
  assert.equal(health.status, "VERIFIED");
  assert.equal(health.chain_id, 8453);
});

test("Base RPC health rejects an inconsistent verified response", async () => {
  await assert.rejects(
    getFastApiBaseRpcHealth({
      env: ENV,
      fetchImpl: async () => response({
        status: "VERIFIED",
        rpc_available: true,
        expected_chain_id: 8453,
        chain_id: 1,
        latest_block: 123,
        read_only: true
      })
    }),
    error => error.code === "FASTAPI_SCHEMA_INVALID"
  );
});
