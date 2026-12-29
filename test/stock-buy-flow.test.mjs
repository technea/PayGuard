import test from "node:test";
import assert from "node:assert/strict";
import { buyOnce, sendPreparedBuy, BASE_CHAIN_ID } from "../public/assets/js/stock-buy-flow.mjs";

const ACCOUNT = "0x1111111111111111111111111111111111111111";
const STOCK = "0x2222222222222222222222222222222222222222";
const handoff = (expiresAt = new Date(Date.now() + 25_000).toISOString()) => ({
  status: "READY",
  expiresAt,
  calls: [
    { to: "0x3333333333333333333333333333333333333333", data: "0x1234", value: "0" },
    { to: "0x4444444444444444444444444444444444444444", data: "0x5678", value: "0" }
  ]
});
const quote = (extra = {}) => ({
  executable: true,
  decision: "READY_FOR_USER_SIGNATURE",
  expiresAt: new Date(Date.now() + 25_000).toISOString(),
  quote: { sellAmount: "25000000", minBuyAmount: "1000", slippageBps: 100 },
  transaction: { gas: "250000", gasPrice: "1000000000" },
  wallet_handoff: handoff(),
  ...extra
});
function provider({ account = ACCOUNT, chainId = BASE_CHAIN_ID, sendResult = { id: "batch-1" } } = {}) {
  const calls = [];
  return {
    calls,
    request: async request => {
      calls.push(request);
      if (request.method === "wallet_getCapabilities") return { [BASE_CHAIN_ID]: { atomic: { status: "supported" } } };
      if (request.method === "eth_chainId") return chainId;
      if (request.method === "eth_accounts") return [account];
      if (request.method === "wallet_sendCalls") return sendResult;
      throw new Error("Unexpected wallet RPC method: " + request.method);
    }
  };
}
const fetchQuote = value => async () => ({ json: async () => value });

test("prepares a fresh quote but never sends calls before explicit user confirmation", async () => {
  const wallet = provider();
  const result = await buyOnce({
    provider: wallet,
    account: ACCOUNT,
    request: { stockAddress: STOCK, usdcAmount: "25" },
    fetchImpl: fetchQuote(quote())
  });
  assert.equal(result.state, "READY_TO_SIGN");
  assert.equal(result.handoff.status, "READY");
  assert.equal(wallet.calls.some(call => call.method === "wallet_sendCalls"), false);
});

test("sends the prepared batch only after the explicit sign action and rechecks wallet context", async () => {
  const wallet = provider();
  const prepared = { handoff: handoff(), quote: quote() };
  const result = await sendPreparedBuy({ provider: wallet, account: ACCOUNT, ...prepared });
  assert.equal(result.state, "SENT");
  assert.equal(result.id, "batch-1");
  const send = wallet.calls.find(call => call.method === "wallet_sendCalls");
  assert.equal(send.params[0].chainId, BASE_CHAIN_ID);
  assert.equal(send.params[0].atomicRequired, true);
  assert.equal(send.params[0].calls.length, 2);
});

test("risk-warning acknowledgement is sent only when the user ticks its checkbox", async () => {
  const wallet = provider();
  let posted;
  const warningQuote = quote({
    executable: false,
    decision: "WARNING",
    requiredAcknowledgements: ["STOCKSHIELD_RISK_WARNINGS"],
    wallet_handoff: { status: "UNAVAILABLE", reason: "Acknowledgement required" }
  });
  const result = await buyOnce({
    provider: wallet,
    account: ACCOUNT,
    request: { stockAddress: STOCK, usdcAmount: "25" },
    ticked: { riskWarningsAcknowledged: true },
    fetchImpl: async (_url, options) => {
      posted = JSON.parse(options.body);
      return { json: async () => warningQuote };
    }
  });
  assert.equal(posted.riskWarningsAcknowledged, true);
  assert.equal(result.state, "NEEDS_CONFIRMATION");
  assert.deepEqual(result.required, ["riskWarningsAcknowledged"]);
  assert.equal(wallet.calls.some(call => call.method === "wallet_sendCalls"), false);
});

test("missing NAV can be acknowledged only after the 0x quote price is shown, and quote drift requires reconfirmation", async () => {
  const shown = { navPriceUsd: null, quotePriceUsd: 200, priceDifferencePct: null };
  const wallet = provider();
  const samePrice = quote({ marketClosedPriceCheck: { status: "WARNING", ...shown } });
  const accepted = await buyOnce({
    provider: wallet, account: ACCOUNT,
    request: { stockAddress: STOCK, usdcAmount: "25" },
    ticked: { marketClosedPriceAcknowledged: true },
    shown,
    now: () => Date.now(),
    fetchImpl: fetchQuote(samePrice)
  });
  assert.equal(accepted.state, "READY_TO_SIGN");

  const moved = quote({ marketClosedPriceCheck: { status: "WARNING", ...shown, quotePriceUsd: 202 } });
  const reconfirm = await buyOnce({
    provider: wallet, account: ACCOUNT,
    request: { stockAddress: STOCK, usdcAmount: "25" },
    ticked: { marketClosedPriceAcknowledged: true },
    shown,
    fetchImpl: fetchQuote(moved)
  });
  assert.equal(reconfirm.state, "NEEDS_CONFIRMATION");
  assert.deepEqual(reconfirm.required, ["marketClosedPriceAcknowledged"]);
  assert.equal(wallet.calls.some(call => call.method === "wallet_sendCalls"), false);
});

test("expired prepared quote is never sent", async () => {
  const wallet = provider();
  const result = await sendPreparedBuy({
    provider: wallet, account: ACCOUNT, handoff: handoff(new Date(Date.now() - 1000).toISOString())
  });
  assert.equal(result.state, "EXPIRED");
  assert.equal(wallet.calls.some(call => call.method === "wallet_sendCalls"), false);
});

test("changed account or wrong chain is never sent", async () => {
  const changed = provider({ account: "0x9999999999999999999999999999999999999999" });
  const changedResult = await sendPreparedBuy({ provider: changed, account: ACCOUNT, handoff: handoff() });
  assert.equal(changedResult.state, "ACCOUNT_CHANGED");
  assert.equal(changed.calls.some(call => call.method === "wallet_sendCalls"), false);

  const wrongChain = provider({ chainId: "0x1" });
  const chainResult = await sendPreparedBuy({ provider: wrongChain, account: ACCOUNT, handoff: handoff() });
  assert.equal(chainResult.state, "WRONG_CHAIN");
  assert.equal(wrongChain.calls.some(call => call.method === "wallet_sendCalls"), false);
});
