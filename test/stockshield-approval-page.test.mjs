import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readBuyRequest, canConnect, buyOnce, sendPreparedBuy, followBuy } from "../public/assets/js/stock-buy-flow.mjs";
import { loadBaseAccountProvider } from "../public/assets/js/wallet-connect.mjs";
import { createStockShieldTools } from "../src/mcp/stockshield-tools.mjs";
import { previewStockBuy } from "../src/stockshield-buy-preview.mjs";
import http from "node:http";
import requestHandler from "../server.mjs";

const STOCK = "0x" + "b2".repeat(20);
const TAKER = "0x" + "aa".repeat(20);
const NOW = Date.parse("2026-12-27T10:00:00Z");
const request = { stockAddress: STOCK, usdcAmount: "0.01" };
const calls = [{ to: "0x" + "94".repeat(20), value: "0x0", data: "0x01" }, { to: "0x" + "22".repeat(20), value: "0x0", data: "0x02" }];
const ready = (extra = {}) => ({ executable: true, decision: "READY_FOR_USER_SIGNATURE",
  wallet_handoff: { status: "READY", calls, expiresAt: new Date(NOW + 30_000).toISOString() }, ...extra });
const warning = diff => ({ executable: false, decision: "WARNING",
  requiredAcknowledgements: ["MARKET_CLOSED_NAV_PRICE_WARNING"], marketClosedPriceCheck: { priceDifferencePct: diff } });

function wallet({ atomic = "supported", statuses = [] } = {}) {
  const log = [];
  return { log, provider: { async request({ method, params }) {
    log.push({ method, params });
    if (method === "wallet_getCapabilities") return { "0x2105": { atomic: { status: atomic } } };
    if (method === "eth_chainId") return "0x2105";
    if (method === "eth_accounts") return [TAKER];
    if (method === "wallet_sendCalls") return { id: "batch-1" };
    if (method === "wallet_getCallsStatus") return statuses.shift() ?? { status: 100 };
    throw new Error(method);
  } } };
}
function api(body) {
  const sent = [];
  return { sent, fetchImpl: async (url, init) => { sent.push(init ? JSON.parse(init.body) : url); return { json: async () => body }; } };
}
const run = (w, a, extra = {}) => buyOnce({ provider: w.provider, account: TAKER, request, fetchImpl: a.fetchImpl, now: () => NOW, ...extra });
const sends = w => w.log.filter(x => x.method === "wallet_sendCalls");

test("fresh quote is displayed first and calls send only after explicit review", async () => {
  const w = wallet(), a = api(ready());
  const prepared = await run(w, a);
  assert.equal(prepared.state, "READY_TO_SIGN");
  assert.equal(a.sent.length, 1);
  assert.deepEqual(a.sent[0], { stockAddress: STOCK, taker: TAKER, usdcAmount: "0.01" });
  assert.equal(sends(w).length, 0);
  const sent = await sendPreparedBuy({
    provider: w.provider, account: TAKER, handoff: prepared.handoff, quote: prepared.quote, now: () => NOW
  });
  assert.equal(sent.state, "SENT");
  const [batch] = sends(w)[0].params;
  assert.equal(batch.atomicRequired, true);
  assert.deepEqual(batch.calls, calls);
});

test("a wallet without atomic batching gets no quote and nothing is sent", async () => {
  const w = wallet({ atomic: "unsupported" }), a = api(ready());
  assert.equal((await run(w, a)).state, "UNSUPPORTED_WALLET");
  assert.deepEqual([a.sent.length, sends(w).length], [0, 0]);
});

test("the price confirmation is sent only when the user ticked it after seeing the price", async () => {
  const w = wallet(), a = api(warning(1));
  const first = await run(w, a);
  assert.deepEqual([first.state, first.required], ["NEEDS_CONFIRMATION", ["marketClosedPriceAcknowledged"]]);
  await run(w, a, { ticked: { marketClosedPriceAcknowledged: true } });
  assert.ok(a.sent.every(body => !("marketClosedPriceAcknowledged" in body)));
  await run(w, a, { ticked: { marketClosedPriceAcknowledged: true }, shown: { priceDifferencePct: 1 } });
  assert.equal(a.sent[2].marketClosedPriceAcknowledged, true);
  assert.equal(sends(w).length, 0);
});

test("a price that moved further from NAV needs a new confirmation", async () => {
  const w = wallet(), a = api(ready({ marketClosedPriceCheck: { priceDifferencePct: 3 } }));
  const out = await run(w, a, { ticked: { marketClosedPriceAcknowledged: true }, shown: { priceDifferencePct: 1 } });
  assert.equal(out.state, "NEEDS_CONFIRMATION");
  assert.equal(sends(w).length, 0);
});

test("blocked, expired or unconfigured guard sends nothing", async () => {
  for (const [body, state] of [
    [{ executable: false, decision: "BLOCKED" }, "BLOCKED"],
    [ready({ wallet_handoff: { status: "UNAVAILABLE", reason: "No guard." } }), "BLOCKED"],
    [ready({ wallet_handoff: { status: "READY", calls, expiresAt: new Date(NOW - 1).toISOString() } }), "EXPIRED"]
  ]) {
    const w = wallet();
    assert.equal((await run(w, api(body))).state, state);
    assert.equal(sends(w).length, 0);
  }
});

test("only CONFIRMED from get_buy_status is a success", async () => {
  const mined = { status: 200, receipts: [{ transactionHash: "0x" + "1".repeat(64) }] };
  const follow = status => followBuy({ provider: wallet({ statuses: [{ status: 100 }, mined] }).provider, id: "batch-1",
    account: TAKER, stockAddress: STOCK, fetchImpl: api({ status }).fetchImpl, wait: async () => {}, attempts: 4 });
  assert.equal((await follow("CONFIRMED")).status, "CONFIRMED");
  assert.equal((await follow("NOT_FILLED")).status, "NOT_FILLED");
  assert.equal((await follow("PENDING")).status, "PENDING");
});

test("the link accepts only a valid address and an amount within the cap", () => {
  assert.deepEqual(readBuyRequest("?stock=" + STOCK), request);
  for (const bad of ["?stock=abc", "?stock=" + STOCK + "&amount=0", "?stock=" + STOCK + "&amount=1001"]) {
    assert.equal(readBuyRequest(bad), null);
  }
});

test("page scripts never tick a confirmation or store anything", () => {
  for (const file of ["stock-buy.mjs", "stock-buy-flow.mjs"]) {
    const source = readFileSync(new URL("../public/assets/js/" + file, import.meta.url), "utf8");
    assert.doesNotMatch(source, /checked\s*=\s*true|localStorage|sessionStorage|console\./);
  }
});

test("approval page preserves non-liquidity warnings when showing low-liquidity warning", () => {
  const source = readFileSync(new URL("../public/assets/js/stock-buy.mjs", import.meta.url), "utf8");
  assert.match(source, /quote\.lowLiquidity\.warning\s*\+\s*"\\n"\s*\+\s*existing/);
});

test("MCP gives the review link with or without a wallet, without the wallet address", async () => {
  const tools = createStockShieldTools({
    quotePreparer: async () => ({ statusCode: 200, body: { executable: false, decision: "WARNING", checks: [] } }),
    intentCreator: async () => { throw new Error("off"); }
  });
  const out = await tools.find(t => t.name === "prepare_stock_buy_intent").run({ stockAddress: STOCK, taker: TAKER });
  const url = "https://pay-guard-orcin.vercel.app/stock-buy?stock=" + STOCK + "&amount=0.01";
  assert.equal(out.trade_review.url, url);
});

test("server serves the page, its scripts and a validating status route", async t => {
  const server = http.createServer(requestHandler);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port;
  const page = await fetch(base + "/stock-buy");
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Approve stock buy/);
  assert.match(html, /id="slippage"/);
  assert.match(html, /id="gas"/);
  assert.match(html, /id="expiry"/);
  assert.match(html, /id="sign-buy"/);
  for (const file of ["stock-buy.mjs", "stock-buy-flow.mjs"]) {
    assert.equal((await fetch(base + "/assets/js/" + file)).status, 200);
  }
  assert.equal((await fetch(base + "/api/stockshield/buy-status?stockAddress=x")).status, 400);
});

test("Connect Wallet stays off until the user ticks the box, and when blocked", () => {
  const closed = { blockingChecks: [], marketClosed: true, priceCheck: { status: "WARNING" } };
  assert.equal(canConnect(closed, {}), false);
  assert.equal(canConnect(closed, { marketClosedPriceAcknowledged: true }), true);
  assert.equal(canConnect({ ...closed, priceCheck: { status: "BLOCKED" } }, { marketClosedPriceAcknowledged: true }), false);
  assert.equal(canConnect({ blockingChecks: [{ id: "stock_identity" }], marketClosed: false }), false);
  assert.equal(canConnect({ blockingChecks: [], marketClosed: false }), true);
});

test("the preview never asks 0x for a price when the gate is blocked, and carries no calldata", async () => {
  let asked = 0;
  const out = await previewStockBuy({ stockAddress: STOCK, usdcAmount: "0.01" }, {
    proxy: async () => ({ status: 503, body: {} }),
    priceInspector: async () => { asked += 1; return null; }
  });
  assert.ok(out.body.blockingChecks.length > 0);
  assert.equal(asked, 0);
  assert.doesNotMatch(JSON.stringify(out.body), /calls|transaction|calldata/);
  assert.equal((await previewStockBuy({ stockAddress: "x", usdcAmount: "1" })).statusCode, 400);
});

test("Base Account is loaded without spend-permission funding", async () => {
  let options;
  await loadBaseAccountProvider({
    loadSdk: async () => ({ createBaseAccountSDK: value => { options = value; return { getProvider: () => ({}) }; } }),
    host: { location: { origin: "https://example.test" } }
  });
  assert.equal(options.subAccounts.funding, "manual");
});
