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

export function createWalletTransactionRecord({ hash, walletAddress, kind, stockAddress, symbol, usdcAmount, outputAmount, minOutputAmount, status = "PENDING", timestamp = new Date().toISOString() }) {
  if (!HASH_RE.test(String(hash || ""))) throw new Error("Wallet returned an invalid transaction hash.");
  if (!ADDRESS_RE.test(String(walletAddress || ""))) throw new Error("Transaction history requires the signing wallet address.");
  if (!["APPROVAL", "BUY"].includes(kind)) throw new Error("Unsupported wallet transaction kind.");
  return {
    hash: hash.toLowerCase(),
    walletAddress: walletAddress.toLowerCase(),
    chainId: 8453,
    kind,
    stockAddress: ADDRESS_RE.test(String(stockAddress || "")) ? stockAddress.toLowerCase() : null,
    symbol: typeof symbol === "string" ? symbol.slice(0, 24) : null,
    usdcAmount: typeof usdcAmount === "string" ? usdcAmount.slice(0, 40) : null,
    outputAmount: typeof outputAmount === "string" ? outputAmount.slice(0, 60) : null,
    minOutputAmount: typeof minOutputAmount === "string" ? minOutputAmount.slice(0, 60) : null,
    status: ["PENDING", "CONFIRMED", "FAILED"].includes(status) ? status : "PENDING",
    timestamp
  };
}
