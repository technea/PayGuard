/**
 * Validate a 0x taker-submitted Settler target against 0x's on-chain registry.
 * Fail closed on RPC, chain, registry, pause or decoding errors.
 */
export const ZEROEX_SETTLER_REGISTRY_BASE = "0x00000000000004533fe15556b1e086bb1a72ceae";
export const ZEROEX_SETTLER_OWNER_OF_SELECTOR = "0x6352211e";
export const ZEROEX_SETTLER_PREV_SELECTOR = "0xe2603dc2";
const BASE_CHAIN_ID_HEX = "0x2105";
const ADDRESS_RE = /^0x[0-9a-f]{40}$/i;

const word = value => BigInt(value).toString(16).padStart(64, "0");
function decodeRegistryAddress(result) {
  if (typeof result !== "string" || !/^0x[0-9a-f]{64}$/i.test(result)) return null;
  if (!/^0{24}$/i.test(result.slice(2, 26))) return null;
  const address = "0x" + result.slice(-40);
  if (!ADDRESS_RE.test(address) || /^0x0{40}$/i.test(address)) return null;
  return address.toLowerCase();
}

async function rpc(fetchImpl, rpcUrl, method, params, timeoutMs) {
  const response = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response?.ok) throw new Error("Base RPC HTTP request failed.");
  const payload = await response.json();
  if (payload?.error || payload?.result === undefined) throw new Error("Base RPC returned an error or omitted the result.");
  return payload.result;
}

export async function verifyZeroExSettlerTarget(target, {
  rpcUrl = process.env.BASE_RPC_URL || process.env.STOCKSHIELD_BASE_RPC_URL || "https://mainnet.base.org",
  fetchImpl = globalThis.fetch,
  timeoutMs = 5000
} = {}) {
  const normalizedTarget = typeof target === "string" && ADDRESS_RE.test(target) ? target.toLowerCase() : null;
  const evidence = {
    registryAddress: ZEROEX_SETTLER_REGISTRY_BASE,
    featureId: 2,
    target: normalizedTarget,
    registryChecks: {
      ownerOf: {
        selector: ZEROEX_SETTLER_OWNER_OF_SELECTOR,
        signature: "ownerOf(uint256)",
        queried: false,
        result: null,
        matchesTarget: false
      },
      prev: {
        selector: ZEROEX_SETTLER_PREV_SELECTOR,
        signature: "prev(uint128)",
        queried: false,
        result: null,
        matchesTarget: false
      }
    }
  };
  if (!normalizedTarget || typeof fetchImpl !== "function") {
    return {
      ...evidence,
      status: "UNKNOWN",
      verified: false,
      reason: "Settler target or RPC fetch implementation is unavailable."
    };
  }
  try {
    const chainId = await rpc(fetchImpl, rpcUrl, "eth_chainId", [], timeoutMs);
    evidence.chainId = String(chainId);
    if (String(chainId).toLowerCase() !== BASE_CHAIN_ID_HEX) {
      throw new Error("Configured Base RPC returned chain ID " + String(chainId) + ", expected 0x2105.");
    }
    const blockNumber = await rpc(fetchImpl, rpcUrl, "eth_blockNumber", [], timeoutMs);
    evidence.blockNumber = blockNumber;
    if (typeof blockNumber !== "string" || !/^0x[0-9a-f]+$/i.test(blockNumber)) {
      throw new Error("Base RPC returned an invalid block number.");
    }
    const blockTag = blockNumber;
    const ownerData = ZEROEX_SETTLER_OWNER_OF_SELECTOR + word(2);
    const latestResult = await rpc(fetchImpl, rpcUrl, "eth_call", [{ to: ZEROEX_SETTLER_REGISTRY_BASE, data: ownerData }, blockTag], timeoutMs);
    const latest = decodeRegistryAddress(latestResult);
    evidence.registryChecks.ownerOf.queried = true;
    evidence.registryChecks.ownerOf.result = latest;
    evidence.registryChecks.ownerOf.matchesTarget = latest === normalizedTarget;
    evidence.currentSettlerAddress = latest;
    if (!latest) {
      throw new Error("Settler registry ownerOf(2) returned malformed data or the feature is paused.");
    }
    if (latest === normalizedTarget) {
      return {
        ...evidence,
        status: "VERIFIED",
        verified: true,
        registeredSettlerAddress: latest,
        matchedBy: "ownerOf",
        deployment: "CURRENT"
      };
    }

    // 0x documents prev(2) as a dwell-time fallback only after a valid ownerOf(2) mismatch.
    const previousData = ZEROEX_SETTLER_PREV_SELECTOR + word(2);
    const previousResult = await rpc(fetchImpl, rpcUrl, "eth_call", [{ to: ZEROEX_SETTLER_REGISTRY_BASE, data: previousData }, blockTag], timeoutMs);
    const previous = decodeRegistryAddress(previousResult);
    evidence.registryChecks.prev.queried = true;
    evidence.registryChecks.prev.result = previous;
    evidence.registryChecks.prev.matchesTarget = previous === normalizedTarget;
    evidence.previousSettlerAddress = previous;
    if (previous === normalizedTarget) {
      return {
        ...evidence,
        status: "VERIFIED",
        verified: true,
        registeredSettlerAddress: previous,
        matchedBy: "prev",
        deployment: "PREVIOUS_DWELL_TIME"
      };
    }
    return {
      ...evidence,
      status: "BLOCKED",
      verified: false,
      registeredSettlerAddress: null,
      matchedBy: null,
      reason: "Quoted Settler is neither the current nor previous registered taker-submitted deployment."
    };
  } catch (error) {
    return {
      ...evidence,
      status: "UNKNOWN",
      verified: false,
      reason: error?.message || "Unable to verify 0x Settler registry."
    };
  }
}

/**
 * Independently read a Base transaction and receipt. This is read-only and
 * never submits or signs anything. Optional sender/target constraints bind
 * the receipt to the expected wallet and USDC/AllowanceHolder transaction.
 */
export async function fetchBaseTransactionReceipt(hash, {
  rpcUrl = process.env.BASE_RPC_URL || process.env.STOCKSHIELD_BASE_RPC_URL || "https://mainnet.base.org",
  fetchImpl = globalThis.fetch,
  timeoutMs = 5000,
  expectedFrom,
  expectedTo
} = {}) {
  const txHash = typeof hash === "string" && /^0x[0-9a-f]{64}$/i.test(hash) ? hash.toLowerCase() : null;
  const from = typeof expectedFrom === "string" && ADDRESS_RE.test(expectedFrom) ? expectedFrom.toLowerCase() : null;
  const to = typeof expectedTo === "string" && ADDRESS_RE.test(expectedTo) ? expectedTo.toLowerCase() : null;
  if (!txHash || (expectedFrom && !from) || (expectedTo && !to) || typeof fetchImpl !== "function") {
    return { status: "ERROR", verified: false, transactionHash: txHash, reason: "Invalid transaction hash, expected address or RPC client." };
  }
  try {
    const chainId = await rpc(fetchImpl, rpcUrl, "eth_chainId", [], timeoutMs);
    if (String(chainId).toLowerCase() !== BASE_CHAIN_ID_HEX) {
      throw new Error("Configured RPC is not Base Mainnet (chain ID 8453).");
    }
    const [transaction, receipt] = await Promise.all([
      rpc(fetchImpl, rpcUrl, "eth_getTransactionByHash", [txHash], timeoutMs),
      rpc(fetchImpl, rpcUrl, "eth_getTransactionReceipt", [txHash], timeoutMs)
    ]);
    if (!transaction || !receipt) {
      return { status: "PENDING", verified: false, transactionHash: txHash, chainId: 8453, reason: "Base RPC has not returned a mined receipt yet." };
    }
    const actualFrom = typeof transaction.from === "string" ? transaction.from.toLowerCase() : null;
    const actualTo = typeof transaction.to === "string" ? transaction.to.toLowerCase() : null;
    if ((from && actualFrom !== from) || (to && actualTo !== to) ||
        (receipt.transactionHash && String(receipt.transactionHash).toLowerCase() !== txHash)) {
      return { status: "MISMATCH", verified: false, transactionHash: txHash, chainId: 8453, actualFrom, actualTo, reason: "Mined Base transaction does not match the expected sender, destination or hash." };
    }
    const receiptStatus = String(receipt.status || "").toLowerCase();
    const status = receiptStatus === "0x1" ? "CONFIRMED" : receiptStatus === "0x0" ? "FAILED" : "UNKNOWN";
    const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
    const authorizationTopic = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
    const authorizationLogs = (Array.isArray(receipt.logs) ? receipt.logs : [])
      .filter(log => Array.isArray(log?.topics) && log.topics.length === 3 && String(log.topics[0]).toLowerCase() === authorizationTopic)
      .slice(0, 32)
      .map(log => ({ address: String(log.address || "").toLowerCase(), topics: log.topics.map(topic => String(topic).toLowerCase()) }));
    const transferLogs = [];
    let transferLogsComplete = Array.isArray(receipt.logs);
    for (const log of Array.isArray(receipt.logs) ? receipt.logs : []) {
      const topics = Array.isArray(log?.topics) ? log.topics : [];
      if (String(topics[0] || "").toLowerCase() !== transferTopic) continue;
      const address = typeof log.address === "string" ? log.address.toLowerCase() : "";
      const data = typeof log.data === "string" ? log.data.toLowerCase() : "";
      if (!ADDRESS_RE.test(address) || topics.length !== 3 ||
          !/^0x[0-9a-f]{64}$/i.test(String(topics[1] || "")) ||
          !/^0x[0-9a-f]{64}$/i.test(String(topics[2] || "")) ||
          String(topics[1]).slice(2, 26) !== "0".repeat(24) ||
          String(topics[2]).slice(2, 26) !== "0".repeat(24) ||
          !/^0x[0-9a-f]{64}$/i.test(data)) {
        transferLogsComplete = false;
        continue;
      }
      transferLogs.push({
        address,
        topics: topics.slice(0, 3).map(topic => String(topic).toLowerCase()),
        data
      });
    }
    if (transferLogs.length > 256) {
      transferLogsComplete = false;
      transferLogs.length = 256;
    }
    return {
      status,
      verified: status === "CONFIRMED" || status === "FAILED",
      transactionHash: txHash,
      chainId: 8453,
      from: actualFrom,
      to: actualTo,
      value: transaction.value ?? null,
      blockNumber: receipt.blockNumber ?? null,
      transactionIndex: receipt.transactionIndex ?? null,
      gasUsed: receipt.gasUsed ?? null,
      effectiveGasPrice: receipt.effectiveGasPrice ?? null,
      receiptStatus: receiptStatus || null,
      transferLogs,
      transferLogsComplete,
      authorizationLogs,
      reason: status === "UNKNOWN" ? "Base receipt did not contain a recognized status." : null
    };
  } catch (error) {
    return { status: "UNKNOWN", verified: false, transactionHash: txHash, chainId: 8453, reason: error?.message || "Base RPC receipt verification failed." };
  }
}
