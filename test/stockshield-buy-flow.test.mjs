import test from "node:test";
import assert from "node:assert/strict";
import { createStockShieldTools } from "../src/mcp/stockshield-tools.mjs";
import { runWithSessionWallet } from "../src/mcp/request-context.mjs";
import { handlePayGuardWalletTool } from "../src/mcp/wallet-app.mjs";
import { buildWalletHandoff, DEADLINE_GUARD_RUNTIME } from "../src/stockshield-wallet-handoff.mjs";
import { ZEROEX_ALLOWANCE_HOLDER_BASE } from "../src/zeroex-decoder.mjs";

const STOCK = "0x" + "b2".repeat(20);
const TAKER = "0x" + "aa".repeat(20);
const OTHER = "0x" + "cc".repeat(20);
const GUARD = "0x947ffb0FBC7BcDCc009aE0d18E536fbe8A598225";

const gate = (extra = {}) => ({
  executable: true, decision: "READY_FOR_USER_SIGNATURE", expiresAt: new Date(Date.now() + 30_000).toISOString(),
  approval: { required: false }, checks: [],
  quote: { buyToken: STOCK, sellAmount: "10000", buyAmount: "900", minBuyAmount: "890", slippageBps: 100 },
  transaction: { to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: "0x1234", value: "0" },
  ...extra
});
const realHandoff = data => buildWalletHandoff(data, {
  env: { PAYGUARD_DEADLINE_GUARD_ADDRESS: GUARD }, codeReader: async () => DEADLINE_GUARD_RUNTIME
});

function setup(body = gate(), statusReader) {
  const seen = [];
  const tools = createStockShieldTools({
    quotePreparer: async input => { seen.push(input); return { statusCode: 200, body }; },
    handoffBuilder: realHandoff,
    intentCreator: async () => { throw new Error("off"); },
    ...(statusReader ? { buyStatusReader: statusReader } : {})
  });
  return { seen, tool: name => tools.find(t => t.name === name) };
}
const buy = (s, input) => s.tool("prepare_stock_buy_intent").run({ stockAddress: STOCK, ...input });

test("a connected wallet and the 0.01 default give one guard-first batch", async () => {
  const s = setup();
  const out = await runWithSessionWallet({ walletAddress: TAKER }, () => buy(s, {}));
  assert.deepEqual([s.seen[0].taker, s.seen[0].usdcAmount], [TAKER, "0.01"]);
  assert.equal(out.wallet_handoff.status, "READY");
  assert.equal(out.wallet_handoff.calls[0].to, GUARD);
});

test("an expired quote returns no calls", async () => {
  const s = setup(gate({ expiresAt: new Date(Date.now() - 1000).toISOString() }));
  const out = await buy(s, { taker: TAKER });
  assert.equal(out.wallet_handoff.status, "UNAVAILABLE");
  assert.match(out.wallet_handoff.reason, /expired/);
  assert.equal(out.wallet_handoff.calls, undefined);
});

test("a blocked gate shows the blocking checks and no calls", async () => {
  const s = setup(gate({ executable: false, decision: "BLOCKED", transaction: null,
    checks: [{ id: "stock_liquidity", status: "UNKNOWN" }, { id: "stock_identity", status: "PASS" }] }));
  const out = await buy(s, { taker: TAKER });
  assert.deepEqual(out.data.checks.map(c => c.id), ["stock_liquidity"]);
  assert.equal(out.wallet_handoff.calls, undefined);
});

test("disconnect stops further buys until the wallet is connected again", async () => {
  const session = { walletAddress: TAKER, walletChainId: "0x2105" };
  const s = setup();
  handlePayGuardWalletTool("payguard_bind_wallet_session", { address: "" }, session);
  for (const input of [{}, { taker: TAKER }]) {
    const out = await runWithSessionWallet(session, () => buy(s, input));
    assert.match(out.wallet_handoff.reason, /disconnected/);
  }
  assert.equal(s.seen.length, 0);
  handlePayGuardWalletTool("payguard_bind_wallet_session", { address: TAKER, chainId: "0x2105" }, session);
  assert.equal((await runWithSessionWallet(session, () => buy(s, {}))).wallet_handoff.status, "READY");
});

test("no wallet gives only the review link; a mismatched taker prepares nothing", async () => {
  const s = setup();
  const link = await buy(s, {});
  assert.match(link.trade_review.url, /\/stock-buy\?stock=0x/);
  assert.equal(link.wallet_handoff.calls, undefined);
  const out = await runWithSessionWallet({ walletAddress: TAKER }, () => buy(s, { taker: OTHER }));
  assert.match(out.wallet_handoff.reason, /does not match/);
  assert.equal(s.seen.length, 0);
});

test("the tool never adds a market-closed acknowledgement itself", async () => {
  const s = setup();
  await buy(s, { taker: TAKER });
  assert.equal("marketClosedPriceAcknowledged" in s.seen[0], false);
  await buy(s, { taker: TAKER, marketClosedPriceAcknowledged: true });
  assert.equal(s.seen[1].marketClosedPriceAcknowledged, true);
});

test("a status other than CONFIRMED is flagged as not a success", async () => {
  for (const status of ["PENDING", "UNKNOWN", "NOT_FILLED", "FAILED"]) {
    const s = setup(gate(), async () => ({ status }));
    const out = await s.tool("get_buy_status").run({ transactionHash: "0x" + "1".repeat(64), stockAddress: STOCK, taker: TAKER });
    assert.equal(out.data.status, status);
    assert.match(JSON.stringify(out.limitations), /not confirmed/);
  }
});
