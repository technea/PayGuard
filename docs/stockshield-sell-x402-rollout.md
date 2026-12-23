# StockShield guarded sell and 0x x402 client

## Scope and rollout

This branch adds a browser-only, user-authorized Base Mainnet stock-sale workflow and a paid 0x x402 price/firm-quote client. It reuses the existing FastAPI StockShield inspection, central security gate, 0x quote normalizer, Base Settler registry verifier, connected EIP-1193 wallet, receipt verification endpoint, and Stock P&L workspace.

Wallet execution and x402 are disabled by default:

- `STOCKSHIELD_SELL_EXECUTION_ENABLED=true` is required before the browser sell route can expose the unsigned transaction.
- `PAYGUARD_ZEROEX_X402_CLIENT_ENABLED=true` is required before the paid x402 client can be used. A matching paid price + firm-quote pair is mandatory before either buy or sell wallet approval/submission.

Do not enable either flag as part of code review or deployment. Production readiness remains false pending a funded-wallet acceptance run, provider/CORS checks, and operational sign-off.

## Guarded sell flow

1. The browser requests `POST /api/stockshield/sell-quote`. The route is rate-limited and no-store. It calls the existing sell preparation function with an explicit browser-only option.
2. The server must independently pass exact Coinbase tokenized-stock identity, the central StockShield gate, contract-security evidence, liquidity/oracle/manipulation checks, a fresh 0x Base quote, exact token/amount match, canonical AllowanceHolder target, Base Settler registry verification, recipient/minimum-output checks and 0x simulation availability.
3. The quote expires after 15 seconds. The browser refuses expired or mismatched quotes and requires every check to be PASS.
4. The browser reads the exact stock-token allowance. When approval is required or the existing allowance is not exact, it constructs only `approve(AllowanceHolder, exact sell amount)`, runs `eth_call`, requests a separate user confirmation, sends through the connected wallet, verifies the approval receipt, and rereads allowance.
5. Following approval, the browser requests a fresh sell quote. It builds the canonical 0x transaction, simulates it with Base `eth_call`, shows expected/minimum USDC proceeds and asks for a separate explicit confirmation. Only then does the connected wallet receive `eth_sendTransaction`.
6. A sale is not counted merely because a wallet returned a transaction hash. The Base receipt verifier must confirm the sender, canonical 0x destination and successful receipt. Actual net stock sold and USDC received are independently derived from the complete ERC-20 Transfer logs. Missing/malformed logs, wrong amount, insufficient proceeds, pending receipts or external activity suppress P&L.

MCP stays read-only: the MCP sell quote path does not pass the browser-only execution option and therefore does not expose transaction calldata. No backend private key, wallet signing, custody or transaction broadcasting is added.

The quoted Settler's inner DEX action payload is still not fully decoded. `safetyProof` intentionally remains false. This workflow is a fail-closed advisory and user-wallet control layer, not an audited proof that a swap is safe.

## Realized P&L

The existing browser-local ledger now handles verified buys and sells in FIFO order, using atomic token quantities and actual Base receipt Transfer logs:

- Buy cost basis comes from verified net USDC spent.
- Sell proceeds come from verified net Base USDC received.
- Each sale disposes FIFO lots; realized P&L is actual proceeds minus the disposed cost basis.
- Remaining cost basis and unrealized P&L are calculated only when full wallet activity, complete holdings, current token balance and all recorded fills reconcile.
- Pending, unverified or unmatched transfers, missing history, precision mismatches and inconsistent balances suppress P&L. A missing live price can leave verified realized P&L visible while unrealized P&L remains unavailable.
- Network gas is reported separately and excluded from the FIFO USD P&L. Tax treatment, wash-sale rules, lot-selection elections and external cost basis are not calculated.

Transaction records remain in the browser's local storage. They are not synced across devices. A wallet address alone is not an authenticated user identity, so this branch does not add address-only cloud persistence.

## Outbound 0x x402 requests

The client uses the official x402 v2 TypeScript packages pinned to 2.34.0: `@x402/core`, `@x402/evm` and `@x402/fetch`. It loads their browser ESM entry points from the pinned package version. No 0x API key or private key is required or exposed.

Only the official endpoints are permitted:

- `https://agent.api.0x.org/v1/x402/swap-allowance-holder-price/`
- `https://agent.api.0x.org/v1/x402/swap-allowance-holder-quote/`

The client accepts a single x402 v2 `exact` requirement on `eip155:8453`, Base USDC `0x833589fcd6edb6e08f4c7c32d4f71b54bda02913`, exactly 10,000 atomic units (0.01 USDC), EIP-3009, and a single stable recipient shared by the two requests. It rejects alternative tokens/networks, other amounts, Permit2 or approval-sponsored extensions, ambiguous accepts, malformed resource URLs and unexpected origins/paths.

The signer is an EIP-1193 adapter around the already connected wallet. It only allows `TransferWithAuthorization` EIP-712 data for Base USDC v2, the connected wallet, the validated recipient, the exact 10,000 atomic value and a short expiry. The user confirms the two-request $0.02 total before any paid endpoint is called; each signature is then separately shown by the wallet.

A successful response must contain `PAYMENT-RESPONSE` proving settlement success, Base network, the expected payer and a transaction hash. There is no application-level retry. An in-progress or uncertain pair is persisted per wallet/token/amount in browser storage to prevent a second attempt. Clearing that lock requires a separate user confirmation after checking Base wallet activity and the settlement transaction(s).

The client is wired to both buy (Base USDC → tokenized stock) and sell (tokenized stock → Base USDC) quote directions. A matching paid pair is bound to wallet, stock, direction and amount for two minutes; changing any of those invalidates it. Both buy and sell execution buttons remain blocked until the matching pair and the independent StockShield gate are ready. The client has not been used to make a real payment. Before enabling it, verify the 0x API's browser CORS behavior, including preflight support for `PAYMENT-SIGNATURE` and exposure of `PAYMENT-REQUIRED` and `PAYMENT-RESPONSE`. A missing or hidden protocol header causes a fail-closed error; do not proxy private wallet keys or weaken challenge verification to work around CORS.

### Owner-run browser CORS diagnostic (no payment)

Run `node scripts/x402-cors-diagnostic.mjs [payguard-origin]`, open that PayGuard origin in a browser, and paste the printed snippet into DevTools Console with Network recording enabled. The diagnostic first requests the unpaid challenge, then sends a deliberately invalid `PAYMENT-SIGNATURE` header to force the browser's real `OPTIONS` preflight. The invalid value is not a signature or authorization; no wallet, signing request, valid payment proof, or settlement is used.

Inspect the Network panel:
- The preflight request must include `payment-signature` in `Access-Control-Request-Headers`.
- The OPTIONS response must permit the exact PayGuard origin, GET, and `payment-signature`.
- The following GET must not be blocked by CORS (the deliberately invalid signature may be rejected).
- The response's `Access-Control-Expose-Headers` must list `PAYMENT-REQUIRED` and `PAYMENT-RESPONSE`; the unpaid challenge must make `PAYMENT-REQUIRED` readable to JavaScript.

This diagnostic verifies browser preflight and unpaid-challenge CORS only. It does not prove successful paid-response header reading, x402 settlement, or stock trading. Those require a separately approved funded-wallet acceptance test.

## Still required before production

- Keep both feature flags off until independent real-wallet acceptance on Base, including exact approval, sell simulation, wallet confirmation, reverted/timeout handling, verified sale receipt and FIFO P&L reconciliation.
- Verify 0x browser CORS and actual x402 price/quote settlement for both buy and sell directions under the exact Base USDC requirements; the tests use synthetic challenges and receipts only.
- Verify all 0x Settler inner action details or retain the explicit `safetyProof=false` limitation and block any policy that requires proof.
- Add authenticated account ownership and secure cloud synchronization before promising cross-device wallet portfolio/P&L. Do not treat a public wallet address as authentication.
- Deploy and validate the Substreams sink before claiming global trade analytics. The current connected Supabase raw schema has no generated Substreams tables or verified trade rows.
- No Azure deployment, backend deployment, production flag change, real wallet transaction or real x402 payment is part of this branch.

## Settler inner-action verification (investigated; not provable today)

Independently decoded and enforced: the AllowanceHolder `exec` envelope (operator, token, exact amount, canonical target), the Settler address against the live Base registry, the `execute` recipient and minimum-output fields, the canonical allowance spender and exact approval amount, and a successful read-only `eth_call`. NOT decoded: the inner DEX action payloads (per-venue selectors and layouts change between Settler releases and there is no versioned authority to pin for the currently deployed Base Settler from this repository). Guessing layouts is prohibited, so inner target/method, nested calls and hidden execution paths stay unverified. `safetyProof` is `false` on every buy/sell/MCP path (regression-tested, including when every check passes). To lift this, pin the deployed Settler version on-chain, import its verified ABI/action schema, and add per-action decoders with adversarial tests; until then the 0x simulation plus exact approval and minimum-output enforcement are the controls.

## CORS and protocol headers

The browser uses PayGuard's same-origin `/api/zeroex-x402/price/` and `/api/zeroex-x402/quote/` routes. The server proxy forwards only `PAYMENT-SIGNATURE` to the fixed 0x origin and relays `PAYMENT-REQUIRED` / `PAYMENT-RESPONSE` unchanged; it does not sign or pay. Therefore direct browser CORS access to `agent.api.0x.org` is not a prerequisite. In Preview, verify the same-origin unpaid 402 challenge is readable by the client and the paid response relays `PAYMENT-RESPONSE`. Do not bypass the fixed proxy allowlist or add a second proxy.

## Multi-stock readiness

`node scripts/verify-stock-readiness.mjs --taker <your Base wallet> [--symbols AAPLc,...] --out report` probes every Coinbase-directory asset (or the named symbols) with the same central gate and 0x firm-quote evaluation as the buy flow and writes `report.json` / `report.md`. It needs live network access, is read-only, never prints calldata, reports symbols absent from the directory instead of resolving them, and treats any missing evidence as UNVERIFIED/BLOCKED. No live report has been generated yet.

## Cross-device P&L: pending, no suitable authentication exists

The repository has only a server-to-backend API key; it has no end-user authentication or session system, and a public wallet address is not authentication. Minimum safe integration (not started): use the existing Supabase project's Auth for the account, bind one or more wallets through a signed nonce challenge (SIWE / EIP-4361, verified server-side, nonce single-use and domain-bound), store verified fills in a table keyed by `auth.uid()` plus verified wallet with row-level security, and sync only receipt-verified fills (re-verified server-side against Base). Until that exists, records stay in browser storage.
