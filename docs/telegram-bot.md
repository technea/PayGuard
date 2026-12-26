# PayGuard Telegram Bot (v1)

Non-custodial bot for preparing tokenized-stock buys on Base. It runs PayGuard's existing
`prepare_stock_buy_intent` StockShield pipeline and, only when the buy gate is ready, returns a
one-time PayGuard review link. The bot never asks for, stores or uses private keys or seed phrases,
and never signs or sends transactions.

## Commands

- `/start`, `/help`: welcome and command list
- `/stocks`: supported Base tokenized stocks (symbol and contract address from PayGuard's catalog)
- `/buy <SYMBOL> <USDC_AMOUNT> <WALLET_ADDRESS>`: e.g. `/buy AAPLc 10 0xYourWalletAddress`

A blocked, failed or unknown check returns `BLOCKED` with the reasons and no sign button.
Unknown is never treated as pass.

## Setup

1. In Telegram, open `@BotFather`, send `/newbot`, and copy the bot token.
2. Set these Vercel environment variables for the PayGuard project:
   - `TELEGRAM_BOT_TOKEN`: the BotFather token
   - `TELEGRAM_WEBHOOK_SECRET`: a random string of 1-256 characters (`A-Z a-z 0-9 _ -`)
   - One-time review links need durable intent storage: `PAYGUARD_INTENT_KV_REST_URL` + `PAYGUARD_INTENT_KV_REST_TOKEN`,
     or `KV_REST_API_URL` + `KV_REST_API_TOKEN`, or `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`.
     Without them the bot says the intent was checked but no review link could be issued.
3. Redeploy, then register the webhook:

```bash
curl -X POST "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  -d "url=https://<your-payguard-domain>/api/telegram/webhook" \
  -d "secret_token=$TELEGRAM_WEBHOOK_SECRET" \
  -d 'allowed_updates=["message"]'
```

Requests without the matching `X-Telegram-Bot-Api-Secret-Token` header are rejected (401).
If the token or secret is not configured, the endpoint returns 503.
