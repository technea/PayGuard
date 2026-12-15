# Base MCP + StockShield MCP integration

Two separate MCP servers are involved. They are not merged, and Claude orchestrates both.

| | PayGuard MCP (ours) | Base wallet MCP (Coinbase) |
|---|---|---|
| URL | `https://<your-payguard-host>/mcp` | `https://wallet-mcp.coinbase.com` |
| Transport | Streamable HTTP | HTTP |
| Auth | `Authorization: Bearer $MCP_AUTH_TOKEN` | Approve once in Coinbase Wallet (documented for Claude only) |
| Data | StockShield backend + deterministic calculators | The user's own wallet |
| Writes | **None. Read-only.** | `send`, `swap`, `sign`, `send_calls`, x402 payments, each approved in Coinbase Wallet |

Base's own pages (base.org/agents and the linked Coinbase docs, checked 2026-12-15) describe the "Base MCP" as the Coinbase **Wallet MCP**. It has read tools (`get_wallets`, `get_portfolio`, `search_tokens`, `get_transaction_history`, `get_request_status`) and write tools. A separate **Base Docs MCP** (`search_base_documentation`, `query_docs_filesystem_base_documentation`, `submit_feedback`) is mentioned at `docs.base.org/mcp`; its endpoint, auth and setup are not documented on the pages checked. **Neither exposes StockShield data**, and PayGuard does not proxy either one.

Because the wallet MCP can sign and move assets, PayGuard does not bundle it. A user who wants it adds it to Claude themselves and approves every write inside Coinbase Wallet.

## Connecting (as documented by Base)
```
claude mcp add --transport http base-mcp https://wallet-mcp.coinbase.com
codex mcp add base-mcp --url https://wallet-mcp.coinbase.com/
```
PayGuard (once deployed with the settings below):
```
claude mcp add --transport http payguard https://<your-payguard-host>/mcp --header "Authorization: Bearer <token>"
```

## StockShield tools (read-only)
Served on `/mcp` **only when `MCP_ENABLE_STOCKSHIELD_TOOLS=true`**; otherwise `/mcp` is unchanged (15 base tools).

| Tool | Backed by (existing) |
|---|---|
| `search_stocks` | backend `GET /stockshield/agent/search` |
| `get_stock_details` | `GET /stockshield/authenticity/{addr}` |
| `get_stock_price` | `GET /stockshield/market/{addr}` |
| `get_stock_liquidity` | `GET /stockshield/liquidity/{addr}` |
| `get_stock_market_overview` | `GET /stockshield/discovery` |
| `compare_stock_markets` | `search` + `market` per token; unresolved or ambiguous tokens are reported, never guessed |
| `verify_stock_contract` | `authenticity` + `contract-security` |
| `get_stock_nav` | `GET /stockshield/nav/{addr}` |
| `get_stock_risk_report` | `GET /stockshield/agent/inspect/{addr}` |
| `calculate_position`, `calculate_risk` | `calculateTrade` in `public/assets/js/calculators-core.js` (the website's calculator) |

Backend calls go through `proxyStockShieldRequest` (existing `X-API-Key`, timeouts and strict response validators). The tools add no market, liquidity or verification logic.

### Response contract
Every result: `tool`, `status` (`OK` / `PARTIAL` / `UNAVAILABLE` / `INVALID_INPUT`), `read_only: true`, `observed_at`, `sources[]` (operation, HTTP status, request time, `OBSERVED` or `UNAVAILABLE`), `data` (backend body verbatim), `limitations[]`, `errors[]`. Backend statuses (VERIFIED, UNVERIFIED, NOT_CHECKED, PARTIAL...) are never upgraded. A missing value stays `null`. A failed lookup is `UNAVAILABLE`, never zero or clean. Upstream error bodies and keys are never echoed. NAV is labelled a reference, not an executable price, and price impact is never inferred from aggregate liquidity.

## Environment variables (names only)
- `MCP_ENABLE_STOCKSHIELD_TOOLS` (set to `true` to expose the tools)
- `MCP_AUTH_TOKEN` (required in production, existing)
- `STOCKSHIELD_BACKEND_URL`, `STOCKSHIELD_API_KEY` (existing, same as the website proxy)

## Limitations
- The backend still has no historical-series or price-impact endpoint on `main`; none is claimed.
- `get_stock_market_overview` reads the discovery snapshot, which the proxy limits to 500 rows.
- The Base docs MCP endpoint and auth are undocumented on the pages checked.
