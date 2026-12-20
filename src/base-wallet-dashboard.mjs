const ADDRESS_RE = /^0x[0-9a-f]{40}$/i;
const HASH_RE = /^0x[0-9a-f]{64}$/i;
const DEFAULT_PUBLIC_API = "https://base.blockscout.com/api/v2";
const DEFAULT_PRO_API = "https://api.blockscout.com/8453/api/v2";
const ALCHEMY_BASE_RPC = "https://base-mainnet.g.alchemy.com/v2";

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
function formatAtomicUnits(raw, decimals) {
  if (typeof raw !== "string" || !/^\\d+$/.test(raw)) return null;
  const precision = Number.isInteger(decimals) && decimals >= 0 && decimals <= 36 ? decimals : 0;
  if (precision === 0) return raw;
  const padded = raw.padStart(precision + 1, "0");
  return (padded.slice(0, -precision) + "." + padded.slice(-precision)).replace(/\\.?0+$/, "");
}

async function fetchAlchemyDirection(wallet, direction, {
  fetchImpl, apiKey, maxPages, timeoutMs, pageKey = null, skip = false
}) {
  if (skip) return { items: [], pages: 0, hasMore: false, nextPageKey: null, error: null };
  const endpoint = ALCHEMY_BASE_RPC + "/" + apiKey;
  const items = [];
  let pages = 0;
  let nextPageKey = typeof pageKey === "string" ? pageKey : null;
  let error = null;
  while (pages < maxPages) {
    const query = {
      fromBlock: "0x0",
      toBlock: "latest",
      [direction === "from" ? "fromAddress" : "toAddress"]: wallet,
      category: ["external", "internal", "erc20"],
      withMetadata: true,
      excludeZeroValue: true,
      maxCount: "0x64",
      order: "desc"
    };
    if (nextPageKey) query.pageKey = nextPageKey;
    const params = [query];
    try {
      let response;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: pages + 1, method: "alchemy_getAssetTransfers", params }),
          signal: AbortSignal.timeout(timeoutMs)
        });
        if (response?.status !== 429 || attempt === 2) break;
        const retryAfterSeconds = Number(response.headers?.get?.("retry-after"));
        const delayMs = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
          ? Math.min(2000, retryAfterSeconds * 1000)
          : 500 * (attempt + 1);
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
      if (!response?.ok) throw new Error("Alchemy returned HTTP " + (response?.status ?? "unknown") + ".");
      const payload = await response.json();
      if (payload?.error || !Array.isArray(payload?.result?.transfers)) {
        throw new Error(payload?.error?.message || "Alchemy response omitted the asset-transfers array.");
      }
      items.push(...payload.result.transfers);
      nextPageKey = typeof payload.result.pageKey === "string" && payload.result.pageKey.length <= 1024
        ? payload.result.pageKey : null;
      pages += 1;
      if (!nextPageKey || payload.result.transfers.length === 0) break;
    } catch (err) {
      error = err?.message || "Alchemy Base asset-transfer request failed.";
      break;
    }
  }
  return { items, pages, hasMore: Boolean(nextPageKey), nextPageKey, error };
}

async function fetchAlchemyWalletActivity(wallet, {
  fetchImpl, apiKey, maxPages, timeoutMs,
  fromCursor = null, toCursor = null,
  skipTransactions = false, skipTransfers = false,
  fallbackWarning = null
}) {
  if (!apiKey) {
    return {
      status: "UNAVAILABLE", scanCompletionStatus: "FAILED",
      provider: "Alchemy Base Mainnet", walletAddress: wallet, chainId: 8453, network: "Base Mainnet",
      items: [], transactionCount: 0, transactionPagesFetched: 0, transferPagesFetched: 0,
      hasMoreTransactions: false, hasMoreTokenTransfers: false,
      nextCursors: { transactions: null, transfers: null },
      warnings: [fallbackWarning, "ALCHEMY_API_KEY is not configured; no transaction-history fallback is available."].filter(Boolean)
    };
  }

  const fromResult = await fetchAlchemyDirection(wallet, "from", {
    fetchImpl, apiKey, maxPages, timeoutMs, pageKey: fromCursor, skip: skipTransactions
  });
  const toResult = await fetchAlchemyDirection(wallet, "to", {
    fetchImpl, apiKey, maxPages, timeoutMs, pageKey: toCursor, skip: skipTransfers
  });
  const byHash = new Map();
  const seenTransfers = new Set();
  const append = transfer => {
    const hash = txHashOf(transfer);
    if (!hash) return;
    let row = byHash.get(hash);
    if (!row) {
      row = {
        hash,
        timestamp: safeText(transfer.metadata?.blockTimestamp || transfer.blockTimestamp, 40),
        from: addressOf(transfer.from),
        to: addressOf(transfer.to),
        method: safeText(transfer.category ? "Base " + transfer.category + " transfer" : "Base asset transfer", 80),
        status: "UNKNOWN",
        valueWei: null,
        feeWei: null,
        transfers: []
      };
      byHash.set(hash, row);
    }
    const tokenAddress = addressOf(transfer.rawContract?.address || transfer.token?.address);
    const decimals = Number(transfer.rawContract?.decimal ?? transfer.rawContract?.decimals ?? 18);
    const rawValue = transfer.rawContract?.value;
    let amountRaw = null;
    try {
      if (typeof rawValue === "string" && /^0x[0-9a-f]+$/i.test(rawValue)) amountRaw = BigInt(rawValue).toString();
      else if (typeof rawValue === "string" && /^\\d+$/.test(rawValue)) amountRaw = rawValue;
    } catch { }
    const amount = typeof transfer.value === "number" || typeof transfer.value === "string"
      ? String(transfer.value)
      : formatAtomicUnits(amountRaw, decimals);
    const from = addressOf(transfer.from);
    const to = addressOf(transfer.to);
    const symbol = safeText(transfer.asset || (tokenAddress ? "Token" : "ETH"), 24);
    const key = [hash, tokenAddress || "native", from || "", to || "", amountRaw || amount || ""].join(":");
    if (seenTransfers.has(key)) return;
    seenTransfers.add(key);
    row.transfers.push({
      symbol,
      tokenAddress,
      from,
      to,
      amount,
      amountRaw,
      decimals: Number.isInteger(decimals) && decimals >= 0 && decimals <= 36 ? decimals : 18,
      tokenType: safeText(transfer.category || "asset", 16)
    });
  };
  for (const transfer of fromResult.items) append(transfer);
  for (const transfer of toResult.items) append(transfer);
  const items = [...byHash.values()].sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")));
  const transferErrors = [
    fromResult.error && "Outgoing transfers: " + fromResult.error,
    toResult.error && "Incoming transfers: " + toResult.error
  ].filter(Boolean);
  const warnings = [fallbackWarning, ...transferErrors].filter(Boolean);
  const hasAny = fromResult.items.length > 0 || toResult.items.length > 0;
  const partial = transferErrors.length > 0 || fromResult.hasMore || toResult.hasMore;
  return {
    status: transferErrors.length && !hasAny ? "UNAVAILABLE" : (partial ? "PARTIAL" : "SUCCESS"),
    scanCompletionStatus: partial ? "PARTIAL" : "COMPLETE",
    provider: "Alchemy Base Mainnet",
    walletAddress: wallet,
    chainId: 8453,
    network: "Base Mainnet",
    items,
    transactionCount: items.length,
    transactionPagesFetched: fromResult.pages,
    transferPagesFetched: toResult.pages,
    hasMoreTransactions: fromResult.hasMore,
    hasMoreTokenTransfers: toResult.hasMore,
    nextCursors: { transactions: fromResult.nextPageKey, transfers: toResult.nextPageKey },
    warnings
  };
}

export async function fetchBaseWalletActivity(walletAddress, {
  fetchImpl = globalThis.fetch,
  apiKey = process.env.BLOCKSCOUT_PRO_API_KEY || process.env.BLOCKSCOUT_API_KEY || "",
  apiBase = apiKey ? DEFAULT_PRO_API : DEFAULT_PUBLIC_API,
  maxPages = 2,
  timeoutMs = 8000,
  transactionCursor = null,
  transferCursor = null,
  skipTransactions = false,
  skipTransfers = false,
  alchemyApiKey = process.env.ALCHEMY_API_KEY || ""
} = {}) {
  const wallet = typeof walletAddress === "string" && ADDRESS_RE.test(walletAddress) ? walletAddress.toLowerCase() : null;
  if (!wallet) return { status: "ERROR", scanCompletionStatus: "FAILED", error: "Invalid wallet address.", walletAddress: walletAddress || null };
  if (typeof fetchImpl !== "function") return { status: "ERROR", scanCompletionStatus: "FAILED", error: "No HTTP fetch implementation is available.", walletAddress: wallet };

  const hasAlchemyCursor = typeof transactionCursor === "string" || typeof transferCursor === "string";
  if (hasAlchemyCursor) {
    return fetchAlchemyWalletActivity(wallet, {
      fetchImpl, apiKey: alchemyApiKey, maxPages, timeoutMs,
      fromCursor: typeof transactionCursor === "string" ? transactionCursor : null,
      toCursor: typeof transferCursor === "string" ? transferCursor : null,
      skipTransactions, skipTransfers
    });
  }

  const emptyPage = { items: [], pages: 0, hasMore: false, nextPageParams: null, error: null };
  const [txResult, transferResult] = await Promise.all([
    skipTransactions ? Promise.resolve(emptyPage) :
      fetchPages("/addresses/" + wallet + "/transactions", { fetchImpl, apiBase, apiKey, maxPages, timeoutMs, initialCursor: transactionCursor }),
    skipTransfers ? Promise.resolve(emptyPage) :
      fetchPages("/addresses/" + wallet + "/token-transfers?type=ERC-20", { fetchImpl, apiBase, apiKey, maxPages, timeoutMs, initialCursor: transferCursor })
  ]);
  if ((txResult.error || transferResult.error) && alchemyApiKey) {
    return fetchAlchemyWalletActivity(wallet, {
      fetchImpl, apiKey: alchemyApiKey, maxPages, timeoutMs,
      skipTransactions, skipTransfers,
      fallbackWarning: "Blockscout was unavailable; activity was retried through Alchemy Base."
    });
  }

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
