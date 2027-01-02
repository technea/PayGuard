import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("StockShield uses official Coinbase stock icons with brand and ticker fallbacks", async () => {
  const source = await readFile(new URL("../public/assets/js/stockshield.js", import.meta.url), "utf8");
  assert.ok(source.includes("STOCK_LOGO_BRANDS"));
  assert.ok(source.includes("const createStockLogo = (stock) =>"));
  assert.ok(source.includes("const createStockIdentity = (stock) =>"));
  assert.ok(source.includes("api.coinbase.com/v1/tokenized-stocks/images/"));
  assert.ok(source.includes("stock.icon_url"));
  assert.ok(source.includes("market-stock-logo-fallback"));
  assert.ok(source.includes("head.append(createStockLogo(stock), tokenIdentity)"));
  assert.ok(source.includes("const cardIdentity = createStockIdentity(stock)"));
  assert.ok(source.includes("identityWrap = createStockIdentity(stock)"));
  assert.equal(source.includes("head.append(icon.cloneNode(true), tokenIdentity)"), false);
});

test("StockShield distinguishes discovery rendering failures from API failures", async () => {
  const source = await readFile(new URL("../public/assets/js/stockshield.js", import.meta.url), "utf8");
  assert.ok(source.includes("StockShield discovery rendering failed"));
  assert.ok(source.includes("Base market API response was received successfully"));
});


test("StockShield discovery labels Coinbase verification, third-party sources and liquidity risk", async () => {
  const source = await readFile(new URL("../public/assets/js/stockshield.js", import.meta.url), "utf8");
  assert.ok(source.includes("Coinbase official · VERIFIED"));
  assert.ok(source.includes("Not in Coinbase active directory"));
  assert.ok(source.includes("market-stock-source"));
  assert.ok(source.includes('addCardMetric("Liquidity risk"'));
  assert.ok(source.includes('addCardMetric("Buy status"'));
  assert.ok(source.includes('addMetric("Buy status"'));
  assert.ok(source.includes('addMetric("Liquidity risk"'));
  assert.ok(source.includes("liquidityLabelFor(liquidity, totalLiquidity)"));
  assert.ok(source.includes('const coinbaseVerified = stock.contract_verification_status === "VERIFIED";'));
});
