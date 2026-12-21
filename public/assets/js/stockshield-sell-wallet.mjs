import {
  BASE_CHAIN_ID_HEX,
  BASE_USDC_ADDRESS,
  ZEROEX_ALLOWANCE_HOLDER_BASE
} from "./stock-buy-wallet.mjs";

const ADDRESS_RE = /^0x[0-9a-f]{40}$/i;
const HASH_RE = /^0x[0-9a-f]{64}$/i;
const HEX_RE = /^0x(?:[0-9a-f]{2})+$/i;
const MAX_GAS = 3_000_000n;

function address(value) {
  const result = String(value || "").toLowerCase();
  return ADDRESS_RE.test(result) ? result : null;
}

function positiveUint(value, name) {
  let parsed;
  try { parsed = BigInt(value); } catch { throw new Error(name + " must be an integer."); }
  if (parsed <= 0n || parsed >= (1n << 256n)) throw new Error(name + " must be a positive uint256.");
  return parsed;
}

function zeroValue(value) {
  try { return BigInt(value ?? "0") === 0n; } catch { return false; }
}

function encodeAddress(value) {
  const normalized = address(value);
  if (!normalized) throw new Error("Invalid token or spender address.");
  return normalized.slice(2).padStart(64, "0");
}

function encodeUint(value) {
  return positiveUint(value, "Approval amount").toString(16).padStart(64, "0");
}

export function assertReadySellGate(gate, {
  walletAddress,
  stockAddress,
  sellAmountAtomic,
  now = Date.now()
} = {}) {
  const wallet = address(walletAddress);
  const stock = address(stockAddress);
  const amount = positiveUint(sellAmountAtomic, "Sell amount");
  if (!wallet || !stock || stock === BASE_USDC_ADDRESS) throw new Error("A connected Base wallet and verified stock token are required.");
  if (gate?.quoteReady !== true || gate?.executionEnabled !== true ||
      gate?.executionPrepared !== true || gate?.decision !== "READY_FOR_USER_WALLET_REVIEW") {
    throw new Error("PayGuard sell gate is not READY_FOR_USER_WALLET_REVIEW.");
  }
  if (!Array.isArray(gate.checks) || !gate.checks.length || gate.checks.some(item => item?.status !== "PASS")) {
    throw new Error("Every StockShield sell risk and quote check must be PASS.");
  }
  if (gate.securityGate?.status !== "PASS" || gate.settlerRegistry?.status !== "VERIFIED") {
    throw new Error("StockShield identity/security gate and the current Base Settler registry must be VERIFIED.");
  }
  const expiresAt = Date.parse(gate.expiresAt || "");
  if (!Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + 45_000) {
    throw new Error("The sell quote expired or has an invalid expiry. Request a fresh quote.");
  }
  const q = gate.quote || {};
  if (address(q.sellToken) !== stock || address(q.buyToken) !== BASE_USDC_ADDRESS ||
      String(q.sellAmount || "") !== amount.toString() ||
      !/^\d+$/.test(String(q.minBuyAmount || "")) ||
      BigInt(q.minBuyAmount) <= 0n) {
    throw new Error("The sell quote does not match the exact requested stock amount and Base USDC output.");
  }
  const tx = gate.transaction;
  if (!tx || address(tx.to) !== ZEROEX_ALLOWANCE_HOLDER_BASE ||
      typeof tx.data !== "string" || !HEX_RE.test(tx.data) ||
      !zeroValue(tx.value ?? "0")) {
    throw new Error("The sell transaction is incomplete, has a non-canonical target or sends native ETH.");
  }
  if (tx.gas !== undefined && tx.gas !== null) {
    let gas;
    try { gas = BigInt(tx.gas); } catch { throw new Error("The sell transaction has an invalid gas limit."); }
    if (gas <= 0n || gas > MAX_GAS) throw new Error("The sell transaction gas limit is outside the permitted range.");
  }
  const approval = gate.approval || { required: false };
  if (approval.required && (
    address(approval.token) !== stock ||
    address(approval.spender) !== ZEROEX_ALLOWANCE_HOLDER_BASE ||
    String(approval.amount || "") !== amount.toString()
  )) {
    throw new Error("Stock approval must be exact-amount and limited to the canonical 0x AllowanceHolder.");
  }
  return {
    walletAddress: wallet,
    stockAddress: stock,
    sellAmountAtomic: amount.toString(),
    minUsdcOutputAtomic: String(q.minBuyAmount),
    expiresAt,
    approvalRequired: approval.required === true
  };
}

export function buildExactStockApprovalTransaction({ from, tokenAddress, spender, amount }) {
  const wallet = address(from);
  const token = address(tokenAddress);
  const target = address(spender);
  if (!wallet || !token || token === BASE_USDC_ADDRESS ||
      target !== ZEROEX_ALLOWANCE_HOLDER_BASE) {
    throw new Error("Only exact stock-token approval to the canonical Base 0x AllowanceHolder is permitted.");
  }
  return {
    from: wallet,
    to: token,
    data: "0x095ea7b3" + encodeAddress(target) + encodeUint(amount),
    value: "0x0"
  };
}

export async function readExactStockAllowance(provider, { tokenAddress, owner, spender, requiredAmount }) {
  if (!provider || typeof provider.request !== "function") throw new Error("Connected wallet RPC provider is required.");
  const token = address(tokenAddress);
  const account = address(owner);
  const target = address(spender);
  const required = positiveUint(requiredAmount, "Required allowance");
  if (!token || token === BASE_USDC_ADDRESS || !account || target !== ZEROEX_ALLOWANCE_HOLDER_BASE) {
    throw new Error("Allowance read must use the exact stock token, connected wallet and canonical spender.");
  }
  const chainId = await provider.request({ method: "eth_chainId" });
  if (String(chainId).toLowerCase() !== BASE_CHAIN_ID_HEX && String(chainId) !== "8453") {
    throw new Error("Stock allowance read requires Base Mainnet (8453).");
  }
  const data = "0xdd62ed3e" + encodeAddress(account) + encodeAddress(target);
  const result = await provider.request({ method: "eth_call", params: [{ to: token, data }, "latest"] });
  if (typeof result !== "string" || !/^0x[0-9a-f]{64}$/i.test(result)) {
    throw new Error("Base RPC returned a malformed stock-token allowance.");
  }
  const allowance = BigInt(result);
  return { allowance: allowance.toString(), sufficient: allowance >= required, exact: allowance === required };
}

export async function simulateExactStockApproval(provider, transaction, expectedAmount) {
  if (!provider || typeof provider.request !== "function") throw new Error("Connected wallet RPC provider is required.");
  const from = address(transaction?.from);
  const token = address(transaction?.to);
  const data = transaction?.data;
  if (!from || !token || token === BASE_USDC_ADDRESS ||
      typeof data !== "string" || !/^0x095ea7b3[0-9a-f]{128}$/i.test(data) ||
      !zeroValue(transaction?.value ?? "0x0")) {
    throw new Error("Stock approval simulation refused malformed token, selector, sender or value.");
  }
  const spender = "0x" + data.slice(10, 74).slice(24);
  const amount = BigInt("0x" + data.slice(74));
  if (address(spender) !== ZEROEX_ALLOWANCE_HOLDER_BASE ||
      amount !== positiveUint(expectedAmount, "Expected stock approval")) {
    throw new Error("Stock approval simulation refused a non-canonical spender or non-exact amount.");
  }
  const chainId = await provider.request({ method: "eth_chainId" });
  if (String(chainId).toLowerCase() !== BASE_CHAIN_ID_HEX && String(chainId) !== "8453") {
    throw new Error("Stock approval simulation requires Base Mainnet (8453).");
  }
  const result = await provider.request({
    method: "eth_call",
    params: [{ from, to: token, data, value: "0x0" }, "latest"]
  });
  if (typeof result !== "string" || !/^0x[0-9a-f]{64}$/i.test(result) || BigInt(result) !== 1n) {
    throw new Error("Stock approval eth_call did not return true; sale blocked.");
  }
  return { status: "SIMULATED", chainId: 8453, amount: amount.toString(), spender: ZEROEX_ALLOWANCE_HOLDER_BASE };
}

export function buildSellTransaction({ from, chainId, gate, walletAddress, stockAddress, sellAmountAtomic, now = Date.now() }) {
  if (String(chainId).toLowerCase() !== BASE_CHAIN_ID_HEX && String(chainId) !== "8453") {
    throw new Error("The wallet must be connected to Base Mainnet (chain ID 8453).");
  }
  const ready = assertReadySellGate(gate, { walletAddress, stockAddress, sellAmountAtomic, now });
  if (address(from) !== ready.walletAddress) throw new Error("Sell transaction sender differs from connected wallet.");
  const tx = {
    from: ready.walletAddress,
    to: ZEROEX_ALLOWANCE_HOLDER_BASE,
    data: gate.transaction.data,
    value: "0x0"
  };
  if (gate.transaction.gas !== undefined && gate.transaction.gas !== null) {
    const gas = BigInt(gate.transaction.gas);
    if (gas <= 0n || gas > MAX_GAS) throw new Error("Sell gas limit is outside the supported range.");
    tx.gas = "0x" + gas.toString(16);
  }
  return tx;
}

export async function simulateBaseSellTransaction(provider, transaction) {
  if (!provider || typeof provider.request !== "function") throw new Error("Connected wallet RPC provider is required.");
  const from = address(transaction?.from);
  const to = address(transaction?.to);
  if (!from || to !== ZEROEX_ALLOWANCE_HOLDER_BASE ||
      typeof transaction?.data !== "string" || !HEX_RE.test(transaction.data) ||
      !zeroValue(transaction.value ?? "0x0")) {
    throw new Error("Base sell simulation refused an invalid sender, target, calldata or native value.");
  }
  const chainId = await provider.request({ method: "eth_chainId" });
  if (String(chainId).toLowerCase() !== BASE_CHAIN_ID_HEX && String(chainId) !== "8453") {
    throw new Error("Base sell simulation requires Base Mainnet (8453).");
  }
  const call = { from, to, data: transaction.data, value: "0x0" };
  if (transaction.gas !== undefined && transaction.gas !== null) {
    const gas = BigInt(transaction.gas);
    if (gas <= 0n || gas > MAX_GAS) throw new Error("Sell simulation gas limit is outside the permitted range.");
    call.gas = "0x" + gas.toString(16);
  }
  const result = await provider.request({ method: "eth_call", params: [call, "latest"] });
  if (typeof result !== "string" || !/^0x(?:[0-9a-f]{2})*$/i.test(result)) {
    throw new Error("Base sell eth_call returned malformed data.");
  }
  return { status: "SIMULATED", chainId: 8453, blockTag: "latest", returnData: result };
}

function transferParts(log) {
  const topics = Array.isArray(log?.topics) ? log.topics : [];
  if (String(topics[0] || "").toLowerCase() !== "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" ||
      !address(log?.address) ||
      !/^0x[0-9a-f]{64}$/i.test(String(topics[1] || "")) ||
      !/^0x[0-9a-f]{64}$/i.test(String(topics[2] || "")) ||
      String(topics[1]).slice(2, 26) !== "0".repeat(24) ||
      String(topics[2]).slice(2, 26) !== "0".repeat(24) ||
      !/^0x[0-9a-f]{64}$/i.test(String(log?.data || ""))) return null;
  return {
    token: address(log.address),
    from: ("0x" + String(topics[1]).slice(-40)).toLowerCase(),
    to: ("0x" + String(topics[2]).slice(-40)).toLowerCase(),
    amount: BigInt(log.data)
  };
}

export function createWalletSellTransactionRecord({
  hash, walletAddress, stockAddress, symbol, stockDecimals,
  stockAmountAtomic, minUsdcOutputAtomic, status = "PENDING",
  timestamp = new Date().toISOString()
}) {
  if (!HASH_RE.test(String(hash || ""))) throw new Error("Wallet returned an invalid sell transaction hash.");
  const wallet = address(walletAddress);
  const stock = address(stockAddress);
  const decimals = Number(stockDecimals);
  const amount = positiveUint(stockAmountAtomic, "Stock sell amount");
  const minOutput = positiveUint(minUsdcOutputAtomic, "Minimum USDC output");
  if (!wallet || !stock || stock === BASE_USDC_ADDRESS ||
      !Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new Error("Sell history requires a connected wallet, Base stock token and valid precision.");
  }
  return {
    hash: hash.toLowerCase(),
    walletAddress: wallet,
    chainId: 8453,
    kind: "SELL",
    stockAddress: stock,
    stockDecimals: decimals,
    symbol: typeof symbol === "string" ? symbol.slice(0, 24) : null,
    stockAmountAtomic: amount.toString(),
    minUsdcOutputAtomic: minOutput.toString(),
    status: ["PENDING", "CONFIRMED", "FAILED"].includes(status) ? status : "PENDING",
    timestamp
  };
}

export function extractVerifiedSellFill(record, receipt) {
  const unavailable = reason => ({ status: "UNAVAILABLE", reason });
  const wallet = address(record?.walletAddress);
  const stock = address(record?.stockAddress);
  const hash = String(record?.hash || "").toLowerCase();
  const decimals = Number(record?.stockDecimals);
  if (record?.kind !== "SELL" || Number(record?.chainId) !== 8453 ||
      !wallet || !stock || stock === BASE_USDC_ADDRESS || !HASH_RE.test(hash) ||
      !Number.isInteger(decimals) || decimals < 0 || decimals > 36 ||
      !/^\d+$/.test(String(record?.stockAmountAtomic || "")) ||
      !/^\d+$/.test(String(record?.minUsdcOutputAtomic || ""))) {
    return unavailable("Sell record is missing a valid wallet, stock, amount, hash or precision.");
  }
  if (receipt?.status !== "CONFIRMED" || receipt?.verified !== true || receipt?.chainId !== 8453 ||
      String(receipt?.transactionHash || "").toLowerCase() !== hash ||
      address(receipt?.from) !== wallet || address(receipt?.to) !== ZEROEX_ALLOWANCE_HOLDER_BASE) {
    return unavailable("Base receipt is not independently confirmed for this wallet and canonical 0x execution target.");
  }
  if (receipt.transferLogsComplete !== true || !Array.isArray(receipt.transferLogs)) {
    return unavailable("Base receipt transfer-log set is incomplete; realized P&L is withheld.");
  }

  let stockOut = 0n, stockIn = 0n, usdcIn = 0n, usdcOut = 0n;
  for (const raw of receipt.transferLogs) {
    const log = transferParts(raw);
    if (!log) return unavailable("A receipt Transfer log is malformed; realized P&L is withheld.");
    if (log.token === stock) {
      if (log.from === wallet) stockOut += log.amount;
      if (log.to === wallet) stockIn += log.amount;
    } else if (log.token === BASE_USDC_ADDRESS) {
      if (log.from === wallet) usdcOut += log.amount;
      if (log.to === wallet) usdcIn += log.amount;
    }
  }
  const sold = stockOut - stockIn;
  const proceeds = usdcIn - usdcOut;
  const expectedSold = BigInt(record.stockAmountAtomic);
  const minProceeds = BigInt(record.minUsdcOutputAtomic);
  // Do not allow offsetting inbound stock transfers in the same receipt to
  // disguise a larger gross disposal as the requested net sell quantity.
  if (stockOut !== expectedSold || stockIn !== 0n || sold !== expectedSold || proceeds < minProceeds) {
    return unavailable("Receipt does not prove the exact stock amount sold and at least the quoted minimum Base USDC proceeds.");
  }
  const gasUsed = receipt.gasUsed === undefined || receipt.gasUsed === null ? null : BigInt(receipt.gasUsed);
  const gasPrice = receipt.effectiveGasPrice === undefined || receipt.effectiveGasPrice === null ? null : BigInt(receipt.effectiveGasPrice);
  return {
    status: "VERIFIED",
    receiptVerified: true,
    actualStockSoldAtomic: sold.toString(),
    actualUsdcReceivedAtomic: proceeds.toString(),
    stockDecimals: decimals,
    receiptBlockNumber: typeof receipt.blockNumber === "string" ? receipt.blockNumber : null,
    receiptTransactionIndex: receipt.transactionIndex ?? null,
    gasFeeWei: gasUsed !== null && gasPrice !== null ? (gasUsed * gasPrice).toString() : null
  };
}
