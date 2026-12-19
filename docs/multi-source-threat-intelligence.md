# Multi-source threat intelligence

PayGuard uses public, no-key sources for URL and address evidence. Feeds are fetched server-side and cached in memory; source failures never become clean results.

## Sources and matching

- MetaMask `eth-phishing-detect`: exact blacklist matches, allowlist context, and fuzzylist lookalike checks. The upstream `tolerance` value is respected (bounded to 0–2). The allowlist never overrides an exact malicious match.
- ScamSniffer domain database: exact domain matches from its public `blacklist/domains.json` file.
- ScamSniffer address database: exact EVM address matches from its public `blacklist/address.json` file. Address matches are not treated as domain matches.
- DefiLlama: protocol directory matching plus per-protocol detail lookup for `audits` and `audit_links`. Audit URLs are references only; PayGuard does not claim that a project, current deployment, or code is audited or safe.

## API endpoints

- `POST /api/analyze-url` — includes `threatIntelligence` alongside existing URL evidence. Set `checkThreatIntelligence: false` only to skip these feeds.
- `POST /api/stock-url-analysis` and `POST /stock-url-analysis` — includes `threat_intelligence.multi_source` while preserving the existing supplementary reputation schema.
- `POST /api/threat-intelligence` — body: `{"url":"https://example.com"}`.
- `POST /api/threat-intelligence/address` — body: `{"address":"0x..."}`.
- `GET /api/threat-intelligence` or `GET /api/threat-intelligence/status` — per-source status, freshness, fetch timestamp, record count and endpoint mapping for the two domain blocklists and two contextual feeds.

## Status semantics

- `MATCH` is returned only for an exact blocklist/address match.
- `NO_MATCH` means available sources did not return a match; it is not a safe verdict.
- `UNAVAILABLE`, `TIMEOUT`, `NOT_FOUND`, `INVALID_RESPONSE` and stale freshness remain explicit.
- A fuzzy match is `SUSPICIOUS_LOOKALIKE` evidence, not an exact blocklist match.
- A DefiLlama match is `PROTOCOL_DIRECTORY_MATCH`; available audit links are `AUDIT_REFERENCES_AVAILABLE`, never `VERIFIED`.

The runtime uses public upstream endpoints without API keys. It does not bundle third-party feed data into browser assets.
