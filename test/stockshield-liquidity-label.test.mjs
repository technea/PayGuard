import test from "node:test";
import assert from "node:assert/strict";
import { liquidityDisplayLabel } from "../src/stockshield-liquidity-policy.mjs";

test("display label uses the $100K boundary and treats missing data as uncertainty", () => {
  assert.equal(liquidityDisplayLabel(0), "HIGH");
  assert.equal(liquidityDisplayLabel(99_999.99), "HIGH");
  assert.equal(liquidityDisplayLabel(100_000), "LOW");
  assert.equal(liquidityDisplayLabel(null), "MEDIUM");
  assert.equal(liquidityDisplayLabel(undefined), "MEDIUM");
});
