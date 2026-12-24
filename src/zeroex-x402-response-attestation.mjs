import { createHmac, timingSafeEqual } from "node:crypto";

const DOMAIN = "PayGuard x402 upstream response attestation v1";

function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
}

function signingKey(secret) {
  if (typeof secret !== "string" || secret.length < 16) {
    throw new Error("A server-only 0x API key is required for x402 response attestation.");
  }
  return createHmac("sha256", secret).update(DOMAIN).digest();
}

function payload({ kind, url, status, body, settlement }) {
  if (!["price", "quote"].includes(kind) || typeof url !== "string" ||
      !url.startsWith("https://agent.api.0x.org/v1/x402/swap-allowance-holder-") ||
      status !== 200 || !body || typeof body !== "object" ||
      !settlement || settlement.success !== true) {
    throw new Error("Invalid x402 upstream response attestation inputs.");
  }
  return canonical({ version: 1, kind, url, status, body, settlement });
}

export function signZeroExX402ResponseAttestation(input, secret = process.env.ZEROEX_API_KEY) {
  const bytes = createHmac("sha256", signingKey(secret)).update(payload(input)).digest();
  return "v1." + bytes.toString("base64url");
}

export function verifyZeroExX402ResponseAttestation(input, signature, secret = process.env.ZEROEX_API_KEY) {
  if (typeof signature !== "string" || !/^v1\.[A-Za-z0-9_-]{43}$/.test(signature)) return false;
  try {
    const expected = Buffer.from(signZeroExX402ResponseAttestation(input, secret).slice(3), "base64url");
    const actual = Buffer.from(signature.slice(3), "base64url");
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
