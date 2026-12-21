import test from "node:test";
import assert from "node:assert/strict";
import {
  BASE_CHAIN_ID_HEX,
  BASE_USDC_ADDRESS,
  ZEROEX_ALLOWANCE_HOLDER_BASE,
  assertReadyBuyGate,
  buildExactUsdcApprovalTransaction,
  buildBuyTransaction,
  simulateBaseBuyTransaction,
  simulateExactUsdcApproval,
  createWalletTransactionRecord,
  extractVerifiedBuyFill,
  calculateReconciledStockPnl
} from "../public/assets/js/stock-buy-wallet.mjs";

const WALLET = "0x1111111111111111111111111111111111111111";
const STOCK = "0x2222222222222222222222222222222222222222";
const AMOUNT = "25000000";
const VALID_GATE = {
  executable: true,
  decision: "READY_FOR_USER_SIGNATURE",
  checks: [{ id: "identity", status: "PASS" }, { id: "risk", status: "PASS" }, { id: "settler_registry", status: "PASS" }],
  requiredAcknowledgements: [],
  settlerRegistry: { status: "VERIFIED" },
  expiresAt: new Date(Date.now() + 25000).toISOString(),
  quote: { sellToken: BASE_USDC_ADDRESS, buyToken: STOCK, sellAmount: AMOUNT, minBuyAmount: "1000" },
  transaction: { to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: "0x12345678", value: "0", gas: "250000" },
  approval: { required: false }
};

test("accepts only a fresh gate with every check passing", () => {
  assert.equal(assertReadyBuyGate(VALID_GATE, { walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT }).approvalRequired, false);
  assert.throws(() => assertReadyBuyGate({ ...VALID_GATE, checks: [{ status: "UNKNOWN" }] }, { walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT }), /Every critical/);
  assert.throws(() => assertReadyBuyGate({ ...VALID_GATE, expiresAt: new Date(Date.now() - 1).toISOString() }, { walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT }), /expired/);
  assert.throws(() => assertReadyBuyGate({ ...VALID_GATE, settlerRegistry: { status: "UNKNOWN" } }, { walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT }), /Settler target/);
});

test("rejects a quote for a different wallet context, token or USDC amount", () => {
  assert.throws(() => assertReadyBuyGate(VALID_GATE, { walletAddress: WALLET, stockAddress: "0x3333333333333333333333333333333333333333", sellAmountAtomic: AMOUNT }), /does not match/);
  assert.throws(() => assertReadyBuyGate(VALID_GATE, { walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: "1" }), /does not match/);
});

test("builds exact USDC approval for canonical AllowanceHolder only", () => {
  const tx = buildExactUsdcApprovalTransaction({ from: WALLET, tokenAddress: BASE_USDC_ADDRESS, spender: ZEROEX_ALLOWANCE_HOLDER_BASE, amount: AMOUNT });
  assert.equal(tx.from, WALLET);
  assert.equal(tx.to, BASE_USDC_ADDRESS);
  assert.equal(tx.data.slice(0, 10), "0x095ea7b3");
  assert.equal(tx.data.slice(10, 74), ZEROEX_ALLOWANCE_HOLDER_BASE.slice(2).toLowerCase().padStart(64, "0"));
  assert.equal(BigInt("0x" + tx.data.slice(74)), BigInt(AMOUNT));
  assert.equal(tx.value, "0x0");
  assert.throws(() => buildExactUsdcApprovalTransaction({ from: WALLET, tokenAddress: STOCK, spender: ZEROEX_ALLOWANCE_HOLDER_BASE, amount: AMOUNT }), /Only exact USDC/);
  assert.throws(() => buildExactUsdcApprovalTransaction({ from: WALLET, tokenAddress: BASE_USDC_ADDRESS, spender: "0x3333333333333333333333333333333333333333", amount: AMOUNT }), /Only exact USDC/);
});


test("simulates only exact canonical Base USDC approval before wallet authorization", async () => {
  const tx = buildExactUsdcApprovalTransaction({
    from: WALLET, tokenAddress: BASE_USDC_ADDRESS,
    spender: ZEROEX_ALLOWANCE_HOLDER_BASE, amount: AMOUNT
  });
  const calls = [];
  const provider = {
    request: async request => {
      calls.push(request);
      if (request.method === "eth_chainId") return "0x2105";
      if (request.method === "eth_call") return "0x" + "0".repeat(63) + "1";
      throw new Error("Unexpected wallet RPC method: " + request.method);
    }
  };
  const result = await simulateExactUsdcApproval(provider, tx);
  assert.deepEqual(result, {
    status: "SIMULATED", chainId: 8453, blockTag: "latest",
    amount: AMOUNT, spender: ZEROEX_ALLOWANCE_HOLDER_BASE
  });
  assert.equal(calls[0].method, "eth_chainId");
  assert.equal(calls[1].method, "eth_call");
  assert.deepEqual(calls[1].params[0], { from: WALLET, to: BASE_USDC_ADDRESS, data: tx.data, value: "0x0" });
  assert.equal(calls.some(call => call.method === "eth_sendTransaction"), false);
  await assert.rejects(() => simulateExactUsdcApproval(provider, { ...tx, to: STOCK }), /invalid sender, token/);
  const wrongSpender = { ...tx, data: "0x095ea7b3" + STOCK.slice(2).padStart(64, "0") + BigInt(AMOUNT).toString(16).padStart(64, "0") };
  await assert.rejects(() => simulateExactUsdcApproval(provider, wrongSpender), /non-canonical spender/);
});

test("blocks USDC approval when Base eth_call reverts or does not return true", async () => {
  const tx = buildExactUsdcApprovalTransaction({
    from: WALLET, tokenAddress: BASE_USDC_ADDRESS,
    spender: ZEROEX_ALLOWANCE_HOLDER_BASE, amount: AMOUNT
  });
  const reverting = { request: async ({ method }) => {
    if (method === "eth_chainId") return "0x2105";
    throw new Error("execution reverted");
  }};
  await assert.rejects(() => simulateExactUsdcApproval(reverting, tx), /failed or reverted/);
  const falseReturn = { request: async ({ method }) => method === "eth_chainId" ? "0x2105" : "0x" + "0".repeat(64) };
  await assert.rejects(() => simulateExactUsdcApproval(falseReturn, tx), /did not return true/);
});

test("builds buy transaction only for Base and expected sender", () => {
  const tx = buildBuyTransaction({ from: WALLET, chainId: BASE_CHAIN_ID_HEX, gate: VALID_GATE, walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT });
  assert.equal(tx.from, WALLET);
  assert.equal(tx.to, ZEROEX_ALLOWANCE_HOLDER_BASE);
  assert.equal(tx.value, "0x0");
  assert.equal(tx.gas, "0x3d090");
  assert.throws(() => buildBuyTransaction({ from: WALLET, chainId: "0x1", gate: VALID_GATE, walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT }), /Base Mainnet/);
  assert.throws(() => buildBuyTransaction({ from: STOCK, chainId: BASE_CHAIN_ID_HEX, gate: VALID_GATE, walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT }), /sender/);
});

test("runs a read-only Base eth_call for the exact unsigned buy and never broadcasts", async () => {
  const calls = [];
  const provider = {
    request: async request => {
      calls.push(request);
      if (request.method === "eth_chainId") return "0x2105";
      if (request.method === "eth_call") return "0x";
      throw new Error("Unexpected wallet RPC method: " + request.method);
    }
  };
  const tx = buildBuyTransaction({
    from: WALLET, chainId: BASE_CHAIN_ID_HEX, gate: VALID_GATE,
    walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT
  });
  const result = await simulateBaseBuyTransaction(provider, tx);
  assert.deepEqual(result, { status: "SIMULATED", chainId: 8453, blockTag: "latest", returnData: "0x" });
  assert.equal(calls[0].method, "eth_chainId");
  assert.equal(calls[1].method, "eth_call");
  assert.deepEqual(calls[1].params[0], {
    from: WALLET,
    to: ZEROEX_ALLOWANCE_HOLDER_BASE,
    data: tx.data,
    value: "0x0",
    gas: "0x3d090"
  });
  assert.equal(calls[1].params[1], "latest");
  assert.equal(calls.some(call => call.method === "eth_sendTransaction"), false);
});

test("blocks Base buy simulation on wrong chain or malformed transaction without an eth_call", async () => {
  const calls = [];
  const wrongChain = { request: async request => { calls.push(request); return "0x1"; } };
  await assert.rejects(() => simulateBaseBuyTransaction(wrongChain, {
    from: WALLET, to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: "0x12345678", value: "0x0"
  }), /Base Mainnet/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "eth_chainId");

  const noCalls = { request: async () => { throw new Error("Should not be called"); } };
  await assert.rejects(() => simulateBaseBuyTransaction(noCalls, {
    from: WALLET, to: STOCK, data: "0x12345678", value: "0x0"
  }), /invalid sender, target/);
});

test("fails closed when Base eth_call reverts or returns malformed simulation data", async () => {
  const tx = { from: WALLET, to: ZEROEX_ALLOWANCE_HOLDER_BASE, data: "0x12345678", value: "0x0" };
  const revertingProvider = {
    request: async ({ method }) => {
      if (method === "eth_chainId") return "0x2105";
      throw new Error("execution reverted");
    }
  };
  await assert.rejects(() => simulateBaseBuyTransaction(revertingProvider, tx), /eth_call simulation failed or reverted/);

  const malformedProvider = {
    request: async ({ method }) => method === "eth_chainId" ? "0x2105" : "not-hex"
  };
  await assert.rejects(() => simulateBaseBuyTransaction(malformedProvider, tx), /returned malformed data/);
});

test("required approval must match exact amount, token and spender", () => {
  const gate = { ...VALID_GATE, approval: { required: true, token: BASE_USDC_ADDRESS, spender: ZEROEX_ALLOWANCE_HOLDER_BASE, amount: AMOUNT } };
  assert.equal(assertReadyBuyGate(gate, { walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT }).approvalRequired, true);
  assert.throws(() => assertReadyBuyGate({ ...gate, approval: { ...gate.approval, amount: "0" } }, { walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT }), /exact purchase amount/);
});

test("transaction records only accept valid hashes, wallets and transaction kinds", () => {
  const record = createWalletTransactionRecord({ hash: "0x" + "a".repeat(64), walletAddress: WALLET, kind: "BUY", stockAddress: STOCK, symbol: "NVDAc", stockDecimals: 18, usdcAmount: "25", outputAmount: "0.42", minOutputAmount: "0.41" });
  assert.equal(record.chainId, 8453);
  assert.equal(record.status, "PENDING");
  assert.equal(record.kind, "BUY");
  assert.equal(record.stockDecimals, 18);
  assert.throws(() => createWalletTransactionRecord({ hash: "0x" + "a".repeat(64), walletAddress: WALLET, kind: "BUY", stockAddress: STOCK }), /stock-token decimals/);
  assert.throws(() => createWalletTransactionRecord({ hash: "invalid", walletAddress: WALLET, kind: "BUY" }), /invalid transaction hash/);
  assert.throws(() => createWalletTransactionRecord({ hash: "0x" + "a".repeat(64), walletAddress: WALLET, kind: "SELL" }), /Unsupported/);
});


const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const padTopic = address => "0x" + address.slice(2).toLowerCase().padStart(64, "0");
const transferLog = (token, from, to, amount) => ({
  address: token,
  topics: [TRANSFER_TOPIC, padTopic(from), padTopic(to)],
  data: "0x" + BigInt(amount).toString(16).padStart(64, "0")
});
const BUY_RECORD = {
  hash: "0x" + "a".repeat(64),
  walletAddress: WALLET,
  kind: "BUY",
  chainId: 8453,
  stockAddress: STOCK,
  symbol: "NVDAc",
  stockDecimals: 18,
  status: "CONFIRMED"
};
const VERIFIED_BUY_RECEIPT = {
  status: "CONFIRMED",
  verified: true,
  chainId: 8453,
  transactionHash: BUY_RECORD.hash,
  from: WALLET,
  to: ZEROEX_ALLOWANCE_HOLDER_BASE,
  blockNumber: "0x123",
  transactionIndex: "0x5",
  gasUsed: "0x5208",
  effectiveGasPrice: "0x3b9aca00",
  transferLogsComplete: true,
  transferLogs: [
    transferLog(BASE_USDC_ADDRESS, WALLET, ZEROEX_ALLOWANCE_HOLDER_BASE, "25000000"),
    transferLog(STOCK, ZEROEX_ALLOWANCE_HOLDER_BASE, WALLET, "500000000000000000")
  ]
};

test("extracts actual USDC spend and stock received only from verified Base Transfer logs", () => {
  const fill = extractVerifiedBuyFill(BUY_RECORD, VERIFIED_BUY_RECEIPT);
  assert.equal(fill.status, "VERIFIED");
  assert.equal(fill.receiptVerified, true);
  assert.equal(fill.actualUsdcSpentAtomic, "25000000");
  assert.equal(fill.actualStockReceivedAtomic, "500000000000000000");
  assert.equal(fill.stockDecimals, 18);
  assert.equal(fill.receiptTransactionIndex, "0x5");
  assert.equal(fill.gasFeeWei, (BigInt("0x5208") * BigInt("0x3b9aca00")).toString());
});

test("withholds buy cost basis when receipt identity or transfer logs are incomplete", () => {
  assert.equal(extractVerifiedBuyFill(BUY_RECORD, { ...VERIFIED_BUY_RECEIPT, from: STOCK }).status, "UNAVAILABLE");
  assert.equal(extractVerifiedBuyFill(BUY_RECORD, { ...VERIFIED_BUY_RECEIPT, transferLogsComplete: false }).status, "UNAVAILABLE");
  assert.equal(extractVerifiedBuyFill(BUY_RECORD, {
    ...VERIFIED_BUY_RECEIPT,
    transferLogs: [transferLog(BASE_USDC_ADDRESS, WALLET, ZEROEX_ALLOWANCE_HOLDER_BASE, "25000000")]
  }).status, "UNAVAILABLE");
});

test("calculates unrealized P&L and zero realized P&L after complete buy-only reconciliation", () => {
  const fill = extractVerifiedBuyFill(BUY_RECORD, VERIFIED_BUY_RECEIPT);
  const record = { ...BUY_RECORD, ...fill, status: "CONFIRMED" };
  const result = calculateReconciledStockPnl({
    walletAddress: WALLET,
    localRecords: [record],
    holdings: [{ contractAddress: STOCK, balanceRaw: "500000000000000000", decimals: 18 }],
    activityItems: [{ hash: BUY_RECORD.hash, transfers: [{ tokenAddress: STOCK, from: ZEROEX_ALLOWANCE_HOLDER_BASE, to: WALLET }] }],
    activityComplete: true,
    portfolioComplete: true,
    prices: new Map([[STOCK, 60]])
  });
  assert.equal(result.status, "COMPLETE");
  assert.equal(result.completePositionCount, 1);
  assert.equal(result.reconciledCostBasisUsd, 25);
  assert.equal(result.reconciledCurrentValueUsd, 30);
  assert.equal(result.reconciledUnrealizedPnlUsd, 5);
  assert.equal(result.realizedPnlStatus, "NO_CONFIRMED_SELLS");
  assert.equal(result.reconciledRealizedPnlUsd, 0);
});


test("calculates FIFO realized P&L only from a verified sell receipt and reconciled remaining balance", () => {
  const buyFill = extractVerifiedBuyFill(BUY_RECORD, VERIFIED_BUY_RECEIPT);
  const buyRecord = { ...BUY_RECORD, ...buyFill, status: "CONFIRMED", receiptBlockNumber: "0x123" };
  const sellRecord = {
    hash: "0x" + "c".repeat(64),
    walletAddress: WALLET,
    chainId: 8453,
    kind: "SELL",
    stockAddress: STOCK,
    stockDecimals: 18,
    symbol: "AAPLc",
    status: "CONFIRMED",
    receiptVerified: true,
    actualStockSoldAtomic: "200000000000000000",
    actualUsdcReceivedAtomic: "20000000",
    receiptBlockNumber: "0x124",
    timestamp: "2026-12-21T10:00:00.000Z"
  };
  const result = calculateReconciledStockPnl({
    walletAddress: WALLET,
    localRecords: [buyRecord, sellRecord],
    holdings: [{ contractAddress: STOCK, balanceRaw: "300000000000000000", decimals: 18 }],
    activityItems: [
      { hash: BUY_RECORD.hash, transfers: [{ tokenAddress: STOCK, from: ZEROEX_ALLOWANCE_HOLDER_BASE, to: WALLET }] },
      { hash: sellRecord.hash, transfers: [{ tokenAddress: STOCK, from: WALLET, to: ZEROEX_ALLOWANCE_HOLDER_BASE }] }
    ],
    activityComplete: true,
    portfolioComplete: true,
    prices: new Map([[STOCK, 60]])
  });
  assert.equal(result.status, "COMPLETE");
  assert.equal(result.verifiedBuyCount, 1);
  assert.equal(result.verifiedSellCount, 1);
  assert.equal(result.positions[0].quantityAtomic, "300000000000000000");
  assert.equal(result.positions[0].usdcCostAtomic, "15000000");
  assert.equal(result.positions[0].realizedCostBasisUsd, 10);
  assert.equal(result.positions[0].realizedProceedsUsd, 20);
  assert.equal(result.positions[0].realizedPnlUsd, 10);
  assert.equal(result.reconciledRealizedPnlUsd, 10);
  assert.equal(result.reconciledUnrealizedPnlUsd, 3);
  assert.equal(result.realizedPnlStatus, "COMPLETE");
});


test("orders FIFO events by Base transactionIndex within a block and withholds ambiguous same-block order", () => {
  const buyFill = extractVerifiedBuyFill(BUY_RECORD, VERIFIED_BUY_RECEIPT);
  const buyRecord = {
    ...BUY_RECORD,
    ...buyFill,
    hash: "0x" + "f".repeat(64),
    status: "CONFIRMED",
    receiptBlockNumber: "0x123",
    receiptTransactionIndex: "0x0"
  };
  const sellRecord = {
    hash: "0x" + "1".repeat(64),
    walletAddress: WALLET,
    chainId: 8453,
    kind: "SELL",
    stockAddress: STOCK,
    stockDecimals: 18,
    symbol: "NVDAc",
    status: "CONFIRMED",
    receiptVerified: true,
    actualStockSoldAtomic: "200000000000000000",
    actualUsdcReceivedAtomic: "20000000",
    receiptBlockNumber: "0x123",
    receiptTransactionIndex: "0x1",
    timestamp: "2026-12-21T10:00:00.000Z"
  };
  const input = {
    walletAddress: WALLET,
    holdings: [{ contractAddress: STOCK, balanceRaw: "300000000000000000", decimals: 18 }],
    activityItems: [
      { hash: buyRecord.hash, transfers: [{ tokenAddress: STOCK, from: ZEROEX_ALLOWANCE_HOLDER_BASE, to: WALLET }] },
      { hash: sellRecord.hash, transfers: [{ tokenAddress: STOCK, from: WALLET, to: ZEROEX_ALLOWANCE_HOLDER_BASE }] }
    ],
    activityComplete: true,
    portfolioComplete: true,
    prices: new Map([[STOCK, 60]])
  };
  const ordered = calculateReconciledStockPnl({ ...input, localRecords: [sellRecord, buyRecord] });
  assert.equal(ordered.status, "COMPLETE");
  assert.equal(ordered.reconciledRealizedPnlUsd, 10);

  const ambiguousBuy = { ...buyRecord };
  delete ambiguousBuy.receiptTransactionIndex;
  const ambiguous = calculateReconciledStockPnl({ ...input, localRecords: [ambiguousBuy, sellRecord] });
  assert.equal(ambiguous.status, "PARTIAL");
  assert.equal(ambiguous.positions[0].status, "UNRECONCILED");
  assert.equal(ambiguous.reconciledRealizedPnlUsd, null);
});

test("unverified or unmatched sell activity withholds realized P&L", () => {
  const buyFill = extractVerifiedBuyFill(BUY_RECORD, VERIFIED_BUY_RECEIPT);
  const buyRecord = { ...BUY_RECORD, ...buyFill, status: "CONFIRMED" };
  const invalidSell = {
    hash: "0x" + "d".repeat(64), walletAddress: WALLET, chainId: 8453, kind: "SELL",
    stockAddress: STOCK, stockDecimals: 18, status: "CONFIRMED", receiptVerified: false
  };
  const result = calculateReconciledStockPnl({
    walletAddress: WALLET,
    localRecords: [buyRecord, invalidSell],
    holdings: [{ contractAddress: STOCK, balanceRaw: "500000000000000000", decimals: 18 }],
    activityItems: [{ hash: BUY_RECORD.hash, transfers: [{ tokenAddress: STOCK, from: ZEROEX_ALLOWANCE_HOLDER_BASE, to: WALLET }] }],
    activityComplete: true,
    portfolioComplete: true,
    prices: new Map([[STOCK, 60]])
  });
  assert.equal(result.invalidSellCount, 1);
  assert.equal(result.reconciledRealizedPnlUsd, null);
  assert.equal(result.positions[0].status, "UNRECONCILED");
});

test("never labels partial history or unmatched wallet transfers as complete P&L", () => {
  const fill = extractVerifiedBuyFill(BUY_RECORD, VERIFIED_BUY_RECEIPT);
  const record = { ...BUY_RECORD, ...fill, status: "CONFIRMED" };
  const base = {
    walletAddress: WALLET,
    localRecords: [record],
    holdings: [{ contractAddress: STOCK, balanceRaw: "500000000000000000", decimals: 18 }],
    prices: new Map([[STOCK, 60]])
  };
  const partial = calculateReconciledStockPnl({ ...base, activityComplete: false, portfolioComplete: true });
  assert.equal(partial.positions[0].status, "PARTIAL");
  assert.equal(partial.reconciledUnrealizedPnlUsd, null);
  const unmatched = calculateReconciledStockPnl({
    ...base,
    activityComplete: true,
    portfolioComplete: true,
    activityItems: [{ hash: "0x" + "b".repeat(64), transfers: [{ tokenAddress: STOCK, from: WALLET, to: ZEROEX_ALLOWANCE_HOLDER_BASE }] }]
  });
  assert.equal(unmatched.positions[0].status, "UNRECONCILED");
  assert.equal(unmatched.reconciledUnrealizedPnlUsd, null);
});

test("does not include purchases without a verifiable recorded fill in P&L", () => {
  const result = calculateReconciledStockPnl({
    walletAddress: WALLET,
    localRecords: [{ ...BUY_RECORD, receiptVerified: false }],
    holdings: [],
    activityItems: [],
    activityComplete: true,
    portfolioComplete: true,
    prices: new Map()
  });
  assert.equal(result.status, "EMPTY");
  assert.equal(result.invalidBuyCount, 1);
});

test("does not count a pending transaction toward confirmed buy cost basis", () => {
  const fill = extractVerifiedBuyFill(BUY_RECORD, VERIFIED_BUY_RECEIPT);
  const result = calculateReconciledStockPnl({
    walletAddress: WALLET,
    localRecords: [{ ...BUY_RECORD, ...fill, status: "PENDING" }],
    holdings: [{ contractAddress: STOCK, balanceRaw: "500000000000000000", decimals: 18 }],
    activityItems: [],
    activityComplete: true,
    portfolioComplete: true,
    prices: new Map([[STOCK, 60]])
  });
  assert.equal(result.status, "EMPTY");
});
