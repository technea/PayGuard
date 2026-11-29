# 0x Trade Analytics Integration (Optional, Historical Only)

PayGuard includes an optional, standalone, read-only module ([src/zeroex-trade-analytics.mjs](../src/zeroex-trade-analytics.mjs)) for querying historical trade execution data from the official **0x Trade Analytics API v2**.

> [!IMPORTANT]
> **Historical Reporting Only — Not a Real-Time Security Oracle:**
> Trade Analytics provides historical reporting for trades routed through your application's 0x API key, not guaranteed real-time trade visibility. Its results **never** independently determine or override `PASS`, `BLOCK`, `ALLOW`, `WARN`, or any PayGuard core security verdict.

---

## Supported Endpoints

| Endpoint | Function | Purpose |
| :--- | :--- | :--- |
| `GET https://api.0x.org/trade-analytics/swap` | `fetchZeroExSwapTrades(input, trustedOptions)` | Historical 0x Swap API trades |
| `GET https://api.0x.org/trade-analytics/gasless` | `fetchZeroExGaslessTrades(input, trustedOptions)` | Historical 0x Gasless API trades |

---

## Authentication & Configuration

All requests send the required official headers:
- `0x-api-key`: Read from `process.env.ZEROEX_API_KEY` (or `trustedOptions.apiKey`). Never exposed in logs, errors, or returned objects.
- `0x-version`: `v2`

Feature flags are **disabled by default** in `.env.example` and fail closed:

```env
ZEROEX_API_KEY=your_0x_api_key
PAYGUARD_ZEROEX_ANALYTICS_ENABLED=false
PAYGUARD_ZEROEX_ANALYTICS_SWAP_ENABLED=false
PAYGUARD_ZEROEX_ANALYTICS_GASLESS_ENABLED=false
```

Untrusted caller input is sanitized by `sanitizeZeroExAnalyticsInput()` so callers cannot override feature flags, `baseUrl`, `apiKey`, or `fetchImpl`.

---

## Supported Chains & Query Parameters

- **Default Chain:** Base Mainnet (`8453`). Accepts `8453`, `"base"`, `"base-mainnet"`, `"eip155:8453"`, or positive integer EVM chain IDs supported by 0x.
- **Query Parameters:**
  - `chainId`: Optional EVM chain ID (defaults to `"8453"`).
  - `startTimestamp`: Optional Unix timestamp (seconds) or ISO-8601 date string.
  - `endTimestamp`: Optional Unix timestamp (seconds) or ISO-8601 date string (must be `>= startTimestamp`).
  - `cursor`: Optional pagination cursor (`nextCursor` from previous page).
  - `taker`: Optional 20-byte EVM hex address.
  - `sellToken`: Optional 20-byte EVM hex token address.
  - `buyToken`: Optional 20-byte EVM hex token address.
  - `maxPages`: Optional integer (`1` to `25`, default `1` unless `trustedOptions.paginate === true` which defaults to `10`).

---

## Pagination Behavior

- Uses cursor-based pagination (`nextCursor` -> `cursor`).
- Tracks `seenCursors` and halts cleanly with `DUPLICATE_CURSOR_DETECTED` if the provider returns a repeated cursor.
- Caps total pages per call at `MAX_ALLOWED_PAGES` (`25`) to prevent excessive API requests.

---

## Normalized Response Structure

Each response sets `readOnly: true`, `historicalAnalyticsOnly: true`, and `securityVerdictCapable: false`.

Each normalized record in `trades` includes (with `null` for unavailable fields — never fabricated):
- `provider`: `"0x-trade-analytics"`
- `tradeType`: `"swap"` or `"gasless"`
- `chainId`, `transactionHash`, `blockNumber`, `timestamp`, `timestampIso`
- `taker`, `sellToken`, `buyToken`, `sellAmount`, `buyAmount`
- `volumeUsd`
- `fees`: `{ integratorFee: { amount, token } | null, zeroExFee: { amount, token } | null } | null`
- `gas`: `{ gasUsed, gasPrice }`
- `slippage`: `{ slippageBps, price }`
- `appName`, `zid`
- `recordStatus`: `"FINALIZED"` | `"PROVISIONAL"` | `"INCOMPLETE"`
- `finalizationStatus`: `"FINALIZED"` | `"PROVISIONAL"` | `"INCOMPLETE"`
- `dataFreshness`: `"HISTORICAL_FINALIZED"` | `"HISTORICAL_PROVISIONAL"` | `"HISTORICAL_INCOMPLETE"`

---

## Data Freshness, Rate Limits, and Known Limitations

- **Provisional vs. Finalized Records:** 0x Trade Analytics may update historical records periodically and finalize them later. Records missing core fields (`transactionHash`, `sellToken`, `buyToken`, `sellAmount`, `buyAmount`) are marked `INCOMPLETE`; records without explicit provider finalization are conservatively marked `PROVISIONAL`.
- **Rate Limits:** HTTP `429` fails closed with `dataStatus: "RATE_LIMITED"` and surfaces `Retry-After` metadata without polling loops.
- **Timeouts & Retries:** Requests use `AbortController` (`8000ms` default) and a `512 KB` response-size cap. Timeouts do not retry; only transient `502`/`503`/`504` or network errors retry up to `DEFAULT_MAX_RETRIES` (`1`) with bounded backoff.
- **API Scope Limitation:** Trade Analytics only returns trades routed through your application's 0x API key, not arbitrary on-chain DEX activity. For on-chain verification, use PayGuard's existing Base RPC and calldata inspection modules.

