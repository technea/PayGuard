export const BASE_CHAIN_ID_HEX = "0x2105";
export const BASE_USDC_ADDRESS = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
export const ZEROEX_ALLOWANCE_HOLDER_BASE = "0x0000000000001ff3684f28c67538d4d072c22734";

const ADDRESS_RE = /^0x[0-9a-f]{40}$/i;
const HASH_RE = /^0x[0-9a-f]{64}$/i;
const HEX_RE = /^0x(?:[0-9a-f]{2})+$/i;

function addressWord(address) {
  if (typeof address !== "string" || !ADDRESS_RE.test(address)) throw new Error("A valid EVM address is required.");
  return address.slice(2).toLowerCase().padStart(64, "0");
}
function uintWord(value) {
  let n;
  try { n = BigInt(value); } catch { throw new Error("Transaction amount must be a valid integer."); }
  if (n <= 0n || n >= 1n << 256n) throw new Error("Transaction amount must be a positive uint256.");
  return n.toString(16).padStart(64, "0");
}
function isZeroValue(value) {
  try { return BigInt(value ?? "0") === 0n; } catch { return false; }
}

export function assertReadyBuyGate(gate, {
  walletAddress,
  stockAddress,
  sellAmountAtomic,
  now = Date.now()
} = {}) {
  const wallet = String(walletAddress || "").toLowerCase();
  const stock = String(stockAddress || "").toLowerCase();
  if (!ADDRESS_RE.test(wallet) || !ADDRESS_RE.test(stock)) throw new Error("Wallet and stock contract addresses must be valid.");
  if (!gate || gate.executable !== true || gate.decision !== "READY_FOR_USER_SIGNATURE") throw new Error("PayGuard buy gate is not READY_FOR_USER_SIGNATURE.");
  if (!Array.isArray(gate.checks) || gate.checks.length === 0 || gate.checks.some(item => item?.status !== "PASS")) {
    throw new Error("Every critical risk and transaction check must be PASS. Unknown evidence cannot be acknowledged away.");
  }
  if (gate.requiredAcknowledgements?.length) throw new Error("The buy gate contains unresolved acknowledgements.");
  if (gate.settlerRegistry?.status !== "VERIFIED") throw new Error("The 0x Settler target is not verified against the Base registry.");
  const expiresAt = Date.parse(gate.expiresAt || "");
  if (!Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + 60000) throw new Error("The executable quote has expired or has an invalid expiry. Request a fresh quote.");
  const q = gate.quote || {};
  if (String(q.sellToken || "").toLowerCase() !== BASE_USDC_ADDRESS ||
      String(q.buyToken || "").toLowerCase() !== stock ||
      String(q.sellAmount || "") !== String(sellAmountAtomic)) {
    throw new Error("The quote does not match the connected wallet's requested USDC amount and stock token.");
  }
  const tx = gate.transaction;
  if (!tx || String(tx.to || "").toLowerCase() !== ZEROEX_ALLOWANCE_HOLDER_BASE ||
      !HEX_RE.test(tx.data || "") || !isZeroValue(tx.value)) {
    throw new Error("The returned transaction is incomplete, has an unexpected target or would send native ETH.");
  }
  const approval = gate.approval || { required: false };
  if (approval.required && (
    String(approval.token || "").toLowerCase() !== BASE_USDC_ADDRESS ||
    String(approval.spender || "").toLowerCase() !== ZEROEX_ALLOWANCE_HOLDER_BASE ||
    String(approval.amount || "") !== String(sellAmountAtomic)
  )) {
    throw new Error("The required USDC approval is not limited to the exact purchase amount and canonical spender.");
  }
  return { walletAddress: wallet, stockAddress: stock, sellAmountAtomic: String(sellAmountAtomic), expiresAt, approvalRequired: approval.required === true };
}

export function buildExactUsdcApprovalTransaction({ from, tokenAddress, spender, amount }) {
  const wallet = String(from || "").toLowerCase();
  const token = String(tokenAddress || "").toLowerCase();
  const allowanceSpender = String(spender || "").toLowerCase();
  if (!ADDRESS_RE.test(wallet)) throw new Error("A valid connected wallet is required for approval.");
  if (token !== BASE_USDC_ADDRESS || allowanceSpender !== ZEROEX_ALLOWANCE_HOLDER_BASE) {
    throw new Error("Only exact USDC approval to the canonical 0x AllowanceHolder is permitted.");
  }
  const amountWord = uintWord(amount);
  return {
    from: wallet,
    to: BASE_USDC_ADDRESS,
    data: "0x095ea7b3" + addressWord(ZEROEX_ALLOWANCE_HOLDER_BASE) + amountWord,
    value: "0x0"
  };
}

export function buildBuyTransaction({ from, chainId, gate, walletAddress, stockAddress, sellAmountAtomic, now = Date.now() }) {
  if (String(chainId).toLowerCase() !== BASE_CHAIN_ID_HEX && String(chainId) !== "8453") {
    throw new Error("The wallet must be connected to Base Mainnet (chain ID 8453).");
  }
  const approved = assertReadyBuyGate(gate, { walletAddress, stockAddress, sellAmountAtomic, now });
  if (String(from || "").toLowerCase() !== approved.walletAddress) throw new Error("The transaction sender does not match the connected wallet.");
  const tx = {
    from: approved.walletAddress,
    to: ZEROEX_ALLOWANCE_HOLDER_BASE,
    data: gate.transaction.data,
    value: "0x0"
  };
  if (gate.transaction.gas !== undefined && gate.transaction.gas !== null) {
    const gas = BigInt(gate.transaction.gas);
    if (gas <= 0n || gas > 3000000n) throw new Error("Quoted gas limit is outside the supported transaction range.");
    tx.gas = "0x" + gas.toString(16);
  }
  return tx;
}

/**
 * Run a read-only Base eth_call against the exact unsigned buy transaction.
 * This is a pre-broadcast simulation only: it does not sign, submit or mutate chain state.
 */
export async function simulateBaseBuyTransaction(provider, transaction) {
  if (!provider || typeof provider.request !== "function") {
    throw new Error("A connected wallet RPC provider is required for Base transaction simulation.");
  }
  const from = String(transaction?.from || "").toLowerCase();
  const to = String(transaction?.to || "").toLowerCase();
  const data = transaction?.data;
  const value = transaction?.value ?? "0x0";
  if (!ADDRESS_RE.test(from) || to !== ZEROEX_ALLOWANCE_HOLDER_BASE ||
      typeof data !== "string" || !HEX_RE.test(data) || !isZeroValue(value)) {
    throw new Error("Base transaction simulation refused an invalid sender, target, calldata or native value.");
  }

  const chainId = await provider.request({ method: "eth_chainId" });
  if (String(chainId).toLowerCase() !== BASE_CHAIN_ID_HEX && String(chainId) !== "8453") {
    throw new Error("Base transaction simulation requires Base Mainnet (chain ID 8453).");
  }

  const call = { from, to, data, value: "0x0" };
  if (transaction.gas !== undefined && transaction.gas !== null) {
    let gas;
    try { gas = BigInt(transaction.gas); } catch { throw new Error("Base transaction simulation received an invalid gas limit."); }
    if (gas <= 0n || gas > 3000000n) throw new Error("Base transaction simulation gas limit is outside the supported range.");
    call.gas = "0x" + gas.toString(16);
  }

  let returnData;
  try {
    returnData = await provider.request({ method: "eth_call", params: [call, "latest"] });
  } catch (error) {
    const detail = String(error?.message || "RPC rejected the call").slice(0, 180);
    throw new Error("Base eth_call simulation failed or reverted: " + detail);
  }
  if (typeof returnData !== "string" || !/^0x(?:[0-9a-f]{2})*$/i.test(returnData)) {
    throw new Error("Base eth_call simulation returned malformed data; purchase blocked.");
  }
  return {
    status: "SIMULATED",
    chainId: 8453,
    blockTag: "latest",
    returnData
  };
}


/**
 * Simulate the exact USDC approval before asking the wallet to sign it.
 * Only canonical Base USDC -> canonical 0x AllowanceHolder exact-amount
 * approve calldata is accepted. A successful ERC-20 bool return is required.
 */
export async function simulateExactUsdcApproval(provider, transaction) {
  if (!provider || typeof provider.request !== "function") {
    throw new Error("A connected wallet RPC provider is required for USDC approval simulation.");
  }
  const from = String(transaction?.from || "").toLowerCase();
  const to = String(transaction?.to || "").toLowerCase();
  const data = transaction?.data;
  if (!ADDRESS_RE.test(from) || to !== BASE_USDC_ADDRESS ||
      typeof data !== "string" || !/^0x095ea7b3[0-9a-f]{128}$/i.test(data) ||
      !isZeroValue(transaction?.value ?? "0x0")) {
    throw new Error("USDC approval simulation refused an invalid sender, token, selector, spender or value.");
  }
  const spender = "0x" + data.slice(10, 74).slice(24);
  if (spender.toLowerCase() !== ZEROEX_ALLOWANCE_HOLDER_BASE) {
    throw new Error("USDC approval simulation refused a non-canonical spender.");
  }
  const amount = BigInt("0x" + data.slice(74));
  if (amount <= 0n) throw new Error("USDC approval simulation requires a positive exact amount.");
  const chainId = await provider.request({ method: "eth_chainId" });
  if (String(chainId).toLowerCase() !== BASE_CHAIN_ID_HEX && String(chainId) !== "8453") {
    throw new Error("USDC approval simulation requires Base Mainnet (chain ID 8453).");
  }
  let returnData;
  try {
    returnData = await provider.request({
      method: "eth_call",
      params: [{ from, to, data, value: "0x0" }, "latest"]
    });
  } catch (error) {
    const detail = String(error?.message || "RPC rejected the call").slice(0, 180);
    throw new Error("USDC approval eth_call simulation failed or reverted: " + detail);
  }
  if (typeof returnData !== "string" || !/^0x[0-9a-f]{64}$/i.test(returnData) || BigInt(returnData) !== 1n) {
    throw new Error("USDC approval simulation did not return true; approval blocked.");
  }
  return { status: "SIMULATED", chainId: 8453, blockTag: "latest", amount: amount.toString(), spender: ZEROEX_ALLOWANCE_HOLDER_BASE };
}

export function createWalletTransactionRecord({ hash, walletAddress, kind, stockAddress, symbol, stockDecimals, usdcAmount, outputAmount, minOutputAmount, status = "PENDING", timestamp = new Date().toISOString() }) {
  if (!HASH_RE.test(String(hash || ""))) throw new Error("Wallet returned an invalid transaction hash.");
  if (!ADDRESS_RE.test(String(walletAddress || ""))) throw new Error("Transaction history requires the signing wallet address.");
  if (!["APPROVAL", "BUY"].includes(kind)) throw new Error("Unsupported wallet transaction kind.");
  const decimals = Number(stockDecimals);
  if (kind === "BUY" && (!Number.isInteger(decimals) || decimals < 0 || decimals > 36)) {
    throw new Error("Buy transaction history requires valid stock-token decimals.");
  }
  return {
    hash: hash.toLowerCase(),
    walletAddress: walletAddress.toLowerCase(),
    chainId: 8453,
    kind,
    stockAddress: ADDRESS_RE.test(String(stockAddress || "")) ? stockAddress.toLowerCase() : null,
    stockDecimals: kind === "BUY" ? decimals : null,
    symbol: typeof symbol === "string" ? symbol.slice(0, 24) : null,
    usdcAmount: typeof usdcAmount === "string" ? usdcAmount.slice(0, 40) : null,
    outputAmount: typeof outputAmount === "string" ? outputAmount.slice(0, 60) : null,
    minOutputAmount: typeof minOutputAmount === "string" ? minOutputAmount.slice(0, 60) : null,
    status: ["PENDING", "CONFIRMED", "FAILED"].includes(status) ? status : "PENDING",
    timestamp
  };
}


const ERC20_TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

function asNonNegativeBigInt(value) {
  try {
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "bigint") return null;
    const parsed = BigInt(value);
    return parsed >= 0n ? parsed : null;
  } catch {
    return null;
  }
}

function transferLogParts(log) {
  const topics = Array.isArray(log?.topics) ? log.topics : [];
  if (String(topics[0] || "").toLowerCase() !== ERC20_TRANSFER_TOPIC ||
      !ADDRESS_RE.test(String(log?.address || "")) ||
      !/^0x[0-9a-f]{64}$/i.test(String(topics[1] || "")) ||
      !/^0x[0-9a-f]{64}$/i.test(String(topics[2] || "")) ||
      String(topics[1]).slice(2, 26) !== "0".repeat(24) ||
      String(topics[2]).slice(2, 26) !== "0".repeat(24) ||
      !/^0x[0-9a-f]{64}$/i.test(String(log?.data || ""))) return null;
  return {
    token: String(log.address).toLowerCase(),
    from: ("0x" + String(topics[1]).slice(-40)).toLowerCase(),
    to: ("0x" + String(topics[2]).slice(-40)).toLowerCase(),
    amount: BigInt(log.data)
  };
}

/**
 * Derive a PayGuard buy's actual fill from a verified Base receipt.
 * Quote values are deliberately not used as acquisition cost or quantity.
 */
export function extractVerifiedBuyFill(record, receipt) {
  const unavailable = reason => ({ status: "UNAVAILABLE", reason });
  const wallet = String(record?.walletAddress || "").toLowerCase();
  const stock = String(record?.stockAddress || "").toLowerCase();
  const hash = String(record?.hash || "").toLowerCase();
  const decimals = Number(record?.stockDecimals);
  if (record?.kind !== "BUY" || Number(record?.chainId) !== 8453 ||
      !ADDRESS_RE.test(wallet) || !ADDRESS_RE.test(stock) ||
      stock === BASE_USDC_ADDRESS || !HASH_RE.test(hash) ||
      !Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    return unavailable("Buy record is missing a valid wallet, stock token, transaction hash or token precision.");
  }
  if (receipt?.status !== "CONFIRMED" || receipt?.verified !== true || receipt?.chainId !== 8453 ||
      String(receipt?.transactionHash || "").toLowerCase() !== hash ||
      String(receipt?.from || "").toLowerCase() !== wallet ||
      String(receipt?.to || "").toLowerCase() !== ZEROEX_ALLOWANCE_HOLDER_BASE) {
    return unavailable("The Base receipt is not independently confirmed for this wallet and canonical 0x execution target.");
  }
  if (receipt.transferLogsComplete !== true || !Array.isArray(receipt.transferLogs)) {
    return unavailable("The Base receipt did not provide a complete transfer-log set.");
  }

  let usdcOut = 0n;
  let usdcIn = 0n;
  let stockOut = 0n;
  let stockIn = 0n;
  for (const rawLog of receipt.transferLogs) {
    const log = transferLogParts(rawLog);
    if (!log) return unavailable("A transfer log was malformed; cost basis was withheld.");
    if (log.token === BASE_USDC_ADDRESS) {
      if (log.from === wallet) usdcOut += log.amount;
      if (log.to === wallet) usdcIn += log.amount;
    }
    if (log.token === stock) {
      if (log.from === wallet) stockOut += log.amount;
      if (log.to === wallet) stockIn += log.amount;
    }
  }

  const usdcSpent = usdcOut - usdcIn;
  const stockReceived = stockIn - stockOut;
  if (usdcSpent <= 0n || stockReceived <= 0n) {
    return unavailable("Receipt logs do not prove both a net USDC spend and a net stock-token acquisition to this wallet.");
  }

  let gasFeeWei = null;
  const gasUsed = asNonNegativeBigInt(receipt.gasUsed);
  const gasPrice = asNonNegativeBigInt(receipt.effectiveGasPrice);
  if (gasUsed !== null && gasPrice !== null) gasFeeWei = (gasUsed * gasPrice).toString();

  return {
    status: "VERIFIED",
    receiptVerified: true,
    actualUsdcSpentAtomic: usdcSpent.toString(),
    actualStockReceivedAtomic: stockReceived.toString(),
    stockDecimals: decimals,
    receiptBlockNumber: typeof receipt.blockNumber === "string" ? receipt.blockNumber : null,
    receiptTransactionIndex: receipt.transactionIndex ?? null,
    gasFeeWei
  };
}

/**
 * Calculate unrealized P&L only when PayGuard-recorded buy fills fully reconcile
 * with the complete wallet history and the current indexed token balance.
 * It intentionally does not infer sells, external acquisition cost or tax basis.
 */
export function calculateReconciledStockPnl({
  walletAddress,
  localRecords = [],
  holdings = [],
  activityItems = [],
  activityComplete = false,
  portfolioComplete = false,
  prices = new Map()
} = {}) {
  const wallet = String(walletAddress || "").toLowerCase();
  if (!ADDRESS_RE.test(wallet)) return { status: "UNAVAILABLE", positions: [], reason: "A connected Base wallet is required." };

  const records = Array.isArray(localRecords) ? localRecords : [];
  const validBuy = record => record?.kind === "BUY" &&
    record.status === "CONFIRMED" &&
    String(record.walletAddress || "").toLowerCase() === wallet &&
    Number(record.chainId) === 8453 &&
    record.receiptVerified === true &&
    ADDRESS_RE.test(String(record.stockAddress || "")) &&
    HASH_RE.test(String(record.hash || "")) &&
    /^\d+$/.test(String(record.actualUsdcSpentAtomic || "")) &&
    /^\d+$/.test(String(record.actualStockReceivedAtomic || "")) &&
    Number.isInteger(Number(record.stockDecimals)) &&
    Number(record.stockDecimals) >= 0 && Number(record.stockDecimals) <= 36;
  const validSell = record => record?.kind === "SELL" &&
    record.status === "CONFIRMED" &&
    String(record.walletAddress || "").toLowerCase() === wallet &&
    Number(record.chainId) === 8453 &&
    record.receiptVerified === true &&
    ADDRESS_RE.test(String(record.stockAddress || "")) &&
    HASH_RE.test(String(record.hash || "")) &&
    /^\d+$/.test(String(record.actualStockSoldAtomic || "")) &&
    /^\d+$/.test(String(record.actualUsdcReceivedAtomic || "")) &&
    Number.isInteger(Number(record.stockDecimals)) &&
    Number(record.stockDecimals) >= 0 && Number(record.stockDecimals) <= 36;

  const buys = records.filter(validBuy);
  const sells = records.filter(validSell);
  const invalidBuyCount = records.filter(record =>
    record?.kind === "BUY" && String(record.walletAddress || "").toLowerCase() === wallet &&
    record.status === "CONFIRMED" && record.receiptVerified !== true
  ).length;
  const invalidSellRecords = records.filter(record =>
    record?.kind === "SELL" && String(record.walletAddress || "").toLowerCase() === wallet &&
    record.status === "CONFIRMED" && record.receiptVerified !== true
  );
  const invalidSellCount = invalidSellRecords.length;
  const pendingSellRecords = records.filter(record =>
    record?.kind === "SELL" && String(record.walletAddress || "").toLowerCase() === wallet &&
    record.status === "PENDING"
  );

  if (!buys.length) {
    return {
      status: sells.length || invalidSellCount ? "UNRECONCILED" : "EMPTY",
      positions: [],
      invalidBuyCount,
      invalidSellCount,
      realizedPnlStatus: "UNAVAILABLE",
      reason: sells.length || invalidSellCount
        ? "A verified buy cost basis is required before any sell can be used to calculate realized P&L."
        : "No verified PayGuard buy fills are saved in this browser for this wallet."
    };
  }

  const groups = new Map();
  const ensureGroup = record => {
    const address = String(record.stockAddress).toLowerCase();
    let group = groups.get(address);
    if (!group) {
      group = {
        address,
        symbol: typeof record.symbol === "string" ? record.symbol : "Stock",
        hashes: new Set(),
        events: [],
        decimals: Number(record.stockDecimals),
        precisionMismatch: false
      };
      groups.set(address, group);
    }
    if (group.decimals !== Number(record.stockDecimals)) group.precisionMismatch = true;
    group.hashes.add(String(record.hash || "").toLowerCase());
    return group;
  };

  for (const record of buys) {
    const group = ensureGroup(record);
    group.events.push({
      kind: "BUY",
      hash: String(record.hash).toLowerCase(),
      block: record.receiptBlockNumber,
      transactionIndex: record.receiptTransactionIndex,
      timestamp: record.timestamp,
      quantity: BigInt(record.actualStockReceivedAtomic),
      usdc: BigInt(record.actualUsdcSpentAtomic)
    });
  }
  for (const record of sells) {
    const group = ensureGroup(record);
    group.events.push({
      kind: "SELL",
      hash: String(record.hash).toLowerCase(),
      block: record.receiptBlockNumber,
      transactionIndex: record.receiptTransactionIndex,
      timestamp: record.timestamp,
      quantity: BigInt(record.actualStockSoldAtomic),
      usdc: BigInt(record.actualUsdcReceivedAtomic)
    });
  }
  for (const record of pendingSellRecords) {
    const stock = String(record.stockAddress || "").toLowerCase();
    const group = groups.get(stock);
    if (group) group.pendingSell = true;
  }
  for (const record of invalidSellRecords) {
    const stock = String(record.stockAddress || "").toLowerCase();
    const group = groups.get(stock);
    if (group) group.invalidSell = true;
    else for (const candidate of groups.values()) candidate.invalidSell = true;
  }

  const blockOrder = value => {
    try {
      if (typeof value === "string" && /^0x[0-9a-f]+$/i.test(value)) return BigInt(value);
      if (/^\d+$/.test(String(value ?? ""))) return BigInt(value);
    } catch { }
    return null;
  };
  const transactionOrder = value => {
    try {
      if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
      if (typeof value === "string" && /^0x[0-9a-f]+$/i.test(value)) return BigInt(value);
      if (typeof value === "string" && /^\\d+$/.test(value)) return BigInt(value);
    } catch { }
    return null;
  };
  const hasAmbiguousEventOrder = events => {
    const byBlock = new Map();
    for (const event of events) {
      const block = blockOrder(event.block);
      if (block === null) return true;
      const key = block.toString();
      const sameBlock = byBlock.get(key) || [];
      sameBlock.push(event);
      byBlock.set(key, sameBlock);
    }
    for (const sameBlock of byBlock.values()) {
      if (sameBlock.length < 2) continue;
      const indexes = sameBlock.map(event => transactionOrder(event.transactionIndex));
      if (indexes.some(index => index === null)) return true;
      if (new Set(indexes.map(index => index.toString())).size !== indexes.length) return true;
    }
    return false;
  };
  const compareEvents = (a, b) => {
    const ab = blockOrder(a.block), bb = blockOrder(b.block);
    if (ab !== null && bb !== null && ab !== bb) return ab < bb ? -1 : 1;
    const ai = transactionOrder(a.transactionIndex), bi = transactionOrder(b.transactionIndex);
    if (ai !== null && bi !== null && ai !== bi) return ai < bi ? -1 : 1;
    return a.hash.localeCompare(b.hash);
  };

  const balanceByAddress = new Map();
  for (const holding of Array.isArray(holdings) ? holdings : []) {
    const address = String(holding?.contractAddress || holding?.address || "").toLowerCase();
    if (!ADDRESS_RE.test(address)) continue;
    const amount = asNonNegativeBigInt(String(holding.balanceRaw ?? ""));
    if (amount === null) continue;
    const decimals = Number(holding.decimals ?? 18);
    if (!balanceByAddress.has(address)) balanceByAddress.set(address, { amount: 0n, decimals });
    const current = balanceByAddress.get(address);
    if (current.decimals !== decimals) current.precisionMismatch = true;
    current.amount += amount;
  }

  const positions = [];
  for (const group of groups.values()) {
    group.events.sort(compareEvents);
    const ambiguousEventOrder = hasAmbiguousEventOrder(group.events);
    const lots = [];
    let realizedProceeds = 0n;
    let realizedCost = 0n;
    let impossibleSell = false;
    for (const event of group.events) {
      if (event.quantity <= 0n) {
        impossibleSell = true;
        continue;
      }
      if (event.kind === "BUY") {
        lots.push({ quantity: event.quantity, cost: event.usdc });
        continue;
      }
      let remainingToSell = event.quantity;
      let disposedCost = 0n;
      while (remainingToSell > 0n && lots.length) {
        const lot = lots[0];
        const take = remainingToSell < lot.quantity ? remainingToSell : lot.quantity;
        const allocatedCost = take === lot.quantity
          ? lot.cost
          : (lot.cost * take) / lot.quantity;
        lot.quantity -= take;
        lot.cost -= allocatedCost;
        disposedCost += allocatedCost;
        remainingToSell -= take;
        if (lot.quantity === 0n) lots.shift();
      }
      if (remainingToSell > 0n) {
        impossibleSell = true;
        break;
      }
      realizedProceeds += event.usdc;
      realizedCost += disposedCost;
    }

    const remainingQuantity = lots.reduce((sum, lot) => sum + lot.quantity, 0n);
    const remainingCost = lots.reduce((sum, lot) => sum + lot.cost, 0n);
    const balance = balanceByAddress.get(group.address);
    const unmatchedTransfers = (Array.isArray(activityItems) ? activityItems : []).reduce((count, item) => {
      const hash = String(item?.hash || "").toLowerCase();
      if (group.hashes.has(hash)) return count;
      return count + (Array.isArray(item?.transfers) ? item.transfers.filter(transfer =>
        String(transfer?.tokenAddress || "").toLowerCase() === group.address &&
        (String(transfer?.from || "").toLowerCase() === wallet ||
         String(transfer?.to || "").toLowerCase() === wallet)
      ).length : 0);
    }, 0);

    let status = "COMPLETE";
    let reason = null;
    const currentBalance = balance?.amount ?? (portfolioComplete ? 0n : null);
    if (!activityComplete || !portfolioComplete) {
      status = "PARTIAL";
      reason = "Load all available Base activity and portfolio pages before cost basis can be reconciled.";
    } else if (ambiguousEventOrder || group.precisionMismatch || balance?.precisionMismatch ||
        (balance && balance.decimals !== group.decimals) ||
        currentBalance === null || currentBalance !== remainingQuantity ||
        unmatchedTransfers > 0 || impossibleSell || group.invalidSell || group.pendingSell) {
      status = "UNRECONCILED";
      reason = ambiguousEventOrder
        ? "Verified Base receipts do not provide enough block and transactionIndex data to prove FIFO order; P&L is withheld."
        : "A sale, wallet transfer, token balance or receipt does not reconcile to the verified FIFO lot ledger; P&L is withheld.";
    }

    const price = prices instanceof Map ? prices.get(group.address) : prices?.[group.address];
    const currentPrice = Number(price);
    let costBasisUsd = null;
    let currentValueUsd = null;
    let unrealizedPnlUsd = null;
    let unrealizedPnlPercent = null;
    let realizedPnlUsd = null;
    let realizedCostBasisUsd = null;
    let realizedProceedsUsd = null;
    if (status === "COMPLETE") {
      realizedCostBasisUsd = Number(realizedCost) / 1_000_000;
      realizedProceedsUsd = Number(realizedProceeds) / 1_000_000;
      realizedPnlUsd = (Number(realizedProceeds) - Number(realizedCost)) / 1_000_000;
      if (remainingQuantity === 0n) {
        costBasisUsd = 0;
        currentValueUsd = 0;
        unrealizedPnlUsd = 0;
        unrealizedPnlPercent = null;
      } else if (!Number.isFinite(currentPrice) || currentPrice <= 0) {
        status = "PRICE_UNAVAILABLE";
        reason = "A live StockShield market price is not available; realized P&L is still receipt-derived.";
      } else {
        costBasisUsd = Number(remainingCost) / 1_000_000;
        currentValueUsd = Number(remainingQuantity) / (10 ** group.decimals) * currentPrice;
        unrealizedPnlUsd = currentValueUsd - costBasisUsd;
        unrealizedPnlPercent = costBasisUsd > 0 ? unrealizedPnlUsd / costBasisUsd * 100 : null;
        if (![costBasisUsd, currentValueUsd, unrealizedPnlUsd, realizedPnlUsd].every(Number.isFinite)) {
          status = "UNAVAILABLE";
          reason = "Ledger amounts exceed the safe numeric range for display.";
          costBasisUsd = currentValueUsd = unrealizedPnlUsd = realizedPnlUsd = null;
        }
      }
    }

    positions.push({
      address: group.address,
      symbol: group.symbol,
      status,
      reason,
      buyCount: group.events.filter(event => event.kind === "BUY").length,
      sellCount: group.events.filter(event => event.kind === "SELL").length,
      stockDecimals: group.decimals,
      quantityAtomic: remainingQuantity.toString(),
      usdcCostAtomic: remainingCost.toString(),
      unmatchedTransfers,
      currentPrice: Number.isFinite(currentPrice) && currentPrice > 0 ? currentPrice : null,
      costBasisUsd,
      currentValueUsd,
      unrealizedPnlUsd,
      unrealizedPnlPercent,
      realizedProceedsUsd,
      realizedCostBasisUsd,
      realizedPnlUsd
    });
  }

  const reconciled = positions.filter(position => ["COMPLETE", "PRICE_UNAVAILABLE"].includes(position.status));
  const incompleteCount = positions.length - reconciled.length;
  const completeUnrealized = positions.filter(position => position.status === "COMPLETE");
  const totalCost = completeUnrealized.reduce((sum, position) => sum + position.costBasisUsd, 0);
  const totalValue = completeUnrealized.reduce((sum, position) => sum + position.currentValueUsd, 0);
  const allLedgerComplete = positions.length > 0 && positions.every(position =>
    ["COMPLETE", "PRICE_UNAVAILABLE"].includes(position.status));
  const realizedTotal = allLedgerComplete
    ? positions.reduce((sum, position) => sum + (position.realizedPnlUsd || 0), 0)
    : null;
  const hasSells = sells.length > 0;
  return {
    status: incompleteCount ? "PARTIAL" : (positions.some(position => position.status === "PRICE_UNAVAILABLE") ? "PRICE_UNAVAILABLE" : "COMPLETE"),
    positions,
    verifiedBuyCount: buys.length,
    verifiedSellCount: sells.length,
    invalidBuyCount,
    invalidSellCount,
    completePositionCount: completeUnrealized.length,
    incompletePositionCount: incompleteCount,
    reconciledCostBasisUsd: completeUnrealized.length ? totalCost : null,
    reconciledCurrentValueUsd: completeUnrealized.length ? totalValue : null,
    reconciledUnrealizedPnlUsd: completeUnrealized.length ? totalValue - totalCost : null,
    realizedPnlStatus: allLedgerComplete ? (hasSells ? "COMPLETE" : "NO_CONFIRMED_SELLS") : "PARTIAL",
    reconciledRealizedPnlUsd: allLedgerComplete ? realizedTotal : null,
    gasExcluded: true
  };
}
