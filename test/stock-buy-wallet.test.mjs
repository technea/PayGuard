import test from "node:test";
import assert from "node:assert/strict";
import {
  BASE_CHAIN_ID_HEX,
  BASE_USDC_ADDRESS,
  ZEROEX_ALLOWANCE_HOLDER_BASE,
  assertReadyBuyGate,
  buildExactUsdcApprovalTransaction,
  buildBuyTransaction,
  createWalletTransactionRecord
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

test("builds buy transaction only for Base and expected sender", () => {
  const tx = buildBuyTransaction({ from: WALLET, chainId: BASE_CHAIN_ID_HEX, gate: VALID_GATE, walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT });
  assert.equal(tx.from, WALLET);
  assert.equal(tx.to, ZEROEX_ALLOWANCE_HOLDER_BASE);
  assert.equal(tx.value, "0x0");
  assert.equal(tx.gas, "0x3d090");
  assert.throws(() => buildBuyTransaction({ from: WALLET, chainId: "0x1", gate: VALID_GATE, walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT }), /Base Mainnet/);
  assert.throws(() => buildBuyTransaction({ from: STOCK, chainId: BASE_CHAIN_ID_HEX, gate: VALID_GATE, walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT }), /sender/);
});

test("required approval must match exact amount, token and spender", () => {
  const gate = { ...VALID_GATE, approval: { required: true, token: BASE_USDC_ADDRESS, spender: ZEROEX_ALLOWANCE_HOLDER_BASE, amount: AMOUNT } };
  assert.equal(assertReadyBuyGate(gate, { walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT }).approvalRequired, true);
  assert.throws(() => assertReadyBuyGate({ ...gate, approval: { ...gate.approval, amount: "0" } }, { walletAddress: WALLET, stockAddress: STOCK, sellAmountAtomic: AMOUNT }), /exact purchase amount/);
});

test("transaction records only accept valid hashes, wallets and transaction kinds", () => {
  const record = createWalletTransactionRecord({ hash: "0x" + "a".repeat(64), walletAddress: WALLET, kind: "BUY", stockAddress: STOCK, symbol: "NVDAc", usdcAmount: "25", outputAmount: "0.42", minOutputAmount: "0.41" });
  assert.equal(record.chainId, 8453);
  assert.equal(record.status, "PENDING");
  assert.equal(record.kind, "BUY");
  assert.throws(() => createWalletTransactionRecord({ hash: "invalid", walletAddress: WALLET, kind: "BUY" }), /invalid transaction hash/);
  assert.throws(() => createWalletTransactionRecord({ hash: "0x" + "a".repeat(64), walletAddress: WALLET, kind: "SELL" }), /Unsupported/);
});
