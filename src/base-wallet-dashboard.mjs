const ADDRESS_RE = /^0x[0-9a-f]{40}$/i;
const HASH_RE = /^0x[0-9a-f]{64}$/i;
const DEFAULT_PUBLIC_API = "https://base.blockscout.com/api/v2";
const DEFAULT_PRO_API = "https://api.blockscout.com/8453/api/v2";

function addressOf(value) {
  const candidate = typeof value === "string" ? value : value?.hash;
  return typeof candidate === "string" && ADDRESS_RE.test(candidate) ? candidate.toLowerCase() : null;
}
function txHashOf(value) {
  const candidate = value?.hash || value?.transaction_hash || value?.tx_hash || value?.transaction?.hash;
  return typeof candidate === "string" && HASH_RE.test(candidate) ? candidate.toLowerCase() : null;
}
function safeText(value, max = 80) {
  return typeof value === "string" ? value.slice(0, max) : null;
}
function transferAmount(item) {
  const raw = item?.total?.value ?? item?.value ?? item?.amount ?? null;
  const decimalsRaw = item?.total?.decimals ?? item?.token?.decimals ?? item?.decimals ?? 0;
  const decimals = Number.isInteger(Number(decimalsRaw)) && Number(decimalsRaw) >= 0 && Number(decimalsRaw) <= 36 ? Number(decimalsRaw) : 0;
  if (raw === null || !/^\d+$/.test(String(raw))) return { raw: null, decimals, formatted: null };
  const digits = String(raw);
  if (decimals === 0) return { raw: digits, decimals, formatted: digits };
  const padded = digits.padStart(decimals + 1, "0");
  const formatted = (padded.slice(0, -decimals) + "." + padded.slice(-decimals)).replace(/\.?(0+)$/, "");
  return { raw: digits, decimals, formatted };
}

async function fetchPages(path, { fetchImpl, apiBase, apiKey, maxPages, timeoutMs, initialCursor = null }) {
  const items = [];
  let cursor = initialCursor;
  let nextPageParams = null;
  let pages = 0;
  let error = null;
  while (pages < maxPages) {
    const url = new URL(apiBase + path);
    if (apiKey) url.searchParams.set("apikey", apiKey);
    if (cursor && typeof cursor === "object") {
      for (const [key, value] of Object.entries(cursor)) {
        if (["block_number", "index", "items_count", "transaction_index"].includes(key) &&
            (typeof value === "string" || typeof value === "number")) {
          url.searchParams.set(key, String(value));
        }
      }
    }
    try {
      const response = await fetchImpl(url.toString(), { headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
      if (!response?.ok) throw new Error("Blockscout returned HTTP " + (response?.status ?? "unknown") + ".");
      const payload = await response.json();
      if (!Array.isArray(payload?.items)) throw new Error("Blockscout response omitted the items array.");
      items.push(...payload.items);
      nextPageParams = payload.next_page_params || null;
      pages += 1;
      if (!nextPageParams || payload.items.length === 0) break;
      cursor = nextPageParams;
    } catch (err) {
      error = err?.message || "Blockscout request failed.";
      break;
    }
  }
  return { items, pages, hasMore: Boolean(nextPageParams), nextPageParams, error };
}

/**
 * Read-only Base wallet activity from Blockscout. Transaction calls and ERC-20
 * movements are fetched independently and merged by transaction hash.
 */
export async function fetchBaseWalletActivity(walletAddress, {
  fetchImpl = globalThis.fetch,
  apiKey = process.env.BLOCKSCOUT_PRO_API_KEY || process.env.BLOCKSCOUT_API_KEY || "",
  apiBase = apiKey ? DEFAULT_PRO_API : DEFAULT_PUBLIC_API,
  maxPages = 2,
  timeoutMs = 8000,
  transactionCursor = null,
  transferCursor = null,
  skipTransactions = false,
  skipTransfers = false
} = {}) {
  const wallet = typeof walletAddress === "string" && ADDRESS_RE.test(walletAddress) ? walletAddress.toLowerCase() : null;
  if (!wallet) return { status: "ERROR", scanCompletionStatus: "FAILED", error: "Invalid wallet address.", walletAddress: walletAddress || null };
  if (typeof fetchImpl !== "function") return { status: "ERROR", scanCompletionStatus: "FAILED", error: "No HTTP fetch implementation is available.", walletAddress: wallet };

  const emptyPage = { items: [], pages: 0, hasMore: false, nextPageParams: null, error: null };
  const [txResult, transferResult] = await Promise.all([
    skipTransactions ? Promise.resolve(emptyPage) :
      fetchPages("/addresses/" + wallet + "/transactions", { fetchImpl, apiBase, apiKey, maxPages, timeoutMs, initialCursor: transactionCursor }),
    skipTransfers ? Promise.resolve(emptyPage) :
      fetchPages("/addresses/" + wallet + "/token-transfers?type=ERC-20", { fetchImpl, apiBase, apiKey, maxPages, timeoutMs, initialCursor: transferCursor })
  ]);

  const byHash = new Map();
  for (const tx of txResult.items) {
    const hash = txHashOf(tx);
    if (!hash) continue;
    byHash.set(hash, {
      hash,
      timestamp: safeText(tx.timestamp, 40),
      from: addressOf(tx.from),
      to: addressOf(tx.to),
      method: safeText(tx.method || tx.decoded_input?.method_call || "Contract call", 80),
      status: ["ok", "success"].includes(String(tx.status || tx.result || "").toLowerCase()) ? "CONFIRMED" :
        ["error", "failed", "reverted"].includes(String(tx.status || tx.result || "").toLowerCase()) ? "FAILED" : "UNKNOWN",
      valueWei: /^\d+$/.test(String(tx.value ?? "")) ? String(tx.value) : null,
      feeWei: /^\d+$/.test(String(tx.fee?.value ?? "")) ? String(tx.fee.value) : null,
      transfers: []
    });
  }

  for (const transfer of transferResult.items) {
    const hash = txHashOf(transfer);
    if (!hash) continue;
    let row = byHash.get(hash);
    if (!row) {
      row = {
        hash,
        timestamp: safeText(transfer.timestamp, 40),
        from: addressOf(transfer.from),
        to: addressOf(transfer.to),
        method: "ERC-20 transfer",
        status: "CONFIRMED",
        valueWei: null,
        feeWei: null,
        transfers: []
      };
      byHash.set(hash, row);
    }
    const amount = transferAmount(transfer);
    row.transfers.push({
      symbol: safeText(transfer.token?.symbol || transfer.token?.name || "Token", 24),
      tokenAddress: addressOf(transfer.token?.address_hash || transfer.token?.address),
      from: addressOf(transfer.from),
      to: addressOf(transfer.to),
      amount: amount.formatted,
      amountRaw: amount.raw,
      decimals: amount.decimals,
      tokenType: safeText(transfer.token?.type || transfer.type || "ERC-20", 16)
    });
  }

  const items = [...byHash.values()].sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")));
  const txOk = txResult.items.length > 0 || !txResult.error;
  const transfersOk = transferResult.items.length > 0 || !transferResult.error;
  const errors = [txResult.error && "Transactions: " + txResult.error, transferResult.error && "Token transfers: " + transferResult.error].filter(Boolean);
  const partial = errors.length > 0 || txResult.hasMore || transferResult.hasMore;
  return {
    status: txOk || transfersOk ? (partial ? "PARTIAL" : "SUCCESS") : "UNAVAILABLE",
    scanCompletionStatus: partial ? "PARTIAL" : (txOk || transfersOk ? "COMPLETE" : "FAILED"),
    provider: "Blockscout Base",
    walletAddress: wallet,
    chainId: 8453,
    network: "Base Mainnet",
    items,
    transactionCount: items.length,
    transactionPagesFetched: txResult.pages,
    transferPagesFetched: transferResult.pages,
    hasMoreTransactions: txResult.hasMore,
    hasMoreTokenTransfers: transferResult.hasMore,
    nextCursors: { transactions: txResult.nextPageParams, transfers: transferResult.nextPageParams },
    warnings: errors
  };
}
