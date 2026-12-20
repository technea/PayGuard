/**
 * PayGuard PayBox & x402 Marketplace Integration.
 *
 * x402 is configured for Base Mainnet only. Sepolia, testnet USDC and public
 * testnet facilitators are deliberately not used as fallbacks.
 */
import { plugin } from "./src/plugin.mjs";

export const BASE_MAINNET_NETWORK = "eip155:8453";
export const BASE_MAINNET_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const EVM_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

export const X402_CONFIG = Object.freeze({
  version: "2",
  serviceName: "payguard",
  description: "Security-focused x402 service for PayGuard APIs and agents on Base Mainnet.",
  defaultPriceAtomic: "1000", // 0.001 native Base USDC (6 decimals); price is independently configurable per resource.
  network: BASE_MAINNET_NETWORK,
  asset: BASE_MAINNET_USDC,
  // No sample/test recipient is shipped. Configure the real Base receiving wallet explicitly.
  payTo: String(process.env.PAYGUARD_PAY_TO || "").trim(),
  // No testnet public facilitator fallback. A production Base-capable facilitator is required.
  facilitatorUrl: String(process.env.X402_FACILITATOR_URL || "").trim(),
  liveSettlement: process.env.X402_LIVE_SETTLEMENT === "true"
});

export function getX402ConfigStatus(config = X402_CONFIG) {
  const issues = [];
  if (config?.network !== BASE_MAINNET_NETWORK) issues.push("X402_NETWORK_MUST_BE_BASE_MAINNET");
  if (String(config?.asset || "").toLowerCase() !== BASE_MAINNET_USDC) issues.push("X402_ASSET_MUST_BE_NATIVE_BASE_USDC");
  if (typeof config?.payTo !== "string" || !EVM_ADDRESS_RE.test(config.payTo)) issues.push("X402_BASE_MAINNET_RECIPIENT_NOT_CONFIGURED");
  if (config?.liveSettlement !== true) issues.push("X402_LIVE_SETTLEMENT_DISABLED");
  let facilitator = null;
  try {
    facilitator = new URL(String(config?.facilitatorUrl || ""));
    if (facilitator.protocol !== "https:") issues.push("X402_FACILITATOR_MUST_USE_HTTPS");
    if (["facilitator.x402.org", "x402.org"].includes(facilitator.hostname.toLowerCase())) {
      issues.push("X402_PUBLIC_TESTNET_FACILITATOR_DOES_NOT_SUPPORT_BASE_MAINNET");
    }
  } catch {
    issues.push("X402_BASE_MAINNET_FACILITATOR_NOT_CONFIGURED");
  }
  return { configured: issues.length === 0, network: BASE_MAINNET_NETWORK, asset: BASE_MAINNET_USDC, issues };
}

/**
 * Standard Bazaar discovery metadata conforming to x402 Bazaar specifications.
 */
export const BAZAAR_DISCOVERY_METADATA = {
  info: {
    name: "PayGuard Security Service",
    version: "0.1.0",
    description: "Proactive security sentinel and x402 payment intent validation for AI agents and marketplace bots.",
    category: "security",
    tags: ["security", "x402", "url-sentinel", "phishing-detection", "payment-guard", "paybox"],
    author: "PayGuard Core Team",
    endpoints: [
      {
        path: "/api/analyze-url",
        method: "POST",
        description: "Analyze URL for phishing, homoglyphs, and known threat intelligence.",
        input: {
          type: "http",
          body: {
            type: "object",
            required: ["url"],
            properties: {
              url: { type: "string", description: "Target URL to inspect" },
              expectedDomain: { type: "string", description: "Optional trusted domain" },
              checkReputation: { type: "boolean", description: "Enable external threat intelligence check" }
            }
          }
        }
      },
      {
        path: "/api/check-payment",
        method: "POST",
        description: "Verify x402 payment requirements against caller-defined payment policy.",
        input: {
          type: "http",
          body: {
            type: "object",
            required: ["intent", "paymentRequirements"],
            properties: {
              intent: { type: "object", description: "Trusted user payment policy" },
              paymentRequirements: { type: "object", description: "Offered x402 payment requirements" }
            }
          }
        }
      }
    ]
  },
  schema: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "PayGuardBazaarMetadata",
    type: "object",
    required: ["info"],
    properties: {
      info: { type: "object" }
    }
  }
};

/**
 * Generates an x402 HTTP 402 challenge response for unpaid requests.
 */
export function build402Challenge(resource, priceAtomic = X402_CONFIG.defaultPriceAtomic, config = X402_CONFIG) {
  const readiness = getX402ConfigStatus(config);
  if (!readiness.configured) {
    return {
      status: 503,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      body: {
        error: "PayGuard x402 is not configured for Base Mainnet.",
        network: BASE_MAINNET_NETWORK,
        configurationIssues: readiness.issues
      }
    };
  }
  if (typeof priceAtomic !== "string" || !/^[1-9]\d*$/.test(priceAtomic)) {
    return {
      status: 500,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      body: { error: "Invalid x402 USDC price configuration." }
    };
  }
  return {
    status: 402,
    headers: {
      "www-authenticate": `x402 scheme="exact" network="${config.network}" asset="${config.asset}" amount="${priceAtomic}" payTo="${config.payTo}"`,
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    },
    body: {
      error: "Payment Required",
      resource,
      accepts: [
        {
          scheme: "exact",
          network: config.network,
          asset: config.asset,
          payTo: config.payTo,
          amount: priceAtomic,
          maxTimeoutSeconds: 300
        }
      ],
      extensions: {
        bazaar: BAZAAR_DISCOVERY_METADATA
      }
    }
  };
}

/**
 * Validates a payment signature or proof header.
 * For testnet and mock scenarios, validates the signature payload format.
 */
/**
 * Builds the standard payment requirements object for a given resource and price.
 */
export function buildPaymentRequirements(resource, priceAtomic = X402_CONFIG.defaultPriceAtomic, config = X402_CONFIG) {
  return {
    scheme: "exact",
    network: config.network,
    amount: priceAtomic,
    asset: config.asset,
    payTo: config.payTo,
    maxTimeoutSeconds: 300,
    extra: {
      name: "USDC",
      version: "2",
      assetTransferMethod: "eip3009"
    }
  };
}

/**
 * Validates that an accepted requirement in a payment payload satisfies server requirements.
 */
export function validatePaymentPayloadAgainstRequirements(paymentPayload, requirements) {
  if (!paymentPayload || typeof paymentPayload !== "object") {
    return { valid: false, reason: "Payment payload is missing or not an object." };
  }
  const accepted = paymentPayload.accepted;
  if (!accepted || typeof accepted !== "object") {
    return { valid: false, reason: "Payment payload is missing 'accepted' requirements object." };
  }
  if (accepted.scheme !== requirements.scheme) {
    return { valid: false, reason: `Payment scheme '${accepted.scheme}' does not match required '${requirements.scheme}'.` };
  }
  if (accepted.network !== requirements.network) {
    return { valid: false, reason: `Payment network '${accepted.network}' does not match required '${requirements.network}'.` };
  }
  if (accepted.asset?.toLowerCase() !== requirements.asset.toLowerCase()) {
    return { valid: false, reason: `Payment asset does not match required contract address.` };
  }
  if (accepted.payTo?.toLowerCase() !== requirements.payTo.toLowerCase()) {
    return { valid: false, reason: `Payment recipient does not match server receiving address.` };
  }
  if (BigInt(accepted.amount || "0") < BigInt(requirements.amount)) {
    return { valid: false, reason: `Payment amount ${accepted.amount} is less than required ${requirements.amount}.` };
  }
  const payload = paymentPayload.payload;
  if (!payload || typeof payload !== "object" || !payload.signature) {
    return { valid: false, reason: "Missing cryptographic payment authorization signature in payload." };
  }
  return { valid: true };
}

/**
 * Verifies and optionally settles an x402 payment according to the protocol specification.
 * In live mode, contacts the facilitator for /verify and /settle.
 * In mock/simulated mode, validates payload structure and reports simulated: true, settled: false.
 */
export async function verifyPaymentProof(paymentProofHeader, resource, priceAtomic = X402_CONFIG.defaultPriceAtomic, options = {}) {
  if (!paymentProofHeader) {
    return { valid: false, settled: false, reason: "Missing Payment-Signature or X-Payment header." };
  }

  const config = options.config || X402_CONFIG;
  const readiness = getX402ConfigStatus(config);
  if (!readiness.configured) {
    return { valid: false, settled: false, mode: "live_facilitator", reason: readiness.issues.join(", ") };
  }
  const requirements = buildPaymentRequirements(resource, priceAtomic, config);

  // Parse header
  let paymentPayload = null;
  try {
    if (typeof paymentProofHeader === "object" && paymentProofHeader !== null) {
      paymentPayload = paymentProofHeader;
    } else if (paymentProofHeader.startsWith("{")) {
      paymentPayload = JSON.parse(paymentProofHeader);
    } else {
      const match = paymentProofHeader.match(/sig="?([^";]+)"?/i);
      const signature = match ? match[1] : paymentProofHeader.startsWith("0x") ? paymentProofHeader : null;
      if (signature) {
        paymentPayload = {
          x402Version: 2,
          accepted: {
            scheme: requirements.scheme,
            network: requirements.network,
            asset: requirements.asset,
            payTo: requirements.payTo,
            amount: requirements.amount
          },
          payload: { signature }
        };
      }
    }
  } catch {
    return { valid: false, settled: false, reason: "Malformed payment proof header." };
  }

  if (!paymentPayload) {
    return { valid: false, settled: false, reason: "Invalid payment proof token format." };
  }

  // 1. Structural and requirement validation
  const validation = validatePaymentPayloadAgainstRequirements(paymentPayload, requirements);
  if (!validation.valid) {
    return { valid: false, settled: false, reason: validation.reason };
  }

  const isLive = options.liveFacilitator === true || process.env.X402_LIVE_SETTLEMENT === "true";
  const facilitatorUrl = String(options.facilitatorUrl || config.facilitatorUrl || "").replace(/\/+$/, "");

  // On Base Mainnet, payment signatures are never accepted on structure alone.
  // Mock/simulation is only available to explicitly opted-in unit tests.
  if (!isLive && options.allowMockSimulation !== true) {
    return {
      valid: false,
      settled: false,
      mode: "live_facilitator",
      reason: "Base Mainnet x402 requires live facilitator verification and settlement; simulated proofs cannot be accepted."
    };
  }

  // 2. Live mode: Must verify and settle via facilitator. NEVER fall back to mock.
  if (isLive) {
    if (!facilitatorUrl) {
      return { valid: false, settled: false, mode: "live_facilitator", reason: "Facilitator URL not configured for live settlement." };
    }
    const fetchFn = options.fetchImpl || fetch;
    const facilitatorHeaders = { "content-type": "application/json" };
    const authorization = options.authorization || process.env.X402_FACILITATOR_AUTHORIZATION || "";
    let facilitatorHost = "";
    try { facilitatorHost = new URL(facilitatorUrl).hostname.toLowerCase(); } catch { }
    if (facilitatorHost === "api.cdp.coinbase.com" && !authorization) {
      return { valid: false, settled: false, mode: "live_facilitator", reason: "CDP Base Mainnet facilitator requires X402_FACILITATOR_AUTHORIZATION." };
    }
    if (authorization) facilitatorHeaders.Authorization = authorization.startsWith("Bearer ") ? authorization : "Bearer " + authorization;

    // Step A: Call /verify
    let verifyData;
    try {
      const verifyRes = await fetchFn(`${facilitatorUrl}/verify`, {
        method: "POST",
        headers: facilitatorHeaders,
        body: JSON.stringify({
          x402Version: 2,
          paymentPayload,
          paymentRequirements: requirements
        })
      });
      if (!verifyRes || !verifyRes.ok) {
        return { valid: false, settled: false, mode: "live_facilitator", reason: `Facilitator /verify HTTP error ${verifyRes ? verifyRes.status : 'offline'}` };
      }
      verifyData = await verifyRes.json();
    } catch (err) {
      return { valid: false, settled: false, mode: "live_facilitator", reason: `Facilitator /verify network failure: ${err.message}` };
    }

    if (!verifyData || verifyData.isValid !== true) {
      return {
        valid: false,
        settled: false,
        mode: "live_facilitator",
        reason: verifyData?.invalidReason || verifyData?.invalidMessage || "Payment authorization verification failed."
      };
    }

    // Notice: Do NOT mark payment as settled merely because /verify returned isValid: true!
    // Step B: Call /settle
    let settleData;
    try {
      const settleRes = await fetchFn(`${facilitatorUrl}/settle`, {
        method: "POST",
        headers: facilitatorHeaders,
        body: JSON.stringify({
          x402Version: 2,
          paymentPayload,
          paymentRequirements: requirements
        })
      });
      if (!settleRes || !settleRes.ok) {
        return { valid: false, settled: false, mode: "live_facilitator", reason: `Facilitator /settle HTTP error ${settleRes ? settleRes.status : 'offline'}` };
      }
      settleData = await settleRes.json();
    } catch (err) {
      return { valid: false, settled: false, mode: "live_facilitator", reason: `Facilitator /settle network failure: ${err.message}` };
    }

    // Validate real settlement response fields
    if (!settleData || settleData.success !== true || !settleData.transaction ||
        (settleData.network && settleData.network !== requirements.network)) {
      return {
        valid: false,
        settled: false,
        mode: "live_facilitator",
        reason: settleData?.network && settleData.network !== requirements.network
          ? "Facilitator settlement network did not match Base Mainnet."
          : (settleData?.errorReason || "Settlement failed on-chain.")
      };
    }

    // Never trust a transaction hash supplied by caller; use the facilitator's returned transaction identifier!
    return {
      valid: true,
      mode: "live_facilitator",
      settlement: {
        settled: true,
        simulated: false,
        network: settleData.network || requirements.network,
        amount: requirements.amount,
        asset: requirements.asset,
        recipient: requirements.payTo,
        transaction: settleData.transaction,
        payer: settleData.payer || verifyData.payer,
        timestamp: new Date().toISOString()
      }
    };
  }

  // 3. Mock / Simulated mode: Explicitly report simulated: true and settled: false
  // Never trust caller-supplied txHash as settlement proof!
  return {
    valid: true,
    mode: "mock_simulation",
    settlement: {
      settled: false, // explicitly false to prevent false claims
      simulated: true,
      network: requirements.network,
      amount: requirements.amount,
      asset: requirements.asset,
      recipient: requirements.payTo,
      timestamp: new Date().toISOString()
    }
  };
}

/**
 * PayBox Marketplace Integration Adapter
 */
export const payboxIntegration = Object.freeze({
  manifest: {
    id: "payguard",
    name: "PayGuard",
    version: "0.1.0",
    description: "Security-focused x402 sentinel and payment policy guard for PayBox AI agents.",
    provider: "PayGuard",
    protocols: ["mcp", "x402"],
    homepage: "https://paybox.sh",
    bazaar: BAZAAR_DISCOVERY_METADATA
  },
  plugin,
  build402Challenge,
  getX402ConfigStatus,
  verifyPaymentProof
});

export default payboxIntegration;
