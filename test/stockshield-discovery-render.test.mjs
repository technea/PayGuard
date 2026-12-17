import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("StockShield discovery cards do not reference the removed decorative icon", async () => {
  const source = await readFile(new URL("../public/assets/js/stockshield.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /head\\.append\\(icon\\.cloneNode\\(true\\),\\s*tokenIdentity\\)/);
  assert.match(source, /head\\.appendChild\\(tokenIdentity\\)/);
});

test("StockShield distinguishes discovery rendering failures from API failures", async () => {
  const source = await readFile(new URL("../public/assets/js/stockshield.js", import.meta.url), "utf8");
  assert.match(source, /StockShield discovery rendering failed/);
  assert.match(source, /Base market API response was received successfully/);
});
