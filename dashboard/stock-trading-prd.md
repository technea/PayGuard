# PayGuard Stock Trading & Portfolio — PRD

**Phase:** No-voice MVP  
**Status:** Implementation foundation  
**Primary AI interface:** Claude  
**Network:** Base mainnet (chain ID 8453)  
**Voice:** Deferred; ElevenLabs may be evaluated in Phase 2.

## 1. Objective

Extend the existing PayGuard / StockShield dashboard from read-only stock research into a guarded, user-directed purchase and portfolio workflow. Deliver the no-voice experience first. Claude remains the only AI orchestrator and uses the existing PayGuard MCP; no second AI agent or duplicate backend is introduced.

## 2. Existing architecture and constraints

The current StockShield MCP exposes read-only stock discovery, identity, price, liquidity, NAV and risk tools. The dashboard policy engine produces a deterministic advisory paper proposal. The current dashboard architecture explicitly has no signer, transaction builder or broadcast path. These capabilities must not be represented as already implemented.

Reuse:
- Existing PayGuard FastAPI backend and StockShield endpoints.
- Existing PayGuard MCP tools and evidence interpretation.
- Existing deterministic policy / risk calculators.
- Existing dashboard and its policy controls.

A separate, reviewed wallet/execution integration is required before real purchases can be enabled. Claude and PayGuard MCP must not receive wallet seed phrases or private keys.

## 3. Phase 1 — No-voice MVP requirements

### 3.1 Discovery and evidence
- Search supported Base tokenized stocks by ticker, name or full contract address.
- Resolve ambiguous tickers before proceeding; never guess the asset.
- Show exact contract, chain, issuer/registry identity status, price source and observation time, liquidity evidence, NAV reference and risk findings.
- Keep UNVERIFIED, NOT_CHECKED, PARTIAL and UNAVAILABLE distinct. Missing data is not a pass.

### 3.2 Purchase preparation
- Allow a user to enter a spend amount and select a supported tokenized stock.
- Obtain a current, route-specific executable quote from an approved execution provider. StockShield's reference price and aggregate liquidity are not executable quotes.
- Show input amount, exact asset and contract, network, estimated output, fee, slippage/price impact if supplied by the quote, route, quote expiry and recipient.
- Run deterministic PayGuard policy checks and a transaction simulation/preflight where supported.
- Block unsupported tokens, stale or missing quotes, contract mismatches, failed simulation and policy violations.
- If no supported execution route exists, show **Purchase unavailable** with the reason; do not fabricate a quote or transaction.

### 3.3 Wallet authorization and transaction lifecycle
- Wallet connection is initiated by the user through an explicit provider flow.
- The user reviews transaction details and approves signing in the wallet.
- PayGuard MCP remains read-only. Wallet signing occurs only through a separately reviewed wallet integration.
- Phase 1 requires wallet approval for every purchase. No unattended session keys or automatic spend permissions.
- Track actual lifecycle states: DRAFT, PREFLIGHT_BLOCKED, READY_FOR_WALLET, SUBMITTED, PENDING, CONFIRMED, FAILED, REJECTED, EXPIRED.
- A purchase is successful only after a confirmed on-chain receipt. A submitted hash alone is not confirmation.

### 3.4 Portfolio and activity
- Show wallet address and selected Base network after explicit connection.
- Read transaction history and supported token balances from a trusted wallet/on-chain data source.
- Show timestamps, asset, amount, transaction hash, status and explorer link where available.
- Reconcile portfolio state from confirmed chain data; do not infer holdings from an unconfirmed intent.
- Make data source, last-updated time and unavailable fields visible.

## 4. Claude orchestration

1. User asks Claude to research or prepare a purchase.
2. Claude calls existing PayGuard MCP tools for discovery and evidence.
3. PayGuard's deterministic policy engine evaluates eligibility and risk.
4. A separate execution adapter obtains a route-specific quote and simulation result.
5. Claude explains the evidence and presents the exact transaction details.
6. User approves in the wallet.
7. The wallet/network executes and returns a transaction hash/receipt.
8. PayGuard dashboard tracks the receipt and refreshes wallet activity/holdings.

Claude may explain evidence but cannot override deterministic blocks, invent missing market values or sign on the user's behalf.

## 5. Phase 2 — Voice

Add a dashboard voice control only after the no-voice workflow is stable. Evaluate ElevenLabs for speech recognition / speech output. Claude remains the sole AI orchestrator and uses the same MCP and purchase-preflight flow. Voice input is an instruction, not cryptographic authorization; wallet approval remains required unless a separately reviewed and explicitly opted-in permission system is later designed.

## 6. Non-goals for Phase 1
- Voice interaction.
- A new autonomous AI agent.
- A new backend or duplicate market-data / risk engine.
- Custody of private keys or seed phrases.
- Automatic purchases without per-transaction wallet approval.
- Trading unsupported assets or presenting reference prices as executable quotes.

## 7. Acceptance criteria
- Existing discovery and evidence tools are reused.
- Ambiguous or unsupported assets cannot progress to purchase preparation.
- A real executable quote and successful preflight are required before showing READY_FOR_WALLET.
- Transaction details are visible before wallet approval.
- No signing or broadcast is possible from the read-only PayGuard MCP.
- Activity is marked CONFIRMED only after a verified receipt.
- Portfolio holdings are derived from wallet/on-chain data, not paper proposals.
- Missing, stale or unavailable evidence fails closed and is labelled.
- Existing tests, type checks and production build pass.

## 8. Delivery boundary

The current repository is a read-only dashboard and MCP. The PRD and flow establish the target behavior; they do not claim that wallet execution or live transaction tracking already exists. Production buying cannot be safely declared complete until an execution provider / wallet route is selected, integrated, tested on Base testnet, and reviewed for transaction safety.
 
---

## Cornell Notes — Summary

**Question:** What is the first deliverable?  
**Answer:** A no-voice dashboard and Claude workflow that can discover, verify, risk-check and prepare a purchase, then hand it to the user's wallet for explicit approval.

**Question:** What stays unchanged?  
**Answer:** Existing PayGuard backend, StockShield and MCP evidence tools. Claude remains the only AI orchestrator.

**Question:** What must be added for real buying?  
**Answer:** A separately reviewed execution adapter, executable quote, transaction preflight/simulation, wallet approval and receipt verification.

**Question:** When does voice arrive?  
**Answer:** Phase 2, after the no-voice workflow is reliable. ElevenLabs is an option to evaluate, not a dependency for Phase 1.

**Bottom line:** Build the guarded no-voice purchase and tracking workflow first. Never treat a proposal, quote or submitted transaction as a confirmed purchase.

## Flow Diagram

```mermaid
flowchart TD
  A[User opens PayGuard dashboard] --> B[Claude]
  B --> C[Existing PayGuard MCP]
  C --> D[StockShield discovery and evidence]
  D --> E{Identity and policy checks pass?}
  E -- No / Unknown --> F[Block and explain missing evidence]
  E -- Yes --> G[User enters amount]
  G --> H[Execution adapter requests live route quote]
  H --> I[Simulation and deterministic preflight]
  I --> J{Quote and preflight valid?}
  J -- No --> K[Show reason; do not submit]
  J -- Yes --> L[Show exact transaction review]
  L --> M[User approves in wallet]
  M --> N{Wallet result}
  N -- Rejected --> O[Mark REJECTED]
  N -- Submitted --> P[Monitor transaction receipt]
  P --> Q{Receipt confirmed?}
  Q -- No / Failed --> R[Keep pending or mark FAILED]
  Q -- Yes --> S[Mark CONFIRMED]
  S --> T[Refresh wallet activity and holdings]
  U[Phase 2: ElevenLabs voice UI] -. Later .-> B
```
