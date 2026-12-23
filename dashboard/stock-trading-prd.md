# PayGuard Stock Activity, Trading & Portfolio — Product Requirements

**Phase:** Cloud-first Stock P&L and Base activity workspace  
**Status:** Wallet-buy foundation exists; global verified activity indexing, full charts, sell flow, x402 product integration and real-wallet acceptance remain to be delivered.  
**Primary AI interface:** Claude through the existing PayGuard MCP connection  
**Network:** Base Mainnet (chain ID 8453)  
**UI:** A fifth workspace, **Stock P&L**, after Agent in the existing PayGuard dashboard.

## 1. Product objective

Add a Stock P&L / Stock Activity section to the existing PayGuard dashboard without redesigning or replacing URL Analysis, StockShield, Stock URL Analysis or Agent.

The new section has two separate views of real activity:

1. **Global Base stock activity** — a public, cloud-indexed view of confirmed activity across supported tokenized stocks and participating wallets. It starts empty when no verified activity is indexed. It must never be seeded with sample trades, simulated balances, demo volume, invented trader counts or placeholder chart points.
2. **Connected-wallet portfolio** — a private, address-scoped view of the connected user's holdings, buys/sells, transaction history and personal P&L. It is empty until the user explicitly connects a Base wallet and real on-chain data is retrieved.

The cloud is responsible for stock discovery, evidence, quote/risk preparation, event indexing, chart aggregation, payment verification, portfolio/activity retrieval and reconciliation. The connected wallet remains the user's signing and transaction-approval surface.

## 2. Existing UI boundary

- Preserve the current PayGuard dashboard shell, navigation, sidebar, typography, colors, responsive layout and theme control.
- Add exactly one new workspace item after Agent: **Stock P&L**.
- Keep URL Analysis, StockShield, Stock URL Analysis and Agent content and behavior unchanged.
- Use the existing PayGuard visual system in Stock P&L. Do not introduce a separate visual brand or a replacement dashboard shell.
- Do not show demo content. A genuine empty state is correct. An unavailable or not-yet-indexed feed must say so rather than displaying fake zeros or a fabricated chart.
- Keep the global market view and connected-wallet view explicitly separate.

## 3. Global Base Stock Activity (public cloud view)

The dashboard should show only real activity for the supported Base tokenized-stock universe.

### 3.1 Global metrics

The cloud indexer should provide time-windowed, provenance-backed values such as:
- Confirmed stock buy transactions.
- Confirmed stock sell transactions.
- Total verified USDC notional volume.
- Unique active trader wallet addresses (not a claim about unique human users).
- Number of supported stocks with observed activity.
- Latest indexed Base block, last successful index time, indexer lag and coverage/completeness status.

Do not count wallet connections as traders. Do not count ordinary token transfers, approvals, failed transactions, pending transactions, x402 service payments or non-stock swaps as stock buys/sells. Show x402 payments as their own activity category.

### 3.2 Charts and activity feed

- Price charts must use a documented real market-data source with symbol/contract identity, timestamp, timeframe and freshness metadata.
- Transaction-count and volume charts must be derived from verified on-chain stock-swap events, not DexScreener aggregate estimates or per-wallet scans.
- A recent-activity feed may show symbol, buy/sell classification, actual token and USDC amounts, wallet short address, Base timestamp, confirmation status and transaction link.
- Every displayed trade must resolve to a Base transaction hash and relevant event/log evidence. Deduplicate by chain ID, transaction hash and log index. Handle reorgs/finality and indexer backfills.
- If a transaction cannot be classified confidently as a swap, label it as a transfer/unknown event or omit it from trade totals. Do not infer a buy from a token transfer alone.
- If coverage is partial or the indexer is behind, label the chart/feed PARTIAL and disclose the covered block range. Do not imply complete network-wide totals.
- In the true empty state, display no trades and no chart points. Zero is a valid metric only after a successful, complete query confirms there are no qualifying events in the selected interval.

## 4. Connected-wallet portfolio (private view)

- Before connection, show an empty wallet state and do not request wallet accounts or query a private portfolio.
- The user explicitly selects Connect wallet. Use the injected EIP-1193 provider, validate Base Mainnet (8453), and show the selected address.
- After connection, send only the public wallet address needed for cloud-side portfolio/activity reads. No private key, seed phrase or signing capability is sent to PayGuard.
- Retrieve token balances, wallet transactions and supported-stock positions from cloud services and verified Base data providers.
- Scope portfolio, transaction history and P&L responses to the connected address and use private/no-store caching. Never expose one wallet's portfolio to another dashboard user.
- Load more/history pagination and source/coverage metadata must remain visible. Partial provider history is PARTIAL, never COMPLETE.
- After a verified buy or sell, refresh that wallet's holdings, activity and P&L automatically. The same confirmed trade may also appear in the global activity panel after the shared indexer confirms it.

## 5. Purchase and sell workflow

### 5.1 Small-value orders

- The UI must accept small USDC amounts such as $0.01, $0.05 and $1.00 (USDC has six decimal places); do not impose an arbitrary $1 minimum.
- The order must still pass the existing server-side quote, issuer/identity, market/liquidity, oracle, risk, slippage, balance, allowance, Settler registry and unsigned-transaction checks.
- Request a route-specific 0x quote for the exact amount. A $0.01 or $0.05 order may proceed only when the live quote actually supports that amount and all execution checks pass. If the route, token precision, pool liquidity or network economics reject it, return the real reason. Never invent a fill or force a quote.
- Preserve the existing $1,000 per-order cap unless an explicit policy change is reviewed separately.

### 5.2 User authorization

- The cloud/agent prepares an order intent and returns exact quote, risk results and unsigned transaction data only.
- The user's connected Base wallet is the only signer and broadcaster.
- Show stock, contract, side, exact input, minimum/expected output, recipient, spender/target, slippage, route, network and relevant fees before requesting wallet approval.
- Any required USDC approval is exact-amount only, to the canonical spender; approval is a separate user-confirmed transaction.
- Re-run quote and risk checks after allowance changes.
- Simulate the exact unsigned transaction with read-only Base eth_call immediately before wallet review.
- Require the user to confirm in their wallet for every buy and every sell. No autonomous trades, unattended session keys or backend signing.
- Independently verify the mined receipt before marking a trade complete.

### 5.3 MCP and Agent tools

- Claude remains the cloud orchestrator and should reuse existing StockShield tools for directory resolution, authenticity, price, liquidity, NAV and risk evidence.
- Add separate preparation tools for buy/sell intents, order status and wallet-activity/P&L queries as needed.
- Buy/sell MCP tools may resolve assets, evaluate policy, prepare quotes and produce unsigned transaction intents. They must not sign, approve, swap, broadcast or custody funds.
- The user-approval step must be handed back to the connected wallet surface. The agent cannot treat a natural-language request or a connected address as cryptographic authorization.
- New tools must use the existing FastAPI StockShield and PayGuard services. Do not create a duplicate backend or a second stock market/risk engine.

## 6. x402 and USDC funding

x402 has two distinct product roles and must not be confused with buying USDC or buying a stock:

1. **x402 micropayments:** Use x402 for explicitly priced PayGuard/agent/API services where a client pays a small USDC amount on Base and a production facilitator verifies and settles the payment. Keep payment amounts, recipients, networks, replay protection, budget caps and settlement receipts auditable. Track these as x402 service payments, separate from stock-trade volume.
2. **USDC acquisition/on-ramp:** x402 itself is not a fiat on-ramp and does not convert a card/bank balance into USDC. To let users acquire USDC, integrate a separate wallet funding/on-ramp provider after confirming provider availability, fees, KYC and regional eligibility. The resulting USDC must arrive in the user's own wallet and be visible through real Base balance/transaction data.
3. **Stock purchase:** Spending USDC for a tokenized stock remains the separate 0x/Base swap flow above. It is not an x402 payment.

The x402 implementation is Base Mainnet-only from its first live configuration: CAIP-2 `eip155:8453` and native Base USDC at `0x833589fcd6edb6e08f4c7c32d4f71b54bda02913`. There is no Sepolia configuration, testnet USDC fallback or testnet-to-mainnet migration stage. The receiving wallet, a Base-mainnet-capable facilitator, its required authentication and the explicit live-settlement flag must all be configured before PayGuard emits a 402 challenge. The public `facilitator.x402.org` test facilitator is not accepted for Base Mainnet. No mock/simulated proof can unlock a paid route. Any paid action needs explicit pricing and spend limits.

## 7. Cloud data and indexing architecture

- Reuse the existing FastAPI StockShield backend, official tokenized-stock directory, Base RPC, price/liquidity providers, 0x integration, Blockscout/Alchemy wallet services and x402 code where appropriate.
- Add a cloud-side global Base stock event indexer for the supported asset set. It must discover and track relevant pools/routers, decode supported DEX swap events, persist raw provenance and normalized trade records, checkpoint indexed blocks, recover from gaps/reorgs and report completeness.
- Do not treat the current per-wallet Blockscout/Alchemy activity endpoint as a global indexer.
- Do not treat DexScreener volume/transaction aggregates as a transaction-level feed. They may remain labelled market context only.
- The current Substreams module is a fixture/event-normalization boundary and explicitly has no live Base sink. A production stream consumer and supported DEX coverage must be implemented and independently tested before the global chart is marked LIVE.
- Prefer one canonical transaction/event ledger shared by global activity and personal wallet views, with address-scoped queries for private portfolios.
- All cloud endpoints must preserve source, block range, timestamp, event/transaction IDs, freshness, pagination and PARTIAL/COMPLETE status.

## Coinbase Onramp — Base USDC wallet funding

The Stock P&L workspace and StockShield MCP expose two separate Coinbase Onramp capabilities:
- get_usdc_funding_options — country/payment-method eligibility, fiat currencies/limits and Base USDC availability.
- prepare_usdc_funding_quote — a provider-hosted fiat-to-USDC quote delivered directly to the user's connected Base wallet, including payment total and returned fees.

The website has the same country/options/quote flow in Stock P&L. The user must explicitly open and authorize the Coinbase-hosted checkout. The server never receives card/bank credentials or controls payment. x402 API charges (the separate 0x price/firm-quote service payments) and the later 0x stock swap are separate transactions and must remain separately itemized.

Required production configuration: CDP_API_KEY_ID and CDP_API_KEY_SECRET as Vercel server-only Secret environment variables. If missing, Onramp APIs and MCP tools return UNAVAILABLE; no checkout URL is fabricated. Country and payment method eligibility are taken from Coinbase's live Config and Options APIs; Pakistan or any other country must not be assumed supported without that response.

## 8. Current implementation facts and gaps

Already present in the current codebase:
- Existing StockShield FastAPI APIs for directory discovery, identity, price, liquidity, NAV and risk.
- Existing per-wallet Base portfolio/activity APIs with pagination and partial-coverage reporting.
- Existing 0x quote/risk gate, exact allowance helper, wallet execution UI foundation and independent receipt verification.
- Existing browser-local verified-buy P&L calculation helper.
- Existing MCP read-only StockShield tools including market overview and evidence interpretation.
- Existing optional x402 challenge/verification and facilitator code.

Not yet delivered:
- Production-wide verified stock-swap event indexing and global transaction feed.
- Global unique-trader-wallet, buy/sell count, volume and time-series APIs with complete coverage.
- Real historical OHLCV/transaction chart pipeline and chart provenance/freshness.
- Persisted, cloud-reconciled portfolio/P&L lifecycle across sessions/devices; current P&L records are browser-local.
- Full sell preparation/execution workflow and associated reconciliation.
- Production-ready x402 Base Mainnet facilitator authentication and live settlement configuration, plus a separate USDC on-ramp/funding experience. The network and asset are already fixed to Base Mainnet/native USDC in the implementation; no Sepolia flow is planned.
- New MCP buy/sell preparation tools connected to the wallet-approval UI.
- Real funded-wallet acceptance and full indexer reconciliation tests.

The PR #281 Preview is a UI integration scaffold, not proof that global activity analytics or x402 on-ramping have shipped. Do not claim these features are complete until their endpoints, data sources and acceptance tests exist.

## 9. Acceptance criteria

- The fifth Stock P&L workspace appears after Agent and uses the existing PayGuard styling.
- Existing URL Analysis, StockShield, Stock URL Analysis and Agent remain unchanged.
- With no real indexed activity and no connected wallet, the section is genuinely empty; no demo users, trades, price points, volume or portfolio are displayed.
- Global metrics/chart/feed derive only from the verified cloud event indexer and state source, time window and completeness.
- A trade is counted once only after a confirmed Base receipt/event; ordinary transfers, approvals, x402 payments and failed/pending transactions are not classified as stock trades.
- Unique trader count is labelled as unique wallet addresses, not people.
- Connecting a wallet loads only that address's real portfolio/activity, and disconnecting clears the private view.
- Supported amounts include $0.01 and $0.05 at input validation level. Actual execution remains conditional on the live 0x route and all deterministic risk checks.
- A valid user buy/sell intent cannot result in a signature or broadcast until the user confirms inside the connected wallet.
- x402 service-payment activity and stock-trade activity are separately classified and settled using a production Base Mainnet facilitator.
- USDC on-ramp is a separate provider integration; x402 is never described as fiat-to-USDC conversion.
- Production stays disabled for new execution until real-money test transactions, receipts, wallet balances, global indexer events and portfolio/P&L outputs reconcile.

## 10. Delivery sequence

1. Correct Stock P&L layout and empty states while preserving the existing dashboard.
2. Build and validate the global Base stock event indexer and public activity/analytics API.
3. Add real price-history/OHLCV and transaction chart APIs with coverage metadata.
4. Connect global charts/activity to the existing-stock panel, no demo data.
5. Move wallet portfolio/activity/P&L reconciliation to cloud-persisted, address-scoped services; retain user wallet signing locally.
6. Add guarded sell preparation and wallet-confirmed sell execution.
7. Configure and validate live x402 settlement directly on Base Mainnet (8453) with the production facilitator and real Base recipient; separately integrate a region-eligible USDC on-ramp. Do not introduce a Sepolia stage.
8. Add Claude MCP order-intent tools and connect them to the same explicit wallet-approval boundary.
9. Complete real-wallet, global-indexer, micro-order, payment-settlement and failure-mode acceptance before Production rollout.

**Product rule:** Show the real chain, not a simulation. An empty dashboard is better than a convincing fake one.


## Current MCP quote-preparation increment

The MCP integration now includes `prepare_stock_buy_intent`, sharing the same server-side quote and risk-gate implementation as the dashboard's `POST /api/stockshield/buy-quote` route. It returns a blocked decision when StockShield or 0x evidence is unavailable, or when the server execution flag is disabled. It never signs, approves, submits, or broadcasts. The 0x Settler nested action remains only partially decoded (`safetyProof: false`); a real funded-wallet acceptance test is still required before production execution can be considered.


## Current MCP sell-quote increment

The StockShield MCP toolset includes `prepare_stock_sell_quote`. It reuses the existing StockShield inspection, 0x quote and Settler registry checks. When `STOCKSHIELD_SELL_EXECUTION_ENABLED=true` and every fail-closed check passes, it returns an unsigned transaction intent for review by the connected Base wallet; otherwise it remains quote-only or blocked. It never signs, approves, submits or broadcasts, and it never returns an approval transaction. A completed sale still requires a separate exact user-wallet approval (if needed), transaction simulation, explicit wallet signature, submission and independently verified receipt. Real-wallet sell acceptance, realized P&L and cloud portfolio persistence remain pending.
