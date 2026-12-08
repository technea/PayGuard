# StockShield: Node.js and FastAPI integration

## Service boundary

PayGuard StockShield is implemented in two separate repositories. They are not one combined application and should remain separately deployable:

1. **Node.js — `technea/PayGuard`**: serves the PayGuard dashboard and public application API. Its B20 inspector reads Base protocol/factory configuration. It also acts as the only browser-facing gateway to FastAPI.
2. **Python FastAPI — `technea/PayGuard-backend`**: runs the StockShield evidence engine. It owns the Coinbase tokenized-stock reference checks, official NAV-feed checks, DEX liquidity analysis, market-manipulation heuristics, combined security inspection, and Base RPC health endpoint.

The browser calls Node.js only. Node.js calls FastAPI server-to-server. FastAPI continues to call its configured external providers and Base RPC. Neither repository imports the other's source code, shares a process, or merges runtimes.

## Request flow

```text
Browser / PayGuard Dashboard
          |
          | POST /api/stockshield/combined-inspect
          v
Node.js PayGuard API
          |
          +---- Node B20 protocol inspector
          |
          +---- HTTPS + X-API-Key
                    |
                    v
             Separate FastAPI service
                    |
                    +---- Coinbase Tokenized Stocks API
                    +---- Chainlink NAV references
                    +---- DexScreener liquidity / activity
                    +---- Base JSON-RPC
```

The combined result preserves the two evidence sources under `checks.nodeB20` and `checks.fastApi`. It does not merge or overwrite their underlying evidence.

## Node.js API routes

### `POST /api/stockshield/fastapi-agent`

Forwards a contract address (and optional symbol) to FastAPI:

`GET /stockshield/agent/inspect/{token_address}?symbol=...`

The Node proxy validates the contract address and response structure, applies an eight-second default timeout (capped at fifteen seconds), rejects redirects, bounds the JSON response size, and sends the API key only in the `X-API-Key` header.

### `POST /api/stockshield/combined-inspect`

Runs the Node.js B20 protocol inspector and the FastAPI aggregate StockShield agent concurrently. The top-level status follows conservative precedence:

- `RISK_DETECTED`: either source reports a deterministic risk.
- `UNVERIFIED`: either source is unavailable, incomplete, or cannot establish its expected clean state.
- `NO_RISK_SIGNAL_DETECTED`: only when both sources complete and report their configured clean states.

A clean status is not a safety guarantee.

### `GET /api/stockshield/base-rpc-health`

Forwards to FastAPI's `/stockshield/base/rpc-health` route and validates the expected Base Mainnet chain ID (8453).

### `GET /api/capabilities`

Reports whether the FastAPI connection is configured. It does not reveal the upstream URL, API key, or other secrets.

## Configuration

### Node.js deployment

Set these as server-side environment variables in the Node.js/Vercel project:

- `STOCKSHIELD_BACKEND_URL`: HTTPS origin of the separately deployed FastAPI service, for example `https://payguard-backend.example.com`. Do not add the `/stockshield` route suffix.
- `STOCKSHIELD_API_KEY`: strong random shared key used by the FastAPI `X-API-Key` dependency.

Do not use a `NEXT_PUBLIC_*` variable and do not place the key in dashboard HTML or browser JavaScript.

### FastAPI deployment

On the separate FastAPI host, set:

- `STOCKSHIELD_ENV=production`
- `STOCKSHIELD_API_KEY`: the exact same shared key configured in Node.js.
- `STOCKSHIELD_BASE_RPC_URL`: a dedicated Base Mainnet RPC URL where available.

Keep FastAPI behind HTTPS and its existing deployment/reverse-proxy arrangement. Do not create a second service or expose an unauthenticated Uvicorn port. The API key must be provisioned through the host's secret store/environment configuration and must never be committed.

## Failure behavior

- Missing Node URL or key: proxy reports configuration unavailable; combined result remains `UNVERIFIED`.
- FastAPI authentication mismatch: sanitized upstream-authentication error; no key or response body is returned.
- FastAPI timeout: HTTP 504; combined result remains `UNVERIFIED`.
- FastAPI unavailable or returns a 5xx: fail closed; never substitute a clean Node-only verdict.
- Invalid JSON or malformed/incomplete FastAPI schema: HTTP 502 for the direct proxy route; combined result remains `UNVERIFIED`.
- FastAPI 422: passed through as a sanitized invalid-request response.
- Upstream redirects are rejected. The browser cannot choose the upstream host or path.

## Ownership / no duplication

Keep the existing FastAPI StockShield analysis in `technea/PayGuard-backend`. Do not port its Coinbase, NAV, liquidity, or manipulation logic into Node.js. Keep the Node B20 contract/protocol inspection in `technea/PayGuard`. The new bridge connects their outputs without merging the two implementations.

Both backends are advisory and read-only. No key custody, wallet signing, approvals, or transaction execution is added by this integration.
