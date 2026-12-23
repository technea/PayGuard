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
Served on `/mcp` **only when `MCP_ENABLE_STOCKSHIELD_TOOLS=true`**; otherwise `/mcp` serves the 19 core tools (the original 15 plus `payguard_analyze_stock_url`, `payguard_scan_website_snapshot`, `payguard_check_threat_intelligence_address` and `payguard_get_threat_intelligence_status`). With StockShield enabled the current total is 19 core + 20 StockShield + 3 read-only Base adapters = 42 tools. The StockShield-enabled MCP server includes its deployment commit in `serverInfo.version`, so clients can detect a newly deployed tool catalogue.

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
| `analyze_stock_quantitative_risk` | existing `getStockShieldHistory` service + deterministic historical risk statistics (hourly Base/USDC OHLCV) |
| `analyze_stock_portfolio_risk` | existing `getStockShieldHistory` service + timestamp-aligned portfolio covariance, correlation and risk contributions |
| `calculate_stock_position_with_atr` | existing hourly StockShield OHLCV/ATR service + existing `calculate_position` calculator |
| `calculate_stock_position_with_historical_risk` | existing hourly StockShield OHLCV/VaR/CVaR service + existing `calculate_position` calculator |
| `calculate_position`, `calculate_risk` | `calculateTrade` in `public/assets/js/calculators-core.js`, plus optional multi-constraint sizing caps |

StockShield asset observations go through `proxyStockShieldRequest` (existing `X-API-Key`, timeouts and strict response validators). The pre-transaction composite additionally reuses the existing 0x price inspector, GoPlus token-security service, canonical Base asset registry and Base RPC read path in `wallet-token-scanner.mjs`; it does not introduce another backend.

### Response contract
Every result: `tool`, `status` (`OK` / `PARTIAL` / `UNAVAILABLE` / `INVALID_INPUT`), `read_only: true`, `observed_at`, `sources[]` (operation, HTTP status, request time, `OBSERVED` or `UNAVAILABLE`), `data` (backend body verbatim), `limitations[]`, `errors[]`. Backend statuses (VERIFIED, UNVERIFIED, NOT_CHECKED, PARTIAL...) are never upgraded. A missing value stays `null`. A failed lookup is `UNAVAILABLE`, never zero or clean. Upstream error bodies and keys are never echoed. NAV is labelled a reference, not an executable price. General StockShield liquidity tools never infer impact from aggregate depth. The pre-transaction calculator's impact estimate is separately derived from a 0x requested-size price and a same-pair 10%-size reference quote; it is labelled as a route-size estimate, not a 0x-returned impact field.

## Environment variables (names only)
- `MCP_ENABLE_STOCKSHIELD_TOOLS` (set to `true` to expose the tools)
- `MCP_AUTH_TOKEN` (required in production, existing)
- `STOCKSHIELD_BACKEND_URL`, `STOCKSHIELD_API_KEY` (existing, same as the website proxy)

## Limitations
- The backend still has no historical-series or dedicated price-impact endpoint on `main`. The pre-transaction route-size estimate uses two 0x price observations and must not be described as an authoritative provider impact field.
- `get_stock_market_overview` reads the discovery snapshot, which the proxy limits to 500 rows.
- The Base docs MCP endpoint and auth are undocumented on the pages checked.

## Answer quality: server instructions and `interpretation`

Raw backend JSON is not an answer. Two additions help a client (Claude) answer the question that was actually asked. Neither adds a capability, a data source or any market logic.

**1. Server instructions.** When `MCP_ENABLE_STOCKSHIELD_TOOLS=true`, the `initialize` result carries an `instructions` string (MCP spec). It maps user intent to tools (availability, official-token check, price, liquidity, NAV, comparison, risk, complete assessment, position sizing), says to reuse a stock or address already mentioned, not to ask the user for what a tool can fetch, and gives the answer shape: direct answer, observed evidence with units/source/time, what it means, what is not confirmed, a practical conclusion. The base 15-tool server sends no instructions, so its contract is unchanged.

**2. `interpretation` on every tool result** (`src/mcp/stockshield-interpret.mjs`, pure functions, no I/O):

| Field | Content |
|---|---|
| `headline` | The direct answer with the real values, e.g. "The backend reports $800,000 in aggregate pool liquidity across 3 counted pools (liquidity status ...)." |
| `observed[]` | Individual findings with currency, units, source and timestamp. |
| `meaning[]` | What the observation does and does not imply. |
| `not_confirmed[]` | Missing, UNVERIFIED, NOT_CHECKED, PARTIAL or UNAVAILABLE evidence, naming the failed operation when known. |
| `follow_up[]` | Tools that would add missing evidence (e.g. `verify_stock_contract` after a directory match). |

The backend body stays verbatim under `data`; `interpretation` is derived from it and never replaces it.

Rules the tests enforce:

- Every number, status, source and timestamp is copied from the result. Nothing is estimated or defaulted. A missing value is listed as "not reported" and is never rendered as `$0` or `0`.
- UNVERIFIED, NOT_CHECKED and UNAVAILABLE are never described as safe, clean or verified. Only the identity check's own `VERIFIED` is called a registry match, and a directory match for a ticker is "a registry record", not a verified contract.
- Aggregate liquidity is "provider-reported pool depth, not guaranteed executable depth"; no price impact is inferred.
- A NAV/oracle reference is a benchmark, not an executable price. No quote is presented.
- A failed call says that nothing can be concluded; upstream bodies and keys are never echoed.

### Transport note

`initialize` without an `MCP-Protocol-Version` header now negotiates from `params.protocolVersion` for all three supported versions. Previously a client asking for `2025-03-26` or `2025-06-18` was rejected with "Protocol version mismatch" because the header (sent only after initialization) was compared with the server default. A header that is present and conflicts with the params is still rejected.
