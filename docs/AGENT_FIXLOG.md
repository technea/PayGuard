# StockShield Agent - Fix Log

Problem list: see AGENT_PROBLEMS (A1-A12). One entry per fix, in order.

## A1 - Chat rejected valid answers (FIXED)
- Cause: backend answers for the address typed in the message; proxy only accepted the form address.
- Fix: `resolveChatAddress()` in `src/stockshield-proxy.mjs` mirrors the backend (single message address wins; two addresses or none fall back to the form address).
- Safety kept: a reply for any other address is still rejected (502).
- Tests: `A1: chat accepts the answer for the address typed in the message`.

## A2 - All-or-nothing validation (FIXED)
- Fix: an unrecognised status in one chat source becomes `UNVERIFIED` + evidence `UNRECOGNIZED_STATUS_FROM_SERVICE` (original kept as `original_status`). Never becomes safe/clean.
- Structural tampering (bad token, tools, protection flags) is still rejected.
- Tests: `A2/A3 ...`.

## A3 - Crash on missing token_address (FIXED)
- `contract_security.token_address` is compared with the reply address, not a possibly-null request value.

## A4 - "Source not specified" (FIXED on page)
- Each card shows provider if the service sends one (`provider`/`source`/`reference_source`), else "Provider not reported by service" (never invented). Evidence codes get a plain-language line plus the raw code.
- Backend still needs to send a provider field per source (queued with the backend PR).

## A5 - UNKNOWN vs UNVERIFIED (FIXED)
- Risk card maps `UNKNOWN` to `UNVERIFIED`, `NONE_DETECTED` to `NO SIGNAL DETECTED`.

## A12 - Generic errors (FIXED)
- 401/422/429/503/504 now show specific messages; timeout says it is not a safe result.

## A6/A7/A8/A9 - Backend (FIXED, backend PR #35)
- Chat fallback now runs `audit_contract` (5 tools); per-source `provider` added from `reference_source`/`market_source`; REVIEW only if a core source is missing; market-closed NAV hold explained correctly; wrong "outside market hours" stale text fixed.
- Contract audit UNVERIFIED still keeps chat UNVERIFIED (existing fail-closed rule kept).
- Known unrelated failure: `test_stockshield_binance` uses a fixed date and fails today (pre-existing).

## A10 (FIXED, backend PR #35)
- Chat now runs the same full inspection as Inspect and merges its findings. Findings can only escalate the verdict; a clean or unavailable inspection never relaxes it (unavailable is shown as a limitation). Response adds `inspection_status`.

## A11 + Contract security card (FIXED, frontend PR #127)
- Removed the automatic second tool pass after Inspect; chat is now on demand. Inspect also fetches the contract audit and renders a Contract security card (UNVERIFIED with reason if unavailable). Failed chat keeps earlier messages.

## Remaining (all A1-A12 now fixed in PRs; needs merge + deploy)
- A10: chat reuses the full `/agent/inspect` bundle (B20 state, on-chain inspector, pause cross-check, exit simulation) so Chat and Inspect cannot disagree.
- A11: remove duplicate auto-explain tool pass; keep chat history on failure.
- Page: show a Contract security card from the new `sources.contract_security`.

## Production / LLM suggestions
1. One evidence bundle, two views: Inspect builds it once, cached 60s per address; chat reads the cache (A10).
2. LLM only narrates: give it the bundle as read-only JSON, no tools that fetch data; keep the existing output validator (no "safe", no invented NAV) and fall back to the deterministic text.
3. Structured output: ask the model for JSON (summary, key_risks[], next_steps[]) and render it; reject anything that cites a field not in the bundle.
4. Provider-agnostic call (OpenAI/Anthropic) with timeout, one retry, per-IP budget and a daily cost cap; log tool and status only, never prompts with keys.
5. Evals: a fixed set of 30 token cases (clean, paused, stale, closed-market, impersonation) checked in CI for forbidden claims.
6. Observability: request id through proxy and backend, per-provider latency/error counters, alert when a source is UNVERIFIED for more than N minutes.
7. Optional MCP server exposing the read-only inspect tool (same pattern as Afterbook's /api/mcp); x402 pay-per-call only if you later sell API access (the agent never signs).

## Name search regression (FIXED) - 2026-12-13
- Backend 394bb61 added Coinbase directory search to chat (new statuses NEEDS_SELECTION, NOT_FOUND_IN_COINBASE_DIRECTORY, fields stock_search/resolved_stock). The proxy rejected them, so any name search showed "invalid response".
- Proxy now accepts those statuses, validates stock_search/resolved_stock shape, and accepts an address the directory resolved. A different address without directory resolution is still rejected.
- Page: "search/find/inspect/check <name>" no longer sends the previous token address (backend only resolves names when no address is given); NEEDS_SELECTION shows clickable choices; a resolved stock fills the address box and runs the inspection.
- Market tab shows 50 stocks by design (proxy `limit=50` bounds DexScreener fan-out per request). Table note now says so and points to Agent search. Showing all 498 needs the planned liquidity snapshot (scripts/stock_liquidity.py), not a bigger live fan-out.

## 2026-12-14 — Diagnose-first fixes (branch fix/agent-diagnosis-ui)
- Contract-security risk now becomes an itemized finding (provider titles only; no invented findings) and raises the verdict. Needs backend PR #39 for server-side inclusion; the page also folds it client-side.
- Liquidity wording: zero pools reads "The indexer returned no Base pools for this token."
- Provider fallback to `market_source`; backend no-pool result now carries it (PR #39).
- Duplicate "Light mode" button removed (shell button kept, static one removed).
- Stock autocomplete: `/api/stockshield/suggest` (debounced, stale-guarded, no audit per keystroke). Requires backend PR #39 deployed to the VM; until then the list shows an error note.
- Verification: `node --test test/stockshield-*.test.mjs` 39/39. `test/url-v2-ml-label.test.mjs` fails on unmodified main locally (environment, missing ajv); not caused by this change.
