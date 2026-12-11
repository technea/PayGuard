# PayGuard Product Scope (Frozen)

Last reviewed: 2026-12-11

## Product boundary

PayGuard has two product areas. The general security workspace handles websites, contracts/tokens, and wallet exposure. StockShield remains a separate product area for tokenized-stock identity and market integrity. Do not merge StockShield price/NAV/liquidity logic into the general token scanner.

### General PayGuard security workspace

1. **Website Security (URL Sentinel)**
   - Analyze submitted URLs/domains for phishing, malicious reputation, suspicious redirects, and URL-model signals.
   - Add an explicit official-domain identity check backed by a curated, provenance-bearing registry.
   - A reputation-clean result is not proof that a site is the official website. If no trusted domain record exists, return UNVERIFIED rather than "official".

2. **Token & Contract Security**
   - Verify source-code publication status separately from project/issuer authenticity.
   - Match exact chain ID + contract address against trusted, source-attributed official token records.
   - Detect ticker/name impersonation, honeypot signals, buy/sell restrictions, taxes, privileged controls, and supply/metadata anomalies.
   - A verified source-code contract is not automatically an official token; an unindexed token is not automatically malicious.

3. **Wallet Security**
   - Read-only Base wallet scan from a public address.
   - Show native ETH and discovered ERC-20 holdings, balances, token metadata, per-token security findings, impersonation indicators, and aggregate risk counts.
   - Show scan completeness and provider provenance. Partial indexing must remain visibly PARTIAL.
   - Never request seed phrases, private keys, signatures, approvals, or custody.
   - Approval/allowance exposure is a distinct follow-up capability and must only be shown when actually queried and evidenced.

### StockShield (separate)

- Exact issuer/asset identity for tokenized stocks.
- Issuer NAV/reference price versus Base DEX spot price, with source timestamps and basis.
- DEX liquidity depth, concentration, and exitability.
- Fake tokenized-stock identity and market-manipulation signals.
- Never treat DEX spot as issuer NAV or an executable bid/ask.

## Current implementation audit (main at 33bc5da)

### Already present in frontend / Node service
- URL Sentinel endpoint: `POST /api/analyze-url`; includes existing phishing/reputation and ML signals.
- Token security endpoint: `POST /api/token-security`; GoPlus-based honeypot, tax, transfer and owner-risk indicators.
- Address security endpoint: `POST /api/address-security`.
- Wallet scan endpoint: `POST /api/scan-wallet-tokens`; Alchemy discovery with Blockscout / Base RPC fallback, native ETH and ERC-20 balances, token metadata, GoPlus screening and a small curated Base-token impersonation registry.
- Contract source verification adapter: Sourcify v2 primary, Etherscan V2 fallback when configured.
- Dashboard already has URL, Token, Address and Wallet scanner modes; StockShield is mounted separately.

### Confirmed integration defect fixed in this branch
- The wallet scanner UI sent `{ address, network }`, but the server/plugin contract requires `{ walletAddress, customTokenAddresses? }`. This caused the dashboard wallet scan to return an input validation error. The request payload is corrected to send `walletAddress`.

### Remaining gaps — do not claim complete until implemented and tested
- **Official website identity:** URL reputation/phishing checks exist, but there is no complete official-domain registry with provenance and explicit brand/project-to-domain matching. Phishing detection and official-site verification are separate verdict dimensions.
- **Broad official token registry:** the wallet scanner's built-in list is small. It is not yet a comprehensive, automatically maintained registry for all Base projects; unsupported assets must remain UNVERIFIED.
- **Contract authenticity semantics:** source-code verification and official issuer/project address matching must be surfaced as separate results, not collapsed into a single "verified" badge.
- **Wallet portfolio completeness:** the scanner reports scan completion status and ERC-20 holdings, but indexing fallbacks may be partial. Do not label the result a complete wallet inventory when provider coverage is partial. NFT holdings, transaction history, fiat valuation and allowance inventory are outside the current frozen scope unless separately approved.
- **StockShield price-gap branch:** backend PR #21 is still open at this audit point; do not assume its multi-aggregator changes are merged or deployed. Existing main-branch StockShield routes remain separate.
- **Web Risk environment naming:** frontend code expects `GOOGLE_WEB_RISK_API_KEY`. The Azure variable name previously reported was `GOOGLE_WEBRISK_API_KEY`; if that is still the deployed name, the frontend will not recognize it. Tracked separately in issue #90; no environment values were read or changed.

## Acceptance rules

- Every result includes chain, exact address/domain, provider, retrieval time/freshness, evidence and data/scan status.
- No provider error, empty response, unsupported chain, unindexed contract, or partial scan may be converted into SAFE/PASS.
- Exact address matching is mandatory; ticker/name/logo are weak signals only.
- Distinguish: SOURCE_VERIFIED, OFFICIAL_IDENTITY_MATCH, PHISHING_DETECTED, IMPERSONATION_SUSPECTED, RISK_DETECTED, UNVERIFIED, and PARTIAL.
- All scanners are read-only and never sign, approve, trade, transfer, or request secrets.
