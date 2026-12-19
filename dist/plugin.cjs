#!/usr/bin/env node
/**
 * PayGuard PayBox Plugin - Standalone CJS Bundle
 */
const { inspectCalldata } = require('./calldata-inspector.cjs');
const { checkTokenSecurity } = require('./token-security.cjs');
const { checkAddressSecurity } = require('./address-security.cjs');
const { scanBaseWalletTokens, getWalletTokenBalance, getWalletPortfolio, verifyWalletScan } = require('./wallet-token-scanner.cjs');
const { analyzeNearSecurity, NEAR_AGENT_TOOL_NAME, NEAR_AGENT_TOOL_DESCRIPTION, NEAR_AGENT_INPUT_SCHEMA, payGuardNearSecurityTool } = require('./near-security.cjs');
const { inspectZeroExPrice, inspectZeroExQuote, getZeroExConfigStatus, sanitizeZeroExSwapInput } = require('./zeroex-swap.cjs');
const { decodeZeroExTransaction, ZEROEX_ALLOWANCE_HOLDER_BASE, ZEROEX_SELECTORS } = require('./zeroex-decoder.cjs');
const { queryUrlhaus } = require('./urlhaus-reputation.cjs');
/**
 * PayGuard: policy-based x402 payment-intent checker.
 *
 * This module is intentionally read-only. It does not fetch resources, contact a
 * blockchain, sign, authorize, or execute payments. Its verdict is a comparison
 * of caller-supplied data and must not be treated as an execution gate unless a
 * payment executor independently enforces the returned decision.
 */

const MAX_INPUT_CHARS = 64_000;
const MAX_CANDIDATES = 32;
const MAX_STRING = 2_048;
const DEFAULT_SCHEMES = ["exact"];

const TOOL_NAME = "payguard_check_payment_intent";
const DESCRIPTION =
  "Compare an x402 payment requirement with an explicit user payment policy. " +
  "Returns PASS, REVIEW, or BLOCK with reasons. This is advisory only and never pays or signs.";

const INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["intent", "paymentRequirements"],
  properties: {
    intent: {
      type: "object",
      additionalProperties: false,
      description: "Explicit user intent and trusted policy. Do not derive these values from the payment request itself.",
      properties: {
        expectedResourceUrl: { type: "string", maxLength: MAX_STRING },
        maxAmountAtomic: { type: "string", pattern: "^[0-9]{1,78}$", description: "Maximum permitted amount in the asset's smallest units; integer string only." },
        allowedNetworks: { type: "array", items: { type: "string", maxLength: 128 }, maxItems: 20 },
        allowedAssets: { type: "array", items: { type: "string", maxLength: 256 }, maxItems: 40 },
        allowedPayTo: { type: "array", items: { type: "string", maxLength: 256 }, maxItems: 40 },
        allowedSchemes: { type: "array", items: { type: "string", maxLength: 64 }, maxItems: 10 },
        maxTimeoutSeconds: { type: "integer", minimum: 1, maximum: 86400 }
      }
    },
    paymentRequirements: {
      type: "object",
      additionalProperties: true,
      description: "An x402 payment-required payload or normalized equivalent; supports a resource URL and accepts array.",
      properties: {
        resource: { type: "string", maxLength: MAX_STRING },
        accepts: { type: "array", items: { type: "object" }, maxItems: MAX_CANDIDATES }
      },
      required: ["accepts"]
    }
  }
};

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function add(checks, id, status, detail) {
  checks.push({ id, status, detail });
}

function safeString(value, maxLength = MAX_STRING) {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength && value.trim() === value;
}

function canonicalUrl(value) {
  if (!safeString(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.hash) return null;
    url.hostname = url.hostname.toLowerCase();
    if (url.port === "443") url.port = "";
    return url.toString();
  } catch {
    return null;
  }
}

function canonicalNetwork(value) {
  return safeString(value, 128) ? value.toLowerCase() : null;
}

function canonicalAsset(value) {
  if (!safeString(value, 256)) return null;
  // EVM contract addresses are case-insensitive. Other identifiers remain exact
  // because Solana/base58 identifiers are case-sensitive and symbols are weak IDs.
  if (/^0x[0-9a-fA-F]{40}$/.test(value)) return value.toLowerCase();
  return value;
}

function canonicalPayTo(value, network) {
  if (!safeString(value, 256)) return null;
  if (network?.startsWith("eip155:") && /^0x[0-9a-fA-F]{40}$/.test(value)) return value.toLowerCase();
  return value;
}

function integerString(value) {
  if (typeof value === "bigint") return value >= 0n ? value.toString() : null;
  if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,77})$/.test(value)) return null;
  return value;
}

function buildPolicy(intent) {
  const missing = [];
  if (!isRecord(intent)) return { missing: ["explicit user intent policy"], policy: null };

  const resource = canonicalUrl(intent.expectedResourceUrl);
  if (!resource) missing.push("expectedResourceUrl (valid HTTPS URL without credentials or fragment)");

  const maxAmount = integerString(intent.maxAmountAtomic);
  if (maxAmount === null) missing.push("maxAmountAtomic (non-negative integer string in atomic units)");

  const networks = Array.isArray(intent.allowedNetworks)
    ? intent.allowedNetworks.map(canonicalNetwork).filter(Boolean)
    : [];
  if (!networks.length) missing.push("allowedNetworks");

  const assets = Array.isArray(intent.allowedAssets)
    ? intent.allowedAssets.map(canonicalAsset).filter(Boolean)
    : [];
  if (!assets.length) missing.push("allowedAssets (use trusted asset identifiers, preferably contract/mint addresses)");

  const recipients = Array.isArray(intent.allowedPayTo)
    ? intent.allowedPayTo.filter(v => safeString(v, 256))
    : [];
  if (!recipients.length) missing.push("allowedPayTo (trusted recipient allowlist)");

  const schemesRaw = Array.isArray(intent.allowedSchemes) && intent.allowedSchemes.length
    ? intent.allowedSchemes
    : DEFAULT_SCHEMES;
  const schemes = schemesRaw.filter(v => safeString(v, 64)).map(v => v.toLowerCase());
  if (!schemes.length) missing.push("allowedSchemes");

  const timeout = intent.maxTimeoutSeconds;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 86400) missing.push("maxTimeoutSeconds (integer from 1 to 86400)");

  if (missing.length) return { missing, policy: null };

  return {
    missing: [],
    policy: {
      resource,
      maxAmount: BigInt(maxAmount),
      networks: new Set(networks),
      assets: new Set(assets),
      recipients,
      schemes: new Set(schemes),
      maxTimeoutSeconds: timeout
    }
  };
}

function evaluateCandidate(candidate, resource, policy) {
  const checks = [];
  let failed = false;
  let uncertain = false;

  if (!isRecord(candidate)) {
    add(checks, "candidate_shape", "fail", "Payment option is not an object.");
    return { status: "BLOCK", checks };
  }

  const schemeMissing = candidate.scheme === undefined || candidate.scheme === null || candidate.scheme === "";
  const scheme = safeString(candidate.scheme, 64) ? candidate.scheme.toLowerCase() : null;
  if (schemeMissing) {
    uncertain = true;
    add(checks, "scheme", "unknown", "Payment scheme is missing.");
  } else if (!scheme) {
    failed = true;
    add(checks, "scheme", "fail", "Payment scheme is malformed.");
  } else if (!policy.schemes.has(scheme)) {
    failed = true;
    add(checks, "scheme", "fail", `Scheme '${scheme}' is not allowed by policy.`);
  } else add(checks, "scheme", "pass", `Scheme '${scheme}' is allowed.`);

  const networkMissing = candidate.network === undefined || candidate.network === null || candidate.network === "";
  const network = canonicalNetwork(candidate.network);
  if (networkMissing) {
    uncertain = true;
    add(checks, "network", "unknown", "Network is missing.");
  } else if (!network) {
    failed = true;
    add(checks, "network", "fail", "Network is malformed.");
  } else if (!policy.networks.has(network)) {
    failed = true;
    add(checks, "network", "fail", `Network '${candidate.network}' is not allowlisted.`);
  } else add(checks, "network", "pass", `Network '${candidate.network}' is allowlisted.`);

  const assetMissing = candidate.asset === undefined || candidate.asset === null || candidate.asset === "";
  const asset = canonicalAsset(candidate.asset);
  if (assetMissing) {
    uncertain = true;
    add(checks, "asset", "unknown", "Asset identifier is missing.");
  } else if (!asset) {
    failed = true;
    add(checks, "asset", "fail", "Asset identifier is malformed.");
  } else if (!policy.assets.has(asset)) {
    failed = true;
    add(checks, "asset", "fail", "Asset identifier is not allowlisted.");
  } else add(checks, "asset", "pass", "Asset identifier is allowlisted.");

  const recipientMissing = candidate.payTo === undefined || candidate.payTo === null || candidate.payTo === "";
  const payTo = canonicalPayTo(candidate.payTo, network);
  if (recipientMissing) {
    uncertain = true;
    add(checks, "recipient", "unknown", "Recipient is missing.");
  } else if (!payTo) {
    failed = true;
    add(checks, "recipient", "fail", "Recipient is malformed.");
  } else {
    const permitted = policy.recipients.some(v => canonicalPayTo(v, network) === payTo);
    if (!permitted) {
      failed = true;
      add(checks, "recipient", "fail", "Recipient does not match the trusted allowlist.");
    } else add(checks, "recipient", "pass", "Recipient matches the trusted allowlist.");
  }

  const legacyAmount = candidate.maxAmountRequired;
  const currentAmount = candidate.amount;
  let amountValue = currentAmount !== undefined ? currentAmount : legacyAmount;
  if (currentAmount !== undefined && legacyAmount !== undefined) {
    const currentParsed = integerString(currentAmount);
    const legacyParsed = integerString(legacyAmount);
    if (currentParsed === null || legacyParsed === null || currentParsed !== legacyParsed) {
      failed = true;
      add(checks, "amount_format", "fail", "The amount fields are invalid or conflict; refusing ambiguous payment data.");
      amountValue = null;
    }
  }
  const amountMissing = amountValue === undefined;
  const amount = integerString(amountValue);
  if (amount === null) {
    if (!checks.some(c => c.id === "amount_format" && c.status === "fail")) {
      if (amountMissing) {
        uncertain = true;
        add(checks, "amount", "unknown", "Amount is missing.");
      } else {
        failed = true;
        add(checks, "amount", "fail", "Amount is malformed; expected a non-negative integer string in atomic units.");
      }
    }
  } else if (BigInt(amount) > policy.maxAmount) {
    failed = true;
    add(checks, "amount", "fail", "Requested amount exceeds the user's maximum.");
  } else add(checks, "amount", "pass", "Requested amount is at or below the user's maximum.");

  const timeout = candidate.maxTimeoutSeconds;
  if (timeout === undefined || timeout === null) {
    uncertain = true;
    add(checks, "timeout", "unknown", "maxTimeoutSeconds is missing.");
  } else if (!Number.isSafeInteger(timeout) || timeout < 1) {
    failed = true;
    add(checks, "timeout", "fail", "maxTimeoutSeconds is malformed.");
  } else if (timeout > policy.maxTimeoutSeconds) {
    failed = true;
    add(checks, "timeout", "fail", "Payment validity window exceeds the user's maximum.");
  } else add(checks, "timeout", "pass", "Payment validity window is within policy.");

  if (resource !== policy.resource) {
    failed = true;
    add(checks, "resource", "fail", "Payment resource does not exactly match the resource the user intended.");
  } else add(checks, "resource", "pass", "Payment resource matches the user's intended HTTPS URL.");

  return { status: failed ? "BLOCK" : uncertain ? "REVIEW" : "PASS", checks };
}

/**
 * Evaluate a supplied x402 challenge against explicit user-authored policy.
 * This is a pure function and performs no network requests or payments.
 */
function evaluatePaymentIntent(input) {
  if (!isRecord(input)) {
    return { status: "BLOCK", summary: "Invalid input: expected a JSON object.", checks: [{ id: "input", status: "fail", detail: "Input must be an object." }], paymentExecuted: false };
  }

  let serialized;
  try { serialized = JSON.stringify(input); }
  catch { serialized = null; }
  if (typeof serialized !== "string" || serialized.length > MAX_INPUT_CHARS) {
    return { status: "BLOCK", summary: "Input is invalid or exceeds the size limit.", checks: [{ id: "input_size", status: "fail", detail: `Input must be JSON-serializable and no larger than ${MAX_INPUT_CHARS} characters.` }], paymentExecuted: false };
  }

  const policyResult = buildPolicy(input.intent);
  if (!policyResult.policy) {
    return {
      status: "REVIEW",
      summary: "Cannot approve a payment without complete, explicit user policy.",
      checks: policyResult.missing.map(field => ({ id: "policy", status: "unknown", detail: `Missing or invalid policy field: ${field}.` })),
      paymentExecuted: false,
      limitations: "A review result is not permission to pay. Supply trusted policy values, then check again."
    };
  }

  const requirements = input.paymentRequirements;
  if (!isRecord(requirements) || !Array.isArray(requirements.accepts) || requirements.accepts.length < 1 || requirements.accepts.length > MAX_CANDIDATES) {
    return { status: "BLOCK", summary: "Malformed x402 payment requirements.", checks: [{ id: "requirements", status: "fail", detail: `Expected 1-${MAX_CANDIDATES} payment options in 'accepts'.` }], paymentExecuted: false };
  }

  const resource = canonicalUrl(requirements.resource);
  if (!resource) {
    return { status: "BLOCK", summary: "Payment resource is missing or invalid.", checks: [{ id: "resource", status: "fail", detail: "Expected a valid HTTPS resource URL without credentials or a fragment." }], paymentExecuted: false };
  }

  const results = requirements.accepts.map((candidate, index) => ({ index, ...evaluateCandidate(candidate, resource, policyResult.policy) }));
  const passing = results.filter(r => r.status === "PASS");
  const blocked = results.filter(r => r.status === "BLOCK");
  const reviewed = results.filter(r => r.status === "REVIEW");

  // Do not label the overall challenge PASS if it includes alternatives that
  // violate policy or cannot be evaluated; a downstream payer might select them.
  let status;
  let summary;
  if (passing.length === results.length) {
    status = "PASS";
    summary = "All offered payment options match the explicit policy checks. This is not a guarantee of merchant legitimacy.";
  } else if (passing.length > 0 || reviewed.length > 0) {
    status = "REVIEW";
    summary = "Payment options are mixed or incompletely verifiable. Do not pay until a human or enforcing executor resolves the uncertainty.";
  } else {
    status = "BLOCK";
    summary = "Every offered payment option violates at least one explicit policy check.";
  }

  return {
    status,
    summary,
    paymentExecuted: false,
    checks: [
      { id: "resource", status: resource === policyResult.policy.resource ? "pass" : "fail", detail: resource === policyResult.policy.resource ? "The resource URL matches the user's expected URL." : "The resource URL differs from the user's expected URL." },
      ...results.flatMap(r => [
        { id: "candidate", status: r.status.toLowerCase(), detail: `Payment option ${r.index}: ${r.status}.` },
        ...r.checks.map(c => ({ ...c, candidateIndex: r.index }))
      ])
    ],
    candidateResults: results.map(r => ({ index: r.index, status: r.status, checks: r.checks })),
    limitations: [
      "This checks the supplied request data against supplied policy; it does not authenticate the merchant or the origin of that data.",
      "It does not verify chain state, token contract safety, signatures, settlement, or replay protection.",
      "It does not prevent or execute payment. The calling payment flow must enforce this verdict independently.",
      "Use canonical, trusted token/recipient identifiers in the policy; do not trust display names or descriptions.",
    ]
  };
}


/**
 * Create a fail-closed adapter for the x402 TypeScript client's
 * onBeforePaymentCreation hook.
 *
 * Compatible with the x402 v2 hook context: { paymentRequired, selectedRequirements }.
 * No x402 package import is required; the caller supplies an x402Client instance.
 */
function createPayGuardX402Hook({ intent, onDecision } = {}) {
  if (!isRecord(intent)) {
    throw new TypeError("PayGuard x402 adapter requires an explicit intent policy object.");
  }
  if (onDecision !== undefined && typeof onDecision !== "function") {
    throw new TypeError("onDecision must be a function when provided.");
  }

  let trustedIntent;
  try {
    // Snapshot policy at registration so later caller mutations cannot relax it.
    trustedIntent = JSON.parse(JSON.stringify(intent));
  } catch {
    throw new TypeError("PayGuard x402 adapter policy must be JSON-serializable.");
  }

  return async function payGuardBeforePaymentCreation(context) {
    const resourceUrl = context?.paymentRequired?.resource?.url;
    const selected = context?.selectedRequirements;

    const result = evaluatePaymentIntent({
      intent: trustedIntent,
      paymentRequirements: {
        resource: resourceUrl,
        accepts: [selected]
      }
    });
    const approved = result.status === "PASS";

    // Audit callbacks receive detached snapshots, never mutable SDK objects or
    // the decision object used below. A callback failure also fails closed.
    if (onDecision) {
      let selectedSnapshot = null;
      try {
        selectedSnapshot = JSON.parse(JSON.stringify(selected));
      } catch {}
      await onDecision(JSON.parse(JSON.stringify(result)), {
        resourceUrl,
        selectedRequirements: selectedSnapshot
      });
    }

    // REVIEW is not consent. Only a complete PASS may continue to payload creation.
    if (!approved) {
      const reason = `PayGuard ${result.status}: ${result.summary || "Payment did not pass policy checks."}`;
      return { abort: true, reason: reason.slice(0, 1000) };
    }

    return undefined;
  };
}

/**
 * Register PayGuard directly on an x402 TypeScript x402Client.
 * The hook runs before the SDK asks the scheme client to create a payment payload.
 */
function registerPayGuardX402(client, options) {
  if (!client || typeof client.onBeforePaymentCreation !== "function") {
    throw new TypeError("Expected an x402 client with onBeforePaymentCreation().");
  }
  client.onBeforePaymentCreation(createPayGuardX402Hook(options));
  return client;
}



const CALLDATA_INSPECTOR_NAME = "payguard_inspect_calldata";
const CALLDATA_INSPECTOR_DESCRIPTION =
  "Advisory inspection of proposed EVM transaction calldata before signing. " +
  "Detects unlimited ERC-20 allowances, malformed inputs, and policy violations. " +
  "Purely advisory analysis; does not block or broadcast transactions.";

const ADDRESS_SECURITY_NAME = "payguard_check_address_security";
const ADDRESS_SECURITY_DESCRIPTION =
  "Inspect an EVM address on Base using GoPlus Security intelligence. " +
  "Detects phishing, theft/draining attacks, sanctions, blacklists, cybercrime, " +
  "money laundering, and honeypot affiliation. Read-only advisory analysis.";

const ADDRESS_SECURITY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["address"],
  properties: {
    address: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{40}$",
      description: "Target EVM address (20-byte hex)."
    },
    chainId: {
      type: ["string", "number"],
      description: "Blockchain network ID. GoPlus address security currently supports Base Mainnet (8453)."
    }
  }
};

const TOKEN_SECURITY_NAME = "payguard_check_token_security";
const TOKEN_SECURITY_DESCRIPTION =
  "Inspect a Base token contract address using GoPlus Security intelligence. " +
  "Identifies honeypots, malicious taxes, transfer restrictions, mintability, " +
  "and owner balance modification risks. Read-only advisory analysis.";

const TOKEN_SECURITY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["contractAddress"],
  properties: {
    contractAddress: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{40}$",
      description: "Target ERC-20 token contract address (20-byte hex)."
    },
    chainId: {
      type: ["string", "number"],
      description: "Blockchain network ID. GoPlus token security currently supports Base Mainnet (8453)."
    }
  }
};

const CALLDATA_INSPECTOR_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["to"],
  properties: {
    to: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{40}$",
      description: "Target contract or recipient address."
    },
    value: {
      type: "string",
      description: "Native transaction value in wei. Defaults to 0."
    },
    data: {
      type: "string",
      description: "Transaction calldata hex string. Defaults to 0x."
    },
    network: {
      type: "string",
      description: "Optional target network or chain ID."
    },
    policy: {
      type: "object",
      additionalProperties: false,
      description: "Optional security policy constraints to enforce against the transaction.",
      properties: {
        allowedTargets: { type: "array", items: { type: "string" }, description: "Whitelisted target addresses." },
        allowedSpenders: { type: "array", items: { type: "string" }, description: "Whitelisted approval spender addresses." },
        allowedRecipients: { type: "array", items: { type: "string" }, description: "Whitelisted transfer recipient addresses." },
        maxAllowance: { type: "string", description: "Maximum permitted token allowance atomic units." },
        maxTransferAmount: { type: "string", description: "Maximum permitted transfer amount atomic units." },
        maxNativeValue: { type: "string", description: "Maximum permitted native value in wei." }
      }
    }
  }
};

const URL_SENTINEL_NAME = "payguard_analyze_url";
const THREAT_REPORT_NAME = "payguard_prepare_threat_report";
const MAX_URL_INPUT = 4096;
const PAYBOX_OFFICIAL_DOMAINS = ["paybox.sh", "app.paybox.sh", "docs.paybox.sh", "developer.paybox.sh", "api.paybox.sh"];
const BASE_FIRST_PARTY_RECORDS = Object.freeze([
  { organisation: "Coinbase", hostnames: ["www.coinbase.com"], evidence: [{
    source: "Coinbase Help Center: phishing",
    url: "https://help.coinbase.com/en/coinbase/privacy-and-security/avoiding-phishing-and-scams/avoiding-cryptocurrency-scams/phishing",
    statement: "One of the best ways to avoid phishing sites is to always make sure you're accessing https://www.coinbase.com directly."
  }] },
  { organisation: "Coinbase", hostnames: ["help.coinbase.com"], evidence: [{
    source: "Coinbase blog: Security PSA",
    url: "https://www.coinbase.com/blog/security-psa-search-engine-phishing",
    statement: "...you can find other ways to contact us at help.coinbase.com."
  }] },
  { organisation: "Base", hostnames: ["docs.base.org"], evidence: [{
    source: "Base documentation home",
    url: "https://docs.base.org/",
    statement: "Base documentation is published at docs.base.org."
  }] },
  { organisation: "Base", hostnames: ["base.org", "www.base.org", "bridge.base.org"], evidence: [{
    source: "Base blog: Open Sourcing Base’s Contracts and Frontend",
    url: "https://www.base.org/blog/open-sourcing-bases-contracts-and-frontend",
    statement: "We have also open sourced all of Base’s web properties including base.org, docs.base.org, and bridge.base.org."
  }, {
    source: "Base homepage (first-party publication host)",
    url: "https://www.base.org/",
    statement: "Base’s first-party publication, including the blog post above, is served from www.base.org, the homepage of Base’s web properties."
  }] }
]);
const BASE_LINKED_SERVICE_HOSTNAMES = Object.freeze(["mainnet.base.org", "sepolia.base.org", "basescan.org", "sepolia.basescan.org"]);
const BASE_UNREVIEWED_REFERENCE_HOSTNAMES = Object.freeze([
  "api.base.org", "learn.base.org", "status.base.org",
  "ecosystem.base.org", "builder.base.org", "developer.base.org", "coinbase.com", "wallet.coinbase.com"
]);
const BASE_REFERENCE_HOSTNAMES = Object.freeze([
  ...new Set([...BASE_FIRST_PARTY_RECORDS.flatMap(record => record.hostnames), ...BASE_LINKED_SERVICE_HOSTNAMES, ...BASE_UNREVIEWED_REFERENCE_HOSTNAMES])
]);
const BASE_OFFICIAL_DOMAINS = Object.freeze(BASE_FIRST_PARTY_RECORDS.flatMap(record => record.hostnames));

function resolvePluginDomainIdentity({ hostname, reputation, verdict }) {
  const host = String(hostname || "").toLowerCase();
  const risk = ["KNOWN_MALICIOUS", "SUSPICIOUS", "SUSPICIOUS_LOOKALIKE", "HIGH_RISK", "RISK_DETECTED", "PHISHING", "BLOCKED"];
  if (reputation?.matched === true || reputation?.status === "MATCH" || risk.includes(String(verdict || "").toUpperCase())) {
    return { status: "WITHHELD_SECURITY_EVIDENCE", hostname: host || null, organisation: null,
      basis: "Security evidence takes precedence. No domain identity is asserted while it stands.", evidence: [] };
  }
  const official = BASE_FIRST_PARTY_RECORDS.find(record => record.hostnames.includes(host));
  if (official) return { status: "OFFICIAL_DOMAIN_VERIFIED", hostname: host, organisation: official.organisation,
    basis: "This exact hostname is named by " + official.organisation + "'s first-party channel. This verifies the named domain only, not the safety of the page.",
    evidence: official.evidence.map(item => ({ ...item })) };
  if (BASE_LINKED_SERVICE_HOSTNAMES.includes(host)) return {
    status: "FIRST_PARTY_LINKED_SERVICE", hostname: host, organisation: "Base",
    basis: "This exact hostname is linked by Base documentation as an ecosystem service. This does not establish domain ownership or website safety.",
    evidence: [{ source: "Base documentation home", url: "https://docs.base.org/",
      statement: "Base documentation lists " + host + " as an RPC endpoint or block explorer. This is an ecosystem reference, not a claim that Base owns this domain." }]
  };
  if (BASE_UNREVIEWED_REFERENCE_HOSTNAMES.includes(host)) return {
    status: "KNOWN_REFERENCE_UNREVIEWED", hostname: host, organisation: host.endsWith("coinbase.com") ? "Coinbase" : "Base",
    basis: "Listed as a known Base/Coinbase hostname, but first-party evidence is not attached to this exact hostname. Not marked verified.", evidence: []
  };
  return { status: "NOT_ESTABLISHED", hostname: host || null, organisation: null,
    basis: "No first-party source names this exact hostname.", evidence: [] };
}

const BIDI_CONTROL_CHARS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/;

function findBidiControls(str) {
  if (typeof str !== "string") return [];
  const found = [];
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code === 0x061C || code === 0x200E || code === 0x200F ||
       (code >= 0x202A && code <= 0x202E) ||
       (code >= 0x2066 && code <= 0x2069)) {
      found.push("U+" + code.toString(16).toUpperCase().padStart(4, "0"));
    }
  }
  return [...new Set(found)];
}

const URL_SHORTENERS = new Set([
  "bit.ly", "t.co", "tinyurl.com", "tiny.cc", "cutt.ly", "rebrand.ly",
  "is.gd", "rb.gy", "ow.ly", "buff.ly", "lnkd.in", "shorturl.at"
]);
const SENSITIVE_QUERY_KEYS = /^(token|access_token|refresh_token|api_?key|key|secret|password|pass|signature|sig|auth|authorization|session|code|seed|mnemonic|private_?key|recovery_?phrase)$/i;
const WALLET_SECRET_TERMS = /(seed.?phrase|recovery.?phrase|mnemonic|private.?key|import.?wallet|restore.?wallet|validate.?wallet|verify.?wallet|sync.?wallet|wallet.?verification|secret.?phrase)/i;

const URL_SENTINEL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["url"],
  properties: {
    url: { type: "string", minLength: 1, maxLength: MAX_URL_INPUT, description: "The full website URL or hostname to inspect. This tool parses but never opens or fetches the submitted URL." },
    expectedDomain: { type: "string", maxLength: 253, description: "Optional trusted domain from an independent source, such as an official bookmark. Do not derive this from the URL being checked." },
    trustedDomains: { type: "array", maxItems: 30, items: { type: "string", maxLength: 253 }, description: "Optional trusted-domain allowlist supplied by the user or trusted configuration, independently of the submitted URL." },
    checkReputation: { type: "boolean", description: "Explicitly opt in to PhishTank phishing and URLhaus malware reputation lookups. Each provider requires its own server-side key; query parameters are withheld and sensitive path segments are redacted." },
    checkDomainIntelligence: { type: "boolean", description: "Optional. Also run read-only RDAP, DNS, TLS and Certificate Transparency lookups for the hostname. Only the hostname is contacted for DNS/TLS; the submitted URL is never fetched." },
    checkThreatIntelligence: { type: "boolean", description: "Multi-source threat-intelligence lookup runs by default. Set false only to skip it; a skipped lookup is reported as NOT_REQUESTED, never as clean." }
  }
};

const THREAT_REPORT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["url"],
  properties: {
    url: { type: "string", minLength: 1, maxLength: MAX_URL_INPUT },
    expectedDomain: { type: "string", maxLength: 253 },
    trustedDomains: { type: "array", maxItems: 30, items: { type: "string", maxLength: 253 } },
    checkReputation: { type: "boolean" },
  }
};

function urlToolInput(input) {
  return isRecord(input) && typeof input.url === "string" &&
    input.url.length > 0 && input.url.length <= MAX_URL_INPUT &&
    input.url.trim() === input.url;
}

function parseUrlInput(raw) {
  if (typeof raw !== "string" || !raw.trim() || raw.length > MAX_URL_INPUT) return null;
  const value = raw.trim();
  try {
    // For a bare domain, assume HTTPS. Explicit non-HTTP schemes are rejected below.
    // Preserve explicit HTTP(S) URLs. Treat host:port as a hostname, not a custom scheme.
    // Other explicit schemes (javascript:, data:, file:, ftp:, etc.) are rejected below.
    const hasWebScheme = /^https?:\/\//i.test(value);
    const looksLikeHostPort = /^[^/?#]+:\d+(?:[/?#]|$)/.test(value) && !value.includes("://");
    const hasOtherScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/i.test(value) && !looksLikeHostPort;
    const candidate = hasWebScheme || hasOtherScheme ? value : "https://" + value;
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { parsed: null, scheme: parsed.protocol };
    if (!parsed.hostname) return null;
    return { parsed, scheme: parsed.protocol };
  } catch {
    return null;
  }
}

function normalizeTrustedDomain(raw) {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 253) return null;
  const value = raw.trim();
  try {
    const parsed = new URL(/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value) ? value : "https://" + value);
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
        parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) return null;
    return parsed.hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return null;
  }
}

function hostnameMatches(host, trusted) {
  if (typeof host !== "string" || typeof trusted !== "string") return false;
  const h = host.toLowerCase().replace(/\.$/, "");
  const t = trusted.toLowerCase().replace(/\.$/, "");
  return h === t || h.endsWith("." + t);
}

function registrableGuess(host) {
  const labels = host.toLowerCase().replace(/\.$/, "").split(".");
  if (labels.length <= 2) return labels.join(".");
  const lastTwo = labels.slice(-2).join(".");
  const compoundSuffixes = new Set(["co.uk","org.uk","ac.uk","gov.uk","com.au","net.au","org.au","edu.au","co.nz","net.nz","org.nz","co.jp","ne.jp","or.jp","co.kr","or.kr","com.br","net.br","org.br","com.sg","com.my","com.ph","com.tr","com.mx","com.ar","com.tw","com.hk","co.in","firm.in","net.in","org.in","gen.in","ind.in","co.za","org.za","net.za","com.cn","com.ua","com.pl"]);
  return compoundSuffixes.has(lastTwo) && labels.length >= 3 ? labels.slice(-3).join(".") : lastTwo;
}

function editDistanceAtMostOne(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 1) return 2;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    edits++;
    if (edits > 1) return 2;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  if (i < a.length || j < b.length) edits++;
  return edits > 1 ? 2 : edits;
}


const KNOWN_BRAND_DOMAINS = Object.freeze([
  ["Apple","apple.com"],["Microsoft","microsoft.com"],["Google","google.com"],
  ["Amazon","amazon.com"],["PayPal","paypal.com"],["Coinbase","coinbase.com"],
  ["MetaMask","metamask.io"],["Uniswap","uniswap.org"],["Ledger","ledger.com"],
  ["Trezor","trezor.io"],["Binance","binance.com"],["OpenAI","openai.com"],
  ["Robinhood","robinhood.com"],["BlackRock","blackrock.com"],["Visa","visa.com"],
  ["Mastercard","mastercard.com"],["NVIDIA","nvidia.com"],["Stripe","stripe.com"],
  ["Kraken","kraken.com"],["OpenSea","opensea.io"],["Phantom","phantom.app"],
  ["Trust Wallet","trustwallet.com"],["JPMorgan","jpmorganchase.com"]
]);

const CONFUSABLE_LATIN = Object.freeze({
  "а":"a","ɑ":"a","α":"a","в":"b","Ь":"b","с":"c","ϲ":"c","ԁ":"d","е":"e","ε":"e",
  "ё":"e","ғ":"f","һ":"h","н":"h","і":"i","ι":"i","ј":"j","к":"k","κ":"k","м":"m",
  "ո":"n","п":"n","о":"o","ο":"o","р":"p","ρ":"p","ѕ":"s","т":"t","τ":"t","υ":"u",
  "ѵ":"v","х":"x","χ":"x","у":"y","ӏ":"l","ⅼ":"l","０":"0","１":"1"
});

function foldConfusables(value) {
  let normalized = String(value || "").normalize("NFKC").toLowerCase();
  for (const [confusable, latin] of Object.entries(CONFUSABLE_LATIN)) {
    normalized = normalized.replaceAll(confusable, latin);
  }
  return normalized;
}

function detectKnownBrandLookalikes(host, rawHost) {
  const findings = [];
  const root = registrableGuess(host);
  const rootLabel = root.split(".")[0];
  const rawRoot = rawHost ? registrableGuess(foldConfusables(rawHost)) : "";
  const rawLabel = rawRoot ? rawRoot.split(".")[0] : "";
  for (const [brand, officialDomain] of KNOWN_BRAND_DOMAINS) {
    const officialLabel = officialDomain.split(".")[0];
    if (hostnameMatches(host, officialDomain)) continue;
    const embeddedHost = host.includes("." + officialDomain + ".") ||
      host.startsWith(officialDomain + ".") ||
      host.split(".").some(label => label === officialLabel + "-login" ||
        label === officialLabel + "-verify" || label === officialLabel + "-support" ||
        label === "login-" + officialLabel || label === "verify-" + officialLabel);
    const typo = rootLabel !== officialLabel && editDistanceAtMostOne(rootLabel, officialLabel) === 1;
    const confusable = rawLabel === officialLabel && /[^\x00-\x7f]/i.test(rawHost || "");
    if (embeddedHost || typo || confusable) {
      findings.push({
        brand,
        reference_domain: officialDomain,
        matched_host: host,
        reason: embeddedHost ? "BRAND_DOMAIN_EMBEDDED_IN_UNRELATED_HOST" :
          confusable ? "UNICODE_CONFUSABLE_BRAND_DOMAIN" : "POSSIBLE_BRAND_TYPOSQUAT"
      });
    }
  }
  return findings.slice(0, 5);
}

function extractUrlHostRaw(raw) {
  const match = raw.match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/?#]*)/);
  if (!match) return "";
  const withoutUser = match[1].slice(match[1].lastIndexOf("@") + 1);
  if (withoutUser.startsWith("[")) return withoutUser.split("]")[0] + "]";
  return withoutUser.split(":")[0].toLowerCase();
}

function isIpHost(host) {
  const h = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  const ipv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(h) &&
    h.split(".").every(part => Number(part) >= 0 && Number(part) <= 255);
  const ipv6 = h.includes(":") && /^[0-9a-f:.]+$/i.test(h);
  return ipv4 || ipv6;
}

function redactUrl(raw) {
  const parsedInfo = parseUrlInput(raw);
  if (!parsedInfo || !parsedInfo.parsed) return "[invalid URL omitted]";
  const parsed = parsedInfo.parsed;
  parsed.username = "";
  parsed.password = "";
  parsed.hash = "";
  // Hide likely capability/reset/session tokens embedded in path segments too.
  parsed.pathname = parsed.pathname.split("/").map(segment => {
    let decoded = segment;
    try { decoded = decodeURIComponent(segment); } catch { /* Length rule still protects opaque segments. */ }
    if (segment.length > 32 || /(?:token|secret|session|reset|recovery|private.?key|signature|auth.?code|invite.?code)/i.test(decoded)) {
      return "[REDACTED]";
    }
    return segment;
  }).join("/");
  for (const key of [...parsed.searchParams.keys()]) {
    parsed.searchParams.set(key, SENSITIVE_QUERY_KEYS.test(key) ? "[REDACTED]" : "[VALUE REDACTED]");
  }
  return parsed.toString();
}

function reputationLookupUrl(parsed) {
  const lookup = new URL(parsed.toString());
  lookup.username = "";
  lookup.password = "";
  lookup.hash = "";
  // Query strings can contain session tokens, signed URLs, private identifiers, or other secrets.
  lookup.search = "";
  // Privacy preservation: Redact sensitive or high-entropy path segments (reset tokens, invite codes, API keys)
  // before transmitting to external reputation provider, or truncate to origin if path contains secret indicators.
  const segments = lookup.pathname.split("/").map(segment => {
    let decoded = segment;
    try { decoded = decodeURIComponent(segment); } catch {}
    if (segment.length > 32 || /(?:token|secret|session|reset|recovery|private.?key|signature|auth.?code|invite.?code)/i.test(decoded)) {
      return "[REDACTED]";
    }
    return segment;
  });
  lookup.pathname = segments.join("/");
  return lookup.toString();
}

const PHISHTANK_CACHE_TTL_MS = 5 * 60 * 1000;
const PHISHTANK_CACHE_MAX_ENTRIES = 500;
const phishTankCache = new Map();

function phishTankFlag(value) {
  return value === true || value === 1 || value === "1" || value === "true" || value === "yes" || value === "y";
}

function cachePhishTankResult(key, result, now = Date.now()) {
  if (result.status !== "MATCH" && result.status !== "NO_MATCH") return;
  if (phishTankCache.size >= PHISHTANK_CACHE_MAX_ENTRIES) {
    const oldestKey = phishTankCache.keys().next().value;
    if (oldestKey !== undefined) phishTankCache.delete(oldestKey);
  }
  phishTankCache.set(key, { result, expiresAt: now + PHISHTANK_CACHE_TTL_MS });
}

async function queryPhishTank(parsed, apiKey, fetchImpl) {
  const lookupScope = "origin_and_redacted_path_without_query";
  if (!apiKey) return { provider: "PhishTank", status: "NOT_CONFIGURED", lookupScope };
  if (typeof fetchImpl !== "function") return { provider: "PhishTank", status: "UNAVAILABLE", lookupScope };

  const lookupUrl = reputationLookupUrl(parsed);
  const canCache = typeof globalThis.fetch === "function" && fetchImpl === globalThis.fetch;
  if (canCache) {
    const cached = phishTankCache.get(lookupUrl);
    if (cached && cached.expiresAt > Date.now()) return { ...cached.result, cache: "HIT" };
    if (cached) phishTankCache.delete(lookupUrl);
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let response;
    try {
      response = await fetchImpl("https://checkurl.phishtank.com/checkurl/", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "accept": "application/json", "user-agent": "PayGuard URL Sentinel/1.0" },
        body: new URLSearchParams({ url: lookupUrl, format: "json", app_key: apiKey }).toString(),
        signal: controller.signal,
        redirect: "manual"
      });
    } finally { clearTimeout(timer); }
    if (!response || !response.ok || (response.status >= 300 && response.status < 400)) {
      return { provider: "PhishTank", status: "UNAVAILABLE", lookupScope };
    }
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > 128_000) return { provider: "PhishTank", status: "UNAVAILABLE", lookupScope };
    const data = JSON.parse(text);
    const result = data && data.results && typeof data.results === "object" ? data.results : null;
    if (!result || !["boolean", "string", "number"].includes(typeof result.in_database)) return { provider: "PhishTank", status: "UNAVAILABLE", lookupScope };
    const inDatabase = phishTankFlag(result.in_database);
    if (!inDatabase) {
      const cleanResult = { provider: "PhishTank", status: "NO_MATCH", lookupScope };
      if (canCache) cachePhishTankResult(lookupUrl, cleanResult);
      return cleanResult;
    }
    const verified = phishTankFlag(result.verified);
    const valid = phishTankFlag(result.valid);
    if (verified && valid) {
      const match = { provider: "PhishTank", status: "MATCH", lookupScope, verified: true, valid: true, phishId: Number.isInteger(Number(result.phish_id)) && Number(result.phish_id) > 0 ? Number(result.phish_id) : null };
      if (canCache) cachePhishTankResult(lookupUrl, match);
      return match;
    }
    return { provider: "PhishTank", status: "REVIEW", lookupScope, verified, valid };
  } catch {
    return { provider: "PhishTank", status: "UNAVAILABLE", lookupScope };
  }
}
function aggregateReputationProviders(providers) {
  const configured = providers.filter(provider => provider.status !== "NOT_CONFIGURED");
  const matches = configured.filter(provider => provider.status === "MATCH");
  const status = matches.length ? "MATCH" :
    configured.length === 0 ? "NOT_CONFIGURED" :
    configured.every(provider => provider.status === "NO_MATCH") ? "NO_MATCH" :
    configured.some(provider => provider.status === "NO_MATCH" || provider.status === "REVIEW") ? "PARTIAL" :
    "UNAVAILABLE";
  return {
    status,
    provider: providers.filter(provider => provider.status !== "NOT_CONFIGURED").map(provider => provider.provider).join(" + ") || null,
    providers,
    sources: matches.map(provider => provider.provider),
    matched: matches.length > 0,
    threatTypes: providers.flatMap(provider => Array.isArray(provider.threatTypes) ? provider.threatTypes : []),
    lookupScope: "origin_and_redacted_path_without_query",
    note: status === "NO_MATCH"
      ? "All configured reputation providers returned no match. This does not establish that the domain is legitimate."
      : status === "MATCH"
        ? "At least one provider returned a confirmed threat match."
        : "Provider unavailability or incomplete coverage is not a clean result."
  };
}

/**
 * Analyzes user-provided URL text without opening the URL or contacting that host.
 * Optional PhishTank and URLhaus lookups contact only their fixed provider endpoints
 * and run only when checkReputation=true and their respective server-side keys exist.
 */
async function analyzeUrlSecurity(input, options = {}) {
  const checks = [];
  const addUrlCheck = (id, severity, detail, status = "warning") => checks.push({ id, severity, status, detail });

  if (!urlToolInput(input)) {
    return {
      verdict: "UNVERIFIED", riskLevel: "UNKNOWN", hostname: null, displayedUrl: "[invalid URL omitted]",
      summary: "Provide one valid URL or hostname, no longer than " + MAX_URL_INPUT + " characters.",
      checks: [{ id: "input", severity: "high", status: "fail", detail: "Missing, malformed, or oversized URL input." }],
      reputation: { status: "NOT_REQUESTED", threatTypes: [] },
      recommendation: "Do not share seed phrases, private keys, passwords, or recovery codes with any website.",
      paymentExecuted: false, urlFetched: false
    };
  }

  // Check for Unicode Bidirectional (Bidi) override controls in original raw URL
  const bidiControlsInInput = findBidiControls(input.url);
  if (bidiControlsInInput.length > 0) {
    addUrlCheck(
      "unicode_bidi_override",
      "high",
      "The URL contains Unicode bidirectional formatting control characters (" + bidiControlsInInput.join(", ") + "). " +
      "These characters can visually reorder text to spoof legitimate domains or obscure executable paths.",
      "fail"
    );
  }

  const parsedInfo = parseUrlInput(input.url);
  if (!parsedInfo || !parsedInfo.parsed) {
    const scheme = parsedInfo && parsedInfo.scheme ? parsedInfo.scheme : "unknown";
    const syntaxChecks = [...checks, { id: "url_syntax", severity: "high", status: "fail", detail: "Unsupported or malformed URL scheme: " + scheme }];
    return {
      verdict: "SUSPICIOUS", riskLevel: "HIGH", hostname: null, displayedUrl: "[URL not opened]",
      summary: "This URL could not be safely parsed as an HTTP or HTTPS web address.",
      checks: syntaxChecks,
      reputation: { status: "NOT_REQUESTED", threatTypes: [] },
      recommendation: "Do not proceed to wallet connection, payment, or credential entry. Verify the address independently.",
      paymentExecuted: false, urlFetched: false
    };
  }

  const parsed = parsedInfo.parsed;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");

  const shownUrl = redactUrl(input.url);
  // Emit neutral primary findings for checks that completed successfully.
  // These are evidence records, not a positive safety or ownership verdict.
  addUrlCheck("url_syntax_valid", "info", "The submitted URL parsed successfully as an HTTP or HTTPS address.", "observed");
  addUrlCheck("hostname_format_valid", "info", "The hostname is syntactically valid and was extracted for analysis.", "observed");
  if (parsed.protocol === "https:") {
    addUrlCheck("https_scheme_present", "info", "The submitted URL uses HTTPS. Transport encryption alone does not establish site legitimacy.", "observed");
  }
  const expectedDomain = input.expectedDomain ? normalizeTrustedDomain(input.expectedDomain) : null;
  const suppliedTrustedDomains = Array.isArray(input.trustedDomains)
    ? input.trustedDomains.map(normalizeTrustedDomain).filter(Boolean).slice(0, 30)
    : [];
  const trustedDomains = [...new Set([...suppliedTrustedDomains, ...(expectedDomain ? [expectedDomain] : [])])];

  if (parsed.username || parsed.password) {
    addUrlCheck("embedded_credentials", "high", "The URL contains username/password information before the host. This is a common URL-deception pattern; credentials were removed from the displayed report.");
  }
  if (parsed.protocol === "http:") {
    addUrlCheck("unencrypted_http", "medium", "The site uses HTTP rather than HTTPS. This does not prove fraud, but it is unsuitable for entering wallet secrets or payment credentials.");
  }
  if (parsed.port && parsed.port !== "80" && parsed.port !== "443") {
    addUrlCheck("nonstandard_port", "medium", "The URL uses a non-default port (" + parsed.port + "). Verify it through an independent trusted source.");
  }
  if (isIpHost(host)) {
    addUrlCheck("ip_literal_host", "medium", "The URL points directly to an IP address instead of a normal domain. Treat wallet and payment pages at such addresses cautiously.");
  }
  if (host.split(".").some(label => label.startsWith("xn--"))) {
    addUrlCheck("idn_punycode", "medium", "The hostname contains an internationalized/punycode label. Inspect the rendered domain carefully for lookalike characters.");
  }
  if (URL_SHORTENERS.has(host)) {
    addUrlCheck("shortened_url", "medium", "This is a URL-shortening service. The final destination is not visible from the supplied URL and was not opened.");
  }
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    addUrlCheck("local_or_internal_hostname", "medium", "This URL uses a local or internal hostname, not an ordinary public website.");
  }

  if (trustedDomains.length) {
    const matched = trustedDomains.some(domain => hostnameMatches(host, domain));
    if (matched) {
      addUrlCheck("trusted_domain_match", "info", "The hostname matches a separately supplied expected-domain reference. This is contextual evidence only; it does not verify the website, its content, or its safety.", "observed");
    } else {
      addUrlCheck("trusted_domain_mismatch", "high", "The hostname does not match any independently supplied trusted domain. Do not assume this is the expected service.");
      const hostRoot = registrableGuess(host);
      const near = trustedDomains.find(domain => {
        const trustedRoot = registrableGuess(domain);
        return trustedRoot.length >= 7 && hostRoot.length >= 7 &&
          editDistanceAtMostOne(hostRoot, trustedRoot) <= 1;
      });
      if (near) addUrlCheck("possible_lookalike_domain", "high", "The hostname is one character away from trusted domain " + near + ". This may be a lookalike; it is not proof of malicious intent.");
    }
  }

  // Exact hostname only: a suffix match would make every subdomain of a listed domain "official".
  const exactHost = host.toLowerCase().replace(/\.$/, "");
  const isBaseReference = BASE_REFERENCE_HOSTNAMES.includes(exactHost);
  if (isBaseReference) {
    addUrlCheck("base_infrastructure_reference", "info", "The exact hostname is on the known Base/Coinbase reference list. This is a reference only. It does not verify ownership, page content or website safety.", "observed");
  }

  // Detect impersonation / typosquatting of Base official infrastructure
  const flattenedHostForBase = host.replace(/[.-]/g, "");
  const isBaseLookalike = !isBaseReference && (
    editDistanceAtMostOne(host, "base.org") <= 1 ||
    host === "bases.org" ||
    host === "base-org.xyz" ||
    host.endsWith(".bases.org") ||
    (flattenedHostForBase.includes("baseorg") && !host.endsWith(".base.org")) ||
    (flattenedHostForBase.includes("basescan") && !host.endsWith("basescan.org")) ||
    ((flattenedHostForBase.includes("basebridge") || flattenedHostForBase.includes("claimbase") || flattenedHostForBase.includes("airdropbase")) && !isBaseReference)
  );

  if (isBaseLookalike) {
    addUrlCheck(
      "base_ecosystem_impersonation",
      "high",
      "The hostname mimics or typosquats official Base infrastructure (such as base.org or basescan.org), but is NOT on the verified official domain registry. This is a common phishing/drainer attack vector. Verify through official channels before connecting.",
      "fail"
    );
  }
  const officialPayboxHost = PAYBOX_OFFICIAL_DOMAINS.includes(host);
  const flattenedHost = host.replace(/[.-]/g, "");
  if (flattenedHost.includes("paybox") && !officialPayboxHost) {
    addUrlCheck("possible_paybox_impersonation", "high", "The hostname contains the PayBox brand but is not on the known official PayBox domain list. Verify the domain using an independent official source.");
  }

  const rawHost = extractUrlHostRaw(input.url);
  const knownBrandLookalikes = detectKnownBrandLookalikes(host, rawHost);
  if (knownBrandLookalikes.length) {
    const brands = knownBrandLookalikes.map(item => item.brand).join(", ");
    addUrlCheck(
      "known_brand_impersonation",
      "high",
      "The hostname resembles or embeds a known brand domain (" + brands + ") without matching its recorded official domain. This is an impersonation warning, not proof that the site is malicious.",
      "fail"
    );
  }
  if (/[^\x00-\x7F]/.test(rawHost) && !checks.some(c => c.id === "idn_punycode")) {
    addUrlCheck("unicode_hostname", "medium", "The URL contains Unicode characters in its hostname, which can be used for visual impersonation.");
  }


  // Detect Unicode compatibility / confusable characters in raw hostname
  const rawHostForNorm = extractUrlHostRaw(input.url);
  if (rawHostForNorm) {
    const nfkcHost = rawHostForNorm.normalize("NFKC").toLowerCase();
    if (nfkcHost !== rawHostForNorm.toLowerCase() || nfkcHost !== host) {
      addUrlCheck(
        "unicode_compatibility_confusable",
        "high",
        "The hostname contains full-width, compatibility, or confusable Unicode characters that alter domain interpretation after NFKC normalization.",
        "fail"
      );
    }
  }

  const sensitiveUrlText = parsed.pathname + "?" + parsed.searchParams.toString();
  if (WALLET_SECRET_TERMS.test(sensitiveUrlText)) {
    addUrlCheck("wallet_secret_language", "high", "The URL contains terms often associated with wallet recovery or secret entry. URL text alone cannot prove what the page asks for. Never enter a seed/recovery phrase or private key on a website.");
  }

  for (const key of ["url", "redirect", "redirect_uri", "return", "return_to", "next", "continue", "target", "dest"]) {
    const value = parsed.searchParams.get(key);
    if (!value || !/^https?:\/\//i.test(value)) continue;
    try {
      const destination = new URL(value);
      if (destination.hostname && !hostnameMatches(destination.hostname.toLowerCase(), host) &&
          !hostnameMatches(host, destination.hostname.toLowerCase())) {
        addUrlCheck("external_redirect_parameter", "low", "A query parameter contains a different external destination. Redirects can be legitimate, but verify the final destination before continuing.");
        break;
      }
    } catch { /* Ignore malformed nested redirect values; the primary URL is still checked. */ }
  }

  const shouldCheckReputation = input.checkReputation === true;
  let reputation = {
    status: shouldCheckReputation ? "NOT_CONFIGURED" : "NOT_REQUESTED",
    threatTypes: [],
    providers: [],
    provider: null,
    matched: false,
    lookupScope: "origin_and_redacted_path_without_query"
  };
  if (shouldCheckReputation) {
    const phishTankKey = typeof options.phishTankApiKey === "string"
      ? options.phishTankApiKey.trim()
      : (typeof process !== "undefined" && process?.env && typeof process.env.PHISHTANK_API_KEY === "string"
        ? process.env.PHISHTANK_API_KEY.trim() : "");
    const urlhausKey = typeof options.urlhausAuthKey === "string" ? options.urlhausAuthKey.trim() : undefined;
    const fetchImpl = options.fetchImpl || (typeof fetch === "function" ? fetch : null);
    const providerResults = await Promise.all([
      queryPhishTank(parsed, phishTankKey, fetchImpl),
      queryUrlhaus(parsed, { authKey: urlhausKey, fetchImpl })
    ]);
    reputation = aggregateReputationProviders(providerResults);
    if (reputation.status === "MATCH") {
      addUrlCheck(
        "threat_intelligence_match",
        "critical",
        "Threat intelligence returned a confirmed match from: " + reputation.sources.join(", ") + "."
      );
    } else if (reputation.status === "NO_MATCH") {
      addUrlCheck(
        "threat_intelligence_no_match",
        "info",
        "No exact match was returned by the configured reputation providers for the redacted URL scope. Absence of a match does not establish domain legitimacy or page safety.",
        "observed"
      );
    } else if (reputation.status === "NOT_CONFIGURED") {
      addUrlCheck(
        "threat_intelligence_not_configured",
        "info",
        "Reputation lookup was requested, but PHISHTANK_API_KEY and URLHAUS_AUTH_KEY are not configured on the server.",
        "unknown"
      );
    } else {
      addUrlCheck(
        reputation.status === "UNAVAILABLE"
          ? "threat_intelligence_unavailable"
          : "threat_intelligence_incomplete",
        "info",
        "Threat-intelligence coverage is incomplete or unavailable. This URL is not verified.",
        "unknown"
      );
    }
  }

  const highSignal = checks.some(c => c.severity === "critical" || c.severity === "high");
  const mediumCount = checks.filter(c => c.severity === "medium").length;
  const trustedMatched = checks.some(c => c.id === "trusted_domain_match");
  let verdict, riskLevel, summary, recommendation;
  if (reputation.status === "MATCH") {
    verdict = "KNOWN_MALICIOUS"; riskLevel = "CRITICAL";
    summary = "Threat intelligence reports this URL as malicious or unsafe.";
    recommendation = "Do not open the link, connect a wallet, sign a message, pay, or enter credentials. Report it through a verified security channel.";
  } else if (highSignal || mediumCount >= 2) {
    verdict = "SUSPICIOUS"; riskLevel = highSignal ? "HIGH" : "MEDIUM";
    summary = "One or more warning signs were detected. This URL has not been proven fraudulent, but it should not be trusted without independent verification.";
    recommendation = "Do not connect a wallet, sign a transaction, pay, or enter secrets until you verify the exact domain through an independent source. Never enter a seed phrase or private key.";
  } else if (mediumCount > 0 || checks.some(c => c.severity === "low")) {
    verdict = "CAUTION"; riskLevel = "MEDIUM";
    summary = "Some caution signals were detected. Review the findings before proceeding.";
    recommendation = "Confirm the domain independently and do not reveal wallet recovery information.";
  } else if (reputation.status === "NO_MATCH") {
    verdict = "UNVERIFIED"; riskLevel = "UNKNOWN";
    summary = "No exact match was returned by the configured reputation providers for this redacted URL scope. This does not establish domain legitimacy or page safety; the URL remains unverified.";
    recommendation = "Verify the exact domain independently before connecting a wallet, approving a transaction, or entering sensitive information. Never enter a seed phrase or private key.";
  } else if (trustedMatched) {
    verdict = "UNVERIFIED"; riskLevel = "UNKNOWN";
    summary = "The hostname matches a separately supplied expected-domain reference. That comparison is contextual only and does not establish domain ownership, website legitimacy, or page safety; the URL remains UNVERIFIED / UNKNOWN.";
    recommendation = "Verify the exact domain and the page independently before connecting a wallet, signing, paying, or entering sensitive information. Never enter a seed phrase or private key.";
  } else {
    verdict = "UNVERIFIED"; riskLevel = "UNKNOWN";
    summary = "No strong local warning signal was found, but this URL has not been verified against a threat-intelligence service or independently trusted domain.";
    recommendation = "Verify the exact domain independently. Never enter a seed phrase, private key, or recovery phrase on a website.";
  }

  let statusCategory;
  if (reputation.status === "MATCH" || highSignal || isBaseLookalike) {
    statusCategory = "HIGH RISK";
  } else if (verdict === "SUSPICIOUS" || verdict === "CAUTION") {
    statusCategory = "SUSPICIOUS";
  } else {
    statusCategory = "UNVERIFIED";
  }

  const domainIdentity = resolvePluginDomainIdentity({ hostname: host, reputation, verdict });
  const isFirstPartyVerified = domainIdentity.status === "OFFICIAL_DOMAIN_VERIFIED";
  const isFirstPartyBaseDomain = isFirstPartyVerified && domainIdentity.organisation === "Base";
  // Exact first-party Base hostnames qualify for SAFE only when the URL has no
  // malicious, suspicious, or caution verdict. Identity never suppresses warnings.
  if (isFirstPartyBaseDomain && verdict === "UNVERIFIED") {
    verdict = "SAFE";
    riskLevel = "LOW";
    statusCategory = "SAFE";
    summary = "This exact hostname is named by Base’s first-party publication as an official Base web property and is marked SAFE under the Base first-party domain policy. This confirms hostname identity only; local URL findings and reputation coverage remain visible, and malicious or lookalike signals take precedence.";
    recommendation = "This is an exact Base first-party web property. Review URL-specific findings before entering credentials or connecting a wallet; never share a seed phrase or private key.";
    addUrlCheck("first_party_base_domain_safe_policy", "info",
      "SAFE under Base’s first-party domain policy because this exact hostname is documented by Base’s own channel. This is not a guarantee that every page or interaction is safe.",
      "pass");
  }

  return {
    verdict, riskLevel, statusCategory,
    isOfficialBaseProject: isFirstPartyVerified,
    referenceListed: isBaseReference,
    domainIdentity,
    isBaseImpersonation: isBaseLookalike, hostname: host, displayedUrl: shownUrl, summary, checks, reputation,
    recommendation,
    privacy: {
      urlOpened: false,
      externalLookupPerformed: Array.isArray(reputation.providers) && reputation.providers.some(provider => provider.status !== "NOT_CONFIGURED"),
      queryParametersSentToReputationProvider: false,
      reputationProviders: Array.isArray(reputation.providers) ? reputation.providers.map(provider => ({ provider: provider.provider, status: provider.status })) : [],
      pathSegmentsRedactedForReputationProvider: true
    },
    paymentExecuted: false,
    limitations: [
      "This analyzer never opens, visits, or downloads content from the submitted URL.",
      "URL heuristics can produce false positives and false negatives; only a threat-intelligence match is reported as a known threat.",
      "A no-match reputation result does not prove that a website is legitimate.",
      "This tool does not ask for, process, or need a seed phrase, private key, password, or wallet secret.",
      "The verdict is advisory. It does not enforce a block in PayBox's payment/signing flow."
    ]
  };
}

async function prepareThreatReport(input, options = {}) {
  const analysis = await analyzeUrlSecurity(input, options);
  // Never copy free-form notes into a shareable report: automatic redaction cannot reliably detect every seed phrase or credential format.
  return {
    schemaVersion: "payguard-threat-report-v1",
    reportStatus: "DRAFT_NOT_SUBMITTED",
    createdAt: new Date().toISOString(),
    subject: { hostname: analysis.hostname, url: analysis.displayedUrl },
    verdict: analysis.verdict,
    riskLevel: analysis.riskLevel,
    summary: analysis.summary,
    findings: analysis.checks,
    reputation: analysis.reputation,
    submission: {
      status: "NOT_SUBMITTED",
      reason: "No verified PayBox threat-reporting endpoint is configured in this plugin. Review and export this report; submit only through an official, verified route.",
      automaticNotificationSent: false
    },
    safetyNotes: [
      "URL query parameter values and embedded credentials are redacted in the report URL.",
      "Free-form notes are excluded from this report to reduce accidental secret disclosure.",
      "Before filing a separate external report, remove seed phrases, private keys, login codes, and unrelated personal data.",
      "A report is an allegation for investigation, not proof that a person or domain is malicious."
    ]
  };
}


/**
 * Advisory tool to inspect proposed EVM transaction calldata before signing.
 * Purely read-only; does not access private keys, sign, or broadcast transactions.
 */
async function payGuardCheckAddressSecurity(input, options = {}) {
  if (!isRecord(input)) {
    return {
      verdict: "UNVERIFIED",
      riskLevel: "UNKNOWN",
      chainId: null,
      address: null,
      findings: [
        {
          code: "MALFORMED_INPUT",
          severity: "high",
          message: "Input must be a valid JSON object containing address."
        }
      ],
      reasonCodes: ["MALFORMED_INPUT"],
      provider: "goplus",
      timestamp: Date.now(),
      dataStatus: "MALFORMED_INPUT"
    };
  }

  const chainId = input.chainId !== undefined && input.chainId !== null ? input.chainId : "8453";
  const address = typeof input.address === "string" ? input.address : "";

  return checkAddressSecurity({
    chainId,
    address,
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
    apiKey: options.apiKey
  });
}

const payGuardAddressSecurityTool = Object.freeze({
  id: ADDRESS_SECURITY_NAME,
  name: ADDRESS_SECURITY_NAME,
  title: ADDRESS_SECURITY_NAME,
  description: ADDRESS_SECURITY_DESCRIPTION,
  inputSchema: ADDRESS_SECURITY_SCHEMA,
  input_schema: ADDRESS_SECURITY_SCHEMA,
  outputSchema: { type: "object" },
  output_schema: { type: "object" },
  handler: payGuardCheckAddressSecurity,
  execute: payGuardCheckAddressSecurity,
  run: payGuardCheckAddressSecurity
});

async function payGuardCheckTokenSecurity(input, options = {}) {
  if (!isRecord(input)) {
    return {
      verdict: "UNVERIFIED",
      riskLevel: "UNKNOWN",
      chainId: null,
      contractAddress: null,
      tokenName: null,
      tokenSymbol: null,
      findings: [
        {
          code: "MALFORMED_INPUT",
          severity: "high",
          message: "Input must be a valid JSON object containing contractAddress."
        }
      ],
      reasonCodes: ["MALFORMED_INPUT"],
      provider: "goplus",
      timestamp: Date.now(),
      dataStatus: "MALFORMED_INPUT"
    };
  }

  const chainId = input.chainId !== undefined && input.chainId !== null ? input.chainId : "8453";
  const contractAddress = typeof input.contractAddress === "string" ? input.contractAddress : "";

  return checkTokenSecurity({
    chainId,
    contractAddress,
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
    apiKey: options.apiKey
  });
}

const payGuardTokenSecurityTool = Object.freeze({
  id: TOKEN_SECURITY_NAME,
  name: TOKEN_SECURITY_NAME,
  title: TOKEN_SECURITY_NAME,
  description: TOKEN_SECURITY_DESCRIPTION,
  inputSchema: TOKEN_SECURITY_SCHEMA,
  input_schema: TOKEN_SECURITY_SCHEMA,
  outputSchema: { type: "object" },
  output_schema: { type: "object" },
  handler: payGuardCheckTokenSecurity,
  execute: payGuardCheckTokenSecurity,
  run: payGuardCheckTokenSecurity
});

async function payGuardInspectCalldata(input) {
  if (!isRecord(input)) {
    return {
      verdict: "BLOCK",
      riskLevel: "CRITICAL",
      operation: "MALFORMED_INPUT",
      reasons: ["Input must be a valid JSON object"],
      checks: [{ id: "input_structure", status: "FAIL", detail: "Input is not an object" }],
      details: null
    };
  }

  const tx = {
    to: input.to,
    value: input.value,
    data: input.data
  };

  const policy = isRecord(input.policy) ? input.policy : {};
  return inspectCalldata(tx, policy);
}

const payGuardCalldataInspectorTool = Object.freeze({
  id: CALLDATA_INSPECTOR_NAME,
  name: CALLDATA_INSPECTOR_NAME,
  title: CALLDATA_INSPECTOR_NAME,
  description: CALLDATA_INSPECTOR_DESCRIPTION,
  inputSchema: CALLDATA_INSPECTOR_SCHEMA,
  input_schema: CALLDATA_INSPECTOR_SCHEMA,
  outputSchema: { type: "object" },
  output_schema: { type: "object" },
  handler: payGuardInspectCalldata,
  execute: payGuardInspectCalldata,
  run: payGuardInspectCalldata
});

const payGuardUrlSentinelTool = Object.freeze({
  id: URL_SENTINEL_NAME,
  name: URL_SENTINEL_NAME,
  title: URL_SENTINEL_NAME,
  description: "Assess a user-supplied URL for common phishing/impersonation signals and optionally query PhishTank. Never opens the URL, asks for wallet secrets, or makes payments. A no-match is not proof of legitimacy.",
  inputSchema: URL_SENTINEL_SCHEMA,
  input_schema: URL_SENTINEL_SCHEMA,
  outputSchema: { type: "object" },
  output_schema: { type: "object" },
  handler: payGuardAnalyzeUrl,
  execute: payGuardAnalyzeUrl,
  run: payGuardAnalyzeUrl
});

const payGuardThreatReportTool = Object.freeze({
  id: THREAT_REPORT_NAME,
  name: THREAT_REPORT_NAME,
  title: THREAT_REPORT_NAME,
  description: "Prepare a privacy-conscious draft security report for a suspicious URL. It does not transmit the report or notify PayBox automatically because no verified reporting endpoint is configured.",
  inputSchema: THREAT_REPORT_SCHEMA,
  input_schema: THREAT_REPORT_SCHEMA,
  outputSchema: { type: "object" },
  output_schema: { type: "object" },
  handler: prepareThreatReport,
  execute: prepareThreatReport,
  run: prepareThreatReport
});

const payGuardTool = Object.freeze({
  id: TOOL_NAME,
  name: TOOL_NAME,
  title: TOOL_NAME,
  description: DESCRIPTION,
  inputSchema: INPUT_SCHEMA,
  input_schema: INPUT_SCHEMA,
  outputSchema: { type: "object" },
  output_schema: { type: "object" },
  handler: evaluatePaymentIntent,
  execute: evaluatePaymentIntent,
  run: evaluatePaymentIntent
});


const WALLET_SCANNER_NAME = "payguard_scan_wallet_tokens";
const WALLET_SCANNER_DESCRIPTION =
  "Automatically scan ERC-20 token holdings in a Base Mainnet wallet for honeypots, malicious taxes, " +
  "impersonation of official Base assets, and suspicious airdrops. Read-only: never requests keys or executes transactions.";

const WALLET_SCANNER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["walletAddress"],
  properties: {
    walletAddress: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{40}$",
      description: "Base wallet address (20-byte hexadecimal address prefixed with 0x) to scan."
    },
    customTokenAddresses: {
      type: "array",
      items: {
        type: "string",
        pattern: "^0x[0-9a-fA-F]{40}$"
      },
      maxItems: 30,
      description: "Optional array of specific token contract addresses to inspect for this wallet."
    }
  }
};

async function payGuardScanWalletTokens(input, options = {}) {
  if (!isRecord(input)) {
    return {
      status: "ERROR",
      walletAddress: null,
      chainId: "8453",
      error: "Input must be a valid JSON object containing walletAddress.",
      tokens: [],
      summary: { totalTokensScanned: 0, highRiskCount: 0, suspiciousCount: 0, cleanCount: 0, unverifiedCount: 0 },
      timestamp: new Date().toISOString()
    };
  }

  const walletAddress = typeof input.walletAddress === "string" ? input.walletAddress : "";
  const customTokenAddresses = Array.isArray(input.customTokenAddresses) ? input.customTokenAddresses : [];

  return scanBaseWalletTokens({
    walletAddress,
    customTokenAddresses
  }, options);
}

async function payGuardScanWalletHoldings(input, options = {}) {
  return payGuardScanWalletTokens(input, options);
}

async function payGuardGetTokenBalance(input, options = {}) {
  if (!isRecord(input)) {
    return { status: "ERROR", error: "Input must be a valid JSON object containing walletAddress." };
  }
  return getWalletTokenBalance({
    walletAddress: typeof input.walletAddress === "string" ? input.walletAddress : "",
    tokenAddress: typeof input.tokenAddress === "string" ? input.tokenAddress : undefined
  }, options);
}

async function payGuardGetWalletPortfolio(input, options = {}) {
  if (!isRecord(input)) {
    return { status: "ERROR", error: "Input must be a valid JSON object containing walletAddress." };
  }
  return getWalletPortfolio({
    walletAddress: typeof input.walletAddress === "string" ? input.walletAddress : ""
  }, options);
}

async function payGuardVerifyWalletScan(input, options = {}) {
  if (!isRecord(input)) {
    return { status: "ERROR", error: "Input must be a valid JSON object containing walletAddress." };
  }
  return verifyWalletScan({
    walletAddress: typeof input.walletAddress === "string" ? input.walletAddress : "",
    scanResult: input.scanResult
  }, options);
}

async function payGuardAnalyzeNearSecurity(input, options = {}) {
  return analyzeNearSecurity(input, options);
}

async function payGuardInspectZeroExPrice(input, options = {}) {
  return inspectZeroExPrice(sanitizeZeroExSwapInput(input), options);
}

async function payGuardInspectZeroExQuote(input, options = {}) {
  return inspectZeroExQuote(sanitizeZeroExSwapInput(input), options);
}

function payGuardDecodeZeroExTx(tx, options = {}) {
  return decodeZeroExTransaction(tx, options);
}

const payGuardWalletScannerTool = Object.freeze({
  id: WALLET_SCANNER_NAME,
  name: WALLET_SCANNER_NAME,
  title: WALLET_SCANNER_NAME,
  description: WALLET_SCANNER_DESCRIPTION,
  inputSchema: WALLET_SCANNER_SCHEMA,
  input_schema: WALLET_SCANNER_SCHEMA,
  outputSchema: { type: "object" },
  output_schema: { type: "object" },
  handler: payGuardScanWalletTokens,
  execute: payGuardScanWalletTokens,
  run: payGuardScanWalletTokens
});

const payGuardScanWalletHoldingsTool = Object.freeze({
  id: "scan_wallet_holdings",
  name: "scan_wallet_holdings",
  title: "scan_wallet_holdings",
  description: "Discover and scan all ERC-20 token holdings and native ETH in a Base Mainnet wallet for honeypots, malicious taxes, impersonation of official Base assets, and suspicious airdrops.",
  inputSchema: WALLET_SCANNER_SCHEMA,
  input_schema: WALLET_SCANNER_SCHEMA,
  outputSchema: { type: "object" },
  output_schema: { type: "object" },
  handler: payGuardScanWalletHoldings,
  execute: payGuardScanWalletHoldings,
  run: payGuardScanWalletHoldings
});

const payGuardGetTokenBalanceTool = Object.freeze({
  id: "get_token_balance",
  name: "get_token_balance",
  title: "get_token_balance",
  description: "Retrieve native ETH balance or specific ERC-20 token balance and metadata for a Base Mainnet wallet address.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["walletAddress"],
    properties: {
      walletAddress: {
        type: "string",
        pattern: "^0x[0-9a-fA-F]{40}$",
        description: "Base wallet address (20-byte hexadecimal string prefixed with 0x)."
      },
      tokenAddress: {
        type: "string",
        pattern: "^0x[0-9a-fA-F]{40}$",
        description: "Optional ERC-20 token contract address. Omit or set to ETH for native Base ETH."
      }
    }
  },
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["walletAddress"],
    properties: {
      walletAddress: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$" },
      tokenAddress: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$" }
    }
  },
  outputSchema: { type: "object" },
  output_schema: { type: "object" },
  handler: payGuardGetTokenBalance,
  execute: payGuardGetTokenBalance,
  run: payGuardGetTokenBalance
});

const payGuardGetWalletPortfolioTool = Object.freeze({
  id: "get_wallet_portfolio",
  name: "get_wallet_portfolio",
  title: "get_wallet_portfolio",
  description: "Retrieve complete Base Mainnet wallet portfolio including native ETH balance and all discovered ERC-20 token balances with symbols and metadata.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["walletAddress"],
    properties: {
      walletAddress: {
        type: "string",
        pattern: "^0x[0-9a-fA-F]{40}$",
        description: "Base wallet address to query portfolio for."
      }
    }
  },
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["walletAddress"],
    properties: {
      walletAddress: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$" }
    }
  },
  outputSchema: { type: "object" },
  output_schema: { type: "object" },
  handler: payGuardGetWalletPortfolio,
  execute: payGuardGetWalletPortfolio,
  run: payGuardGetWalletPortfolio
});

const payGuardVerifyWalletScanTool = Object.freeze({
  id: "verify_wallet_scan",
  name: "verify_wallet_scan",
  title: "verify_wallet_scan",
  description: "Verify the integrity and safety status of a Base wallet token scan, confirming absence of high-risk drainers or suspicious assets.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["walletAddress"],
    properties: {
      walletAddress: {
        type: "string",
        pattern: "^0x[0-9a-fA-F]{40}$",
        description: "Base wallet address to verify."
      },
      scanResult: {
        type: "object",
        description: "Optional previous scan result to verify integrity for."
      }
    }
  },
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["walletAddress"],
    properties: {
      walletAddress: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$" },
      scanResult: { type: "object" }
    }
  },
  outputSchema: { type: "object" },
  output_schema: { type: "object" },
  handler: payGuardVerifyWalletScan,
  execute: payGuardVerifyWalletScan,
  run: payGuardVerifyWalletScan
});

const payGuardInspectZeroExPriceTool = Object.freeze({
  id: "payguard_inspect_zeroex_price",
  name: "payguard_inspect_zeroex_price",
  title: "payguard_inspect_zeroex_price",
  description: "Read-only 0x Swap API v2 AllowanceHolder price inspection for Base Mainnet (8453). Returns indicative liquidity, expected output, fees, and token tax metadata without generating or signing a transaction.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["sellToken", "buyToken", "sellAmount"],
    properties: {
      chainId: { type: ["string", "integer"], description: "Chain ID (only Base Mainnet 8453 supported)." },
      sellToken: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$", description: "ERC-20 contract address of the token to sell." },
      buyToken: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$", description: "ERC-20 contract address of the token to buy." },
      sellAmount: { type: ["string", "integer"], description: "Sell amount in base units (positive integer)." },
      taker: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$", description: "Optional taker wallet address." },
      slippageBps: { type: ["string", "integer"], description: "Optional slippage tolerance in basis points." }
    }
  },
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["sellToken", "buyToken", "sellAmount"],
    properties: {
      chainId: { type: ["string", "integer"] },
      sellToken: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$" },
      buyToken: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$" },
      sellAmount: { type: ["string", "integer"] },
      taker: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$" },
      slippageBps: { type: ["string", "integer"] }
    }
  },
  outputSchema: { type: "object" },
  output_schema: { type: "object" },
  handler: payGuardInspectZeroExPrice,
  execute: payGuardInspectZeroExPrice,
  run: payGuardInspectZeroExPrice
});

const payGuardInspectZeroExQuoteTool = Object.freeze({
  id: "payguard_inspect_zeroex_quote",
  name: "payguard_inspect_zeroex_quote",
  title: "payguard_inspect_zeroex_quote",
  description: "Read-only 0x Swap API v2 AllowanceHolder firm quote inspection for Base Mainnet (8453). Validates allowanceTarget, issues.allowance.spender, and decodes AllowanceHolder calldata without signing or executing.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["sellToken", "buyToken", "sellAmount"],
    properties: {
      chainId: { type: ["string", "integer"], description: "Chain ID (only Base Mainnet 8453 supported)." },
      sellToken: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$", description: "ERC-20 contract address of the token to sell." },
      buyToken: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$", description: "ERC-20 contract address of the token to buy." },
      sellAmount: { type: ["string", "integer"], description: "Sell amount in base units (positive integer)." },
      taker: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$", description: "Taker wallet address." },
      slippageBps: { type: ["string", "integer"], description: "Optional slippage tolerance in basis points." }
    }
  },
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["sellToken", "buyToken", "sellAmount"],
    properties: {
      chainId: { type: ["string", "integer"] },
      sellToken: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$" },
      buyToken: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$" },
      sellAmount: { type: ["string", "integer"] },
      taker: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$" },
      slippageBps: { type: ["string", "integer"] }
    }
  },
  outputSchema: { type: "object" },
  output_schema: { type: "object" },
  handler: payGuardInspectZeroExQuote,
  execute: payGuardInspectZeroExQuote,
  run: payGuardInspectZeroExQuote
});

const payGuardDecodeZeroExTxTool = Object.freeze({
  id: "payguard_decode_zeroex_tx",
  name: "payguard_decode_zeroex_tx",
  title: "payguard_decode_zeroex_tx",
  description: "Read-only 0x AllowanceHolder transaction decoder. Strictly decodes exec(address,address,uint256,address,bytes) (0x2213bc0b), validates canonical Base AllowanceHolder target, and delegates standard ERC-20 selectors to PayGuard's calldata inspector.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["to", "data"],
    properties: {
      to: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$", description: "Target contract address." },
      data: { type: "string", pattern: "^0x([0-9a-fA-F]{2})*$", description: "Hex-encoded transaction calldata." },
      value: { type: ["string", "integer"], description: "Optional native ETH value in wei." },
      chainId: { type: ["string", "integer"], description: "Optional chain ID (Base Mainnet 8453)." }
    }
  },
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["to", "data"],
    properties: {
      to: { type: "string", pattern: "^0x[0-9a-fA-F]{40}$" },
      data: { type: "string", pattern: "^0x([0-9a-fA-F]{2})*$" },
      value: { type: ["string", "integer"] },
      chainId: { type: ["string", "integer"] }
    }
  },
  outputSchema: { type: "object" },
  output_schema: { type: "object" },
  handler: payGuardDecodeZeroExTx,
  execute: payGuardDecodeZeroExTx,
  run: payGuardDecodeZeroExTx
});



/**
 * Late-bound server-side services. The standalone plugin has no access to the threat-intelligence,
 * Base-directory or website-scanner modules, so the server registers them (see url-analysis-service.mjs).
 * When a service is not registered the dependent tool says so; it never fabricates a result.
 */
const registeredServices = {};
function registerPayGuardServices(services) {
  if (!isRecord(services)) throw new TypeError("services must be an object.");
  for (const key of ["analyzeUrl", "analyzeStockUrl", "analyzeWebsiteSnapshot", "inspectThreatAddress", "getThreatIntelligenceSourceStatus"]) {
    if (typeof services[key] === "function") registeredServices[key] = services[key];
  }
}
function requireService(key, toolName) {
  const service = registeredServices[key];
  if (typeof service !== "function") {
    throw new Error(toolName + " is unavailable: the PayGuard server service it depends on is not registered in this runtime. No result was produced; this is unknown, not safe.");
  }
  return service;
}
function requireRecord(input, toolName) {
  if (!isRecord(input)) throw new TypeError(toolName + " input must be a JSON object.");
  return input;
}
function pickBooleans(input, keys, toolName) {
  const out = {};
  for (const key of keys) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== "boolean") throw new TypeError(toolName + ": " + key + " must be a boolean.");
    out[key] = input[key];
  }
  return out;
}

/** payguard_analyze_url: the same enriched evidence as POST /api/analyze-url when the server service is registered. */
async function payGuardAnalyzeUrl(input) {
  const service = registeredServices.analyzeUrl;
  if (typeof service !== "function" || !isRecord(input)) return analyzeUrlSecurity(input);
  const request = { url: input.url };
  if (input.expectedDomain !== undefined) request.expectedDomain = input.expectedDomain;
  if (input.trustedDomains !== undefined) request.trustedDomains = input.trustedDomains;
  Object.assign(request, pickBooleans(input, ["checkReputation", "checkDomainIntelligence", "checkThreatIntelligence"], URL_SENTINEL_NAME));
  return service(request);
}

const STOCK_URL_NAME = "payguard_analyze_stock_url";
const STOCK_URL_SCHEMA = {
  type: "object", additionalProperties: false, required: ["url"],
  properties: {
    url: { type: "string", minLength: 1, maxLength: 2048, description: "A company website URL to check against tokenized-stock identity records. Never fetched or opened." },
    checkDomainIntelligence: { type: "boolean", description: "Optional read-only RDAP/DNS/TLS/CT lookups for the hostname." },
    checkReputation: { type: "boolean", description: "Opt in to configured URL-reputation providers." },
    checkThreatIntelligence: { type: "boolean", description: "Multi-source threat intelligence runs by default; false reports NOT_REQUESTED, never clean." }
  }
};
async function payGuardAnalyzeStockUrl(input) {
  requireRecord(input, STOCK_URL_NAME);
  if (typeof input.url !== "string" || !input.url.trim() || input.url.length > 2048) throw new TypeError(STOCK_URL_NAME + ": url must be a non-empty string of at most 2048 characters.");
  const service = requireService("analyzeStockUrl", STOCK_URL_NAME);
  return service({ url: input.url, ...pickBooleans(input, ["checkDomainIntelligence", "checkReputation", "checkThreatIntelligence"], STOCK_URL_NAME) });
}

const SNAPSHOT_NAME = "payguard_scan_website_snapshot";
const SNAPSHOT_SCHEMA = {
  type: "object", additionalProperties: false, required: ["targetUrl"],
  properties: {
    targetUrl: { type: "string", minLength: 1, maxLength: 4096, description: "The HTTP(S) URL the evidence was collected from. Never fetched." },
    finalUrl: { type: "string", minLength: 1, maxLength: 4096, description: "Optional final HTTP(S) URL after redirects, as observed by the caller." },
    html: { type: "string", maxLength: 49152, description: "Caller-supplied HTML (at most 48 KiB)." },
    responseHeaders: { type: "object", maxProperties: 100, additionalProperties: { anyOf: [{ type: "string", maxLength: 8192 }, { type: "array", maxItems: 20, items: { type: "string", maxLength: 8192 } }] }, description: "Caller-supplied response headers." },
    redirects: { type: "array", maxItems: 5, items: { type: "string", maxLength: 4096 }, description: "Caller-supplied redirect URLs (at most 5)." }
  }
};
async function payGuardScanWebsiteSnapshot(input) {
  requireRecord(input, SNAPSHOT_NAME);
  const service = requireService("analyzeWebsiteSnapshot", SNAPSHOT_NAME);
  const { targetUrl, finalUrl, html, responseHeaders, redirects } = input;
  return service({ targetUrl, finalUrl, html, responseHeaders, redirects });
}

const THREAT_ADDRESS_NAME = "payguard_check_threat_intelligence_address";
const THREAT_ADDRESS_SCHEMA = {
  type: "object", additionalProperties: false, required: ["address"],
  properties: { address: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$", description: "A 20-byte EVM address to look up in the ScamSniffer malicious-address feed. Separate from the GoPlus address-security tool." } }
};
async function payGuardCheckThreatIntelligenceAddress(input) {
  requireRecord(input, THREAT_ADDRESS_NAME);
  const service = requireService("inspectThreatAddress", THREAT_ADDRESS_NAME);
  return service(input.address);
}

const THREAT_STATUS_NAME = "payguard_get_threat_intelligence_status";
const THREAT_STATUS_SCHEMA = { type: "object", additionalProperties: false, properties: {} };
async function payGuardGetThreatIntelligenceStatus(input) {
  if (input !== undefined && input !== null && (!isRecord(input) || Object.keys(input).length > 0)) throw new TypeError(THREAT_STATUS_NAME + " takes no input.");
  const service = requireService("getThreatIntelligenceSourceStatus", THREAT_STATUS_NAME);
  const sources = await service();
  return {
    service: "payguard-threat-intelligence",
    mode: "public-sources-no-api-key",
    sources,
    notice: "Stale or unavailable feeds are never interpreted as clean."
  };
}

function defineCoreTool(name, description, schema, handler) {
  return Object.freeze({
    id: name, name, title: name, description,
    inputSchema: schema, input_schema: schema,
    outputSchema: { type: "object" }, output_schema: { type: "object" },
    handler, execute: handler, run: handler
  });
}
const payGuardAnalyzeStockUrlTool = defineCoreTool(STOCK_URL_NAME,
  "Read-only Stock URL Analysis: compare a company website URL with tokenized-stock identity records. Separate from general URL analysis and never inherits its verdict. Never opens the URL.",
  STOCK_URL_SCHEMA, payGuardAnalyzeStockUrl);
const payGuardScanWebsiteSnapshotTool = defineCoreTool(SNAPSHOT_NAME,
  "Passive analysis of caller-supplied HTML, response headers and redirect evidence. PayGuard never fetches the website; no findings is not proof of safety.",
  SNAPSHOT_SCHEMA, payGuardScanWebsiteSnapshot);
const payGuardCheckThreatIntelligenceAddressTool = defineCoreTool(THREAT_ADDRESS_NAME,
  "Look up an EVM address in the ScamSniffer malicious-address feed. A no-match is not proof of safety; stale or unavailable sources are reported separately.",
  THREAT_ADDRESS_SCHEMA, payGuardCheckThreatIntelligenceAddress);
const payGuardGetThreatIntelligenceStatusTool = defineCoreTool(THREAT_STATUS_NAME,
  "Report availability, freshness and coverage of the threat-intelligence sources (MetaMask, ScamSniffer domains and addresses, DefiLlama). Read-only.",
  THREAT_STATUS_SCHEMA, payGuardGetThreatIntelligenceStatus);

const tools = Object.freeze([
  payGuardTool,
  payGuardUrlSentinelTool,
  payGuardThreatReportTool,
  payGuardCalldataInspectorTool,
  payGuardTokenSecurityTool,
  payGuardAddressSecurityTool,
  payGuardWalletScannerTool,
  payGuardNearSecurityTool,
  payGuardScanWalletHoldingsTool,
  payGuardGetTokenBalanceTool,
  payGuardGetWalletPortfolioTool,
  payGuardVerifyWalletScanTool,
  payGuardInspectZeroExPriceTool,
  payGuardInspectZeroExQuoteTool,
  payGuardDecodeZeroExTxTool,
  payGuardAnalyzeStockUrlTool,
  payGuardScanWebsiteSnapshotTool,
  payGuardCheckThreatIntelligenceAddressTool,
  payGuardGetThreatIntelligenceStatusTool
]);

const plugin = Object.freeze({
  id: "payguard",
  name: "PayGuard",
  version: "0.1.0",
  category: "merchant-tools",
  protocol: "mcp",
  description: "URL phishing and impersonation analysis, privacy-conscious threat-report drafts, NEAR Protocol intelligence, and read-only x402 payment-intent policy checks. Never opens URLs or executes payments.",
  tools,
  invokeTool(name, input) {
    if (name === TOOL_NAME) return evaluatePaymentIntent(input);
    if (name === URL_SENTINEL_NAME) return payGuardAnalyzeUrl(input);
    if (name === THREAT_REPORT_NAME) return prepareThreatReport(input);
    if (name === CALLDATA_INSPECTOR_NAME) return payGuardInspectCalldata(input);
    if (name === TOKEN_SECURITY_NAME) return payGuardCheckTokenSecurity(input);
    if (name === ADDRESS_SECURITY_NAME) return payGuardCheckAddressSecurity(input);
    if (name === WALLET_SCANNER_NAME || name === "scan_wallet_holdings" || name === "payguard_scan_wallet_holdings") return payGuardScanWalletTokens(input);
    if (name === "get_token_balance" || name === "payguard_get_token_balance") return payGuardGetTokenBalance(input);
    if (name === "get_wallet_portfolio" || name === "payguard_get_wallet_portfolio") return payGuardGetWalletPortfolio(input);
    if (name === "verify_wallet_scan" || name === "payguard_verify_wallet_scan") return payGuardVerifyWalletScan(input);
    if (name === NEAR_AGENT_TOOL_NAME) return payGuardAnalyzeNearSecurity(input);
    if (name === "payguard_inspect_zeroex_price") return payGuardInspectZeroExPrice(input);
    if (name === "payguard_inspect_zeroex_quote") return payGuardInspectZeroExQuote(input);
    if (name === "payguard_decode_zeroex_tx") return payGuardDecodeZeroExTx(input);
    if (name === STOCK_URL_NAME) return payGuardAnalyzeStockUrl(input);
    if (name === SNAPSHOT_NAME) return payGuardScanWebsiteSnapshot(input);
    if (name === THREAT_ADDRESS_NAME) return payGuardCheckThreatIntelligenceAddress(input);
    if (name === THREAT_STATUS_NAME) return payGuardGetThreatIntelligenceStatus(input);
    throw new Error(`Unknown tool: ${String(name)}`);
  },
  execute(name, input) {
    return this.invokeTool(name, input);
  },
  run(name, input) {
    return this.invokeTool(name, input);
  }
});

function startMcpServer(targetPlugin = plugin) {
  let buffer = "";

  function send(msg) {
    process.stdout.write(JSON.stringify(msg) + "\n");
  }

  function handleMessage(message) {
    if (!message || typeof message !== "object") return;
    const { id, method, params } = message;

    if (id === undefined || id === null) {
      return;
    }

    if (method === "initialize") {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: {
            tools: {
              listChanged: false
            }
          },
          serverInfo: {
            name: targetPlugin.name || "PayGuard",
            version: targetPlugin.version || "0.1.0"
          }
        }
      });
      return;
    }

    if (method === "tools/list") {
      const toolSummaries = targetPlugin.tools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema
      }));
      send({
        jsonrpc: "2.0",
        id,
        result: {
          tools: toolSummaries
        }
      });
      return;
    }

    if (method === "tools/call") {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      Promise.resolve()
        .then(() => targetPlugin.invokeTool(toolName, toolArgs))
        .then((toolRes) => {
          send({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: typeof toolRes === "string" ? toolRes : JSON.stringify(toolRes, null, 2)
                }
              ]
            }
          });
        })
        .catch((err) => {
          send({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: `Error executing ${toolName}: ${err?.message || String(err)}`
                }
              ],
              isError: true
            }
          });
        });
      return;
    }

    if (method === "ping") {
      send({ jsonrpc: "2.0", id, result: {} });
      return;
    }

    send({
      jsonrpc: "2.0",
      id,
      error: {
        code: -32601,
        message: `Method not found: ${method}`
      }
    });
  }

  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    while (true) {
      if (buffer.startsWith("Content-Length:")) {
        const headerEnd = buffer.indexOf("\r\n\r\n");
        if (headerEnd === -1) break;
        const lengthMatch = buffer.match(/Content-Length:\s*(\d+)/i);
        if (!lengthMatch) {
          buffer = buffer.slice(headerEnd + 4);
          continue;
        }
        const len = parseInt(lengthMatch[1], 10);
        const bodyStart = headerEnd + 4;
        if (buffer.length < bodyStart + len) break;
        const bodyStr = buffer.slice(bodyStart, bodyStart + len);
        buffer = buffer.slice(bodyStart + len);
        try {
          handleMessage(JSON.parse(bodyStr));
        } catch {}
      } else {
        const newlineIdx = buffer.indexOf("\n");
        if (newlineIdx === -1) break;
        const line = buffer.slice(0, newlineIdx).trim();
        buffer = buffer.slice(newlineIdx + 1);
        if (line.length > 0) {
          try {
            handleMessage(JSON.parse(line));
          } catch {}
        }
      }
    }
  });

  process.stdin.resume();
}

// Auto-start MCP stdio server if executed directly as a script
if (typeof process !== "undefined" && Array.isArray(process.argv)) {
  const currentArg = (process.argv[1] || "").replace(/\\/g, "/");
  const isDirectRun =
    currentArg.endsWith("/plugin.mjs") ||
    currentArg.endsWith("/index.mjs") ||
    currentArg.endsWith("/index.js") ||
    currentArg.endsWith("/plugin.js") ||
    currentArg.endsWith("/index.cjs") ||
    currentArg.endsWith("/plugin.cjs") ||
    currentArg.endsWith("/payguard") ||
    process.env.MCP_STDIO === "1" ||
    (typeof require !== "undefined" && typeof module !== "undefined" && require.main === module);

  if (isDirectRun) {
    startMcpServer(plugin);
  }
}



const cjsExport = Object.assign({}, plugin, {
  default: plugin,
  plugin: plugin,
  tools: tools,
  payGuardTool: payGuardTool,
  payGuardUrlSentinelTool: payGuardUrlSentinelTool,
  payGuardThreatReportTool: payGuardThreatReportTool,
  payGuardCalldataInspectorTool: payGuardCalldataInspectorTool,
  payGuardTokenSecurityTool: payGuardTokenSecurityTool,
  payGuardAddressSecurityTool: payGuardAddressSecurityTool,
  payGuardWalletScannerTool: payGuardWalletScannerTool,
  payGuardNearSecurityTool: payGuardNearSecurityTool,
  payGuardScanWalletHoldingsTool: payGuardScanWalletHoldingsTool,
  payGuardGetTokenBalanceTool: payGuardGetTokenBalanceTool,
  payGuardGetWalletPortfolioTool: payGuardGetWalletPortfolioTool,
  payGuardVerifyWalletScanTool: payGuardVerifyWalletScanTool,
  evaluatePaymentIntent: evaluatePaymentIntent,
  createPayGuardX402Hook: createPayGuardX402Hook,
  registerPayGuardX402: registerPayGuardX402,
  analyzeUrlSecurity: analyzeUrlSecurity,
  prepareThreatReport: prepareThreatReport,
  payGuardInspectCalldata: payGuardInspectCalldata,
  payGuardCheckTokenSecurity: payGuardCheckTokenSecurity,
  payGuardCheckAddressSecurity: payGuardCheckAddressSecurity,
  payGuardScanWalletTokens: payGuardScanWalletTokens,
  payGuardScanWalletHoldings: payGuardScanWalletHoldings,
  payGuardGetTokenBalance: payGuardGetTokenBalance,
  payGuardGetWalletPortfolio: payGuardGetWalletPortfolio,
  payGuardVerifyWalletScan: payGuardVerifyWalletScan,
  payGuardAnalyzeNearSecurity: payGuardAnalyzeNearSecurity,
  payGuardInspectZeroExPrice: payGuardInspectZeroExPrice,
  payGuardInspectZeroExQuote: payGuardInspectZeroExQuote,
  payGuardDecodeZeroExTx: payGuardDecodeZeroExTx,
  getZeroExConfigStatus: getZeroExConfigStatus,
  ZEROEX_ALLOWANCE_HOLDER_BASE: ZEROEX_ALLOWANCE_HOLDER_BASE,
  ZEROEX_SELECTORS: ZEROEX_SELECTORS,
  startMcpServer: startMcpServer
});
module.exports = cjsExport;
