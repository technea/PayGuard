import test from "node:test";
import assert from "node:assert/strict";
import {
  assessStockAuthenticity,
  getOfficialBaseStockByAddress,
  getOfficialBaseStockBySymbol,
  listOfficialBaseStocks,
  STOCKSHIELD_REGISTRY_SOURCE
} from "../src/stockshield/registry.mjs";

const OFFICIAL_NVDA = "0xb20000000000000000000078ee7ce2fE4908108C";

test("official registry contains the ten Base-listed Coinbase tokenized stocks", () => {
  const stocks = listOfficialBaseStocks();
  assert.equal(stocks.length, 10);
  assert.equal(stocks[0].symbol, "NVDAc");
  assert.equal(stocks[0].contractAddress, OFFICIAL_NVDA);
  assert.equal(STOCKSHIELD_REGISTRY_SOURCE, "https://www.base.org/assets");
});

test("official contract is resolved by address independent of letter casing", () => {
  const stock = getOfficialBaseStockByAddress(OFFICIAL_NVDA.toLowerCase());
  assert.equal(stock.symbol, "NVDAc");
  assert.equal(stock.chainId, "8453");
});

test("symbol lookup is informational and does not establish authenticity", () => {
  assert.equal(getOfficialBaseStockBySymbol("NVDAc").contractAddress, OFFICIAL_NVDA);
  const result = assessStockAuthenticity({
    contractAddress: "0x1111111111111111111111111111111111111111",
    observedSymbol: "NVDAc"
  });
  assert.equal(result.status, "SUSPICIOUS");
  assert.ok(result.reasonCodes.includes("OFFICIAL_TICKER_ADDRESS_MISMATCH"));
});

test("exact official address and matching metadata returns VERIFIED", () => {
  const result = assessStockAuthenticity({
    contractAddress: OFFICIAL_NVDA,
    observedSymbol: "NVDAc",
    observedName: "NVIDIA"
  });
  assert.equal(result.status, "VERIFIED");
  assert.equal(result.officialStock.symbol, "NVDAc");
});

test("official address with mismatched observed symbol returns SUSPICIOUS", () => {
  const result = assessStockAuthenticity({
    contractAddress: OFFICIAL_NVDA,
    observedSymbol: "AAPLc"
  });
  assert.equal(result.status, "SUSPICIOUS");
  assert.ok(result.reasonCodes.includes("OFFICIAL_CONTRACT_SYMBOL_MISMATCH"));
});

test("unknown address without a matching official ticker remains UNVERIFIED", () => {
  const result = assessStockAuthenticity({
    contractAddress: "0x1111111111111111111111111111111111111111",
    observedSymbol: "RANDOM"
  });
  assert.equal(result.status, "UNVERIFIED");
  assert.ok(result.reasonCodes.includes("CONTRACT_NOT_IN_OFFICIAL_REGISTRY"));
});

test("unsupported chain and malformed address fail closed", () => {
  assert.equal(assessStockAuthenticity({ chainId: "84532", contractAddress: OFFICIAL_NVDA }).status, "UNVERIFIED");
  assert.equal(assessStockAuthenticity({ contractAddress: "not-an-address" }).status, "UNVERIFIED");
});
