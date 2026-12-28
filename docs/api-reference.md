# PayGuard API Reference

PayGuard exposes read-only security checks and transaction-inspection APIs. The endpoints below return analysis only; they do not sign transactions, transfer funds, or execute payments.

For tool-level schemas, see [MCP Tools](mcp-tools.md). For trust boundaries and limitations, see [Security Model](security-model.md).

## Core endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/analyze-url` | URL phishing, impersonation and reputation analysis |
| POST | `/api/scan-website-snapshot` | Passive analysis of HTML and headers supplied by the caller |
| POST | `/api/check-payment` | Check x402 payment requirements against an explicit policy |
| POST | `/api/inspect-calldata` | Inspect transaction calldata and ERC-20 approvals |
| POST | `/api/token-security` | Token risk screening |
| POST | `/api/address-security` | Address reputation screening |
| POST | `/api/scan-wallet-tokens` | Scan tokens held by a wallet |
| POST | `/api/zeroex-price` | Read-only 0x price and liquidity inspection |
| POST | `/api/zeroex-quote` | Read-only 0x quote and transaction inspection |
| POST | `/api/zeroex-decode` | Decode Base AllowanceHolder calldata |
| POST | `/api/stock-url-analysis` | Tokenized-stock URL analysis |
| POST | `/api/threat-intelligence/address` | Threat-intelligence address lookup |
| GET | `/api/threat-intelligence/status` | Threat-intelligence source status |
| POST | `/api/threat-report` | Create a redacted report draft; it is **not submitted** |
| POST | `/api/assess` | Run a unified, read-only security assessment |

The website snapshot endpoint is listed once. It analyzes only caller-supplied evidence; it does not fetch or visit the target website.

## General endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/capabilities` | Service and provider configuration |
| GET | `/health` | Service health |
| GET | `/metrics` | Prometheus metrics |
| GET | `/.well-known/x402-bazaar.json` | x402 discovery metadata |
| GET | `/api/bazaar` | x402 discovery metadata |

## Request conventions

- Default local URL: `http://localhost:8080` (configurable with `HOST` and `PORT`).
- Send JSON requests with `Content-Type: application/json`.
- Request body limit: 64 KB.
- Default rate limit: 120 requests per client IP per 60 seconds.
- Default concurrency limit: 100 in-flight requests.
- Provider-backed security checks use Base Mainnet, chain ID `8453`.

## Responses and safety

- Invalid input and unavailable providers fail closed, commonly returning `UNVERIFIED`; this does not mean safe.
- A missing reputation result is not proof that a URL, token, address, or wallet is legitimate.
- `/api/scan-website-snapshot` never makes network requests. Its findings apply only to the snapshot supplied by the caller.
- `/api/threat-report` creates a local draft only. It does not submit or transmit a report.
- 0x price and quote responses are inspection data, not proof that a transaction is safe. They do not execute trades.
- `/api/check-payment` evaluates supplied payment requirements against supplied policy. It does not authenticate the merchant or execute payment.

## Optional x402 gate

Set `PAYGUARD_REQUIRE_X402=true` to require a payment proof for POST check endpoints. Without a valid proof, the server returns HTTP `402`. Live settlement requires the configured facilitator and `X402_LIVE_SETTLEMENT=true`. This gate is optional and is not enabled by default.
