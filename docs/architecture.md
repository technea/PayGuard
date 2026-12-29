# PayGuard Architecture

PayGuard checks first and never holds your keys. Anything that moves money is approved by you, in your own wallet.

## How the parts connect

| Part | What it does |
|---|---|
| Website | URL checks, StockShield, Stock P&L and calculators in your browser |
| MCP server (`/mcp`) | The same checks and stock research for AI agents |
| API server (`server.mjs`) | Serves the website, the HTTP API and MCP. Runs on Vercel |
| StockShield service | A separate FastAPI service for stock market data and security checks |
| Data providers | Base RPC, Coinbase, DexScreener, CoinMarketCap, GoPlus, Blockscout, 0x and public threat feeds |
| Your wallet | The only place a transaction can be signed |

## What happens in a check

1. You or your agent send a website, token, address or transaction.
2. The server validates the input and applies request limits.
3. The relevant checks run, using providers where needed.
4. You get a result that shows what was checked and what is still unknown.

## What happens in a trade

1. You choose a supported stock and an amount.
2. PayGuard fetches a fresh quote and runs the security checks.
3. A failed or unknown required check stops the trade.
4. Your wallet shows the transaction and you decide.
5. Success is shown only after Base confirms it.

See also: [Security Model](security-model.md), [API Reference](api-reference.md) and [MCP Tools](mcp-tools.md).
