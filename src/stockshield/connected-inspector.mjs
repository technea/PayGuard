/**
 * Combines the Node.js B20 protocol inspector with the separate FastAPI
 * StockShield evidence engine. The checks remain independently sourced.
 */
import { inspectBaseStockToken } from "./b20-inspector.mjs";
import { inspectFastApiStockToken, StockShieldProxyError } from "./fastapi-proxy.mjs";

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

function unavailableBackend(error) {
  const code = error instanceof StockShieldProxyError
    ? error.code
    : "FASTAPI_UNAVAILABLE";
  return {
    status: "UNVERIFIED",
    availability: "UNAVAILABLE",
    reasonCodes: [code],
    message: "FastAPI evidence is unavailable; missing data is not treated as a clean result.",
    evidence: {}
  };
}

function unavailableProtocol() {
  return {
    status: "UNVERIFIED",
    reasonCodes: ["B20_PROTOCOL_INSPECTION_FAILED"],
    message: "The Node.js B20 protocol inspection could not be completed.",
    evidence: []
  };
}

export async function inspectConnectedStockToken(input = {}, options = {}) {
  const contractAddress = input?.contractAddress;
  if (typeof contractAddress !== "string" || !ADDRESS_RE.test(contractAddress)) {
    return {
      status: "UNVERIFIED",
      chainId: 8453,
      contractAddress: typeof contractAddress === "string" ? contractAddress : null,
      reasonCodes: ["INVALID_CONTRACT_ADDRESS"],
      message: "A valid Base Mainnet token contract address is required.",
      checks: { nodeB20: unavailableProtocol(), fastApi: unavailableBackend(new StockShieldProxyError("INVALID_CONTRACT_ADDRESS", "Invalid address.")) },
      readOnly: true,
      signingEnabled: false,
      transactionExecutionEnabled: false
    };
  }
  if (input.chainId !== undefined && Number(input.chainId) !== 8453) {
    return {
      status: "UNVERIFIED",
      chainId: 8453,
      contractAddress,
      reasonCodes: ["UNSUPPORTED_CHAIN"],
      message: "StockShield supports Base Mainnet only (8453).",
      checks: { nodeB20: unavailableProtocol(), fastApi: unavailableBackend(new StockShieldProxyError("UNSUPPORTED_CHAIN", "Unsupported chain.")) },
      readOnly: true,
      signingEnabled: false,
      transactionExecutionEnabled: false
    };
  }

  const protocolInspector = options.protocolInspector || inspectBaseStockToken;
  const fastApiInspector = options.fastApiInspector || inspectFastApiStockToken;
  const [nodeResult, fastApiResult] = await Promise.allSettled([
    protocolInspector({ contractAddress }),
    fastApiInspector({ contractAddress, ...(input.symbol ? { symbol: input.symbol } : {}), chainId: 8453 })
  ]);

  const nodeB20 = nodeResult.status === "fulfilled" &&
    nodeResult.value && typeof nodeResult.value.status === "string"
    ? nodeResult.value
    : unavailableProtocol();
  const fastApi = fastApiResult.status === "fulfilled" &&
    fastApiResult.value && typeof fastApiResult.value.status === "string"
    ? { ...fastApiResult.value, availability: "AVAILABLE" }
    : unavailableBackend(fastApiResult.status === "rejected" ? fastApiResult.reason : null);

  const riskDetected = nodeB20.status === "SUSPICIOUS" || fastApi.status === "RISK_DETECTED";
  const evidenceIncomplete = nodeB20.status !== "VERIFIED" ||
    fastApi.status !== "NO_RISK_SIGNAL_DETECTED" ||
    fastApi.availability !== "AVAILABLE";

  const status = riskDetected
    ? "RISK_DETECTED"
    : evidenceIncomplete
      ? "UNVERIFIED"
      : "NO_RISK_SIGNAL_DETECTED";

  const reasonCodes = [
    ...(Array.isArray(nodeB20.reasonCodes) ? nodeB20.reasonCodes : []),
    ...(Array.isArray(fastApi.findings) ? fastApi.findings : []),
    ...(Array.isArray(fastApi.data_quality) ? fastApi.data_quality : []),
    ...(Array.isArray(fastApi.reasonCodes) ? fastApi.reasonCodes : [])
  ].filter(value => typeof value === "string");

  return {
    status,
    chainId: 8453,
    contractAddress,
    dimensions: {
      nodeB20Protocol: nodeB20.status,
      fastApiSecurityEngine: fastApi.status,
      fastApiConnection: fastApi.availability
    },
    reasonCodes: [...new Set(reasonCodes)],
    recommendation: status === "RISK_DETECTED"
      ? "Pause and independently review the flagged evidence before interacting."
      : status === "UNVERIFIED"
        ? "Do not treat incomplete or unavailable evidence as a clean security result."
        : "No configured risk signal was detected; this is not a safety guarantee.",
    checks: { nodeB20, fastApi },
    sources: {
      nodeBackend: "PayGuard Node.js B20 protocol inspector",
      analysisBackend: "Separate PayGuard FastAPI StockShield engine",
      chain: "Base Mainnet (8453)"
    },
    limitations: [
      "Coinbase issuer-reference membership is not proof of legal backing, custody, ownership, or eligibility.",
      "Liquidity figures are estimates and manipulation indicators are heuristics, not proof.",
      "A clean result is not a guarantee that a token is safe."
    ],
    readOnly: true,
    signingEnabled: false,
    transactionExecutionEnabled: false
  };
}
