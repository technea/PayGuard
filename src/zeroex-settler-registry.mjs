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
  if (!normalizedTarget || typeof fetchImpl !== "function") {
    return { status: "UNKNOWN", verified: false, target: normalizedTarget, reason: "Settler target or RPC fetch implementation is unavailable." };
  }
  try {
    const chainId = await rpc(fetchImpl, rpcUrl, "eth_chainId", [], timeoutMs);
    if (String(chainId).toLowerCase() !== BASE_CHAIN_ID_HEX) {
      throw new Error("Configured Base RPC returned chain ID " + String(chainId) + ", expected 0x2105.");
    }
    const blockNumber = await rpc(fetchImpl, rpcUrl, "eth_blockNumber", [], timeoutMs);
    if (typeof blockNumber !== "string" || !/^0x[0-9a-f]+$/i.test(blockNumber)) {
      throw new Error("Base RPC returned an invalid block number.");
    }
    const blockTag = blockNumber;
    const ownerData = ZEROEX_SETTLER_OWNER_OF_SELECTOR + word(2);
    const latestResult = await rpc(fetchImpl, rpcUrl, "eth_call", [{ to: ZEROEX_SETTLER_REGISTRY_BASE, data: ownerData }, blockTag], timeoutMs);
    const latest = decodeRegistryAddress(latestResult);
    if (!latest) throw new Error("Settler registry ownerOf(2) failed, returned malformed data, or the feature is paused.");
    if (latest === normalizedTarget) {
      return { status: "VERIFIED", verified: true, target: normalizedTarget, registryAddress: latest, deployment: "CURRENT", blockNumber };
    }
    const previousData = ZEROEX_SETTLER_PREV_SELECTOR + word(2);
    const previousResult = await rpc(fetchImpl, rpcUrl, "eth_call", [{ to: ZEROEX_SETTLER_REGISTRY_BASE, data: previousData }, blockTag], timeoutMs);
    const previous = decodeRegistryAddress(previousResult);
    if (previous === normalizedTarget) {
      return { status: "VERIFIED", verified: true, target: normalizedTarget, registryAddress: previous, deployment: "PREVIOUS_DWELL_TIME", blockNumber };
    }
    return { status: "BLOCKED", verified: false, target: normalizedTarget, registryAddress: latest, previousRegistryAddress: previous, reason: "Quoted Settler is neither the current nor previous registered taker-submitted deployment." };
  } catch (error) {
    return { status: "UNKNOWN", verified: false, target: normalizedTarget, reason: error?.message || "Unable to verify 0x Settler registry." };
  }
}
