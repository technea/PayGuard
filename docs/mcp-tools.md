# PayGuard MCP Tools Reference

PayGuard exposes Model Context Protocol (MCP) tools via `plugin.tools` (including payment policy, URL sentinel, threat report, calldata inspection, token/address/wallet security, NEAR security, and read-only 0x Swap v2 inspection/decoding). All tools return structured JSON with a **verdict**, **riskLevel**, and **findings** or **checks** array. All tools are advisory — they do not execute payments, sign transactions, or block wallet operations outside of PayGuard-controlled paths.

---

## Verdict and Risk Level Reference

### Verdicts

| Verdict | Description |
|---------|-------------|
| `PASS` | All configured checks passed. Advisory only — does not guarantee safety. |
| `REVIEW` | Risk signals detected. Human or agent review required before proceeding. |
| `BLOCK` | High or critical risk. PayGuard-controlled signing paths abort automatically. |
| `UNVERIFIED` | Insufficient data or provider unavailable. Treat as unknown risk — never as safe. |
| `SUSPICIOUS` | URL Sentinel: significant heuristic warning signals. |
| `CAUTION` | URL Sentinel: moderate signals; exercise caution. |
| `KNOWN_MALICIOUS` | URL Sentinel: a configured reputation provider returned a confirmed threat match. |
| `EXPECTED_DOMAIN_MATCH` | Legacy URL Sentinel value. A supplied expected-domain match is contextual evidence only; treat it as `UNVERIFIED`. |
| `NO_KNOWN_THREAT` | Legacy URL Sentinel value. No-match results remain `UNVERIFIED` / `UNKNOWN`, never `LOW` or safe. |

### Risk Levels

| Level | Meaning |
|-------|---------|
| `CRITICAL` | Severe threat (honeypot, sanctions, phishing confirmed) |
| `HIGH` | Significant risk requiring immediate attention |
| `MEDIUM` | Moderate signals; manual review advised |
| `LOW` | No significant risk signals detected |
| `UNKNOWN` | Risk cannot be assessed (unavailable data) |

---

## 1. `payguard_check_payment_intent`

Validates an x402 payment requirement against an explicit user-supplied intent policy. Returns PASS, REVIEW, or BLOCK with per-check explanations.

> [!NOTE]
> This tool never executes payments. It only compares caller-supplied data.

### Input Schema

```json
{
  "intent": {
    "expectedResourceUrl": "https://api.example.com/report",
    "maxAmountAtomic": "2000",
    "allowedNetworks": ["eip155:8453"],
    "allowedAssets": ["0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
    "allowedPayTo": ["0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"],
    "allowedSchemes": ["exact"],
    "maxTimeoutSeconds": 300
  },
  "paymentRequirements": {
    "resource": "https://api.example.com/report",
    "accepts": [
      {
        "scheme": "exact",
        "network": "eip155:8453",
        "asset": "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "payTo": "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        "maxAmountRequired": "1000",
        "amount": "1000",
        "timeout": 120
      }
    ]
  }
}
```

**Key rules:**
- `maxAmountAtomic` must be a non-negative integer string (no floating point)
- Policy values must come from a **trusted configuration source**, never from the 402 response itself
- Conflicting `amount` / `maxAmountRequired` fields fail closed
- Mixed acceptable/unacceptable alternatives do not receive an overall PASS

### Example Response

```json
{
  "verdict": "PASS",
  "riskLevel": "LOW",
  "checks": [
    { "id": "resource_url", "status": "PASS", "detail": "Resource URL matches policy" },
    { "id": "network", "status": "PASS", "detail": "Network eip155:8453 is allowed" },
    { "id": "asset", "status": "PASS", "detail": "Asset matches allowedAssets" },
    { "id": "pay_to", "status": "PASS", "detail": "Recipient matches allowedPayTo" },
    { "id": "amount", "status": "PASS", "detail": "Amount 1000 ≤ maxAmountAtomic 2000" }
  ],
  "summary": "All policy checks passed for selected payment candidate.",
  "acceptedCandidate": { "network": "eip155:8453", "asset": "0xaaa...", "amount": "1000" }
}
```

---

## 2. `payguard_analyze_url`

Analyzes a URL for phishing signals, Unicode/Bidi deception, homoglyph attacks, credential embedding, dangerous ports, and more. Never fetches or opens the URL.

On the PayGuard server this tool runs the **same shared pipeline as `POST /api/analyze-url`** (`src/url-analysis-service.mjs`): URL structure checks, multi-source threat intelligence with exact-match and lookalike precedence, Base ecosystem membership, first-party domain identity, source coverage, and optional RDAP/DNS/TLS/CT lookups. Where that service is not registered (for example the standalone `dist` bundle), the tool falls back to the base URL analyzer only.

### Input Schema

```json
{
  "url": "https://paybox.com/checkout",
  "expectedDomain": "paybox.com",
  "trustedDomains": ["paybox.com"],
  "checkReputation": false,
  "checkDomainIntelligence": false,
  "checkThreatIntelligence": true
}
```

`checkDomainIntelligence` opts in to read-only RDAP/DNS/TLS/CT lookups; `checkThreatIntelligence` defaults to on and `false` reports `NOT_REQUESTED`, never clean. Optional flags must be booleans.

### Analysis Checks Performed

| Check ID | Threat Detected | Risk if Fired |
|----------|----------------|---------------|
| `BIDI_CONTROL_CHARS` | Invisible Unicode direction-override characters hiding true URL path | CRITICAL / BLOCK |
| `FULLWIDTH_CONFUSABLE` | Full-width Unicode characters that look like Latin | HIGH / REVIEW |
| `HOMOGLYPH_DETECTED` | Cyrillic, Greek, or confusable scripts in hostname | HIGH / REVIEW |
| `PUNYCODE_HOST` | IDN label (`xn--...`) | MEDIUM / REVIEW |
| `CREDENTIAL_IN_URL` | Userinfo present (`user:pass@host`) | HIGH / REVIEW |
| `DANGEROUS_PORT` | Non-standard port (e.g. 21, 23, 25, 6667) | HIGH / REVIEW |
| `IP_ADDRESS_HOST` | Raw IP address used as hostname | MEDIUM / REVIEW |
| `LOOKALIKE_DOMAIN` | Hostname close to `expectedDomain` (Levenshtein distance ≤ 2) | HIGH / REVIEW |
| `DOMAIN_MISMATCH` | Hostname does not match `expectedDomain` | MEDIUM / REVIEW |
| `HTTP_NOT_SECURE` | Non-HTTPS protocol | LOW / CAUTION |
| `PHISHTANK` / `URLHAUS` | Confirmed PhishTank phishing or URLhaus malware match (opt-in) | CRITICAL / BLOCK |

---

## 3. `payguard_prepare_threat_report`

Generates a privacy-conscious, redacted threat report draft for a suspicious URL. High-entropy path segments and query credentials are automatically scrubbed.

### Input Schema

```json
{
  "url": "https://phish.example/login?token=SECRET123",
  "expectedDomain": "example.com",
  "userNotes": "Found in phishing email"
}
```

### Output

Returns a report draft marked `DRAFT_NOT_SUBMITTED`. Does not submit to any external endpoint.

---

## 4. `payguard_inspect_calldata`

Decodes EVM transaction calldata for ERC-20 `approve`, `transfer`, and `transferFrom` methods. Evaluates allowances, spenders, and recipients against optional caller policies.

### Input Schema

```json
{
  "to": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  "value": "0",
  "data": "0x095ea7b30000000000000000000000001111111254fb6c44bac0bed2854e76f90643097dffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
  "policy": {
    "allowedSpenders": ["0x1111111254fb6c44bac0bed2854e76f90643097d"],
    "allowedRecipients": ["0x2222222222222222222222222222222222222222"],
    "allowUnlimitedApproval": false
  }
}
```

### Findings Evaluated

| Check ID | Severity | Condition |
|----------|----------|-----------|
| `UNLIMITED_ALLOWANCE` | HIGH / REVIEW | `approve` called with `uint256.max` |
| `UNAUTHORIZED_SPENDER` | HIGH / BLOCK | Spender not in `allowedSpenders` list |
| `UNAUTHORIZED_RECIPIENT` | HIGH / BLOCK | Recipient not in `allowedRecipients` list |
| `UNKNOWN_SELECTOR` | MEDIUM / REVIEW | Function selector outside recognized ERC-20 set |
| `TRUNCATED_CALLDATA` | CRITICAL / BLOCK | Byte length shorter than expected parameter count |
| `NON_ZERO_NATIVE_VALUE` | HIGH / REVIEW | Native ETH sent alongside token approval/transfer |

---

## 5. `payguard_check_token_security`

Queries multi-signal threat intelligence for Base Mainnet (Chain ID 8453) token contracts. Evaluates honeypot mechanics, buy/sell taxes, arbitrary owner balance privileges, and proxy implementation risks.

### Input Schema

```json
{
  "chainId": "8453",
  "contractAddress": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
}
```

### Key Evaluated Indicators

- `is_honeypot` → `BLOCK / CRITICAL`
- `owner_change_balance` → `BLOCK / CRITICAL`
- `cannot_sell_all` → `BLOCK / CRITICAL`
- `buy_tax > 0.10` or `sell_tax > 0.10` → `BLOCK` or `REVIEW`
- `transfer_pausable` → `REVIEW / MEDIUM`
- `is_airdrop_scam` → `BLOCK / HIGH`
- `is_open_source == "0"` → `REVIEW / MEDIUM` (unverified source code)

---

## 6. `payguard_check_address_security`

Queries multi-signal address security intelligence for Base Mainnet (Chain ID 8453) accounts. Checks for associations with phishing, sanctions, cybercrime, darkweb marketplaces, or mixer usage.

### Input Schema

```json
{
  "chainId": "8453",
  "address": "0x1234567890123456789012345678901234567890"
}
```

### Key Evaluated Indicators

- `sanctioned` → `BLOCK / CRITICAL`
- `phishing_activities` → `BLOCK / CRITICAL`
- `stealing_attack` → `BLOCK / CRITICAL`
- `cybercrime` / `financial_crime` → `BLOCK / HIGH`
- `darkweb_transactions` → `REVIEW / MEDIUM`
- `mixer` → `REVIEW / MEDIUM`

---

## 7. `payguard_scan_wallet_tokens`

Automatically scans ERC-20 token holdings in a Base Mainnet (Chain ID 8453) wallet for honeypot mechanics, arbitrary balance alteration privileges, high trading taxes, and lookalike token impersonation.

### Input Schema

```json
{
  "walletAddress": "0x4200000000000000000000000000000000000006",
  "customTokenAddresses": [
    "0x50c5725949a6F0c72E6C4a641F24049A917DB0Cb"
  ]
}
```

### Discovery Architecture

The scanner operates in two discovery tiers:
1. **Tier 1 — Full Indexer (`FULL_INDEXER`):** Queries on-chain indexer APIs for Base Mainnet. If successful, retrieves all arbitrary ERC-20 tokens held by the address.
2. **Tier 2 — On-Chain RPC Multicall Fallback (`REGISTRY_AND_CUSTOM_PARTIAL`):** When automated requests face indexer rate limits or Cloudflare bot challenges, PayGuard falls back to on-chain `eth_call` queries on Base Mainnet. The fallback checks the 7 canonical Base ecosystem tokens (WETH, USDC, cbETH, VIRTUAL, DAI, USDbC, AERO) plus any optional `customTokenAddresses` provided in the request.

### Token Impersonation Detection

The tool verifies whether the contract address matches official canonical deployments. If a contract presents a well-known symbol (e.g. `USDC` or `VIRTUAL`) but its contract address differs from the canonical registry, it is flagged as:
- `isImpersonation: true`
- `securityStatus: "HIGH RISK"`
- `detectedIndicators`: `["TOKEN_LOOKALIKE_IMPERSONATION"]`

### Example Response

```json
{
  "status": "SUCCESS",
  "walletAddress": "0x4200000000000000000000000000000000000006",
  "discoveryMode": "REGISTRY_AND_CUSTOM_PARTIAL",
  "advisoryNotice": "Notice: Token holdings were discovered via on-chain RPC fallback checking 7 curated Base canonical tokens plus custom token addresses. Discovery is partial.",
  "tokensScannedCount": 2,
  "highRiskCount": 1,
  "suspiciousCount": 0,
  "tokens": [
    {
      "contractAddress": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      "name": "USD Coin",
      "symbol": "USDC",
      "decimals": 6,
      "balance": "5000000",
      "isVerifiedOfficial": true,
      "isImpersonation": false,
      "securityStatus": "CLEAR",
      "riskScore": 0,
      "recommendedAction": "Normal interaction permitted based on available threat intelligence.",
      "detectedIndicators": []
    },
    {
      "contractAddress": "0x50c5725949a6F0c72E6C4a641F24049A917DB0Cb",
      "name": "Dai Stablecoin",
      "symbol": "DAI",
      "decimals": 18,
      "balance": "1000000000000000000",
      "isVerifiedOfficial": true,
      "isImpersonation": false,
      "securityStatus": "HIGH RISK",
      "riskScore": 85,
      "recommendedAction": "Do not trade, approve, or interact with this token.",
      "detectedIndicators": [
        {
          "label": "Owner can arbitrarily modify balances",
          "severity": "CRITICAL",
          "detail": "The contract owner or privileged address can adjust holder balances directly."
        }
      ]
    }
  ],
  "evaluatedAt": "2026-11-02T10:30:00.000Z"
}
```

---

## Caching Behavior (Tools 5, 6 & 7)

| Behavior | Detail |
|----------|--------|
| Cache TTL | 10 minutes in-memory |
| Cache key | `{chainId}:{normalizedAddress}` |
| Cached | Successful evaluations only |
| Not cached | Errors, timeouts, rate limits, invalid inputs |
| Cache indicator | `cached: true` field in response |

Errors are never cached. A transient network failure will trigger a fresh request on the next call.

---

## MCP Protocol Details

PayGuard implements [MCP protocol version 2024-11-05](https://spec.modelcontextprotocol.io/specification/).

**Supported methods:**
- `initialize` — returns server info and capabilities
- `tools/list` — returns all registered tool descriptors with JSON Schema input schemas
- `tools/call` — invokes a tool by name with arguments
- `ping` — health check

**Both framing modes supported:**
- Newline-delimited JSON (one message per line)
- Content-Length framed JSON-RPC (standard MCP framing)

**Error handling:** Tool errors return an MCP result with `isError: true` and a text description — the server never crashes on bad input.

---

## 0x Exchange Swap API v2 Read-Only Tools

These tools are strictly read-only security intelligence tools. Live API calls are disabled by default (`PAYGUARD_ZEROX_ENABLED=false`, `PAYGUARD_ZEROX_PRICE_ENABLED=false`, `PAYGUARD_ZEROX_QUOTE_ENABLED=false`) and require `ZEROEX_API_KEY` on the server. They never sign, approve, or submit transactions, and never return `PASS` from 0x telemetry alone.

### `payguard_inspect_zeroex_price`
Queries `GET https://api.0x.org/swap/allowance-holder/price` on Base Mainnet (`8453`) to inspect indicative liquidity, expected output, fees, and token tax metadata.
- **Required inputs:** `sellToken`, `buyToken`, `sellAmount`
- **Optional inputs:** `chainId` (`8453`), `taker`, `slippageBps`

### `payguard_inspect_zeroex_quote`
Queries `GET https://api.0x.org/swap/allowance-holder/quote` on Base Mainnet (`8453`) to inspect a firm quote, validate `allowanceTarget` vs `issues.allowance.spender`, and decode AllowanceHolder calldata. A valid connected wallet address is required as `taker`; this read-only inspection does not require a wallet signature. For `AllowanceHolder.exec`, `operator` must match the Settler `target` (not the taker); the Settler recipient must match the taker.
- **Required inputs:** `sellToken`, `buyToken`, `sellAmount`, `taker`
- **Optional inputs:** `chainId` (`8453`), `slippageBps`

### `payguard_decode_zeroex_tx`
Offline read-only decoder for 0x AllowanceHolder transactions (`exec(address,address,uint256,address,bytes)`, selector `0x2213bc0b`). Validates canonical Base AllowanceHolder (`0x0000000000001ff3684f28c67538d4d072c22734`), strict ABI offsets/lengths/padding, and delegates standard ERC-20 selectors to `payguard_inspect_calldata`.
- **Required inputs:** `to`, `data`
- **Optional inputs:** `value`, `chainId`

> [!NOTE]
> **Settler inspection boundary:** `payguard_inspect_zeroex_quote` performs a read-only Base Settler registry check against the current and previous feature-2 deployment. `registryAddress` identifies the registry contract; `registeredSettlerAddress` identifies the Settler value returned by it. The response exposes `matchedBy` and explicit `registryChecks.ownerOf` / `registryChecks.prev` query results. `prev(2)` is queried only after a valid `ownerOf(2)` result does not match the quoted target; a failed, malformed or paused `ownerOf(2)` does not trigger the fallback. The decoder validates the stable `AllowanceHolder.exec` and Settler `execute((recipient,buyToken,minAmountOut),bytes[],bytes32)` envelopes, requires `exec.operator` and `exec.target` to match the registry-verified Settler, and reports each action's 4-byte selector and payload length. It does **not** interpret DEX-specific action arguments: 0x documents the action names, selectors, argument layouts and chain availability as unstable. Selector metadata is observability only, not semantic verification. If registry/RPC verification is unavailable or mismatched, the quote remains unverified/reviewed and execution remains blocked. Every 0x quote continues to set `safetyProof: false`; it never returns `PASS` from quote data alone. Missing fee components and price impact are exposed as not-provided/null rather than inferred.


## Threat-intelligence, Stock URL and snapshot tools

Added to the base plugin, so they are served on `/mcp` with or without the StockShield tools. They reuse the functions behind the matching HTTP routes; there is no second analysis engine. If the server service a tool depends on is not registered, the tool returns an error and no result (unknown, not safe).

| Tool | Reuses | HTTP equivalent |
|---|---|---|
| `payguard_analyze_stock_url` | `analyzeStockUrl` via the shared Stock URL handler. Separate from general URL analysis and never inherits its verdict. | `POST /api/stock-url-analysis` |
| `payguard_scan_website_snapshot` | `analyzeWebsiteSnapshot`. Analyses caller-supplied HTML, headers and redirects only; never fetches the site. | `POST /api/scan-website-snapshot` |
| `payguard_check_threat_intelligence_address` | `inspectThreatAddress` (ScamSniffer address feed). Distinct from the GoPlus `payguard_check_address_security`. | `POST /api/threat-intelligence/address` |
| `payguard_get_threat_intelligence_status` | `getThreatIntelligenceSourceStatus`: source availability, freshness and coverage. | `GET /api/threat-intelligence/status` |

Input limits: `payguard_analyze_stock_url` url ≤ 2048 chars; snapshot `html` ≤ 48 KiB, ≤ 100 headers, ≤ 5 redirects, HTTP(S) URLs without credentials; address must be a 20-byte EVM address; the status tool takes no input.


## Pre-transaction safety and cost calculator (read-only MCP)

### `calculate_pre_transaction_safety`

Builds a read-only preflight report for a user-described swap, transfer or token approval. For Base swaps, supply input/output asset names or symbols (for example, `USDC` and `AAPLc`). PayGuard first resolves exact case-insensitive matches from the local canonical Base registry (including USDC), then uses the Coinbase tokenized-stock directory for noncanonical tokenized-stock assets. Ambiguous, unknown or unavailable resolutions block live quote/security checks; PayGuard never guesses a contract. Optional address fields remain for backwards compatibility. The MCP tool orchestrates live observations through existing services:

- 0x Swap API v2 price inspection for the requested size, output, gas, fee and allowance target. When 0x returns `totalNetworkFee`, PayGuard uses that provider-reported native-token cost (rather than recomputing only `gas × gasPrice`); the latter is the fallback when the total is omitted.
- A second 0x price inspection at 10% of the requested input size. The difference in indicative exchange rates is reported as an estimated route-size impact; it is not a provider-returned price-impact field. Fees, token taxes and route changes may contribute.
- Independent USD references from Coinbase public spot for USDC/ETH where supported, with the existing StockShield market endpoint used for other Base tokens and as a fallback. These are reference prices, not executable quotes.
- Existing Base RPC for chain verification, gas-price fallback, token decimals, optional wallet balances, optional allowance, and spender contract-code presence.
- Existing GoPlus token-security checks for both swap assets, retaining provider reason codes such as `UNINDEXED_TOKEN` and `PROVIDER_ERROR_CODE`.
- Existing StockShield contract-security checks for noncanonical asset(s), typically the Coinbase tokenized stock being bought or sold. Only a fresh `NO_CONTRACT_RISK_SIGNAL_DETECTED` response counts as a completed no-signal check; risk, caution and unavailable results remain visible.

A wallet address is optional. When supplied as `taker` (or `walletAddress`), the tool reads only balances and allowances; it never requests wallet authorization. Any allowance exposure in a swap report is the wallet's existing on-chain allowance for the reported spender, not a new approval request. When no wallet address is supplied, wallet-specific fields remain `null`/not checked. Missing or failed observations remain `null`; no missing balance or price is converted to zero. The canonical 0x AllowanceHolder spender is only marked verified when the reported target matches the expected Base address and Base RPC confirms contract code.

For transfers, approvals and requests that do not identify a complete Base swap pair, live identity, contract-security and spender observations remain not checked. Caller-supplied `tokenIdentityStatus`, `contractAuditStatus` and `spenderStatus` are ignored and cannot satisfy the gate. The contract-audit field is derived from the live StockShield response, not from a caller assertion. 0x HTTP 400/404/422 rejections retain the HTTP status and sanitized provider code/message for diagnosis without returning the raw response or credentials. The MCP route uses the ordinary indicative `/price` endpoint; the separate browser x402 paid-client flow is not invoked by MCP and requires the user's explicit wallet authorization. Unlimited approval is reported as unbounded rather than assigned a fabricated USD value.

The tool is read-only and advisory. It does not connect to a wallet, sign, approve, submit, broadcast or execute a transaction. Gas and output can change before a user independently submits anything. Slippage tolerance and estimated route-size impact are separate exposures, not additive guaranteed costs. A known gas/fee subtotal is shown separately; the total network/protocol cost remains `null` unless both gas cost and protocol/integrator fee observations are available. Missing fees are never treated as zero.


## Coinbase Base USDC wallet funding

### get_usdc_funding_options

Uses Coinbase Onramp's live country configuration and Buy Options API to return supported countries, payment methods, fiat currencies, fiat limits, and whether USDC can be delivered on Base Mainnet (chain ID 8453). Pass an optional two-letter country and optional provider subdivision. With no country, the tool lists supported countries.

### prepare_usdc_funding_quote

Creates a Coinbase hosted fiat-to-USDC quote for the user's own Base wallet. Required inputs: country, paymentAmount, paymentCurrency, paymentMethod, and destinationAddress; optional subdivision and chainId (8453 only). The response includes Coinbase's hosted checkout URL, payment total, expected USDC amount, and available Coinbase/network fee breakdown.

This is fiat-to-USDC funding, not an x402 API payment and not a 0x stock swap. The MCP tool does not process the payment, open checkout, receive bank/card credentials, sign, or broadcast. The user must independently review and authorize Coinbase-hosted checkout. USDC receipt must be confirmed from the user's Base wallet balance/chain data before describing it as funded.

The server requires CDP_API_KEY_ID and CDP_API_KEY_SECRET as server-only environment variables. Without them, tools return UNAVAILABLE; they never fabricate country support or a checkout URL.

## Historical StockShield quantitative risk (read-only MCP)

### `analyze_stock_quantitative_risk`

Accepts a Coinbase tokenized-stock ticker (for example `NVDAc`) and reuses the existing `getStockShieldHistory` service. That service resolves the ticker through the Coinbase tokenized-stock directory, selects an observed Base/USDC pool, and retrieves real hourly OHLCV candles from GeckoTerminal. It does not fabricate missing prices or candles.

The quantitative layer reports:
- Annualized realized volatility from contiguous hourly log returns, using an explicit 24/7 annualization factor of 8,760 hours.
- Maximum drawdown over each returned 24h, 7d and approximately 30d window.
- 14-hour ATR in USD and as a percentage of the latest close, when at least 14 contiguous hourly ranges are present.
- Empirical historical VaR and CVaR / Expected Shortfall at 95% for 1h, 6h, 24h and 7d horizons, using at least 400 consecutive hourly/rolling-window observations and at least 20 observations in the tail.
- Empirical historical VaR and CVaR at 99% for each horizon, only with at least 2,000 observations and at least 20 tail observations. The current approximately 30-day source window normally cannot satisfy this requirement, so 99% values remain unavailable.
- Latest Base-pool close versus fresh effective NAV premium/discount, only when both prices are available.

**Data-quality rules:** Returns spanning missing hourly candles are excluded from all horizon calculations. Six-hour, 24-hour and 7-day returns are built only when every intervening hourly candle is present. These are overlapping rolling windows, so their observations are dependent and are not independent samples or forward probabilities. Sparse candles, invalid OHLC rows, stale or missing NAV, short samples and unavailable provider responses remain explicitly incomplete. VaR/CVaR are empirical historical horizon-loss statistics; they are not forecasts, do not represent maximum possible loss and do not predict future returns.

The observations are Base DEX pool prices, not official underlying-stock exchange prices. Annualized volatility assumes 24/7 trading and can be affected by sparse trading, pool composition and DEX-specific behaviour. These metrics are advisory and never override the central security gate.

## ATR-based StockShield position sizing (read-only MCP)

### `calculate_stock_position_with_atr`

Accepts a Coinbase tokenized-stock ticker, caller-supplied entry price, an explicit positive ATR multiplier, and exactly one risk budget (`riskPct` with equity or fixed USD risk). It reuses the existing Coinbase identity directory and `getStockShieldHistory` service to retrieve real hourly Base/USDC OHLCV, then reads the 14-hour ATR from the historical-risk engine.

The tool calculates:

- An illustrative ATR stop distance: `ATR(14 hours) × atrMultiplier`.
- An illustrative long stop price: `entryPrice − stop distance`.
- A risk-sized position by passing that stop into the existing `calculate_position` calculator.
- The existing separate optional constraints: caller-defined gap stress, maximum equity exposure, gross notional and available purchase capital.
- The binding constraint, stop-loss exposure, estimated entry costs and gap-loss scenario when the user supplies one.

The tool requires 14 consecutive hourly true-range observations. If real history or the ATR window is unavailable, it returns a partial result and withholds the size. It reports the latest Base-pool close and the percentage difference from the caller's entry price so the user can review stale or inconsistent entry assumptions.

**Important:** This calculates a stop input for sizing; it does not place or monitor a stop order, guarantee an exit, or estimate the chance of a stop-limit non-fill. ATR is computed from Base DEX pool prices, not official underlying-stock exchange prices. Fees and slippage remain the existing calculator's caller assumptions/defaults, not live quotes. The central security gate, liquidity checks, live quote and balance checks remain separate prerequisites for any transaction decision.

## Historical VaR/CVaR-based StockShield position sizing (read-only MCP)

### `calculate_stock_position_with_historical_risk`

Accepts a Coinbase tokenized-stock ticker, caller entry price, one historical horizon (`1h`, `6h`, `24h`, `7d`), exactly one risk budget (`riskPct` plus equity or `fixedRisk`), and an optional confidence level (95% default) and loss measure (`CVAR` default; `VAR` optional). It reuses the Coinbase stock directory and existing `getStockShieldHistory` service.

The tool selects the requested empirical historical loss threshold, converts a positive loss percentage into an illustrative stop distance from the caller entry price, then passes that stop input through the existing `calculate_position` engine. The returned position therefore still respects the existing stop-risk, optional gap-stress, equity-exposure, gross-notional and available-capital limits.

**Fail-closed sizing rules:** If the requested horizon/confidence does not meet the historical sample/tail thresholds, if the selected statistic is non-positive, or if it implies a non-positive synthetic stop price, PayGuard withholds the size. It never converts missing historical loss into zero. The result reports the selected measure, horizon, confidence, sample counts, tail sample count, history timestamp and caller-entry deviation from the latest Base-pool close.

This is historical sizing evidence, not a forecast, a guarantee of future loss, or a placed/monitored stop. The statistics use Base DEX pool observations, not official underlying-stock exchange data. Multi-hour windows overlap and are statistically dependent. Actual executable exit depth, market impact and non-fill are not modeled; the central security gate and fresh liquidity/quote/balance checks remain separate.

## Historical StockShield portfolio risk (read-only MCP)

### `analyze_stock_portfolio_risk`

Accepts caller-supplied account equity and 2–6 Coinbase tokenized-stock positions with their current USD market values. It resolves each ticker through the existing Coinbase directory and reuses the existing `getStockShieldHistory` service for real hourly Base/USDC OHLCV. It makes no wallet connection and does not infer positions from an address.

The tool calculates:
- Position weights against total equity, uninvested cash weight, largest holding, Herfindahl–Hirschman concentration index (HHI), and effective number of holdings.
- A timestamp-aligned hourly covariance matrix and correlation matrix across all supplied positions.
- Annualized portfolio volatility using current market-value weights held constant across the historical sample, plus a diversification ratio and average pairwise historical correlation.
- Each position's component contribution to portfolio variance and its annualized volatility contribution (which can be negative for a historical hedge).
- Empirical one-hour 95% portfolio VaR/CVaR when at least 400 common hourly returns and 20 tail observations exist. The 99% result remains unavailable until at least 2,000 common hourly returns and 20 tail observations exist.

**Data-quality and model rules:** Every holding must have real history. Returns are aligned by exact hourly timestamp and only contiguous one-hour observations for every asset are used. If a holding has no real history or the aligned sample is too small, the tool returns exposure/concentration only and withholds the complete covariance, correlation and portfolio tail-risk result. Leveraged and short portfolios are rejected. Uninvested cash is assumed to have zero return.

This is a constant-weight historical portfolio model, not actual wallet performance or a forecast. Caller-supplied market values are not on-chain reconciled. Historical Base DEX correlations can change materially; the result does not model fees, borrowing, rebalancing costs, exit liquidity or market impact.

## StockShield gap-risk scenario (read-only MCP calculators)

The existing `calculate_position` and `calculate_risk` tools optionally accept `adverseExitGapPct`. When supplied with a stop-loss, the response keeps `maximum_loss_at_stop_usd` (or `outputs.maximumLossAtStop`) separate and adds `adverse_exit_scenario`: caller-assumed exit price, illustrative stressed loss, and additional loss versus the stop.

This is a user-defined stress assumption, not a forecast. It does not estimate order-book depth, market impact, halts, or actual execution. Liquidity observations remain separate; the tools must not turn aggregate pool liquidity into a guaranteed exit price. If no stress percentage is supplied, no gap-loss estimate is emitted.

Both calculators also return a `risk_context` block. When account equity is supplied it reports position exposure and stop/gap loss as percentages of equity. When a risk budget is supplied (percentage of equity or fixed USD amount), it separately labels stop-loss and adverse-gap outcomes as `WITHIN`, `EXCEEDS`, `NOT_PROVIDED`, or `NOT_CALCULATED`. Missing equity or budget remains unavailable; it is never assumed.

The `calculate_position` tool additionally returns `gap_risk_sized_position` when `adverseExitGapPct` is supplied and a positive risk budget is available. This is a separate maximum quantity/notional sized against the illustrative gap-loss assumption; the existing stop-based `risk_sized_quantity` is unchanged. It is not a guaranteed fill size or an execution limit.

### Optional hard caps and recommended position

The tool now also returns `recommended_position`. The original `risk_sized_quantity` and `gap_risk_sized_position` remain available and retain their existing meanings. The recommended quantity is the minimum of stop-risk sizing and any additional hard caps explicitly supplied:

- `maxPositionPctOfEquity`: caps position market value against account equity, using `currentPrice` (or `entryPrice` when current price is omitted).
- `maxPositionNotionalUsd`: caps gross entry notional, excluding transaction costs.
- `availableCapitalUsd`: caps purchase quantity using entry price plus the configured buy fee and buy slippage assumptions.

The response identifies the binding constraint(s), each maximum quantity, gross entry notional, estimated buy costs, total entry capital, stop-loss estimate and (when supplied) gap-loss estimate. The additional caps are opt-in; existing callers that do not supply them retain their prior stop-risk sizing behavior.

These are deterministic arithmetic caps, not a full portfolio optimizer. They do not infer available cash, current holdings, token precision, order-book depth, DEX pool exit capacity, or market impact. Those values must be observed and supplied by the relevant wallet/market services before a live execution decision. A mathematical quantity must still pass the security gate, live quote, balance and route checks.

## StockShield order preparation

### `prepare_stock_buy_intent`

Prepares a Base Mainnet (chain ID 8453) USDC-to-tokenized-stock quote using the same shared server-side flow as `POST /api/stockshield/buy-quote`: StockShield inspection, 0x Swap API quote, 0x Settler registry verification, and the existing fail-closed buy policy.

Inputs: exact `stockAddress`, the user's Base `taker` wallet address, decimal `usdcAmount`, and optional `slippageBps` (default 100, maximum 300). Small amounts are accepted by input validation down to 0.000001 USDC; availability and executability still depend on the live quote and risk checks. The existing 1000 USDC per-order cap remains.

The tool is read-only and preparation-only. It never connects to a wallet, signs, approves, submits, or broadcasts. Production's server-side buy execution flag remains disabled, so production calls cannot return an unsigned transaction for signing. Even in a deployment with the flag enabled, the result requires separate wallet review and explicit user confirmation.

The 0x Settler wrapper is checked, but its nested DEX action payload is not fully decoded; `safetyProof` remains false. This tool does not claim that a token is a legally issued share or guarantee execution safety.


### `prepare_stock_sell_quote`

Prepares a Base Mainnet stock-to-USDC quote using the exact StockShield issuer identity check, liquidity/NAV/manipulation evidence, the 0x Swap API, and the live 0x Settler registry verifier.

Inputs: exact `stockAddress`, the user's Base wallet `taker`, human-unit `stockAmount` (precision is read from the verified issuer record), and optional `slippageBps` (default 100, maximum 300). Estimated and minimum USDC proceeds are capped at 1000 USDC per order.

The tool returns quote/preflight details and whether a separate exact stock-token allowance is required. When `STOCKSHIELD_SELL_EXECUTION_ENABLED=true` and every fail-closed identity, contract, liquidity, balance, quote, simulation and Settler check passes, it also returns the **unsigned transaction intent** (`to`, `data`, `value`, optional `gas`) for separate user-wallet review. With the flag disabled or any check unresolved, it remains quote-only or blocked. It never connects to a wallet, signs, grants an allowance, submits, or broadcasts; the browser-connected user's Base wallet remains the only signer.

Unknown identity, stale or unavailable market evidence, insufficient balance, incomplete quote simulation, unverified Settler, malformed transaction envelope or proceeds above the notional cap block transaction preparation. No approval transaction is returned; any exact stock-token approval remains a separate explicit wallet confirmation. The inner DEX action is not fully decoded; `safetyProof` remains false. A prepared intent is not a completed sale.


---

## Read-only Base RPC and 0x x402 evidence tools

The StockShield-enabled MCP catalog also exposes three read-only tools:

- `simulate_base_transaction`: validates Base Mainnet chain ID and calls `eth_call` at the latest block for the supplied unsigned call. It never sends a transaction.
- `inspect_zeroex_x402_challenge`: requests the official 0x x402 price or firm-quote endpoint and validates the HTTP 402 `PAYMENT-REQUIRED` challenge. It accepts only one exact 0.01 Base USDC EIP-3009 option. It does not sign or pay.
- `verify_zeroex_x402_settlement`: validates a supplied `PAYMENT-RESPONSE` header and independently checks the Base receipt for exactly one 0.01 USDC transfer from the stated payer to the stated recipient. It does not initiate or retry payment.

All three tools are Base Mainnet only (chain ID 8453). They do not expose private keys, wallet signing, token approvals, transaction submission or broadcast. A successful `eth_call` is not a guarantee of later execution; a challenge validation is not proof of payment; settlement is reported verified only when both the response header and on-chain receipt match.

## prepare_usdc_payment

Returns an unsigned Base Mainnet USDC `transfer` call (`from`, `to`, `amount`), capped at 1000 USDC per transaction (not a daily limit). The user reviews and signs it in their own wallet; PayGuard never signs or broadcasts.
