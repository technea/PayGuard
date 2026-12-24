import test from "node:test";
import assert from "node:assert/strict";
import { buildZeroExX402UpstreamUrl, proxyZeroExX402Request } from "../src/zeroex-x402-proxy.mjs";
import { verifyZeroExX402ResponseAttestation } from "../src/zeroex-x402-response-attestation.mjs";

const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const STOCK = "0x2222222222222222222222222222222222222222";
const WALLET = "0x1111111111111111111111111111111111111111";
const ATTESTATION_SECRET = "test-zeroex-api-key-for-proxy-attestation";

function params(kind = "price") {
  const value = new URLSearchParams({ chainId: "8453", sellToken: USDC, buyToken: STOCK, sellAmount: "10000" });
  if (kind === "quote") value.set("taker", WALLET);
  return value;
}
function responseRecorder() {
  return {
    status: null, headers: null, body: null,
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(body) { this.body = body; return body; }
  };
}

test("x402 proxy constructs only the two fixed 0x Base endpoints", () => {
  const price = buildZeroExX402UpstreamUrl("price", params());
  assert.equal(price.origin, "https://agent.api.0x.org");
  assert.equal(price.pathname, "/v1/x402/swap-allowance-holder-price/");
  assert.equal(price.searchParams.get("chainId"), "8453");
  assert.equal(price.searchParams.has("taker"), false);
  const quote = buildZeroExX402UpstreamUrl("quote", params("quote"));
  assert.equal(quote.pathname, "/v1/x402/swap-allowance-holder-quote/");
  assert.equal(quote.searchParams.get("taker"), WALLET);
});

test("x402 proxy rejects arbitrary hosts, unsupported params and non-Base requests", () => {
  assert.throws(() => buildZeroExX402UpstreamUrl("other", params()));
  assert.throws(() => buildZeroExX402UpstreamUrl("price", new URLSearchParams({ ...Object.fromEntries(params()), host: "evil.invalid" })));
  const wrongChain = params(); wrongChain.set("chainId", "1");
  assert.throws(() => buildZeroExX402UpstreamUrl("price", wrongChain));
  const noTaker = params("price");
  assert.throws(() => buildZeroExX402UpstreamUrl("quote", noTaker));
  const duplicate = params(); duplicate.append("chainId", "8453");
  assert.throws(() => buildZeroExX402UpstreamUrl("price", duplicate));
});

test("proxy forwards only the wallet x402 signature and relays PAYMENT-REQUIRED without CORS dependency", async () => {
  const res = responseRecorder();
  const challenge = JSON.stringify({ x402Version: 2, accepts: [] });
  let seen;
  await proxyZeroExX402Request({
    method: "GET",
    url: "/api/zeroex-x402/price/?" + params().toString(),
    headers: { "payment-signature": "signed-authorization", cookie: "must-not-forward" }
  }, res, { attestationSecret: ATTESTATION_SECRET, fetchImpl: async (url, options) => {
    seen = { url: String(url), options };
    return new Response(challenge, { status: 402, headers: {
      "content-type": "application/json",
      "payment-required": "encoded-challenge"
    } });
  }});
  assert.equal(res.status, 402);
  assert.equal(res.headers["payment-required"], "encoded-challenge");
  assert.equal(res.headers["access-control-allow-origin"], "*");
  assert.equal(seen.url.startsWith("https://agent.api.0x.org/v1/x402/"), true);
  assert.equal(seen.options.headers["payment-signature"], "signed-authorization");
  assert.equal(seen.options.headers.cookie, undefined);
});

test("proxy relays the paid response and PAYMENT-RESPONSE settlement header", async () => {
  const res = responseRecorder();
  await proxyZeroExX402Request({
    method: "GET",
    url: "/api/zeroex-x402/quote/?" + params("quote").toString(),
    headers: {}
  }, res, { attestationSecret: ATTESTATION_SECRET, fetchImpl: async url => {
    const settlement = {
      success: true, network: "eip155:8453", payer: WALLET,
      transaction: "0x" + "a".repeat(64)
    };
    const encoded = Buffer.from(JSON.stringify(settlement)).toString("base64");
    return new Response('{"buyAmount":"123"}', { status: 200, headers: {
      "content-type": "application/json", "payment-response": encoded
    } });
  } });
  assert.equal(res.status, 200);
  const settlement = {
    success: true, network: "eip155:8453", payer: WALLET,
    transaction: "0x" + "a".repeat(64)
  };
  const encoded = Buffer.from(JSON.stringify(settlement)).toString("base64");
  assert.equal(res.headers["payment-response"], encoded);
  assert.equal(res.body.toString(), '{"buyAmount":"123"}');
  assert.equal(verifyZeroExX402ResponseAttestation({
    kind: "quote",
    url: buildZeroExX402UpstreamUrl("quote", params("quote")).href,
    status: 200,
    body: { buyAmount: "123" },
    settlement
  }, res.headers["x-payguard-0x-response-attestation"], ATTESTATION_SECRET), true);
});
