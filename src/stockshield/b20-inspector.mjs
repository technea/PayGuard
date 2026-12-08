/**
 * StockShield read-only B20 inspector for Base Mainnet.
 *
 * Uses Base's canonical base-std selectors and the B20 factory precompile.
 * No writes, signing, wallet connection, or transaction submission.
 */
import {
  assessStockAuthenticity,
  STOCKSHIELD_CHAIN_ID
} from "./registry.mjs";

export const STOCKSHIELD_B20_FACTORY = "0xB20f000000000000000000000000000000000000";
export const STOCKSHIELD_POLICY_REGISTRY = "0x8453000000000000000000000000000000000002";
export const STOCKSHIELD_DEFAULT_RPC = "https://mainnet.base.org";

const SELECTOR = Object.freeze({
  isB20: "0xfa19b927",
  isB20Initialized: "0x6a45ba98",
  name: "0x06fdde03",
  symbol: "0x95d89b41",
  decimals: "0x313ce567",
  totalSupply: "0x18160ddd",
  supplyCap: "0x8f770ad0",
  contractURI: "0xe8a3d485",
  hasRole: "0x91d14854",
  getRoleAdmin: "0x248a9ca3",
  isPaused: "0x165c44bc",
  policyId: "0xdb3de624",
  policyExists: "0x330f5637",
  policyAdmin: "0x09dd0a47",
  multiplier: "0x1b3ed722",
  wadPrecision: "0x664808a8",
  defaultAdminRole: "0xa217fddf",
  mintRole: "0xe9a9c850",
  burnRole: "0xb930908f",
  burnBlockedRole: "0x32ad9be8",
  seizeRole: "0x3c7e9ba5",
  pauseRole: "0x389ed267",
  unpauseRole: "0x309756fb",
  metadataRole: "0x38841782",
  operatorRole: "0xf5b541a6",
  transferSenderPolicy: "0xd116fc21",
  transferReceiverPolicy: "0x210f521b",
  transferExecutorPolicy: "0x724e9c53",
  mintReceiverPolicy: "0x6e5b013d",
  seizeExemptPolicy: "0xfeb346ec",
  seizeReceiverPolicy: "0xb31da27f"
});

const ROLE_GETTERS = Object.freeze([
  ["DEFAULT_ADMIN_ROLE", SELECTOR.defaultAdminRole],
  ["MINT_ROLE", SELECTOR.mintRole],
  ["BURN_ROLE", SELECTOR.burnRole],
  ["BURN_BLOCKED_ROLE", SELECTOR.burnBlockedRole],
  ["SEIZE_ROLE", SELECTOR.seizeRole],
  ["PAUSE_ROLE", SELECTOR.pauseRole],
  ["UNPAUSE_ROLE", SELECTOR.unpauseRole],
  ["METADATA_ROLE", SELECTOR.metadataRole],
  ["OPERATOR_ROLE", SELECTOR.operatorRole]
]);

const POLICY_GETTERS = Object.freeze([
  ["TRANSFER_SENDER_POLICY", SELECTOR.transferSenderPolicy],
  ["TRANSFER_RECEIVER_POLICY", SELECTOR.transferReceiverPolicy],
  ["TRANSFER_EXECUTOR_POLICY", SELECTOR.transferExecutorPolicy],
  ["MINT_RECEIVER_POLICY", SELECTOR.mintReceiverPolicy],
  ["SEIZE_EXEMPT_POLICY", SELECTOR.seizeExemptPolicy],
  ["SEIZE_RECEIVER_POLICY", SELECTOR.seizeReceiverPolicy]
]);

const PAUSE_FEATURES = Object.freeze([
  ["TRANSFER", 0],
  ["MINT", 1],
  ["BURN", 2],
  ["SEIZE", 3]
]);

const WORD_ZERO = "0".repeat(64);

function isAddress(value) {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value);
}

function word(value) {
  return BigInt(value).toString(16).padStart(64, "0");
}

function decodeWord(data, index = 0) {
  if (typeof data !== "string" || !/^0x[0-9a-fA-F]*$/.test(data)) {
    throw new Error("Malformed ABI return data.");
  }
  const body = data.slice(2);
  const start = index * 64;
  const chunk = body.slice(start, start + 64);
  if (chunk.length !== 64) throw new Error("ABI return data is shorter than expected.");
  return BigInt("0x" + chunk);
}

function decodeBool(data) {
  return decodeWord(data) !== 0n;
}

function decodeString(data) {
  const offset = Number(decodeWord(data, 0));
  if (!Number.isSafeInteger(offset) || offset < 32 || offset % 32 !== 0) {
    throw new Error("Invalid ABI string offset.");
  }
  const body = data.slice(2);
  const lengthStart = offset * 2;
  const lengthHex = body.slice(lengthStart, lengthStart + 64);
  if (lengthHex.length !== 64) throw new Error("Invalid ABI string length.");
  const length = Number(BigInt("0x" + lengthHex));
  if (!Number.isSafeInteger(length) || length < 0 || length > 4096) {
    throw new Error("ABI string exceeds the supported size.");
  }
  const valueHex = body.slice(lengthStart + 64, lengthStart + 64 + length * 2);
  if (valueHex.length !== length * 2) throw new Error("Truncated ABI string.");
  return Buffer.from(valueHex, "hex").toString("utf8");
}

function encodeAddress(address) {
  return address.slice(2).toLowerCase().padStart(64, "0");
}

function encodeBytes32(value) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) throw new Error("Expected bytes32.");
  return value.slice(2).toLowerCase();
}

async function rpcRequest(url, method, params, fetchImpl, timeoutMs) {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error(`Base RPC returned HTTP ${response.status}.`);
  const payload = await response.json();
  if (payload?.error) throw new Error(payload.error.message || "Base RPC error.");
  if (!Object.hasOwn(payload || {}, "result")) throw new Error("Base RPC response omitted result.");
  return payload.result;
}

async function ethCall(rpcUrl, to, data, fetchImpl, timeoutMs) {
  return rpcRequest(rpcUrl, "eth_call", [{ to, data }, "latest"], fetchImpl, timeoutMs);
}

async function optionalRead(fn, decode = value => value) {
  try {
    const raw = await fn();
    return { status: "AVAILABLE", value: decode(raw) };
  } catch (error) {
    return { status: "UNAVAILABLE", value: null, reason: String(error?.message || error).slice(0, 180) };
  }
}

/**
 * Inspect a Base token against the official StockShield registry and B20
 * precompiles. RPC URL is operator-configured; arbitrary caller URLs are not
 * accepted, preventing this endpoint from becoming an SSRF proxy.
 */
export async function inspectBaseStockToken(input = {}, options = {}) {
  const contractAddress = input.contractAddress;
  if (!isAddress(contractAddress)) {
    return {
      status: "UNVERIFIED",
      chainId: null,
      reasonCodes: ["INVALID_CONTRACT_ADDRESS"],
      message: "A valid EVM contract address is required.",
      evidence: []
    };
  }

  const rpcUrl = options.rpcUrl
    || process.env.STOCKSHIELD_BASE_RPC_URL
    || process.env.BASE_RPC_URL
    || STOCKSHIELD_DEFAULT_RPC;
  let parsedRpc;
  try {
    parsedRpc = new URL(rpcUrl);
    if (parsedRpc.protocol !== "https:") throw new Error("HTTPS required.");
  } catch {
    return {
      status: "UNVERIFIED",
      chainId: null,
      reasonCodes: ["RPC_CONFIGURATION_INVALID"],
      message: "StockShield Base RPC is not configured with a valid HTTPS endpoint.",
      evidence: []
    };
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Math.min(Math.max(Number(options.timeoutMs) || 4500, 500), 10000);
  const evidence = [];

  let chainId;
  try {
    chainId = await rpcRequest(parsedRpc.toString(), "eth_chainId", [], fetchImpl, timeoutMs);
  } catch (error) {
    return {
      status: "UNVERIFIED",
      chainId: null,
      reasonCodes: ["BASE_RPC_UNAVAILABLE"],
      message: "Base RPC could not be reached; no authenticity conclusion was made.",
      evidence: [{ id: "base_rpc", status: "UNAVAILABLE", detail: String(error?.message || error).slice(0, 180) }]
    };
  }

  let normalizedChainId;
  try { normalizedChainId = String(BigInt(chainId)); }
  catch {
    return {
      status: "UNVERIFIED",
      chainId: null,
      reasonCodes: ["INVALID_CHAIN_ID_RESPONSE"],
      message: "Base RPC returned an invalid chain ID; no authenticity conclusion was made.",
      evidence: [{ id: "chain_id", status: "UNAVAILABLE" }]
    };
  }

  if (normalizedChainId !== STOCKSHIELD_CHAIN_ID) {
    return {
      status: "UNVERIFIED",
      chainId: normalizedChainId,
      reasonCodes: ["UNSUPPORTED_CHAIN"],
      message: "StockShield authenticity checks are restricted to Base Mainnet (8453).",
      evidence: [{ id: "chain_id", status: "FAIL", value: normalizedChainId, expected: STOCKSHIELD_CHAIN_ID }]
    };
  }
  evidence.push({ id: "chain_id", status: "PASS", value: STOCKSHIELD_CHAIN_ID });

  const token = contractAddress.toLowerCase();
  const factoryChecks = await Promise.all([
    optionalRead(() => ethCall(parsedRpc.toString(), STOCKSHIELD_B20_FACTORY, SELECTOR.isB20 + encodeAddress(token), fetchImpl, timeoutMs), decodeBool),
    optionalRead(() => ethCall(parsedRpc.toString(), STOCKSHIELD_B20_FACTORY, SELECTOR.isB20Initialized + encodeAddress(token), fetchImpl, timeoutMs), decodeBool)
  ]);
  const [b20, initialized] = factoryChecks;
  evidence.push({ id: "b20_factory_recognition", status: b20.status === "AVAILABLE" ? (b20.value ? "PASS" : "FAIL") : "UNAVAILABLE", value: b20.value });
  evidence.push({ id: "b20_initialized", status: initialized.status === "AVAILABLE" ? (initialized.value ? "PASS" : "FAIL") : "UNAVAILABLE", value: initialized.value });

  if (b20.status !== "AVAILABLE" || initialized.status !== "AVAILABLE") {
    return {
      status: "UNVERIFIED",
      chainId: STOCKSHIELD_CHAIN_ID,
      reasonCodes: ["B20_FACTORY_READ_UNAVAILABLE"],
      message: "The B20 factory could not confirm token recognition and initialization.",
      evidence,
      provider: "Base JSON-RPC"
    };
  }
  if (!b20.value || !initialized.value) {
    const registryAssessment = assessStockAuthenticity({ contractAddress: token });
    return {
      status: registryAssessment.officialStock ? "SUSPICIOUS" : "UNVERIFIED",
      chainId: STOCKSHIELD_CHAIN_ID,
      reasonCodes: [b20.value ? "B20_NOT_INITIALIZED" : "NOT_RECOGNIZED_AS_B20"],
      message: registryAssessment.officialStock
        ? "The official registry lists this address, but the B20 factory does not confirm an initialized B20 token."
        : "This address is not confirmed as an initialized B20 token. That alone does not prove it is malicious.",
      officialStock: registryAssessment.officialStock,
      evidence,
      provider: "Base JSON-RPC"
    };
  }

  const readToken = (selector, decode) => optionalRead(
    () => ethCall(parsedRpc.toString(), token, selector, fetchImpl, timeoutMs),
    decode
  );
  const [nameRead, symbolRead, decimalsRead, supplyRead, capRead, uriRead] = await Promise.all([
    readToken(SELECTOR.name, decodeString),
    readToken(SELECTOR.symbol, decodeString),
    readToken(SELECTOR.decimals, value => Number(decodeWord(value))),
    readToken(SELECTOR.totalSupply, value => decodeWord(value).toString()),
    readToken(SELECTOR.supplyCap, value => decodeWord(value).toString()),
    readToken(SELECTOR.contractURI, decodeString)
  ]);

  const metadata = {
    name: nameRead.value,
    symbol: symbolRead.value,
    decimals: decimalsRead.value,
    totalSupplyRaw: supplyRead.value,
    supplyCapRaw: capRead.value,
    contractURI: uriRead.value
  };
  for (const [id, read] of [["name", nameRead], ["symbol", symbolRead], ["decimals", decimalsRead], ["total_supply", supplyRead], ["supply_cap", capRead], ["contract_uri", uriRead]]) {
    evidence.push({ id, status: read.status === "AVAILABLE" ? "PASS" : "UNAVAILABLE", value: read.value });
  }

  const registryAssessment = assessStockAuthenticity({
    contractAddress: token,
    observedName: metadata.name,
    observedSymbol: metadata.symbol
  });
  evidence.push({
    id: "official_stock_registry",
    status: registryAssessment.status,
    reasonCodes: registryAssessment.reasonCodes
  });

  const variantByte = token.slice(22, 24);
  const isAssetVariant = variantByte === "00";
  let asset = null;
  if (isAssetVariant) {
    const [multiplierRead, precisionRead] = await Promise.all([
      readToken(SELECTOR.multiplier, value => decodeWord(value).toString()),
      readToken(SELECTOR.wadPrecision, value => decodeWord(value).toString())
    ]);
    asset = {
      multiplierRaw: multiplierRead.value,
      wadPrecision: precisionRead.value,
      multiplierStatus: multiplierRead.status,
      precisionStatus: precisionRead.status
    };
    evidence.push({ id: "b20_multiplier", status: multiplierRead.status, value: multiplierRead.value });
  }

  const roleReads = await Promise.all(ROLE_GETTERS.map(async ([name, getter]) => {
    const roleRead = await readToken(getter, value => "0x" + value.slice(2, 66).toLowerCase());
    if (roleRead.status !== "AVAILABLE") return { name, status: "UNAVAILABLE", roleId: null, adminRole: null };
    const adminRead = await optionalRead(
      () => ethCall(parsedRpc.toString(), token, SELECTOR.getRoleAdmin + encodeBytes32(roleRead.value), fetchImpl, timeoutMs),
      value => "0x" + value.slice(2, 66).toLowerCase()
    );
    return { name, status: adminRead.status, roleId: roleRead.value, adminRole: adminRead.value };
  }));
  evidence.push({ id: "role_administration", status: roleReads.some(role => role.status !== "AVAILABLE") ? "PARTIAL" : "AVAILABLE" });

  const pauseReads = await Promise.all(PAUSE_FEATURES.map(async ([name, feature]) => {
    const read = await optionalRead(
      () => ethCall(parsedRpc.toString(), token, SELECTOR.isPaused + word(feature), fetchImpl, timeoutMs),
      decodeBool
    );
    return { feature: name, status: read.status, paused: read.value };
  }));
  evidence.push({ id: "pause_controls", status: pauseReads.every(item => item.status === "AVAILABLE") ? "AVAILABLE" : "PARTIAL", features: pauseReads });

  const policyReads = await Promise.all(POLICY_GETTERS.map(async ([name, getter]) => {
    const scopeRead = await readToken(getter, value => "0x" + value.slice(2, 66).toLowerCase());
    if (scopeRead.status !== "AVAILABLE") return { scope: name, status: "UNAVAILABLE", policyId: null, exists: null, admin: null };
    const idRead = await optionalRead(
      () => ethCall(parsedRpc.toString(), token, SELECTOR.policyId + encodeBytes32(scopeRead.value), fetchImpl, timeoutMs),
      value => decodeWord(value).toString()
    );
    if (idRead.status !== "AVAILABLE") return { scope: name, status: "UNAVAILABLE", policyId: null, exists: null, admin: null };
    if (idRead.value === "0") return { scope: name, status: "AVAILABLE", policyId: "0", exists: true, admin: null, meaning: "ALWAYS_ALLOW" };
    const idWord = word(idRead.value);
    const [existsRead, adminRead] = await Promise.all([
      optionalRead(() => ethCall(parsedRpc.toString(), STOCKSHIELD_POLICY_REGISTRY, SELECTOR.policyExists + idWord, fetchImpl, timeoutMs), decodeBool),
      optionalRead(() => ethCall(parsedRpc.toString(), STOCKSHIELD_POLICY_REGISTRY, SELECTOR.policyAdmin + idWord, fetchImpl, timeoutMs), value => "0x" + value.slice(2, 66).slice(24).toLowerCase())
    ]);
    return {
      scope: name,
      status: existsRead.status === "AVAILABLE" && adminRead.status === "AVAILABLE" ? "AVAILABLE" : "PARTIAL",
      policyId: idRead.value,
      exists: existsRead.value,
      admin: adminRead.value
    };
  }));
  evidence.push({ id: "transfer_policies", status: policyReads.every(item => item.status === "AVAILABLE") ? "AVAILABLE" : "PARTIAL", scopes: policyReads });

  const hardMetadataAvailable = [nameRead, symbolRead, decimalsRead, supplyRead].every(read => read.status === "AVAILABLE");
  let status = registryAssessment.status;
  const reasonCodes = [...registryAssessment.reasonCodes];

  if (!hardMetadataAvailable) {
    status = "UNVERIFIED";
    reasonCodes.push("TOKEN_METADATA_INCOMPLETE");
  } else if (registryAssessment.status === "SUSPICIOUS") {
    status = "SUSPICIOUS";
  } else if (supplyRead.value === "0") {
    status = "UNVERIFIED";
    reasonCodes.push("TOKEN_NOT_ISSUED");
  } else if (registryAssessment.status === "VERIFIED" && !isAssetVariant) {
    status = "SUSPICIOUS";
    reasonCodes.push("OFFICIAL_STOCK_VARIANT_MISMATCH");
  }

  return {
    status,
    chainId: STOCKSHIELD_CHAIN_ID,
    reasonCodes,
    message: status === "VERIFIED"
      ? "Official Base tokenized-stock address, initialized B20 factory state, and on-chain name/symbol match."
      : reasonCodes.includes("TOKEN_NOT_ISSUED")
        ? "This address is listed as an official stock token, but its on-chain total supply is zero. It has not been issued yet; this does not prove it is fake or tradable."
        : registryAssessment.message,
    officialStock: registryAssessment.officialStock,
    metadata,
    b20: { recognized: true, initialized: true, variant: isAssetVariant ? "ASSET" : variantByte === "01" ? "STABLECOIN" : "UNKNOWN" },
    asset,
    roles: roleReads,
    policies: policyReads,
    pausedFeatures: pauseReads,
    evidence,
    provider: "Base JSON-RPC",
    readOnly: true
  };
}

export const STOCKSHIELD_B20_INSPECTOR = Object.freeze({
  name: "payguard_inspect_stock_token",
  description: "Read-only Base Mainnet tokenized-stock authenticity and B20 configuration inspection. Never signs or submits transactions.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["contractAddress"],
    properties: {
      contractAddress: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$" }
    }
  }
});
