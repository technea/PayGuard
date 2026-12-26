import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import {
  handleTelegramUpdate,
  parseTelegramCommand,
  verifyTelegramWebhookSecret,
  createTelegramWebhookHandler
} from "../src/telegram-bot.mjs";

const STOCK = "0x1111111111111111111111111111111111111111";
const WALLET = "0x2222222222222222222222222222222222222222";
const REVIEW_URL = "https://pay-guard-orcin.vercel.app/stock-pnl?intent_id=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const FAKE_KEY = "0x" + "ab".repeat(32);

function harness(overrides = {}) {
  const sent = [];
  const calls = [];
  const deps = {
    sendTelegramMessage: async payload => { sent.push(payload); return { ok: true }; },
    getSupportedStocks: async () => ({ tokens: [{ symbol: "AAPLc", name: "Apple", contract_address: STOCK }] }),
    prepareBuyIntent: async input => { calls.push(input); return readyResult(); },
    ...overrides
  };
  return { sent, calls, deps };
}

function readyResult(tradeReview = { status: "ISSUED", url: REVIEW_URL, review_only: false }) {
  return {
    tool: "prepare_stock_buy_intent",
    status: "OK",
    decision: "READY_FOR_USER_SIGNATURE",
    executable: true,
    data: {
      decision: "READY_FOR_USER_SIGNATURE",
      executable: true,
      checks: [{ id: "stock_liquidity", status: "PASS" }, { id: "stock_oracle", status: "PASS" }],
      quote: { buyAmount: "12345", minBuyAmount: "12000", slippageBps: 100 }
    },
    errors: [],
    trade_review: tradeReview
  };
}

function msg(text) {
  return { update_id: 1, message: { message_id: 1, chat: { id: 42 }, text } };
}

function buttons(payload) {
  return payload.reply_markup?.inline_keyboard?.flat() ?? [];
}

test("parseTelegramCommand handles bot suffix and args", () => {
  assert.deepEqual(parseTelegramCommand("/buy@PayGuardBot AAPLc 10 " + WALLET).args, ["AAPLc", "10", WALLET]);
  assert.equal(parseTelegramCommand("/Start").command, "start");
});

test("/start and /help send welcome, commands and non-custodial warning", async () => {
  for (const cmd of ["/start", "/help"]) {
    const h = harness();
    await handleTelegramUpdate(msg(cmd), h.deps);
    assert.equal(h.sent.length, 1);
    assert.match(h.sent[0].text, /\/buy/);
    assert.match(h.sent[0].text, /\/stocks/);
    assert.match(h.sent[0].text, /non-custodial/i);
    assert.match(h.sent[0].text, /private key/i);
  }
});

test("/stocks lists catalog symbols and addresses", async () => {
  const h = harness();
  await handleTelegramUpdate(msg("/stocks"), h.deps);
  assert.match(h.sent[0].text, /AAPLc/);
  assert.ok(h.sent[0].text.includes(STOCK));
});

test("/buy validation errors do not call prepare", async () => {
  const cases = [
    ["/buy", /Usage/],
    ["/buy AAPLc 10", /Usage/],
    ["/buy AAPLc -5 " + WALLET, /Invalid USDC amount/],
    ["/buy AAPLc 0 " + WALLET, /Invalid USDC amount/],
    ["/buy AAPLc abc " + WALLET, /Invalid USDC amount/],
    ["/buy AAPLc 1.1234567 " + WALLET, /Invalid USDC amount/],
    ["/buy AAPLc 10 0x1234", /Invalid wallet address/],
    ["/buy TSLAX 10 " + WALLET, /Unknown stock/]
  ];
  for (const [text, re] of cases) {
    const h = harness();
    await handleTelegramUpdate(msg(text), h.deps);
    assert.equal(h.calls.length, 0, text);
    assert.match(h.sent[0].text, re, text);
    assert.equal(buttons(h.sent[0]).length, 0);
  }
});

test("/buy ready with one-time review link sends inline button with exact URL", async () => {
  const h = harness();
  await handleTelegramUpdate(msg("/buy aaplc 10 " + WALLET), h.deps);
  assert.deepEqual(h.calls[0], { stockAddress: STOCK, taker: WALLET, usdcAmount: "10", detail: "full" });
  assert.match(h.sent[0].text, /Ready for your review/);
  assert.match(h.sent[0].text, /AAPLc/);
  const b = buttons(h.sent[0]);
  assert.equal(b.length, 1);
  assert.equal(b[0].text, "Review & Sign on PayGuard");
  assert.equal(b[0].url, REVIEW_URL);
});

for (const status of ["UNKNOWN", "FAIL"]) {
  test("/buy blocked when a check is " + status + " reports BLOCKED with reasons and no sign button", async () => {
    const h = harness({
      prepareBuyIntent: async () => ({
        status: "OK",
        decision: "BLOCKED",
        executable: false,
        data: {
          decision: "BLOCKED",
          executable: false,
          blockedBy: ["stock_market_manipulation"],
          checks: [
            { id: "stock_liquidity", status: "PASS" },
            { id: "stock_market_manipulation", status, detail: "INCOMPLETE_MARKET_ACTIVITY_DATA" }
          ]
        },
        errors: [],
        // A review link may exist for blocked results; it must never become a sign button.
        trade_review: { status: "ISSUED", url: REVIEW_URL, review_only: true }
      })
    });
    await handleTelegramUpdate(msg("/buy AAPLc 10 " + WALLET), h.deps);
    assert.match(h.sent[0].text, /^BLOCKED/);
    assert.match(h.sent[0].text, new RegExp("stock_market_manipulation: " + status));
    assert.match(h.sent[0].text, /INCOMPLETE_MARKET_ACTIVITY_DATA/);
    assert.equal(buttons(h.sent[0]).length, 0);
    assert.equal(h.sent[0].reply_markup, undefined);
  });
}

test("/buy with READY decision but an UNKNOWN check stays BLOCKED", async () => {
  const h = harness({
    prepareBuyIntent: async () => {
      const r = readyResult();
      r.data.checks.push({ id: "stock_oracle", status: "UNKNOWN" });
      return r;
    }
  });
  await handleTelegramUpdate(msg("/buy AAPLc 10 " + WALLET), h.deps);
  assert.match(h.sent[0].text, /^BLOCKED/);
  assert.equal(buttons(h.sent[0]).length, 0);
});

test("/buy ready but review storage unavailable reports clearly without a broken button", async () => {
  const h = harness({
    prepareBuyIntent: async () => readyResult({ status: "UNAVAILABLE", url: null })
  });
  await handleTelegramUpdate(msg("/buy AAPLc 10 " + WALLET), h.deps);
  assert.match(h.sent[0].text, /prepared and checked/);
  assert.match(h.sent[0].text, /review storage is unavailable/);
  assert.equal(h.sent[0].reply_markup, undefined);
});

test("private key paste is warned about and never echoed", async () => {
  for (const text of [FAKE_KEY, FAKE_KEY.slice(2), "/buy AAPLc 10 " + FAKE_KEY]) {
    const h = harness();
    await handleTelegramUpdate(msg(text), h.deps);
    assert.equal(h.calls.length, 0);
    assert.match(h.sent[0].text, /Never share your private key/);
    assert.equal(JSON.stringify(h.sent).includes(FAKE_KEY.slice(2)), false);
  }
});

test("verifyTelegramWebhookSecret fails closed", () => {
  assert.equal(verifyTelegramWebhookSecret("s3cret", "s3cret"), true);
  assert.equal(verifyTelegramWebhookSecret("wrong", "s3cret"), false);
  assert.equal(verifyTelegramWebhookSecret(undefined, "s3cret"), false);
  assert.equal(verifyTelegramWebhookSecret("s3cret", ""), false);
  assert.equal(verifyTelegramWebhookSecret("", ""), false);
});

function fakeReq({ method = "POST", headers = {}, body = "" } = {}) {
  const req = Readable.from([Buffer.from(body)]);
  req.method = method;
  req.headers = headers;
  return req;
}

function fakeRes() {
  const res = { statusCode: 200, headers: {}, body: "" };
  res.setHeader = (k, v) => { res.headers[k.toLowerCase()] = v; };
  res.end = b => { res.body = b ?? ""; };
  return res;
}

test("webhook handler status codes", async () => {
  const handled = [];
  const deps = {
    env: { TELEGRAM_BOT_TOKEN: "123:abc", TELEGRAM_WEBHOOK_SECRET: "topsecret" },
    sendTelegramMessage: async p => { handled.push(p); },
    getSupportedStocks: async () => ({ tokens: [] }),
    prepareBuyIntent: async () => readyResult()
  };
  const handler = createTelegramWebhookHandler(deps);
  const secretHeader = { "x-telegram-bot-api-secret-token": "topsecret" };

  let res = fakeRes();
  await handler(fakeReq({ method: "GET" }), res);
  assert.equal(res.statusCode, 405);

  res = fakeRes();
  await createTelegramWebhookHandler({ ...deps, env: { TELEGRAM_WEBHOOK_SECRET: "topsecret" } })(fakeReq({ headers: secretHeader, body: "{}" }), res);
  assert.equal(res.statusCode, 503);

  res = fakeRes();
  await createTelegramWebhookHandler({ ...deps, env: { TELEGRAM_BOT_TOKEN: "123:abc" } })(fakeReq({ headers: secretHeader, body: "{}" }), res);
  assert.equal(res.statusCode, 503);

  res = fakeRes();
  await handler(fakeReq({ headers: { "x-telegram-bot-api-secret-token": "nope" }, body: "{}" }), res);
  assert.equal(res.statusCode, 401);

  res = fakeRes();
  await handler(fakeReq({ body: "{}" }), res);
  assert.equal(res.statusCode, 401);

  res = fakeRes();
  await handler(fakeReq({ headers: secretHeader, body: "{not json" }), res);
  assert.equal(res.statusCode, 400);

  res = fakeRes();
  await handler(fakeReq({ headers: secretHeader, body: JSON.stringify(msg("/start")) }), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body), { ok: true });
  assert.equal(handled.length, 1);
  assert.match(handled[0].text, /PayGuard Stock Bot/);
});
