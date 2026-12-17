# PayGuard Product Scope

Last reviewed: 2026-12-11

## Approved product areas

PayGuard exposes only these three user-facing capabilities:

1. **URL Analysis** — inspect submitted URL text for phishing patterns, suspicious redirects, misleading structure and lookalike domains. Experimental URL-model output is separate and advisory; no third-party URL reputation provider is configured.
2. **Stock Contract Address Analysis** — investigate a submitted Base tokenized-stock contract address against exact, source-attributed issuer references and available contract-security evidence. Source-code verification and official issuer identity remain separate.
3. **Stock Liquidity Evidence** — show only provider-reported Base pool liquidity, pool records, source status and retrieval evidence. Do not display token prices, NAV, price gaps, price charts or estimated values.

## Evidence and safety rules

- Exact chain ID and contract address matching are required for official issuer identity.
- A ticker, name, logo, source-code verification or directory listing alone does not prove official issuer identity or backing.
- A missing value is not zero. A provider error, empty response or unsupported asset must remain visibly UNVERIFIED or UNAVAILABLE.
- A numeric zero may be shown only when the provider explicitly reports zero.
- Every result should preserve its source, retrieval time, evidence and freshness where available.
- All checks are read-only. Never request private keys, seed phrases, signatures or custody, and never sign, approve, trade, transfer or execute transactions.

## Explicitly out of scope

Calldata inspection, generic wallet/address scanning, payment guard, NEAR-specific checks, price/NAV comparison, Binance comparison, DEX price gaps, price charts, exit quotes and unrelated modules are not part of the approved product UI.

## Existing implementation notes

- Preserve working URL Analysis and StockShield contract/liquidity endpoints.
- Reuse the existing Afterbook-inspired dashboard styles in `public/assets/css/afterbook-dashboard.css` and `public/assets/css/afterbook-stockshield.css`.
- Keep the existing StockShield contract investigation and evidence provenance views.
- Do not claim that a feature is complete until its real provider response and tests verify it.
