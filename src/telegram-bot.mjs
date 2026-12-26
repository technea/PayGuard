// PayGuard Telegram bot (v1): non-custodial tokenized-stock buy preparation on Base.
// This module never asks for, stores or echoes private keys or seed phrases, and never signs or executes transactions.
import { timingSafeEqual } from "node:crypto";

const EVM_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const USDC_AMOUNT_RE = /^\d+(\.\d{1,6})?$/;
const PRIVATE_KEY_TOKEN_RE = /^(0x)?[a-fA-F0-9]{64}$/;
const SYMBOL_RE = /^[A-Za-z0-9.\-]{1,20}$/;
const BLOCKING_CHECK_STATUSES = new Set(["FAIL", "UNKNOWN", "BLOCKED", "UNVERIFIED", "WARNING"]);

export const NON_CUSTODIAL_NOTICE =
  "PayGuard is non-custodial: this bot never asks for, stores or uses your private key or seed phrase, and never signs or sends transactions. You review and sign only in your own wallet on PayGuard.";

export const HELP_TEXT = [
  "PayGuard Stock Bot (Base tokenized stocks)",
  "",
  "Commands:",
  "/stocks - list supported Base tokenized stocks",
  "/buy <SYMBOL> <USDC_AMOUNT> <WALLET_ADDRESS> - run PayGuard StockShield checks and prepare a buy for your review",
  "  Example: /buy AAPLc 10 0xYourWalletAddress",
  "/help - show this help",
  "",
  NON_CUSTODIAL_NOTICE
].join("\n");

/** Constant-time comparison of the Telegram webhook secret. Fails closed when either value is missing. */
export function verifyTelegramWebhookSecret(provided, expected) {
  if (typeof expected !== "string" || expected.length === 0) return false;
  if (typeof provided !== "string" || provided.length === 0) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) {
    // Still run a comparison to avoid leaking length via early return timing.
    timingSafeEqual(b, b);
    return false;
  }
  return timingSafeEqual(a, b);
}

export function parseTelegramCommand(text) {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return { command: null, args: trimmed ? trimmed.split(/\s+/) : [], raw: trimmed };
  const parts = trimmed.split(/\s+/);
  const command = parts[0].slice(1).split("@")[0].toLowerCase();
  return { command, args: parts.slice(1), raw: trimmed };
}

export function looksLikePrivateKey(text) {
  if (typeof text !== "string") return false;
  return text.trim().split(/\s+/).some(token => PRIVATE_KEY_TOKEN_RE.test(token));
}

function isHttpsUrl(value) {
  if (typeof value !== "string") return false;
  try { return new URL(value).protocol === "https:"; } catch { return false; }
}

function normalizeStocks(list) {
  const tokens = Array.isArray(list) ? list : Array.isArray(list?.tokens) ? list.tokens : Array.isArray(list?.stocks) ? list.stocks : [];
  return tokens
    .map(t => ({
      symbol: typeof t?.symbol === "string" ? t.symbol : null,
      address: typeof t?.contract_address === "string" ? t.contract_address : typeof t?.address === "string" ? t.address : null,
      name: typeof t?.name === "string" ? t.name : null
    }))
    .filter(t => t.symbol && t.address && EVM_ADDRESS_RE.test(t.address));
}

function collectChecks(result) {
  const data = result?.data && typeof result.data === "object" ? result.data : {};
  const lists = [data.checks, data.securityGate?.checks];
  const out = [];
  const seen = new Set();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const c of list) {
      if (!c || typeof c !== "object") continue;
      const key = String(c.id ?? c.name ?? "") + "|" + String(c.status ?? "");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(c);
    }
  }
  return out;
}

/** Fail-closed readiness: only an explicit READY_FOR_USER_SIGNATURE with executable === true and no FAIL/UNKNOWN/BLOCKED check is ready. */
export function evaluateBuyIntentReadiness(result) {
  const data = result?.data && typeof result.data === "object" ? result.data : {};
  const decision = result?.decision ?? data.decision ?? null;
  const executable = result?.executable === true || (result?.executable === undefined && data.executable === true);
  const checks = collectChecks(result);
  const blocking = checks.filter(c => BLOCKING_CHECK_STATUSES.has(String(c.status ?? "UNKNOWN").toUpperCase()));
  const ready = result?.status === "OK" && decision === "READY_FOR_USER_SIGNATURE" && executable && blocking.length === 0
    && result?.trade_review?.review_only !== true;
  return { ready, decision, checks, blocking };
}

function describeCheck(c) {
  const id = c.id ?? c.name ?? "check";
  const status = String(c.status ?? "UNKNOWN").toUpperCase();
  const detail = typeof c.detail === "string" ? c.detail : typeof c.reason === "string" ? c.reason : typeof c.message === "string" ? c.message : "";
  return "- " + id + ": " + status + (detail ? " - " + detail : "");
}

function quoteSummaryLines(data) {
  const q = data?.quote;
  if (!q || typeof q !== "object") return [];
  const lines = [];
  if (q.buyAmount != null) lines.push("Quoted output (raw token units): " + q.buyAmount);
  if (q.minBuyAmount != null) lines.push("Minimum received (raw token units): " + q.minBuyAmount);
  if (q.slippageBps != null) lines.push("Slippage: " + q.slippageBps + " bps");
  return lines;
}

function checkStatusLines(checks) {
  return checks.slice(0, 25).map(c => "- " + (c.id ?? c.name ?? "check") + ": " + String(c.status ?? "UNKNOWN").toUpperCase());
}

async function reply(deps, chatId, text, extra = {}) {
  return deps.sendTelegramMessage({ chat_id: chatId, text, ...extra });
}

async function handleBuy(args, chatId, deps) {
  if (args.length !== 3) {
    return reply(deps, chatId, "Usage: /buy <SYMBOL> <USDC_AMOUNT> <WALLET_ADDRESS>\nExample: /buy AAPLc 10 0xYourWalletAddress");
  }
  const [symbolArg, amountArg, walletArg] = args;
  if (!SYMBOL_RE.test(symbolArg)) {
    return reply(deps, chatId, "Unknown or invalid stock symbol. Use /stocks to see supported Base tokenized stocks.");
  }
  if (!USDC_AMOUNT_RE.test(amountArg) || !Number.isFinite(Number(amountArg)) || !(Number(amountArg) > 0)) {
    return reply(deps, chatId, "Invalid USDC amount. Enter a positive number with up to 6 decimal places, e.g. /buy " + symbolArg + " 10 " + (EVM_ADDRESS_RE.test(walletArg) ? walletArg : "0xYourWalletAddress"));
  }
  if (!EVM_ADDRESS_RE.test(walletArg)) {
    return reply(deps, chatId, "Invalid wallet address. Provide your public Base wallet address (0x followed by 40 hex characters). Never send a private key or seed phrase.");
  }

  let stocks;
  try {
    stocks = normalizeStocks(await deps.getSupportedStocks());
  } catch {
    return reply(deps, chatId, "BLOCKED: the PayGuard tokenized-stock catalog is unavailable right now, so the stock could not be verified. Nothing was prepared.");
  }
  const matches = stocks.filter(s => s.symbol.toLowerCase() === symbolArg.toLowerCase());
  const addresses = new Set(matches.map(s => s.address.toLowerCase()));
  if (matches.length === 0) {
    return reply(deps, chatId, "Unknown stock: " + symbolArg + " is not in PayGuard's supported Base tokenized-stock catalog. Use /stocks to see supported stocks.");
  }
  if (addresses.size !== 1) {
    return reply(deps, chatId, "BLOCKED: " + symbolArg + " matches more than one contract in the catalog, so it cannot be resolved safely. Nothing was prepared.");
  }
  const stock = matches[0];

  let result;
  try {
    result = await deps.prepareBuyIntent({ stockAddress: stock.address, taker: walletArg, usdcAmount: amountArg, detail: "full" });
  } catch {
    return reply(deps, chatId, "BLOCKED: PayGuard buy preparation is unavailable right now. Nothing was prepared and nothing was signed.");
  }

  const readiness = evaluateBuyIntentReadiness(result);
  const header = stock.symbol + " buy for " + amountArg + " USDC (wallet " + walletArg + ")";

  if (!readiness.ready) {
    const lines = ["BLOCKED: " + header, "Decision: " + (readiness.decision ?? result?.status ?? "UNKNOWN")];
    const data = result?.data && typeof result.data === "object" ? result.data : {};
    if (readiness.blocking.length > 0) {
      lines.push("Blocking or unknown checks:");
      lines.push(...readiness.blocking.slice(0, 25).map(describeCheck));
    } else if (Array.isArray(data.blockedBy) && data.blockedBy.length > 0) {
      lines.push("Blocked by: " + data.blockedBy.join(", "));
    }
    const errors = Array.isArray(result?.errors) ? result.errors.filter(e => typeof e === "string") : [];
    if (typeof data.error === "string") errors.push(data.error);
    if (errors.length) lines.push("Reasons: " + [...new Set(errors)].join(" "));
    if (readiness.blocking.length === 0 && errors.length === 0 && !(Array.isArray(data.blockedBy) && data.blockedBy.length)) {
      lines.push("The buy gate did not return a ready decision. Missing or unknown evidence is treated as not ready.");
    }
    lines.push("No transaction was prepared for signing. Unknown or failed checks are never treated as passed.");
    return reply(deps, chatId, lines.join("\n"));
  }

  const data = result?.data && typeof result.data === "object" ? result.data : {};
  const summary = ["Ready for your review: " + header, "Decision: READY_FOR_USER_SIGNATURE", ...quoteSummaryLines(data)];
  const statuses = checkStatusLines(readiness.checks);
  if (statuses.length) summary.push("Checks:", ...statuses);
  summary.push(NON_CUSTODIAL_NOTICE);

  const review = result?.trade_review;
  if (review?.status === "ISSUED" && isHttpsUrl(review.url)) {
    return reply(deps, chatId, summary.join("\n"), {
      reply_markup: { inline_keyboard: [[{ text: "Review & Sign on PayGuard", url: review.url }]] }
    });
  }
  summary.push("The buy intent was prepared and checked, but no one-time review link could be issued because review storage is unavailable. Please try again later or use PayGuard directly.");
  return reply(deps, chatId, summary.join("\n"));
}

export async function handleTelegramUpdate(update, deps) {
  const message = update?.message;
  const chatId = message?.chat?.id;
  if (chatId === undefined || chatId === null || typeof message?.text !== "string") return { handled: false };

  if (looksLikePrivateKey(message.text)) {
    await reply(deps, chatId, "Warning: that looks like a private key. Never share your private key or seed phrase with anyone, including this bot. If it is a real key, move funds to a new wallet. " + NON_CUSTODIAL_NOTICE);
    return { handled: true, privateKeyWarning: true };
  }

  const parsed = parseTelegramCommand(message.text);
  const command = parsed?.command;
  if (command === "start" || command === "help") {
    await reply(deps, chatId, HELP_TEXT);
    return { handled: true };
  }
  if (command === "stocks") {
    let stocks;
    try {
      stocks = normalizeStocks(await deps.getSupportedStocks());
    } catch {
      await reply(deps, chatId, "The PayGuard tokenized-stock catalog is unavailable right now. Please try again later.");
      return { handled: true };
    }
    if (stocks.length === 0) {
      await reply(deps, chatId, "No supported Base tokenized stocks are listed right now.");
      return { handled: true };
    }
    const lines = ["Supported Base tokenized stocks (" + stocks.length + "):"];
    for (const s of stocks.slice(0, 80)) lines.push(s.symbol + " - " + s.address);
    if (stocks.length > 80) lines.push("...and " + (stocks.length - 80) + " more.");
    await reply(deps, chatId, lines.join("\n"));
    return { handled: true };
  }
  if (command === "buy") {
    await handleBuy(parsed.args, chatId, deps);
    return { handled: true };
  }
  await reply(deps, chatId, "Unknown command.\n\n" + HELP_TEXT);
  return { handled: true };
}

async function readRawBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "string") return req.body;
    if (Buffer.isBuffer(req.body)) return req.body.toString("utf8");
    if (typeof req.body === "object") return { parsed: req.body };
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new Error("Body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

export function createTelegramWebhookHandler(deps = {}) {
  const env = deps.env || process.env;
  return async function telegramWebhookHandler(req, res) {
    if (req.method !== "POST") {
      res.setHeader("allow", "POST");
      return sendJson(res, 405, { ok: false, error: "Method not allowed." });
    }
    const token = env.TELEGRAM_BOT_TOKEN;
    const secret = env.TELEGRAM_WEBHOOK_SECRET;
    if (typeof token !== "string" || token.length === 0) {
      return sendJson(res, 503, { ok: false, error: "Telegram bot is not configured." });
    }
    if (typeof secret !== "string" || secret.length === 0) {
      return sendJson(res, 503, { ok: false, error: "Telegram webhook secret is not configured." });
    }
    const provided = req.headers?.["x-telegram-bot-api-secret-token"];
    if (!verifyTelegramWebhookSecret(Array.isArray(provided) ? provided[0] : provided, secret)) {
      return sendJson(res, 401, { ok: false, error: "Unauthorized." });
    }
    let update;
    try {
      const raw = await readRawBody(req);
      update = typeof raw === "string" ? JSON.parse(raw) : raw.parsed;
      if (!update || typeof update !== "object" || Array.isArray(update)) throw new Error("Invalid update");
    } catch {
      return sendJson(res, 400, { ok: false, error: "Invalid JSON." });
    }
    const sendTelegramMessage = deps.sendTelegramMessage || (payload => defaultSendTelegramMessage(token, payload));
    try {
      await handleTelegramUpdate(update, {
        prepareBuyIntent: deps.prepareBuyIntent,
        getSupportedStocks: deps.getSupportedStocks,
        sendTelegramMessage
      });
    } catch (err) {
      console.error("[telegram-bot] update handling failed:", err?.message || "unknown error");
    }
    return sendJson(res, 200, { ok: true });
  };
}

export async function defaultSendTelegramMessage(token, payload, fetchImpl = fetch) {
  const response = await fetchImpl("https://api.telegram.org/bot" + token + "/sendMessage", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  return { ok: response.ok, status: response.status };
}
