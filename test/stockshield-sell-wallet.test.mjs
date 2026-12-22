import test from "node:test";
import assert from "node:assert/strict";
import {
  BASE_CHAIN_ID_HEX,
  BASE_USDC_ADDRESS,
  ZEROEX_ALLOWANCE_HOLDER_BASE
} from "../public/assets/js/stock-buy-wallet.mjs";
import {
  assertReadySellGate,
  buildExactStockApprovalTransaction,
  readExactStockAllowance,
  simulateExactStockApproval,
  buildSellTransaction,
  simulateBaseSellTransaction,
  createWalletSellTransactionRecord,
  extractVerifiedSellFill
} from "../public/assets/js/stockshield-sell-wallet.mjs";

const STOCK = "0x1111111111111111111111111111111111111111";
const WALLET = "0x2222222222222222222222222222222222222222";
const AMOUNT = "125000000";
const MIN_USDC = "49000000";
const HASH = "0x" + "ab".repeat(32);

function gate(overrides = {}) {
  return {
    quoteReady: true,
    executionEnabled: true,
    executionPrepared: true,
    decision: "READY_FOR_USER_WALLET_REVIEW",
    expiresAt: new Date(Date.now() + 10_000).toISOString(),
    checks: [{ id: "risk", status: "PASS" }, { id: "quote", status: "PASS" }],
    securityGate: { status: "PASS" },
    settlerRegistry: { status: "VERIFIED" },
    quote: { sellToken: STOCK, buyToken: BASE_USDC_ADDRESS, sellAmount: AMOUNT, minBuyAmount: MIN_USDC },
    approval: { required: true, token: STOCK, spender: ZEROEX_ALLOWANCE_HOLDER_BASE, amount: AMOUNT },
    transaction: { to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: "0x12345678", value: "0" },
    ...overrides
  };
}

const word = value => BigInt(value).toString(16).padStart(64, "0");
const topicAddress = value => "0x" + value.slice(2).toLowerCase().padStart(64, "0");
const transfer = (token, from, to, amount) => ({
  address: token,
  topics: [
    "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
    topicAddress(from),
    topicAddress(to)
  ],
  data: "0x" + word(amount)
});

test("sell gate requires fresh exact Base stock-to-USDC quote and all PASS evidence", () => {
  const accepted = assertReadySellGate(gate(), { walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT });
  assert.equal(accepted.walletAddress, WALLET);
  assert.equal(accepted.sellAmountAtomic, AMOUNT);
  for (const bad of [
    gate({ executionEnabled: false }),
    gate({ executionPrepared: false }),
    gate({ checks: [{ status: "UNKNOWN" }] }),
    gate({ expiresAt: new Date(Date.now() - 1).toISOString() }),
    gate({ quote: { sellToken: STOCK, buyToken: BASE_USDC_ADDRESS, sellAmount: "1", minBuyAmount: MIN_USDC } }),
    gate({ settlerRegistry: { status: "UNKNOWN" } }),
    gate({ transaction: { to: WALLET, data: "0x12345678", value: "0" } }),
    gate({ approval: { required: true, token: STOCK, spender: WALLET, amount: AMOUNT } })
  ]) {
    assert.throws(() => assertReadySellGate(bad, { walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT }));
  }
});

test("stock approval calldata is exact amount and canonical spender only", () => {
  const tx = buildExactStockApprovalTransaction({
    from: WALLET, tokenAddress: STOCK, spender: ZEROEX_ALLOWANCE_HOLDER_BASE, amount: AMOUNT
  });
  assert.equal(tx.from, WALLET);
  assert.equal(tx.to, STOCK);
  assert.equal(tx.data.slice(0, 10), "0x095ea7b3");
  assert.equal(BigInt("0x" + tx.data.slice(-64)).toString(), AMOUNT);
  assert.throws(() => buildExactStockApprovalTransaction({
    from: WALLET, tokenAddress: STOCK, spender: WALLET, amount: AMOUNT
  }));
});

test("read stock allowance and approval simulation enforce Base Mainnet and exact data", async () => {
  const calls = [];
  const provider = { request: async request => {
    calls.push(request);
    if (request.method === "eth_chainId") return BASE_CHAIN_ID_HEX;
    if (request.method === "eth_call") {
      const callIndex = calls.filter(item => item.method === "eth_call").length;
      return "0x" + word(callIndex === 1 ? AMOUNT : 1);
    }
    throw new Error("unexpected method");
  }};
  const allowance = await readExactStockAllowance(provider, {
    tokenAddress: STOCK, owner: WALLET, spender: ZEROEX_ALLOWANCE_HOLDER_BASE, requiredAmount: AMOUNT
  });
  assert.equal(allowance.sufficient, true);
  assert.equal(allowance.exact, true);
  const approval = buildExactStockApprovalTransaction({
    from: WALLET, tokenAddress: STOCK, spender: ZEROEX_ALLOWANCE_HOLDER_BASE, amount: AMOUNT
  });
  const simulation = await simulateExactStockApproval(provider, approval, AMOUNT);
  assert.equal(simulation.status, "SIMULATED");
  assert.equal(calls.filter(x => x.method === "eth_call").length, 2);
  const insufficientProvider = { request: async request => request.method === "eth_chainId" ? BASE_CHAIN_ID_HEX : "0x" + word(1) };
  const insufficient = await readExactStockAllowance(insufficientProvider, {
    tokenAddress: STOCK, owner: WALLET, spender: ZEROEX_ALLOWANCE_HOLDER_BASE, requiredAmount: AMOUNT
  });
  assert.equal(insufficient.sufficient, false);
});

test("sell transaction is built and simulated only for Base canonical 0x envelope", async () => {
  const tx = buildSellTransaction({
    from: WALLET, chainId: BASE_CHAIN_ID_HEX, gate: gate(),
    walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT
  });
  assert.equal(tx.to, ZEROEX_ALLOWANCE_HOLDER_BASE);
  assert.equal(tx.data, "0x12345678");
  const calls = [];
  const provider = { request: async request => {
    calls.push(request);
    if (request.method === "eth_chainId") return BASE_CHAIN_ID_HEX;
    if (request.method === "eth_call") return "0x";
    throw new Error("unexpected method");
  }};
  const simulation = await simulateBaseSellTransaction(provider, tx);
  assert.equal(simulation.status, "SIMULATED");
  assert.equal(calls.some(x => x.method === "eth_sendTransaction"), false);
  assert.throws(() => buildSellTransaction({
    from: WALLET, chainId: "0x1", gate: gate(),
    walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT
  }));
});

test("sell record permits only verified Base SELL facts and extracts net receipt fills", () => {
  const record = createWalletSellTransactionRecord({
    hash: HASH, walletAddress: WALLET, stockAddress: STOCK, symbol: "AAPLc",
    stockDecimals: 8, stockAmountAtomic: AMOUNT, minUsdcOutputAtomic: MIN_USDC
  });
  assert.equal(record.kind, "SELL");
  const receipt = {
    status: "CONFIRMED", verified: true, chainId: 8453,
    transactionHash: HASH, from: WALLET, to: ZEROEX_ALLOWANCE_HOLDER_BASE,
    transferLogsComplete: true,
    transferLogs: [
      transfer(STOCK, WALLET, ZEROEX_ALLOWANCE_HOLDER_BASE, AMOUNT),
      transfer(BASE_USDC_ADDRESS, ZEROEX_ALLOWANCE_HOLDER_BASE, WALLET, "50000000")
    ],
    blockNumber: "0x100",
    transactionIndex: "0x2",
    gasUsed: "0x5208",
    effectiveGasPrice: "0x3b9aca00"
  };
  const fill = extractVerifiedSellFill(record, receipt);
  assert.equal(fill.status, "VERIFIED");
  assert.equal(fill.actualStockSoldAtomic, AMOUNT);
  assert.equal(fill.actualUsdcReceivedAtomic, "50000000");
  assert.equal(fill.receiptVerified, true);
  assert.equal(fill.receiptTransactionIndex, "0x2");
  assert.equal(extractVerifiedSellFill(record, { ...receipt, transferLogsComplete: false }).status, "UNAVAILABLE");
  assert.equal(extractVerifiedSellFill(record, {
    ...receipt,
    transferLogs: [transfer(STOCK, WALLET, ZEROEX_ALLOWANCE_HOLDER_BASE, "1"), receipt.transferLogs[1]]
  }).status, "UNAVAILABLE");
  assert.equal(extractVerifiedSellFill(record, {
    ...receipt,
    transferLogs: [
      transfer(STOCK, WALLET, ZEROEX_ALLOWANCE_HOLDER_BASE, AMOUNT),
      transfer(STOCK, ZEROEX_ALLOWANCE_HOLDER_BASE, WALLET, "1"),
      receipt.transferLogs[1]
    ]
  }).status, "UNAVAILABLE", "offsetting stock inflow must not hide extra gross stock disposed");
  assert.equal(extractVerifiedSellFill(record, { ...receipt, to: WALLET }).status, "UNAVAILABLE");
});
