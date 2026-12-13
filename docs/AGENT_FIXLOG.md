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

## Next: A4 (provenance), A5 (UNKNOWN vs UNVERIFIED), A6/A7 (contract check), A8/A9 (backend status), A10 (chat uses full inspection), A11, A12.
