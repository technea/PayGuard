# PayGuard API Reference

Check websites, tokens, addresses and transactions over HTTP. Every endpoint below is read-only: it never signs, sends or pays.

**Base URL:** `https://pay-guard-orcin.vercel.app`

## Quick start

No API key is needed. Send JSON and read the result:

```bash
curl -X POST https://pay-guard-orcin.vercel.app/api/analyze-url \
  -H "Content-Type: application/json" \
  -d '{"url":"https://base.org"}'
```

## Websites

| Endpoint | What you get |
|---|---|
| `POST /api/analyze-url` | Phishing, impersonation and reputation verdict. Send `url` |
| `POST /api/stock-url-analysis` | Whether a company website matches a recorded official domain. Send `url` |
| `POST /api/threat-intelligence` | Matches in public threat feeds. Send `url` |
| `POST /api/scan-website-snapshot` | Findings in page content you supply. The site is not visited. Send `targetUrl`, `html` |

## Tokens and addresses

| Endpoint | What you get |
|---|---|
| `POST /api/token-security` | Token risk screening. Send `contractAddress` |
| `POST /api/address-security` | Address reputation screening. Send `address` |
| `POST /api/threat-intelligence/address` | Matches in public threat feeds. Send `address` |

## Transactions and prices

| Endpoint | What you get |
|---|---|
| `POST /api/zeroex-price` | Indicative 0x price and liquidity. Send `chainId`, `sellToken`, `buyToken`, `sellAmount` |
| `POST /api/zeroex-decode` | Decoded 0x transaction data. Send `to`, `data`, `value` |

## Combined check and reports

| Endpoint | What you get |
|---|---|
| `POST /api/assess` | One report that combines the relevant checks. Send `url`, `contractAddress` or `address` |
| `POST /api/threat-report` | A redacted report draft. It is not submitted anywhere. Send `url` |

## Status

| Endpoint | You get |
|---|---|
| `GET /health` | Whether the service is up |
| `GET /api/capabilities` | Which providers are configured |
| `GET /api/threat-intelligence/status` | Freshness of each threat feed |

## Reading results

- `UNVERIFIED` or `UNKNOWN` means the check could not confirm the result. It does not mean safe.
- No reputation match is not proof that something is legitimate.
- A price or decoded transaction is information only, not approval to sign.

## Limits

| Limit | Value |
|---|---|
| Request body | 64 KB |
| Requests | 120 per minute per IP address |
| Network | Base Mainnet (chain ID `8453`) |

Errors return JSON with an `error` message. A `429` status means you should wait and retry.

See also: [MCP Tools](mcp-tools.md) and [Security Model](security-model.md).
