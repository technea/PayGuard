#!/usr/bin/env node
/**
 * 0x agent x402 CORS diagnostic (owner-run; makes NO payment and signs nothing).
 *
 * A Node run proves nothing about browsers: CORS is enforced by browsers only.
 * Use the printed snippet in the DevTools console of the deployed PayGuard origin.
 * It sends an UNPAID price request (expected: HTTP 402) and reports whether the
 * browser exposes the PAYMENT-REQUIRED header, plus a preflight for PAYMENT-SIGNATURE.
 */
const ORIGIN = process.argv[2] || "https://pay-guard-orcin.vercel.app";
const URL_ = "https://agent.api.0x.org/v1/x402/swap-allowance-holder-price/" +
  "?chainId=8453&sellToken=0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" +
  "&buyToken=0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE&sellAmount=100000";

const snippet = `(async () => {
  const r = await fetch(${JSON.stringify(URL_)}, { credentials: "omit", cache: "no-store" });
  const required = r.headers.get("PAYMENT-REQUIRED");
  const exposed = r.headers.get("access-control-expose-headers");
  console.log({ status: r.status, paymentRequiredReadable: required !== null, exposedHeaders: exposed });
  // Preflight for the retry header is automatic only when the paid request is sent;
  // observe it in the Network tab as an OPTIONS call allowing "payment-signature".
})();`;

console.log("Open " + ORIGIN + " in a browser, then paste this into the DevTools console:\n");
console.log(snippet);
console.log("\nPASS criteria (record the screenshot/output; do not claim CORS verified otherwise):");
console.log("  1. status is 402 and paymentRequiredReadable is true (no CORS error in console)");
console.log("  2. the paid retry's OPTIONS preflight answers with Access-Control-Allow-Headers including payment-signature");
console.log("  3. the paid response exposes PAYMENT-RESPONSE (Access-Control-Expose-Headers)");
console.log("If any fail, CORS is controlled by 0x: keep PAYGUARD_ZEROEX_X402_CLIENT_ENABLED off and ask 0x; do not proxy payments.");
