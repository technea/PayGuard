import test from "node:test";
import assert from "node:assert/strict";
import { prepareUsdcSend } from "../src/usdc-send-intent.mjs";

const from = "0x1111111111111111111111111111111111111111";
const to = "0x2222222222222222222222222222222222222222";

test("builds an exact unsigned transfer call", () => {
  const out = prepareUsdcSend({ from, to, amount: "0.1" });
  assert.equal(out.chainId, 8453);
  assert.equal(out.amountBaseUnits, "100000");
  assert.equal(out.calls[0].value, "0x0");
  assert.equal(out.calls[0].data, "0xa9059cbb" + "0".repeat(24) + to.slice(2) + "186a0".padStart(64, "0"));
});

test("enforces the 1000 USDC limit and rejects unsafe input", () => {
  assert.ok(prepareUsdcSend({ from, to, amount: "1000" }).calls);
  for (const bad of [
    { from, to, amount: "1000.000001" }, { from, to, amount: "0" }, { from, to, amount: "-1" },
    { from, to, amount: "1.0000001" }, { from, to: from, amount: "1" }, { from, to: "0x123", amount: "1" },
    { from, to: "0x" + "0".repeat(40), amount: "1" },
    { from, to: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", amount: "1" }
  ]) {
    const out = prepareUsdcSend(bad);
    assert.ok(out.error, JSON.stringify(bad));
    assert.equal(out.calls, undefined);
  }
});
