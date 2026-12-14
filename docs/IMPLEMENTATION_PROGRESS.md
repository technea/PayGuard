# PayGuard Implementation Plan and Progress

Last updated: 2026-12-14. Nothing here is deployed. Backend PR #39 and frontend PR #133 are open, unmerged.
Status key: `[x]` done and tested locally in CI-equivalent runs · `[~]` partial · `[ ]` pending · `[!]` needs something outside this repo.

## Phase 1 (code, in repos)

### 1. Security engine
- [x] Contract audit is a required source: unavailable or non-clean => UNVERIFIED, data quality `CONTRACT_SECURITY_INCOMPLETE`. (BE `agent.py`; tests `test_stockshield_reliability.py`)
- [x] Confirmed contract risk is a finding (provider titles only, nothing invented) and raises the verdict. (BE + FE fallback)
- [~] Status vocabulary: existing statuses are kept (RISK_DETECTED / UNVERIFIED / NO_RISK_SIGNAL_DETECTED). Renaming to VERIFIED/SUSPICIOUS was not done: it would break the API contract and the existing tests.

### 2. RPC
- [x] 2 attempts per endpoint with backoff, failover across `STOCKSHIELD_BASE_RPC_URL`, `BASE_RPC_URL`, `STOCKSHIELD_BASE_RPC_FALLBACK_URLS`, public default; node JSON-RPC errors are answers, not retried; URLs never appear in errors.
- [ ] Pin related reads to one block; ABI known-value tests. Not started.

### 3. Liquidity
- [x] CoinMarketCap `/v1/dex/token/pools` as a second source (needs `CMC_PRO_API_KEY`; otherwise `NOT_CONFIGURED` is reported). De-duplicated by pool id. Pools priced >10x off the median of at least two other priced pools are excluded from totals with a reason.
- [!] Not verified against live CMC or DexScreener: this session's network blocks both. Aero Slipstream and v4 VV observations are not reproduced here.
- [ ] Decimals/fees/price-impact checks; separate on-chain quote labeling. Not started.

### 4. Stock Agent
- [x] Backend discovery default raised from 25 (max 50) to 1000. The site proxy still asks for 50 so the Market tab stays at 50 rows (earlier instruction).
- [x] Autocomplete over the full directory (`/stockshield/agent/suggest`), debounced, stale-guarded, no audit per keystroke.
- [!] Needs backend PR #39 released on the VM.

### 5. URL analysis
- [x] Google Web Risk connected outside the analyzer (needs `GOOGLE_WEB_RISK_API_KEY`). NOT_CHECKED/UNAVAILABLE is never a pass; a listed threat overrides the verdict.
- [!] The VM's `threat_intel.py` is not in the repo and was not seen; this is a fresh implementation named `app/threat_intel.py`. Reconcile before release.
- [ ] RDAP and phishing feeds remain NOT_CHECKED.

### 6. Frontend
- [x] Verdict, findings and contract status agree, including older backends.
- [x] No-pool wording: "The indexer returned no Base pools for this token."
- [x] Source and time with every liquidity figure; missing time is stated.
- [x] "StockShield service returned an error" cause: the proxy collapsed every unexpected upstream status (404/500/504...) into that sentence. It now states HTTP 404 (route missing, release older than site), 5xx (internal error) or the other code, plus `upstream_status`. Upstream bodies are never echoed.
- [x] One Light mode button.

### 7. Testing
- Backend: 470 passed, 43 skipped (route tests need FastAPI, CI only).
- Frontend: 44 passed in `test/stockshield-*.test.mjs`. `test/url-v2-ml-label.test.mjs` fails on unmodified main locally (missing `ajv`).

## Phase 2 (Azure VM): not touched, needs approval
