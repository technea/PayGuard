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

## Supported Query Parameters

The official 0x Trade Analytics v2 endpoints support **only** the following query parameters:

- `cursor`: Optional pagination cursor (`nextCursor` from previous page).
- `startTimestamp`: Optional Unix timestamp (seconds) or ISO-8601 date string.
- `endTimestamp`: Optional Unix timestamp (seconds) or ISO-8601 date string (must be `>= startTimestamp`).

> [!NOTE]
> `chainId`, `taker`, `sellToken`, and `buyToken` are **not** supported server-side filter parameters on `/trade-analytics/swap` or `/trade-analytics/gasless`. They are stripped by `sanitizeZeroExAnalyticsInput()` and are never sent in outbound API query strings.

Client-side control option (not sent to 0x):
- `maxPages`: Optional integer (`1` to `25`, default `1` unless `trustedOptions.paginate === true` which defaults to `10`).

---

## Pagination Behavior

- Uses cursor-based pagination (`nextCursor` -> `cursor`).
- Tracks `seenCursors` and halts cleanly with `DUPLICATE_CURSOR_DETECTED` if the provider returns a repeated cursor.
- Caps total pages per call at `MAX_ALLOWED_PAGES` (`25`) to prevent excessive API requests.

---

## Normalized Response Structure

Each response sets `readOnly: true`, `historicalAnalyticsOnly: true`, and `securityVerdictCapable: false`.

Each normalized record in `trades` maps documented official 0x Trade Analytics v2 fields (with `null` or `[]` for unavailable fields — never fabricated):
- `provider`: `"0x-trade-analytics"`
- `tradeType`: `"swap"` or `"gasless"`
- `chainId`, `chainName`, `transactionHash`, `blockNumber`, `timestamp`, `timestampIso`
- `taker`, `sellToken`, `buyToken`, `sellTokenSymbol`, `buyTokenSymbol`, `sellAmount`, `buyAmount`
- `tokens`: `Array<{ address, symbol }>`
- `volumeUsd`, `slippageBps`
- `fees`: `{ integratorFee: { token, amount, amountUsd, recipient } | null, integratorFees: Array<{ token, amount, amountUsd, recipient }>, zeroExFee: { token, amount, amountUsd, recipient } | null } | null`
- `gasUsed`, `protocolVersion`, `tradeId`, `zid`, `service`, `appName`
- `recordStatus`: `"POLICY_FINALIZED"` | `"PROVISIONAL"` | `"INCOMPLETE"`
- `finalizationStatus`: `"POLICY_FINALIZED"` | `"PROVISIONAL"` | `"INCOMPLETE"`
- `dataFreshness`: `"HISTORICAL_POLICY_FINALIZED"` | `"HISTORICAL_PROVISIONAL"` | `"HISTORICAL_INCOMPLETE"`
- `providerConfirmedFinality`: `false` (always `false`; individual records carry no provider finality flag)

Unknown optional fields are not treated as guaranteed schema fields and can be preserved in `extraFields` when `trustedOptions.preserveExtra === true`.

---

## Data Freshness, Rate Limits, and Known Limitations

- **Conservative & Policy-Derived Finalization:** 0x publishes a 48-hour data-finalization policy (a provider-level SLA), not a per-record confirmation field. Records missing core fields (`transactionHash`, `sellToken`, `buyToken`, `sellAmount`, `buyAmount`) are marked `INCOMPLETE`. Complete records within the 48-hour window (or without a timestamp) are marked `PROVISIONAL`. Complete records `>= 48` hours old relative to `trustedOptions.nowMs` (or `Date.now()`) are marked `POLICY_FINALIZED` (policy-derived, never provider-confirmed). Undocumented `finalized` or `status` fields are never interpreted as finality.
- **Rate Limits:** HTTP `429` fails closed with `dataStatus: "RATE_LIMITED"` and surfaces `Retry-After` metadata without polling loops.
- **Timeouts & Retries:** Requests use `AbortController` (`8000ms` default) and a `512 KB` response-size cap. Timeouts do not retry; only transient `502`/`503`/`504` or network errors retry up to `DEFAULT_MAX_RETRIES` (`1`) with bounded backoff.
- **API Scope Limitation:** Trade Analytics only returns trades routed through your application's 0x API key, not arbitrary on-chain DEX activity. For on-chain verification, use PayGuard's existing Base RPC and calldata inspection modules.

