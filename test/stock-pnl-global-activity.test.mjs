import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../public/stock-pnl.html", import.meta.url), "utf8");
const prd = readFileSync(new URL("../dashboard/stock-trading-prd.md", import.meta.url), "utf8");

test("the page shows only the connected wallet's activity, with no placeholder market-wide section", () => {
  assert.doesNotMatch(page, /global-activity-title|INDEXER NOT CONNECTED/);
  assert.match(page, /id="portfolio-title">My portfolio &amp; transaction activity/);
  assert.match(page, /id="pnl-title">My Stock P&amp;L/);
});

test("product requirements separate real stock swaps, wallet transfers, approvals and x402 service payments", () => {
  assert.match(prd, /Global Base stock activity/);
  assert.match(prd, /Unique active trader wallet addresses/);
  assert.match(prd, /Do not count ordinary token transfers, approvals, failed transactions, pending transactions, x402 service payments/);
  assert.match(prd, /The current Substreams module is a fixture\/event-normalization boundary and explicitly has no live Base sink/);
  assert.match(prd, /x402 itself is not a fiat on-ramp/);
  assert.match(prd, /The user explicitly selects Connect wallet/);
  assert.match(prd, /\$0\.01, \$0\.05 and \$1\.00/);
});
