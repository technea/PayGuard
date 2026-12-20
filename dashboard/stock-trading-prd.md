# PayGuard Stock Trading & Portfolio — PRD

**Phase:** No-voice MVP  
**Status:** Guarded implementation shipped; real-wallet acceptance test pending  
**Primary AI interface:** Claude (the existing MCP remains read-only)  
**Network:** Base Mainnet (chain ID 8453)  
**Voice:** Deferred; ElevenLabs may be evaluated in a later phase.

## 1. Objective

Extend the existing PayGuard / StockShield dashboard from read-only stock research into a guarded, user-directed purchase and portfolio workflow. Deliver the no-voice experience first. Reuse the existing PayGuard backend, StockShield evidence and MCP tools, and deterministic policy logic. Claude remains the intended AI orchestrator; no second AI agent or duplicate backend is introduced.

## 2. Architecture and security boundaries

Reuse:
- Existing PayGuard FastAPI StockShield backend and endpoints for issuer identity, market price, liquidity, NAV/oracle and risk evidence.
- Existing PayGuard MCP tools for read-only discovery and security analysis.
- Existing deterministic buy-gate, 0x Swap API v2 integration and 0x Settler registry verification.
- The user's injected EIP-1193 wallet provider for explicit connection, transaction review, signing and submission.
- Existing read-only Base portfolio, transaction/activity and independent receipt-verification services.

The web application may prepare a transaction only after the server-side buy gate passes. The user's wallet is the only signer and broadcaster. PayGuard and its MCP tools do not receive seed phrases or private keys, and MCP does not sign, approve, swap or broadcast.

A per-transaction wallet confirmation is required. No unattended session keys, automatic spend permissions or autonomous purchases are part of this MVP. A browser feature flag is not sufficient by itself: the server-side execution flag and all critical risk checks must also pass.

## 3. Shipped no-voice workflow

### 3.1 Discovery and evidence

- Search supported Base tokenized stocks by ticker, name or full contract address.
- Resolve ambiguous tickers before proceeding; never guess the asset.
- Show exact contract, chain, issuer/registry identity status, price source and observation time, liquidity evidence, NAV reference and risk findings.
- Keep UNVERIFIED, NOT_CHECKED, PARTIAL and UNAVAILABLE distinct. Missing data is not a pass.
- A Coinbase directory match establishes issuer-reference identity only; it does not prove liquidity, market availability, legal rights or execution readiness.

### 3.2 Purchase preparation and risk gate

- Accept a user-entered USDC spend amount and the selected stock contract.
- Request a route-specific quote from the existing 0x Swap API v2 integration. StockShield NAV/reference price and aggregate liquidity are not executable quotes.
- Apply the server-side deterministic risk gate to StockShield inspection evidence, exact USDC input, stock output token, connected wallet, quote, slippage, transaction target and 0x Settler registry status.
- Require every critical check to pass. Unknown, stale, incomplete or mismatched evidence blocks execution; acknowledgements cannot override missing critical evidence.
- Enforce the existing per-order USDC cap and slippage limits.
- Return unsigned transaction/approval data only when the complete gate is executable and the server-side execution flag is enabled.
- If no supported route or evidence is available, show that purchase is blocked/unavailable with the reason. Do not fabricate a quote or transaction.

### 3.3 Wallet authorization, simulation and lifecycle

- Wallet connection is initiated by the user through the browser's injected EIP-1193 provider and must be on Base Mainnet (8453).
- Show the exact asset, contract, amount, spender, target, network and transaction details before wallet review.
- Any required USDC allowance is limited to the exact purchase amount and the canonical 0x AllowanceHolder spender. Approval is a separate explicit wallet confirmation, followed by a fresh quote and risk gate.
- Immediately before asking the wallet to sign the buy, run a read-only Base `eth_call` simulation against the exact unsigned transaction. Wrong chain, wrong target/sender, invalid calldata/value, RPC error, revert or malformed response blocks the buy.
- The user's wallet alone signs and submits through `eth_sendTransaction`; PayGuard does not sign or broadcast.
- Independently verify transaction and receipt data against Base RPC. A wallet-returned hash alone does not mean the transaction is confirmed.
- A successful buy requires a verified, confirmed on-chain receipt. Pending, failed, rejected, expired and unverified states remain distinct.

### 3.4 Portfolio and activity

- Show wallet address and Base network after explicit connection.
- Read supported token balances and transaction/activity history from the existing Base data providers.
- Preserve pagination and expose provider, retrieval status, warnings and scan completeness.
- Mark incomplete provider coverage as PARTIAL. A partial scan must never be presented as a complete wallet inventory.
- Do not infer holdings from a paper proposal, quote or unconfirmed transaction.

### 3.5 Stock P&L ledger

- Derive purchase quantity and USDC acquisition cost from sanitized ERC-20 Transfer logs in an independently verified Base receipt, not from quoted estimates.
- Calculate unrealized P&L only when all indexed activity pages, all portfolio pages, current token balances and recorded PayGuard buy fills reconcile exactly.
- Withhold cost basis/P&L when history is partial, prices are unavailable, receipt logs are incomplete, or external/unmatched token movements exist.
- Current records are stored in the user's browser. The blockchain and independent provider records remain authoritative.
- This is not a full-wallet ledger or tax report. USDC is treated as $1 for this estimate, gas is excluded from displayed cost basis, selling is not implemented, and realized P&L remains NOT_TRACKED.

## 4. Claude orchestration

The intended assistant workflow is:

1. The user asks Claude to research or prepare a purchase.
2. Claude calls the existing PayGuard MCP read-only tools for discovery and evidence.
3. PayGuard's deterministic policy engine evaluates eligibility and risk.
4. The web application obtains a route-specific quote and runs transaction preflight/simulation.
5. Claude explains the evidence and the web application presents the exact transaction details.
6. The user reviews and approves in the connected wallet.
7. The wallet/network executes; PayGuard independently verifies the receipt.
8. The dashboard refreshes wallet activity/holdings and updates the browser-local P&L ledger when reconciliation is complete.

Claude may explain evidence but cannot override deterministic blocks, invent missing market values or sign on the user's behalf. MCP remains a read-only surface.

## 5. Rollout and current completion boundary

The phased code for the buy gate, explicit browser-wallet execution, read-only portfolio/activity dashboard and verified-receipt P&L ledger has been merged into `main` in PRs #277–#280.

- **Production:** the read-only wallet dashboard is enabled. The server-side buy-execution flag remains disabled.
- **Preview:** the dedicated testing deployment has wallet execution enabled behind the same server-side gate, with explicit wallet confirmation still required.
- **Production readiness:** remains `false`. No real funded-wallet purchase has yet been independently completed and reconciled as part of implementation validation.
- A stock can correctly remain UNVERIFIED or blocked when oracle, liquidity, provider or transaction evidence is stale, unavailable or incomplete. Do not weaken the gate to make a purchase button appear.

The final acceptance test requires the user to connect their own Base wallet, review the exact transaction and decide whether to approve it. No wallet connection, signature, approval or transaction broadcast is performed by the development workflow.

## 6. Later phase — Voice

Only after the no-voice workflow is stable, evaluate a dashboard voice interface. ElevenLabs may be considered for speech input/output. Claude remains the sole AI orchestrator and uses the same MCP and purchase-preflight flow. Voice input is an instruction, not cryptographic authorization; wallet approval remains required.

## 7. Non-goals

- Voice interaction in the no-voice MVP.
- A second autonomous AI agent or duplicate market-data/risk backend.
- Custody of private keys or seed phrases.
- Automatic purchases without per-transaction wallet approval.
- MCP signing, approvals, swaps or transaction broadcasting.
- Trading unsupported assets or presenting reference prices as executable quotes.
- A full-wallet accounting/tax ledger or realized P&L before a sell flow exists.

## 8. Acceptance criteria

- Existing backend, StockShield and MCP evidence tools are reused.
- Ambiguous or unsupported assets cannot progress to purchase preparation.
- A current executable quote, verified Settler target, successful risk checks and successful Base simulation are required before wallet confirmation.
- Exact transaction details are visible before the wallet prompt.
- Approval and purchase each require explicit user wallet confirmation.
- No signing or broadcast is possible from the read-only PayGuard MCP.
- Activity is marked CONFIRMED only after independent receipt verification.
- Portfolio holdings are derived from wallet/on-chain data, not paper proposals.
- P&L is shown only when receipt fills, complete activity, complete holdings and live price reconcile.
- Missing, stale or unavailable evidence fails closed and is labelled.
- Production buy execution stays disabled until a real Base purchase and independent end-to-end verification have been reviewed.

## Cornell Notes — Summary

**What has shipped?**  
The no-voice buy gate, user-wallet execution path, read-only Base portfolio/activity dashboard and verified-receipt unrealized P&L foundation are merged into `main`.

**What remains read-only?**  
PayGuard MCP and the evidence/inspection APIs. They do not sign, approve or broadcast.

**Who authorizes a purchase?**  
The user, inside their connected Base wallet, after the server-side risk gate and pre-sign simulation pass.

**Why is Production not ready?**  
Production execution is deliberately disabled, and no real funded-wallet purchase has yet been independently verified and reconciled.

**When does voice arrive?**  
Only in a later phase, after the no-voice workflow is stable. ElevenLabs is an option to evaluate, not a Phase 1 dependency.

**Bottom line:** The software foundation is shipped, but production trading readiness is not claimed until the complete real-wallet acceptance test succeeds.

## Flow Diagram

```mermaid
flowchart TD
  A[User opens PayGuard] --> B[Optional Claude research via read-only MCP]
  B --> C[StockShield identity and risk evidence]
  C --> D{Critical checks PASS?}
  D -- No or Unknown --> E[Block and explain missing evidence]
  D -- Yes --> F[Request current 0x executable quote]
  F --> G[Verify Settler registry and transaction]
  G --> H{Server execution flag and gate pass?}
  H -- No --> E
  H -- Yes --> I[Show exact transaction review]
  I --> J[User confirms in wallet]
  J --> K[Read-only Base eth_call simulation]
  K --> L{Simulation succeeds?}
  L -- No --> E
  L -- Yes --> M[User confirms wallet signing/submission]
  M --> N[Independent Base receipt verification]
  N --> O{Receipt confirmed?}
  O -- No --> P[Keep pending or mark failed]
  O -- Yes --> Q[Refresh portfolio and activity]
  Q --> R[Reconcile verified buy P&L]
  S[Voice phase — later] -. Deferred .-> B
```
