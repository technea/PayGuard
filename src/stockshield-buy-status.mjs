/** Read-only: did the approved batch actually deliver the stock? Judged from token transfers. */
import { fetchBaseTransactionReceipt } from "./zeroex-settler-registry.mjs";
import { BASE_USDC_ADDRESS } from "./zeroex-swap.mjs";

const ADDRESS_RE = /^0x[0-9a-f]{40}$/i;

function netTo(logs, token, wallet) {
  const topic = "0x" + wallet.slice(2).padStart(64, "0");
  return logs.filter(log => log.address === token).reduce((sum, log) =>
    sum + (log.topics[2] === topic ? BigInt(log.data) : 0n) - (log.topics[1] === topic ? BigInt(log.data) : 0n), 0n);
}

export async function getBuyStatus({ transactionHash, stockAddress, taker } = {}, { receiptReader = fetchBaseTransactionReceipt } = {}) {
  if (!ADDRESS_RE.test(String(stockAddress)) || !ADDRESS_RE.test(String(taker))) {
    return { status: "INVALID_INPUT", transactionHash: null };
  }
  const receipt = await receiptReader(transactionHash);
  const base = { transactionHash: receipt.transactionHash || null, reason: receipt.reason || null };
  if (receipt.status !== "CONFIRMED") {
    const status = ["PENDING", "FAILED"].includes(receipt.status) ? receipt.status : "UNKNOWN";
    return { ...base, status };
  }
  if (receipt.transferLogsComplete !== true) return { ...base, status: "UNKNOWN", reason: "Transfer logs were incomplete." };
  const wallet = taker.toLowerCase();
  const received = netTo(receipt.transferLogs, stockAddress.toLowerCase(), wallet);
  const spent = -netTo(receipt.transferLogs, BASE_USDC_ADDRESS, wallet);
  // A smart wallet bundle can succeed while the wallet's own batch reverted.
  if (received <= 0n || spent <= 0n) {
    return { ...base, status: "NOT_FILLED", reason: "No USDC-for-stock exchange by this wallet in this transaction." };
  }
  return { ...base, status: "CONFIRMED", receivedAtomic: received.toString(), spentUsdcAtomic: spent.toString() };
}
