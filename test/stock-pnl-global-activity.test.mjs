import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../public/stock-pnl.html", import.meta.url), "utf8");
const prd = readFileSync(new URL("../dashboard/stock-trading-prd.md", import.meta.url), "utf8");

test("global Base stock activity is distinct from the private connected wallet", () => {
  assert.match(page, /id="global-activity-title">Base stock activity/);
  assert.match(page, /id="global-indexer-badge">INDEXER NOT CONNECTED/);
  assert.match(page, /id="portfolio-title">My portfolio &amp; transaction activity/);
  assert.match(page, /id="pnl-title">My Stock P&amp;L/);
  assert.match(page, /distinct wallet addresses, not identified people/);
});

test("global activity starts empty and contains no fake metrics, sample trades or chart points", () => {
  for (const id of [
    "global-trade-count", "global-wallet-count", "global-usdc-volume", "global-active-stocks"
  ]) {
    const match = page.match(new RegExp('id="' + id + '">([^<]*)'));
    assert.ok(match, "Missing global metric " + id);
    assert.equal(match[1].trim(), "—", "Global metric must stay unavailable until the indexer returns real data.");
  }
  assert.match(page, /No verified global price history is connected/);
  assert.match(page, /No global transaction feed is connected yet/);
  assert.match(page, /Demo and simulated transactions are excluded/);
  assert.doesNotMatch(page, /Sample wallet|Demo trade|fake trade|mock transaction/i);
});

test("product requirements separate real stock swaps, wallet transfers, approvals and x402 service payments", () => {
  assert.match(prd, /Global Base stock activity/);
  assert.match(prd, /Unique active trader wallet addresses/);
  assert.match(prd, /Do not count ordinary token transfers, approvals, failed transactions, pending transactions, x402 service payments/);
  assert.match(prd, /The current Substreams module is a fixture\/event-normalization boundary and explicitly has no live Base sink/);
  assert.match(prd, /x402 protocol itself is not a fiat on-ramp/);
  assert.match(prd, /The user explicitly selects Connect wallet/);
  assert.match(prd, /\$0\.01, \$0\.05 and \$1\.00/);
});
