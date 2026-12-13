# StockShield Agent - Fix Guide (what is code, what is VM, what is data)

Read this top to bottom. Each row says who must act.

## 1. What is already fixed in code (merged to main)
A1-A12: chat address check, fail-closed status normalisation, provenance, plain-language evidence, UNVERIFIED label, specific errors, contract audit in chat, chat reuses full inspection, no duplicate tool pass, Contract security card. See docs/AGENT_FIXLOG.md.

## 2. What the live page shows now and why

| What you see | Cause | Type | Action |
|---|---|---|---|
| Verdict UNVERIFIED although Issuer=VERIFIED, Liquidity and Market look fine | Verdict is fail-closed: ONE unverified source keeps the whole result UNVERIFIED | By design | None. Never show a clean result with missing evidence |
| NAV / oracle: `ORACLE_STALE`, `CHAINLINK_FEED_STALE` | Chainlink round older than the allowed window. On weekends/holidays a 24/5 feed is expected to hold the last close; the market-closed hold only applies when the backend registry says `market_hours: 24_5` and the backend has the PR #28 code | VM code version or registry | Confirm VM runs backend main (step 3). Check the token's feed entry has `market_hours` and the feed address is real |
| Contract security: `OPTIONAL_CONTRACT_AUDIT_UPSTREAM_UNAVAILABLE` | Backend `/contract-security` call to Binance Web3 audit failed or returned non-200 | VM egress or provider | On the VM: `curl -s -o /dev/null -w "%{http_code}" https://web3.binance.com/bapi/defi/v1/public/wallet-direct/security/token/audit`. If blocked, allow the host or add GoPlus (already in repo, `goplus.py`) as fallback |
| Liquidity/Market "Provider not reported" | inspect sources use `market_source` | Code | Fixed in this branch |
| Many tokens: `NO_BASE_DEX_POOL_FOUND_BY_INDEXER` | No Base DEX pool exists | Data | None. Honest UNVERIFIED |
| `OFFICIAL_NAV_PRICE_OR_TIMESTAMP_MISSING` | Coinbase record has no NAV price/time | Data | None |
| Market reference / Tape context Unverified | Afterbook MCP failing (strict protocol version `2025-03-26`, or VM egress) | VM or provider | Run the initialize curl against https://afterbook.app/api/mcp from the VM and send the output |
| Large empty area under the page | Layout: page height fixed by iframe embed | Code (cosmetic) | Next PR |

## 3. VM checklist (cannot be done from Claude's sandbox)
1. `cd ~/services/PayGuard-backend-release && git status && git log -1 --oneline` -> must equal GitHub backend main.
2. `pip show scikit-learn` -> 1.9.1 (only needed for URL v2).
3. Restart the service, then `curl -s localhost:<port>/health`.
4. `curl -s -H "X-API-Key: $KEY" localhost:<port>/stockshield/agent/inspect/<addr> | python3 -c "import sys,json;d=json.load(sys.stdin);print(sorted(d['evidence']))"` -> must include `b20_state`, `onchain_inspection`, `pause_crosscheck`. If they are missing the VM runs old code.
5. Outbound reachability from the VM (HTTP code only): api.dexscreener.com, mainnet.base.org, web3.binance.com, api.coinbase.com, afterbook.app, api.gopluslabs.io.
6. Never print API keys.

## 4. Vercel checklist
- Production deployment is built from main; env `STOCKSHIELD_BACKEND_URL` (https) and `STOCKSHIELD_API_KEY` are set.

## 5. Production + LLM plan (short)
1. Evidence built once per address, cached 60s, chat reads the cache.
2. LLM narrates read-only JSON only, no data tools; keep the validator (no "safe", no invented NAV); deterministic fallback.
3. Structured JSON output; reject claims not in the evidence.
4. Timeout, one retry, per-IP limit, daily cost cap.
5. 30-token eval set in CI for forbidden claims.
6. Request id across proxy/backend, per-provider error counters, alert on long UNVERIFIED.
7. Optional read-only MCP endpoint (like Afterbook). x402 only if selling API access; the agent never signs.
