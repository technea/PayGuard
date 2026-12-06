import test from "node:test";
import assert from "node:assert/strict";
import { inspectBaseStockToken, STOCKSHIELD_B20_FACTORY } from "../src/stockshield/b20-inspector.mjs";

const OFFICIAL_NVDA = "0xb20000000000000000000078ee7ce2fE4908108C";
const UNKNOWN = "0x1111111111111111111111111111111111111111";

function mockFetch({ chainId = "0x2105", fail = false, official = true, supply = 1 } = {}) {
  return async (_url, init) => {
    const request = JSON.parse(init.body);
    if (fail) throw new Error("simulated RPC outage");
    if (request.method === "eth_chainId") return { ok: true, json: async () => ({ result: chainId }) };
    const call = request.params[0];
    const data = call.data;
    const to = call.to.toLowerCase();
    let result = "0x" + "0".repeat(64);
    if (to === STOCKSHIELD_B20_FACTORY.toLowerCase()) {
      result = data.startsWith("0xfa19b927") || data.startsWith("0x6a45ba98")
        ? "0x" + "0".repeat(63) + "1"
        : result;
    } else if (data === "0x06fdde03") {
      const value = official ? "NVIDIA" : "Fake NVIDIA";
      const hex = Buffer.from(value).toString("hex");
      result = "0x" + (32n).toString(16).padStart(64, "0") + BigInt(value.length).toString(16).padStart(64, "0") + hex.padEnd(Math.ceil(hex.length / 64) * 64, "0");
    } else if (data === "0x95d89b41") {
      const value = official ? "NVDAc" : "NVDAc";
      const hex = Buffer.from(value).toString("hex");
      result = "0x" + (32n).toString(16).padStart(64, "0") + BigInt(value.length).toString(16).padStart(64, "0") + hex.padEnd(Math.ceil(hex.length / 64) * 64, "0");
    } else if (data === "0x313ce567") result = "0x" + "12".padStart(64, "0");
    else if (data === "0x18160ddd") result = "0x" + BigInt(supply).toString(16).padStart(64, "0");
    else if (data === "0x8f770ad0") result = "0x" + "f".repeat(32).padStart(64, "0");
    else if (data === "0xe8a3d485") result = "0x" + (32n).toString(16).padStart(64, "0") + "0".repeat(64);
    else if (data === "0x1b3ed722") result = "0x" + "de0b6b3a7640000".padStart(64, "0");
    else if (data === "0x664808a8") result = "0x" + "de0b6b3a7640000".padStart(64, "0");
    else if (data.startsWith("0xbc61e733")) result = "0x" + "0".repeat(64);
    else if (data.startsWith("0x")) result = "0x" + "0".repeat(64);
    return { ok: true, json: async () => ({ result }) };
  };
}

test("rejects malformed contract addresses without making RPC calls", async () => {
  const result = await inspectBaseStockToken({ contractAddress: "bad" });
  assert.equal(result.status, "UNVERIFIED");
  assert.ok(result.reasonCodes.includes("INVALID_CONTRACT_ADDRESS"));
});

test("fails closed when Base RPC is unavailable", async () => {
  const result = await inspectBaseStockToken(
    { contractAddress: OFFICIAL_NVDA },
    { fetchImpl: mockFetch({ fail: true }) }
  );
  assert.equal(result.status, "UNVERIFIED");
  assert.ok(result.reasonCodes.includes("BASE_RPC_UNAVAILABLE"));
});

test("rejects a non-Base chain", async () => {
  const result = await inspectBaseStockToken(
    { contractAddress: OFFICIAL_NVDA },
    { fetchImpl: mockFetch({ chainId: "0x1" }) }
  );
  assert.equal(result.status, "UNVERIFIED");
  assert.ok(result.reasonCodes.includes("UNSUPPORTED_CHAIN"));
});

test("confirms official address with initialized B20 and matching on-chain metadata", async () => {
  const result = await inspectBaseStockToken(
    { contractAddress: OFFICIAL_NVDA },
    { fetchImpl: mockFetch() }
  );
  assert.equal(result.status, "VERIFIED");
  assert.equal(result.b20.recognized, true);
  assert.equal(result.metadata.symbol, "NVDAc");
  assert.equal(result.readOnly, true);
});

test("does not treat an unknown token as an official stock", async () => {
  const result = await inspectBaseStockToken(
    { contractAddress: UNKNOWN },
    { fetchImpl: mockFetch() }
  );
  assert.equal(result.status, "SUSPICIOUS");
  assert.ok(result.reasonCodes.includes("OFFICIAL_TICKER_ADDRESS_MISMATCH"));
  assert.equal(result.officialStock, null);
});

test("does not mark an official but unissued zero-supply token as verified", async () => {
  const result = await inspectBaseStockToken(
    { contractAddress: OFFICIAL_NVDA },
    { fetchImpl: mockFetch({ supply: 0 }) }
  );
  assert.equal(result.status, "UNVERIFIED");
  assert.ok(result.reasonCodes.includes("TOKEN_NOT_ISSUED"));
});
