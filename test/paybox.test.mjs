import test from "node:test";
import assert from "node:assert/strict";
import {
  X402_CONFIG,
  BASE_MAINNET_NETWORK,
  BASE_MAINNET_USDC,
  getX402ConfigStatus,
  BAZAAR_DISCOVERY_METADATA,
  build402Challenge,
  verifyPaymentProof,
  payboxIntegration
} from "../paybox.mjs";

const TEST_CONFIG = Object.freeze({
  ...X402_CONFIG,
  payTo: "0x1111111111111111111111111111111111111111",
  facilitatorUrl: "https://mock-facilitator.example",
  liveSettlement: true
});
const verify = (proof, resource, priceAtomic, options = {}) =>
  verifyPaymentProof(proof, resource, priceAtomic, { config: TEST_CONFIG, ...options });

test("x402 is Base Mainnet-only and never defaults to Sepolia or testnet USDC", () => {
  assert.equal(X402_CONFIG.network, "eip155:8453");
  assert.equal(X402_CONFIG.network, BASE_MAINNET_NETWORK);
  assert.equal(X402_CONFIG.asset, BASE_MAINNET_USDC);
  assert.equal(X402_CONFIG.asset, "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913");
  assert.equal(X402_CONFIG.payTo, "");
  assert.equal(X402_CONFIG.facilitatorUrl, "");
  assert.equal(getX402ConfigStatus(X402_CONFIG).configured, false);
  assert.ok(getX402ConfigStatus(X402_CONFIG).issues.includes("X402_BASE_MAINNET_RECIPIENT_NOT_CONFIGURED"));
  assert.ok(getX402ConfigStatus(X402_CONFIG).issues.includes("X402_BASE_MAINNET_FACILITATOR_NOT_CONFIGURED"));
  assert.ok(getX402ConfigStatus(X402_CONFIG).issues.includes("X402_LIVE_SETTLEMENT_DISABLED"));

  const sepoliaConfig = {
    ...TEST_CONFIG,
    network: "eip155:84532",
    asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e"
  };
  const invalid = getX402ConfigStatus(sepoliaConfig);
  assert.equal(invalid.configured, false);
  assert.ok(invalid.issues.includes("X402_NETWORK_MUST_BE_BASE_MAINNET"));
  assert.ok(invalid.issues.includes("X402_ASSET_MUST_BE_NATIVE_BASE_USDC"));
});

test("x402 route challenge advertises Base Mainnet USDC and refuses unconfigured/testnet facilitators", () => {
  const challenge = build402Challenge("https://api.payguard.example/api/analyze-url", "1000", TEST_CONFIG);
  assert.equal(challenge.status, 402);
  assert.ok(challenge.headers["www-authenticate"].includes('scheme="exact"'));
  assert.ok(challenge.headers["www-authenticate"].includes('network="eip155:8453"'));
  assert.ok(challenge.headers["www-authenticate"].includes(`asset="${BASE_MAINNET_USDC}"`));
  assert.equal(challenge.body.error, "Payment Required");
  assert.equal(challenge.body.accepts.length, 1);
  assert.equal(challenge.body.accepts[0].network, BASE_MAINNET_NETWORK);
  assert.equal(challenge.body.accepts[0].asset, BASE_MAINNET_USDC);
  assert.equal(challenge.body.accepts[0].payTo, TEST_CONFIG.payTo);

  const unconfigured = build402Challenge("https://api.payguard.example/api/analyze-url");
  assert.equal(unconfigured.status, 503);
  assert.equal(unconfigured.body.network, BASE_MAINNET_NETWORK);

  const testnetFacilitator = build402Challenge("https://api.payguard.example/api/analyze-url", "1000", {
    ...TEST_CONFIG,
    facilitatorUrl: "https://facilitator.x402.org"
  });
  assert.equal(testnetFacilitator.status, 503);
  assert.ok(testnetFacilitator.body.configurationIssues.includes("X402_PUBLIC_TESTNET_FACILITATOR_DOES_NOT_SUPPORT_BASE_MAINNET"));
});

test("Bazaar discovery metadata conforms to x402 Bazaar specification", () => {
  assert.ok(BAZAAR_DISCOVERY_METADATA.info);
  assert.equal(BAZAAR_DISCOVERY_METADATA.info.name, "PayGuard Security Service");
  assert.ok(Array.isArray(BAZAAR_DISCOVERY_METADATA.info.endpoints));
  assert.equal(BAZAAR_DISCOVERY_METADATA.info.endpoints.length, 2);
  assert.ok(BAZAAR_DISCOVERY_METADATA.schema);
  assert.equal(BAZAAR_DISCOVERY_METADATA.schema.$schema, "https://json-schema.org/draft/2020-12/schema");
});

test("payment proof structure is not accepted as a Base Mainnet settlement", async () => {
  const missingProof = await verify(null, "https://api.payguard.example/api/analyze-url");
  assert.equal(missingProof.valid, false);

  const malformedProof = await verify("invalid-header-without-signature", "https://api.payguard.example/api/analyze-url");
  assert.equal(malformedProof.valid, false);

  const validHeader = 'Payment-Signature sig="0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef"';
  const withoutLiveFacilitator = await verify(validHeader, "https://api.payguard.example/api/analyze-url");
  assert.equal(withoutLiveFacilitator.valid, false);
  assert.equal(withoutLiveFacilitator.settled, false);
  assert.equal(withoutLiveFacilitator.mode, "live_facilitator");
  assert.match(withoutLiveFacilitator.reason, /Base Mainnet.*live facilitator/i);

  // An explicitly enabled mock exists only for isolated unit tests. It is never accepted by server routes.
  const simulated = await verify(validHeader, "https://api.payguard.example/api/analyze-url", undefined, { allowMockSimulation: true });
  assert.equal(simulated.valid, true);
  assert.equal(simulated.mode, "mock_simulation");
  assert.equal(simulated.settlement.settled, false);
  assert.equal(simulated.settlement.simulated, true);
  assert.equal(simulated.settlement.network, BASE_MAINNET_NETWORK);
  assert.equal(simulated.settlement.asset, BASE_MAINNET_USDC);
});

test("Security: invalid payment authorization or requirements mismatch is rejected", async () => {
  const badNetwork = JSON.stringify({
    x402Version: 2,
    accepted: { scheme: "exact", network: "eip155:1", amount: "1000", asset: TEST_CONFIG.asset, payTo: TEST_CONFIG.payTo },
    payload: { signature: "0xvalid" }
  });
  const netRes = await verify(badNetwork, "https://api.payguard.example/scan");
  assert.equal(netRes.valid, false);
  assert.ok(netRes.reason.includes("network"));

  const underpaid = JSON.stringify({
    x402Version: 2,
    accepted: { scheme: "exact", network: TEST_CONFIG.network, amount: "500", asset: TEST_CONFIG.asset, payTo: TEST_CONFIG.payTo },
    payload: { signature: "0xvalid" }
  });
  const underRes = await verify(underpaid, "https://api.payguard.example/scan", "1000");
  assert.equal(underRes.valid, false);
  assert.ok(underRes.reason.includes("less than required"));

  const wrongPayTo = JSON.stringify({
    x402Version: 2,
    accepted: { scheme: "exact", network: TEST_CONFIG.network, amount: "1000", asset: TEST_CONFIG.asset, payTo: "0x2222222222222222222222222222222222222222" },
    payload: { signature: "0xvalid" }
  });
  const recipRes = await verify(wrongPayTo, "https://api.payguard.example/scan");
  assert.equal(recipRes.valid, false);
  assert.ok(recipRes.reason.includes("recipient"));

  const noSig = JSON.stringify({
    x402Version: 2,
    accepted: { scheme: "exact", network: TEST_CONFIG.network, amount: "1000", asset: TEST_CONFIG.asset, payTo: TEST_CONFIG.payTo },
    payload: {}
  });
  const noSigRes = await verify(noSig, "https://api.payguard.example/scan");
  assert.equal(noSigRes.valid, false);
  assert.ok(noSigRes.reason.includes("signature"));
});

test("Security: Facilitator /verify failure and network error fail closed", async () => {
  const validHeader = 'Payment-Signature sig="0x1234567890abcdef1234567890abcdef"';
  const failedVerify = await verify(validHeader, "https://api.payguard.example/scan", "1000", {
    liveFacilitator: true,
    fetchImpl: async (url) => url.endsWith("/verify")
      ? { ok: true, json: async () => ({ isValid: false, invalidReason: "invalid_exact_evm_payload_signature" }) }
      : { ok: true, json: async () => ({ success: true, transaction: "0x123" }) }
  });
  assert.equal(failedVerify.valid, false);
  assert.equal(failedVerify.settled, false);
  assert.ok(failedVerify.reason.includes("invalid_exact_evm_payload_signature"));

  const networkError = await verify(validHeader, "https://api.payguard.example/scan", "1000", {
    liveFacilitator: true,
    fetchImpl: async () => { throw new Error("Connection refused"); }
  });
  assert.equal(networkError.valid, false);
  assert.equal(networkError.settled, false);
  assert.ok(networkError.reason.includes("network failure"));
});

test("Security: Settlement failure never claims payment was completed", async () => {
  const validHeader = 'Payment-Signature sig="0x1234567890abcdef1234567890abcdef"';
  const settleFail = await verify(validHeader, "https://api.payguard.example/scan", "1000", {
    liveFacilitator: true,
    fetchImpl: async (url) => {
      if (url.endsWith("/verify")) return { ok: true, json: async () => ({ isValid: true, payer: "0xPayer" }) };
      if (url.endsWith("/settle")) return { ok: true, json: async () => ({ success: false, errorReason: "insufficient_funds", transaction: "" }) };
      throw new Error("Unknown URL");
    }
  });
  assert.equal(settleFail.valid, false);
  assert.equal(settleFail.settled, false);
  assert.ok(settleFail.reason.includes("insufficient_funds"));
});

test("Security: caller-supplied transaction hash is never accepted as settlement proof", async () => {
  const clientClaimedTx = JSON.stringify({
    x402Version: 2,
    accepted: { scheme: "exact", network: TEST_CONFIG.network, amount: "1000", asset: TEST_CONFIG.asset, payTo: TEST_CONFIG.payTo },
    payload: { signature: "0xValidLookingSig" },
    txHash: "0xAttackerFabricatedTransactionHash"
  });

  const mockRes = await verify(clientClaimedTx, "https://api.payguard.example/scan", "1000", { allowMockSimulation: true });
  assert.equal(mockRes.settlement.settled, false);
  assert.equal(mockRes.settlement.simulated, true);
  assert.equal(mockRes.settlement.transaction, undefined);

  const liveRes = await verify(clientClaimedTx, "https://api.payguard.example/scan", "1000", {
    liveFacilitator: true,
    fetchImpl: async (url) => {
      if (url.endsWith("/verify")) return { ok: true, json: async () => ({ isValid: true, payer: "0xUser" }) };
      if (url.endsWith("/settle")) return { ok: true, json: async () => ({ success: true, transaction: "0xFacilitatorConfirmedTxHash", network: BASE_MAINNET_NETWORK }) };
      throw new Error("Unknown URL");
    }
  });
  assert.equal(liveRes.valid, true);
  assert.equal(liveRes.settlement.settled, true);
  assert.equal(liveRes.settlement.network, BASE_MAINNET_NETWORK);
  assert.equal(liveRes.settlement.transaction, "0xFacilitatorConfirmedTxHash");
  assert.notEqual(liveRes.settlement.transaction, "0xAttackerFabricatedTransactionHash");
});

test("Security: facilitator cannot settle x402 payments on a different network", async () => {
  const validHeader = 'Payment-Signature sig="0x1234567890abcdef1234567890abcdef"';
  const wrongNetwork = await verify(validHeader, "https://api.payguard.example/scan", "1000", {
    liveFacilitator: true,
    fetchImpl: async (url) => {
      if (url.endsWith("/verify")) return { ok: true, json: async () => ({ isValid: true }) };
      if (url.endsWith("/settle")) return { ok: true, json: async () => ({ success: true, transaction: "0xFacilitatorTx", network: "eip155:84532" }) };
      throw new Error("Unknown URL");
    }
  });
  assert.equal(wrongNetwork.valid, false);
  assert.equal(wrongNetwork.settled, false);
  assert.match(wrongNetwork.reason, /network/i);
});

test("PayBox manifest and tool registration are intact", () => {
  assert.equal(payboxIntegration.manifest.id, "payguard");
  assert.ok(payboxIntegration.manifest.protocols.includes("x402"));
  assert.ok(payboxIntegration.manifest.protocols.includes("mcp"));
  assert.equal(payboxIntegration.plugin.tools.length, 19);
});
