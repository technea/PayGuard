# Multi-source threat intelligence

PayGuard uses public, no-key sources for URL and address evidence. Feeds are fetched server-side and cached in memory; source failures never become clean results.

## Sources and matching

- MetaMask `eth-phishing-detect`: exact blacklist matches, allowlist context, and fuzzylist lookalike checks. The upstream `tolerance` value is respected (bounded to 0–2). The allowlist never overrides an exact malicious match.
- ScamSniffer: exact domain matches and exact EVM address matches from its public `blacklist/domains.json` and `blacklist/address.json` files.
- Phantom: explicit domain blocklist only. Phantom's README says its own production integration currently uses the blocklist, not its fuzzylist or whitelist. The YAML `url:` entries are parsed server-side.
- DefiLlama: protocol directory matching plus per-protocol detail lookup for `audits` and `audit_links`. Audit URLs are references only; PayGuard does not claim that a project, current deployment, or code is audited or safe.

## API endpoints

- `POST /api/analyze-url` — includes `threatIntelligence` alongside existing URL evidence. Set `checkThreatIntelligence: false` only to skip these feeds.
- `POST /api/stock-url-analysis` and `POST /stock-url-analysis` — includes `threat_intelligence.multi_source` while preserving the existing supplementary reputation schema.
- `POST /api/threat-intelligence` — body: `{"url":"https://example.com"}`.
- `POST /api/threat-intelligence/address` — body: `{"address":"0x..."}`.
- `GET /api/threat-intelligence` or `GET /api/threat-intelligence/status` — per-source status, freshness, fetch timestamp, record count and endpoint mapping.

## Status semantics

- `MATCH` is returned only for an exact blocklist/address match.
- `NO_MATCH` means available sources did not return a match; it is not a safe verdict.
- `UNAVAILABLE`, `TIMEOUT`, `NOT_FOUND`, `INVALID_RESPONSE` and stale freshness remain explicit.
- A fuzzy match is `SUSPICIOUS_LOOKALIKE` evidence, not an exact blocklist match.
- A DefiLlama match is `PROTOCOL_DIRECTORY_MATCH`; available audit links are `AUDIT_REFERENCES_AVAILABLE`, never `VERIFIED`.

The runtime uses public upstream endpoints without API keys. It does not bundle third-party feed data into browser assets.
