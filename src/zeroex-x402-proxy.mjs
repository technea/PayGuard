import { signZeroExX402ResponseAttestation } from "./zeroex-x402-response-attestation.mjs";
const ZEROEX_ORIGIN = "https://agent.api.0x.org";
const BASE_CHAIN_ID = "8453";
const ADDRESS_RE = /^0x[0-9a-f]{40}$/i;

function requiredSingle(params, key) {
  const values = params.getAll(key);
  if (values.length !== 1 || !values[0]) throw new Error("Invalid x402 proxy query parameter: " + key);
  return values[0];
}

export function buildZeroExX402UpstreamUrl(kind, params) {
  if (!["price", "quote"].includes(kind)) throw new Error("Unsupported 0x x402 request kind.");
  const expectedKeys = kind === "price"
    ? ["chainId", "sellToken", "buyToken", "sellAmount"]
    : ["chainId", "sellToken", "buyToken", "sellAmount", "taker"];
  const keys = [...params.keys()];
  if (keys.length !== expectedKeys.length || keys.some(key => !expectedKeys.includes(key)) ||
      expectedKeys.some(key => params.getAll(key).length !== 1)) {
    throw new Error("The x402 proxy accepts only the exact documented swap query parameters.");
  }
  const chainId = requiredSingle(params, "chainId");
  const sellToken = requiredSingle(params, "sellToken");
  const buyToken = requiredSingle(params, "buyToken");
  const sellAmount = requiredSingle(params, "sellAmount");
  const taker = kind === "quote" ? requiredSingle(params, "taker") : null;
  if (chainId !== BASE_CHAIN_ID ||
      !ADDRESS_RE.test(sellToken) || !ADDRESS_RE.test(buyToken) ||
      sellToken.toLowerCase() === buyToken.toLowerCase() ||
      !/^\d{1,78}$/.test(sellAmount) || BigInt(sellAmount) <= 0n ||
      (taker !== null && !ADDRESS_RE.test(taker))) {
    throw new Error("The x402 proxy requires valid Base Mainnet swap parameters.");
  }
  const path = kind === "price"
    ? "/v1/x402/swap-allowance-holder-price/"
    : "/v1/x402/swap-allowance-holder-quote/";
  const upstream = new URL(path, ZEROEX_ORIGIN);
  upstream.searchParams.set("chainId", chainId);
  upstream.searchParams.set("sellToken", sellToken.toLowerCase());
  upstream.searchParams.set("buyToken", buyToken.toLowerCase());
  upstream.searchParams.set("sellAmount", BigInt(sellAmount).toString());
  if (taker) upstream.searchParams.set("taker", taker.toLowerCase());
  return upstream;
}

export async function proxyZeroExX402Request(req, res, {
  fetchImpl = globalThis.fetch,
  attestationSecret = process.env.ZEROEX_API_KEY
} = {}) {
  try {
    const parsed = new URL(req.url || "/", "https://payguard.invalid");
    const match = parsed.pathname.match(/^\/api\/zeroex-x402\/(price|quote)\/?$/);
    if (!match || req.method !== "GET") {
      const body = JSON.stringify({ error: "Unsupported x402 proxy route or method." });
      res.writeHead(404, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(body), "cache-control": "no-store", "access-control-allow-origin": "*" });
      return res.end(body);
    }
    if (typeof fetchImpl !== "function") throw new Error("Server fetch is unavailable.");
    if (typeof attestationSecret !== "string" || attestationSecret.length < 16) {
      throw new Error("The server cannot attest paid 0x responses because ZEROEX_API_KEY is not configured.");
    }
    const upstream = buildZeroExX402UpstreamUrl(match[1], parsed.searchParams);
    const paymentSignature = req.headers?.["payment-signature"];
    if (Array.isArray(paymentSignature) || (paymentSignature !== undefined && typeof paymentSignature !== "string")) {
      throw new Error("Invalid x402 payment signature header.");
    }
    const upstreamHeaders = { accept: "application/json" };
    if (paymentSignature) upstreamHeaders["payment-signature"] = paymentSignature;
    const upstreamResponse = await fetchImpl(upstream, {
      method: "GET",
      headers: upstreamHeaders,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(25000)
    });
    const body = Buffer.from(await upstreamResponse.arrayBuffer());
    if (body.length > 2_000_000) throw new Error("The 0x x402 response exceeded the 2 MB safety limit.");
    const headers = {
      "content-type": upstreamResponse.headers.get("content-type") || "application/json; charset=utf-8",
      "content-length": body.length,
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, OPTIONS",
      "access-control-allow-headers": "content-type, payment-signature",
      "x-content-type-options": "nosniff"
    };
    for (const name of ["payment-required", "payment-response", "retry-after"]) {
      const value = upstreamResponse.headers.get(name);
      if (value) headers[name] = value;
    }
    if (upstreamResponse.status === 200) {
      const paymentResponse = upstreamResponse.headers.get("payment-response");
      let settlement;
      let responseBody;
      try {
        const rawSettlement = JSON.parse(Buffer.from(String(paymentResponse || ""), "base64").toString("utf8"));
        settlement = {
          success: rawSettlement?.success === true,
          network: String(rawSettlement?.network || ""),
          payer: String(rawSettlement?.payer || "").toLowerCase(),
          transaction: String(rawSettlement?.transaction || "").toLowerCase()
        };
        responseBody = JSON.parse(body.toString("utf8"));
      } catch {
        throw new Error("The paid 0x response or PAYMENT-RESPONSE settlement could not be parsed for server attestation.");
      }
      headers["x-payguard-0x-response-attestation"] = signZeroExX402ResponseAttestation({
        kind: match[1],
        url: upstream.href,
        status: upstreamResponse.status,
        body: responseBody,
        settlement
      }, attestationSecret);
      headers["access-control-expose-headers"] = "payment-required, payment-response, x-payguard-0x-response-attestation";
    }
    res.writeHead(upstreamResponse.status, headers);
    return res.end(body);
  } catch (error) {
    const body = JSON.stringify({ error: error?.message || "The 0x x402 upstream request failed." });
    res.writeHead(502, {
      "content-type": "application/json; charset=utf-8",
      "content-length": Buffer.byteLength(body),
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "x-content-type-options": "nosniff"
    });
    return res.end(body);
  }
}
