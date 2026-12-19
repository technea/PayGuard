# PayGuard — Known Limitations & Roadmap

## Current Limitations

These are honest, accurate limitations of the current implementation. They represent areas where the system's scope is intentionally narrow, where external dependencies constrain coverage, or where future work is planned.

---

### Security Analysis & Coverage

| # | Limitation | Details |
|---|-----------|---------|
| 1 | **Base Sepolia threat intelligence not supported** | Chain ID 84532 returns `UNVERIFIED / UNSUPPORTED_CHAIN`. Real-time threat feeds index Base Mainnet (8453) only. |
| 2 | **ERC-20 calldata only (3 selectors)** | The calldata inspector recognizes `approve`, `transfer`, and `transferFrom`. Any other selector returns advisory `REVIEW`, not `BLOCK`. EIP-712 typed-data, permit2, multicall, and DEX routers are not decoded. |
| 3 | **No on-chain state simulation** | PayGuard analyzes calldata statically. It cannot simulate dynamic contract execution, detect flash loan reentrancy, assess gas manipulation, or evaluate runtime state transitions. |
| 4 | **Threat intelligence indexing lag on zero-day scams** | Brand-new scam tokens deployed minutes ago may not appear in threat intelligence databases immediately. Unindexed tokens fail closed as `UNVERIFIED / UNINDEXED_TOKEN`, never as `PASS`. |
| 5 | **Threat intelligence data quality not independently verified** | PayGuard evaluates returned threat signals but does not independently audit external threat intelligence scoring or raw data accuracy. |
| 6 | **Advisory verdicts only outside signing path** | A `BLOCK` verdict automatically prevents signing only within PayGuard's opt-in `BaseSmartWalletClient`. PayGuard cannot enforce blocks in external wallet extensions or third-party signing clients. |
| 7 | **No proxy upgrade slot analysis** | The `is_proxy` flag is surfaced as an informational finding. PayGuard does not inspect proxy implementation addresses or timelock parameters. |
| 8 | **No MEV or sandwich attack detection** | Mempool transaction ordering, frontrunning, and sandwich attacks are out of scope. |
| 9 | **URL heuristics produce false positives** | Legitimate IDN domains, non-standard development ports, and local staging environments may trigger warnings. Findings are advisory. |
| 10 | **Bidi detection covers known control ranges only** | Detected ranges: U+061C, U+200E, U+200F, U+202A–202E, U+2066–2069. Novel control characters outside these ranges are not covered. |

---

### Base Wallet Token Scanner Limitations

| # | Limitation | Details |
|---|-----------|---------|
| 11 | **Public Indexer Bot Protection Fallback** | In automated serverless environments or headless CI runners, the Blockscout API v2 (`base.blockscout.com`) triggers Cloudflare bot challenges (HTTP 403). When blocked, PayGuard falls back to on-chain RPC queries. |
| 12 | **RPC Multicall Fallback Scope** | When running in Tier 2 RPC fallback mode, discovery is **partial**: PayGuard queries the 7 curated Base canonical tokens (WETH, USDC, cbETH, VIRTUAL, DAI, USDbC, AERO) plus any caller-specified `customTokenAddresses`. It **cannot** discover arbitrary unsolicited tokens without an indexer or explicit addresses. |
| 13 | **Base Public RPC Log Rate Limits** | Public Base RPC endpoints (`https://mainnet.base.org`) restrict `eth_getLogs` queries across large block spans (error `-32011: request limit reached`). Transfer log scraping is therefore not viable on public RPCs without a dedicated commercial node. |
| 14 | **Explorer API Key Constraints** | Etherscan / Basescan API v2 requires paid commercial API keys for programmatic token listing queries. PayGuard avoids mandatory paid API keys to keep the core service accessible. |
| 15 | **Honest Status Reporting** | PayGuard never claims complete discovery when falling back to the curated registry. It flags the scan explicitly as `discoveryMode: "REGISTRY_AND_CUSTOM_PARTIAL"` with an advisory notice. |

---

### Infrastructure & Operations

| # | Limitation | Details |
|---|-----------|---------|
| 16 | **In-memory cache only** | Threat intelligence and address results are cached in process memory with a 10-minute TTL. Cache resets on process restart. |
| 17 | **No cross-chain threat intelligence support** | Threat intelligence is scoped to Base Mainnet (8453). Ethereum mainnet, Arbitrum, Optimism, and Solana are not supported. |
| 18 | **External reputation opt-in** | Phishing and malware URL lookups require `checkReputation: true` plus server-side `PHISHTANK_API_KEY` and/or `URLHAUS_AUTH_KEY`. Unconfigured providers remain explicit. |
| 19 | **No document or message analysis** | PayGuard analyzes URLs, EVM calldata, and on-chain addresses. It does not parse PDFs, emails, Discord messages, or social media text. |
| 20 | **No authentication or quotas** | The API is open. The per-IP rate limit reads forwarded headers and is reliable only behind a trusted proxy. |
| 21 | **CommonJS build issue** | `dist/index.cjs` fails the CI CommonJS check at the time of this update. ES module use is unaffected. |
| 22 | **Third-party assets on public pages** | Fonts and icons load from external CDNs without subresource integrity. |
| 23 | **No independent security review** | The code has not been externally audited. |
| 24 | **Paid-endpoint mode unverified live** | The x402 payment gate is not verified against a live facilitator. |

---

## Roadmap

The following areas are considered for future development. Items marked **planned** are the most likely near-term additions. Items marked **exploratory** have not been designed in detail.

### Near-Term (Planned)

| Feature | Description |
|---------|-------------|
| **EIP-712 typed-data inspection** | Decode and analyze `eth_signTypedData_v4` payloads, including permit and permit2 patterns |
| **Expanded calldata selector library** | Add support for common DEX operations (Uniswap V3 swap, Aerodrome multicall) and NFT approvals (`setApprovalForAll`) |
| **Dedicated Indexer RPC Support** | Support optional dedicated indexing endpoints for full historical token indexing |
| **Persistent intelligence cache** | Optional Redis or SQLite backend for cross-process and cross-restart caching |
| **Structured audit log** | Optional append-only event log of tool invocations and verdicts for operator review |
| **Repository trust items** | Fix the CommonJS build, add LICENSE, SECURITY.md and `.env.example` |
| **Authentication and quotas** | API-key or JWT authentication, per-identity quotas, trusted-proxy handling |
| **EIP-7702 and multicall inspection** | Inspect delegation authorizations and decode batched calls |

### AI Security Agent (Planned)

A coordinating agent that would plan checks over the existing tools, correlate evidence from several providers, state uncertainty and explain findings. It is a development objective and does not exist yet. See [AI Security Agent](ai-security-agent.md) for the proposed architecture, safety requirements and evaluation plan.

### Medium-Term (Exploratory)

| Feature | Description |
|---------|-------------|
| **On-chain simulation** | Pre-flight transaction simulation using a forked node or debug_traceCall to detect revert risks |
| **Formal rule engine** | Configurable YAML/JSON policy definitions for complex transaction constraints |
| **Browser extension** | In-browser URL and transaction inspection at the dApp interaction layer |
| **Additional threat feeds** | Integration with Chainabuse, ScamSniffer, and other community threat intelligence sources |

### Business Model & Deferred Scope

| Feature | Reason Deferred |
|---------|-----------------|
| **Mandatory subscriptions or paywalls** | PayGuard is committed to remaining a free community utility. Voluntary donations may be accepted, but mandatory fees are an explicit non-goal. |
| **Private key custody or signing** | Explicit non-goal for PayGuard. PayGuard will always remain strictly non-custodial and read-only. |
| **Asset freezing or quarantine** | PayGuard has no administrative smart contract privileges and cannot alter on-chain state. |

---

## Disclosure Statement

PayGuard is an **advisory intelligence platform**. It delivers structured security data to help users and AI agents make informed decisions. It is not a certified security audit, not financial advice, and not an absolute guarantee that inspected assets or websites are safe.

---

## Implementation Status Summary

| Area | Status |
|------|--------|
| URL Sentinel, x402 payment guard, x402 client hook, MCP server, REST API, dashboard | Implemented |
| Calldata inspector, token security, address security, wallet scanner, external reputation lookup | Partially Supported |
| Paid-endpoint x402 gate | Partially Supported |
| Live threat-intelligence feeds, passive website scanner | Planned for main (exists on an unmerged branch) |
| Authentication, Permit and EIP-712, EIP-7702, simulation, additional chains | Planned |
| AI Security Agent | Planned |


## URL Analysis implementation checkpoint — 18 December 2026

| Area | Implemented on this branch | Remaining limitation |
| :--- | :--- | :--- |
| URL structure and impersonation | Local URL parsing, Unicode/Punycode, bidi controls, lookalike checks and independently supplied trusted-domain comparisons | Heuristic signals can be false positives and cannot certify legitimacy. |
| Reputation lookups | Optional PhishTank phishing and URLhaus malware-URL lookups; strict match attribution, explicit provider states, timeouts, response limits and bounded in-memory caching | Production must configure `PHISHTANK_API_KEY` and/or `URLHAUS_AUTH_KEY`; missing keys remain `NOT_CONFIGURED`. These are lookups, not continuously ingested feeds. |
| Domain intelligence | Optional IANA RDAP, system-configured Node DNS resolution, TLS certificate inspection and Certificate Transparency metadata | Registration, DNS, network and certificate records are contextual signals, not proof that the site is controlled by a claimed brand. DNSSEC validation is not exposed by the system resolver and remains `NOT_CHECKED`. |
| Passive website snapshot | `POST /api/scan-website-snapshot` checks caller-supplied HTML/headers; makes zero network requests | It cannot verify that the snapshot is authentic or current. It is not a live crawler or active vulnerability scanner. |
| Continuous feeds | Not enabled in this release | Requires approved provider terms, authenticated refresh, durable storage, freshness monitoring, quotas and deployment controls. OpenPhish is not enabled for organization/product/customer-protection use without prior written consent. |
| Live website fetching | Not enabled in the public API | Do not expose target-site fetching until general API authentication, DNS/IP pinning, SSRF defenses, response caps, redirect policy and deployment-level egress controls are implemented and tested. |

URL Analysis remains read-only. External provider lookups contact fixed reputation services only; the submitted target website is not opened by URL Sentinel.
