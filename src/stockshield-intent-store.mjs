import { createHash, randomBytes } from "node:crypto";

export const STOCK_INTENT_TTL_SECONDS = 10 * 60;
const ID_RE = /^[A-Za-z0-9_-]{43}$/;
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const AMOUNT_RE = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;
const REDIS_KEY_PREFIX = "payguard:stockshield:intent:v1:";

function storageConfig(env) {
  const url = env.PAYGUARD_INTENT_KV_REST_URL || env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.PAYGUARD_INTENT_KV_REST_TOKEN || env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    const error = new Error("Short-lived trade review storage is not configured.");
    error.statusCode = 503;
    throw error;
  }
  let parsed;
  try { parsed = new URL(url); } catch {
    const error = new Error("Short-lived trade review storage URL is invalid.");
    error.statusCode = 503;
    throw error;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash) {
    const error = new Error("Short-lived trade review storage must use HTTPS.");
    error.statusCode = 503;
    throw error;
  }
  return { url: parsed.origin + parsed.pathname.replace(/\/+$/, ""), token };
}

async function redisCommand(command, { env = process.env, fetchImpl = fetch } = {}) {
  const { url, token } = storageConfig(env);
  let response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json"
      },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(4000)
    });
  } catch {
    const error = new Error("Short-lived trade review storage is unavailable.");
    error.statusCode = 503;
    throw error;
  }
  if (!response?.ok) {
    const error = new Error("Short-lived trade review storage is unavailable.");
    error.statusCode = 503;
    throw error;
  }
  let payload;
  try { payload = await response.json(); } catch {
    const error = new Error("Short-lived trade review storage returned an invalid response.");
    error.statusCode = 503;
    throw error;
  }
  if (payload?.error) {
    const error = new Error("Short-lived trade review storage rejected the operation.");
    error.statusCode = 503;
    throw error;
  }
  return payload?.result;
}

function normalizeOrigin(env) {
  const value = env.PAYGUARD_ORIGIN || "https://pay-guard-orcin.vercel.app";
  let origin;
  try { origin = new URL(value); } catch {
    throw new Error("PAYGUARD_ORIGIN must be a valid HTTPS origin.");
  }
  if (origin.protocol !== "https:" || origin.username || origin.password || origin.search || origin.hash) {
    throw new Error("PAYGUARD_ORIGIN must be an HTTPS origin without credentials, query or fragment.");
  }
  return origin.origin;
}

function validAmount(value) {
  if (typeof value !== "string" || value.length > 80 || !AMOUNT_RE.test(value)) return false;
  return /[1-9]/.test(value);
}

function recordKey(id) {
  const digest = createHash("sha256").update(id, "utf8").digest("hex");
  return REDIS_KEY_PREFIX + digest;
}

/**
 * Issue an opaque, one-time review link. Only the minimum trade context is stored;
 * the caller's wallet address is stored only as a SHA-256 binding hash; quotes, calldata and secrets are never stored.
 */
export async function createStockTradeIntent(input = {}, options = {}) {
  const env = options.env || process.env;
  const now = typeof options.now === "function" ? options.now : () => new Date();
  const direction = input.direction;
  const stockAddress = typeof input.stockAddress === "string" ? input.stockAddress.trim().toLowerCase() : "";
  const amount = typeof input.amount === "string" ? input.amount.trim() : "";
  const walletAddress = typeof input.walletAddress === "string" ? input.walletAddress.trim().toLowerCase() : "";
  if (!(["BUY", "SELL"].includes(direction)) || !ADDRESS_RE.test(stockAddress) || !validAmount(amount) || !ADDRESS_RE.test(walletAddress)) {
    const error = new Error("A valid trade direction, stock contract, positive amount and wallet address are required.");
    error.statusCode = 400;
    throw error;
  }

  const origin = normalizeOrigin(env);
  const issuedAt = now();
  const expiresAt = new Date(issuedAt.getTime() + STOCK_INTENT_TTL_SECONDS * 1000);
  const record = {
    version: 1,
    chainId: 8453,
    direction,
    stockAddress,
    amount,
    walletAddressHash: createHash("sha256").update(walletAddress, "utf8").digest("hex"),
    initialDecision: typeof input.initialDecision === "string" ? input.initialDecision.slice(0, 80) : "REVIEW_REQUIRED",
    reviewOnly: input.reviewOnly === true,
    createdAt: issuedAt.toISOString(),
    expiresAt: expiresAt.toISOString()
  };

  // 256 bits of entropy; Redis stores only the SHA-256 digest as the lookup key.
  const id = randomBytes(32).toString("base64url");
  const stored = await redisCommand(
    ["SET", recordKey(id), JSON.stringify(record), "EX", String(STOCK_INTENT_TTL_SECONDS), "NX"],
    { ...options, env }
  );
  if (stored !== "OK") {
    const error = new Error("A unique trade review link could not be issued.");
    error.statusCode = 503;
    throw error;
  }

  const url = `${origin}/stock-pnl?intent_id=${encodeURIComponent(id)}`;
  return { url, expiresAt: record.expiresAt, ttlSeconds: STOCK_INTENT_TTL_SECONDS };
}

/** Atomically claim and delete an intent. A successful claim can happen only once. */
export async function claimStockTradeIntent(id, options = {}) {
  if (typeof id !== "string" || !ID_RE.test(id)) return null;
  const env = options.env || process.env;
  const stored = await redisCommand(["GETDEL", recordKey(id)], { ...options, env });
  if (typeof stored !== "string" || !stored) return null;

  let record;
  try { record = JSON.parse(stored); } catch { return null; }
  if (!record || record.version !== 1 || record.chainId !== 8453 ||
      !["BUY", "SELL"].includes(record.direction) ||
      !ADDRESS_RE.test(String(record.stockAddress || "")) ||
      !validAmount(String(record.amount || "")) ||
      !/^[a-f0-9]{64}$/.test(String(record.walletAddressHash || "")) ||
      !Number.isFinite(Date.parse(record.expiresAt)) ||
      Date.parse(record.expiresAt) <= (options.now || (() => new Date()))().getTime()) {
    return null;
  }

  // Return an allow-listed projection: no Redis key, caller wallet or transaction payload.
  return {
    chainId: 8453,
    direction: record.direction,
    stockAddress: record.stockAddress,
    amount: record.amount,
    walletAddressHash: record.walletAddressHash,
    initialDecision: record.initialDecision,
    reviewOnly: record.reviewOnly === true,
    expiresAt: record.expiresAt
  };
}
