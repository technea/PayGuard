import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildWalletHandoff, DEADLINE_GUARD_RUNTIME } from "../src/stockshield-wallet-handoff.mjs";
import { getBuyStatus } from "../src/stockshield-buy-status.mjs";
import { createStockShieldTools } from "../src/mcp/stockshield-tools.mjs";
import { ZEROEX_ALLOWANCE_HOLDER_BASE } from "../src/zeroex-decoder.mjs";
import { BASE_USDC_ADDRESS } from "../src/zeroex-swap.mjs";

const NOW = Date.parse("2026-12-26T10:00:00Z");
const GUARD = "0x" + "22".repeat(20);
const STOCK = "0x" + "b2".repeat(20);
const TAKER = "0x" + "aa".repeat(20);
const env = { PAYGUARD_DEADLINE_GUARD_ADDRESS: GUARD };
const codeReader = async () => DEADLINE_GUARD_RUNTIME;
const gate = (extra = {}) => ({
  executable: true, expiresAt: new Date(NOW + 30_000).toISOString(),
  approval: { required: true },
  quote: { buyToken: STOCK, sellAmount: "10000", buyAmount: "900", minBuyAmount: "890", slippageBps: 100 },
  transaction: { to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: "0x1234", value: "0" },
  ...extra
});
const build = (g, options = {}) => buildWalletHandoff(g, { env, codeReader, now: NOW, ...options });

test("batch is guard, exact approval, then swap, with hex values", async () => {
  const out = await build(gate());
  assert.equal(out.status, "READY");
  assert.equal(out.chain, "base");
  assert.deepEqual(out.calls.map(c => c.to), [GUARD, BASE_USDC_ADDRESS, ZEROEX_ALLOWANCE_HOLDER_BASE]);
  assert.ok(out.calls.every(c => c.value === "0x0"));
  assert.ok(out.calls[1].data.startsWith("0x095ea7b3"));
  assert.equal(BigInt("0x" + out.calls[1].data.slice(-64)), 10000n);
  assert.equal(Number(BigInt("0x" + out.calls[0].data.slice(-64))), (NOW + 30_000) / 1000);
});

test("no approval call when the allowance already covers it", async () => {
  assert.equal((await build(gate({ approval: { required: false } }))).calls.length, 2);
});

test("every batch carries a new single-use id", async () => {
  const [a, b] = [await build(gate()), await build(gate())];
  assert.notEqual(a.calls[0].data.slice(10, 74), b.calls[0].data.slice(10, 74));
});

test("no calls for a blocked gate, expired quote, or unverified guard", async () => {
  const cases = [
    build(gate({ executable: false })),
    build(gate(), { now: NOW + 31_000 }),
    build(gate(), { env: {} }),
    build(gate(), { codeReader: async () => "0x" }),
    build(gate(), { codeReader: async () => { throw new Error("rpc"); } })
  ];
  for (const out of await Promise.all(cases)) {
    assert.equal(out.status, "UNAVAILABLE");
    assert.equal(out.calls, undefined);
  }
});

test("status is CONFIRMED only when USDC left and stock arrived", async () => {
  const topic = a => "0x" + "0".repeat(24) + a.slice(2);
  const log = (address, from, to, amount) => ({ address, topics: ["0x", topic(from), topic(to)], data: "0x" + amount.toString(16).padStart(64, "0") });
  const other = "0x" + "cc".repeat(20);
  const input = { transactionHash: "0x" + "1".repeat(64), stockAddress: STOCK, taker: TAKER };
  const read = (status, transferLogs) => getBuyStatus(input, { receiptReader: async () => ({ status, transferLogs, transferLogsComplete: true }) });
  const filled = await read("CONFIRMED", [log(BASE_USDC_ADDRESS, TAKER, other, 10000n), log(STOCK, other, TAKER, 895n)]);
  assert.deepEqual([filled.status, filled.receivedAtomic, filled.spentUsdcAtomic], ["CONFIRMED", "895", "10000"]);
  assert.equal((await read("CONFIRMED", [])).status, "NOT_FILLED");
  assert.equal((await read("PENDING", [])).status, "PENDING");
  assert.equal((await read("FAILED", [])).status, "FAILED");
});

test("MCP tool returns the handoff only for a ready gate and is compact by default", async () => {
  let built = 0;
  const run = async (executable, detail) => {
    const tools = createStockShieldTools({
      quotePreparer: async () => ({ statusCode: 200, body: {
        executable, decision: executable ? "READY_FOR_USER_SIGNATURE" : "BLOCKED", securityGate: {}, settlerRegistry: {}, limitations: [],
        checks: [{ id: "a", status: "PASS" }, { id: "b", status: "FAIL" }] } }),
      handoffBuilder: async () => { built += 1; return { status: "READY", calls: [] }; },
      intentCreator: async () => { throw new Error("off"); }
    });
    return tools.find(t => t.name === "prepare_stock_buy_intent").run({ stockAddress: STOCK, taker: TAKER, usdcAmount: "0.01", detail });
  };
  const blocked = await run(false);
  assert.equal(blocked.wallet_handoff.status, "UNAVAILABLE");
  assert.equal(built, 0);
  assert.deepEqual(blocked.data.checks.map(c => c.id), ["b"]);
  assert.equal(blocked.data.securityGate, undefined);
  assert.equal((await run(true)).wallet_handoff.status, "READY");
  assert.equal((await run(false, "full")).data.checks.length, 2);
});

test("buy and sell browser quote routes do not require paid x402 quote proofs", () => {
  const server = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
  const buy = server.slice(server.indexOf('parsed.pathname === "/api/stockshield/buy-quote"'), server.indexOf('parsed.pathname === "/api/stockshield/sell-quote"'));
  const sell = server.slice(server.indexOf('parsed.pathname === "/api/stockshield/sell-quote"'), server.indexOf('parsed.pathname === "/api/stockshield/buy-status"'));
  assert.doesNotMatch(buy, /verifyStockShieldX402QuoteProof|statusCode = 402/);
  assert.doesNotMatch(sell, /verifyStockShieldX402QuoteProof|x402Proof|statusCode = 402/);
  const page = readFileSync(new URL("../public/stockshield-workstation.html", import.meta.url), "utf8");
  const buyClient = page.slice(page.indexOf("async function fetchFreshBuyGate"), page.indexOf("function marketClosedPriceConfirmationText"));
  const sellClient = page.slice(page.indexOf("async function fetchFreshSellGate"), page.indexOf("function renderBuyGate"));
  assert.doesNotMatch(buyClient + sellClient, /requestPaidZeroExX402Quote|x402Proof|0\.02/i);
});
