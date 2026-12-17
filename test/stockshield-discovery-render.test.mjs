import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("StockShield discovery cards do not reference the removed decorative icon", async () => {
  const source = await readFile(new URL("../public/assets/js/stockshield.js", import.meta.url), "utf8");
  assert.equal(source.includes("head.append(icon.cloneNode(true), tokenIdentity)"), false);
  assert.ok(source.includes("head.appendChild(tokenIdentity)"));
});

test("StockShield distinguishes discovery rendering failures from API failures", async () => {
  const source = await readFile(new URL("../public/assets/js/stockshield.js", import.meta.url), "utf8");
  assert.ok(source.includes("StockShield discovery rendering failed"));
  assert.ok(source.includes("Base market API response was received successfully"));
});
