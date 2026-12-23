# PayGuard — Technical Whitepaper

**BASE ECOSYSTEM · SECURITY INTELLIGENCE · TECHNICAL EDITION**

*Read-only evidence and policy preflight for Base tokenized markets.*

**Version 1.5.0 · 18 December 2026**

**Implementation stack:** Node.js (JavaScript ES modules), native HTTP APIs, HTML, CSS, browser JavaScript, and Markdown technical documentation.

**Operating principle:** Verify before you trust.

Repository: [github.com/technea/PayGuard](https://github.com/technea/PayGuard) · Branch: `main`

> [!IMPORTANT]
> This paper separates shipped behavior from future work. The StockShield Agent section in the dashboard is implemented as a read-only policy and explanation layer for Base tokenized stocks. A general-purpose coordinating AI agent remains planned. PayGuard has not received a grant, funding or measured ecosystem adoption.

Companion documents: [Architecture](architecture.md), [Security Model](security-model.md), [API Reference](api-reference.md), [MCP Tools](mcp-tools.md), [AI Security Agent design](ai-security-agent.md), [Limitations and Roadmap](limitations-roadmap.md).

---

## Contents

1. Executive Summary
2. The Problem: Web3 Security and Trust Challenges
3. Why Existing Security Approaches Are Not Enough
4. Mission and Vision
5. Product Overview
6. Core Security Capabilities
7. System Architecture and Security Intelligence Layers
8. Evidence-Based Risk Assessment
9. Base Ecosystem Integration
10. Agent security: shipped boundary and future coordination
11. MCP Integration and Agent Interoperability
12. Security, Privacy and Non-Custodial Design
13. Current Implementation and Technical Limitations
14. Development Roadmap
15. Ecosystem Impact and Potential Adoption
16. Repository, Licensing and Sustainability
17. Conclusion

---

## 1. Executive Summary

On Base, important security decisions happen before a user connects, signs, approves, transfers, or pays. A familiar ticker can identify the wrong contract. A convincing hostname can imitate a legitimate service. A payment request can specify an unexpected asset, recipient, network, or amount.

PayGuard is a Base-first inspection system that returns structured evidence for supported URLs and domains, token and contract signals, wallet and address checks, selected transaction calldata, and x402 payment-policy requirements. Its purpose is to make the checks, sources, timestamps, uncertainty, and limitations visible before a user or a separate executor acts.

PayGuard is **read-only and advisory**. It does not custody assets, request a wallet signature, approve tokens, broadcast transactions, transfer funds, trade, or settle payments. A successful check is not a guarantee that an asset or destination is safe.

The production codebase is primarily **JavaScript running on Node.js with native ES modules**. The HTTP server uses Node's built-in APIs rather than Express or Fastify. Browser experiences are built with HTML, CSS, and browser JavaScript. Technical documents, including this paper, are authored in Markdown and rendered by the application.

The remote MCP service exposes 19 core PayGuard tools. When `MCP_ENABLE_STOCKSHIELD_TOOLS=true` and StockShield backend configuration is available, an additional 20 StockShield tools plus 3 read-only Base adapters can be registered. The remote MCP endpoint uses Bearer-token authentication. The general REST API does not yet have built-in API-key or JWT authentication.

**Implementation boundary.** The StockShield Agent is a read-only policy and explanation surface. A deterministic evidence and orchestration library is present in the repository, but it is not an autonomous LLM planner. Composite MCP registration and a repeatable evaluation benchmark remain separate integration work.

**Repository and licensing note.** The GitHub repository is publicly accessible, but a root `LICENSE` file is not present in the audited `main` branch. This paper therefore does not describe the current repository snapshot as formally licensed open-source software. PayGuard has not received a grant, and no measured ecosystem adoption is claimed.

## 2. The Problem: Web3 Security and Trust Challenges

### 2.1 Finality shifts risk to the moment before signing

Onchain transfers are generally not reversible by the sender once finalized; there is no native card-style chargeback. One of the most important practical control points is therefore before a wallet signs or an agent pays. At that moment, the person or agent must decide using limited information, often under time pressure.

### 2.2 Common attack patterns

| Pattern | How it works | Typical consequence |
| :--- | :--- | :--- |
| Domain impersonation | Hostnames such as `bases.org`, or a Cyrillic letter in place of a Latin one | Wallet connected to a drainer site |
| Token impersonation | Contract reuses a well-known ticker such as `USDC` at a different address | Victim holds a worthless token |
| Honeypot contracts | Buying works, selling reverts or is taxed heavily | Capital cannot be withdrawn |
| Owner privilege abuse | Owner can change balances, pause transfers or mint | Holders diluted or frozen |
| Unlimited approvals | `approve(spender, 2^256 - 1)` | Spender can drain the token later |
| Malicious payment requests | Altered recipient, inflated amount, unexpected asset or network | Agent pays the wrong party or too much |
| Risky counterparties | Address linked to phishing, sanctions or mixers | Loss, or compliance exposure |

### 2.3 Why autonomous agents raise the stakes

AI agents that pay for APIs and services over HTTP (the x402 pattern) act without a person reading each request. An agent cannot see a browser address bar, tends to read URLs as plain text, and may select a token by symbol. A single malicious payment requirement or link can therefore turn into a transaction at machine speed.

### 2.4 Three misconceptions PayGuard is built around

1. **HTTPS does not prove legitimacy.** TLS encrypts the connection. Certificates for any domain can be issued automatically in seconds, so phishing sites routinely present a padlock.
2. **Verified contract source does not prove a token is safe or official.** A verification badge shows that source code compiles to the deployed bytecode. Deployers of malicious contracts can and do verify them.
3. **A token name or symbol does not establish identity.** `name()` and `symbol()` are free-form strings. For an EVM asset, the chain ID and contract address—not the display name or ticker—form the relevant onchain identifier.

---

## 3. Where Existing Controls Leave Gaps

The table compares broad control categories rather than individual products. Each addresses a real part of the threat surface; the gap is the hand-off between them and the lack of a shared, inspectable result before an interaction.

| Approach | What it does well | Gap PayGuard targets |
| :--- | :--- | :--- |
| Wallet and browser warnings | Warn at the moment of connecting or signing | Not available to headless agents; limited explanation of why |
| Domain blocklists | Catch known bad sites | Miss new domains; say nothing about unlisted look-alikes |
| Explorer badges | Show that source matches bytecode | Do not indicate intent or safety |
| Smart-contract audits | Deep review of one codebase | Slow, costly, and unavailable for most tokens a user meets |
| Reputation APIs | Fast flags on known-bad contracts and addresses | Return raw flags; need interpretation and fail-closed handling |
| Wallet spend limits | Cap what an agent can spend | Do not judge whether the payee or request is the intended one |

PayGuard brings local checks and attributed provider signals into one response format. The dashboard, API and MCP server call the same modules, so a developer or agent can inspect the same findings a person sees in the interface. The system does not take custody of assets or authorize transactions.

---

## 4. Purpose and Direction

**Purpose — Verify Before You Trust.** Put evidence in front of the decision to connect, approve, transfer or pay. A useful result must show what was checked, what was found and what remains unknown.

**Long-term direction.** Extend the same evidence-first workflow across links, tokens, wallet activity, transaction permissions and machine-initiated payments. The repository now contains deterministic evidence normalization, bounded explicit-plan execution, and a limited payment-to-transaction correlation library. Composite MCP registration and a published evaluation suite remain pending; a general autonomous planner is not claimed.

---

## 5. Product Overview

PayGuard is a Node.js (native ES modules) service and library with no web framework. It is delivered as:

| Surface | Description | Status |
| :--- | :--- | :--- |
| Security modules | Pure functions in `src/` for each check | Implemented |
| MCP server | Remote Streamable HTTP endpoint (`/mcp`) plus local stdio integration | Implemented |
| REST API | `POST /api/*` endpoints plus health, capabilities and metrics | Implemented |
| Dashboard and docs | Browser console, landing page, documentation viewer | Implemented |
| x402 client hook | `createPayGuardX402Hook`, `registerPayGuardX402` | Implemented |
| Paid-endpoint mode | Optional x402 payment gate on the API | Partially Supported (see 13) |

### Verdicts

Verdict vocabularies differ slightly by tool because the evidence differs. See the [API Reference](api-reference.md) for exact fields.

| Tool family | Verdict field and values |
| :--- | :--- |
| x402 payment policy | `status`: PASS, REVIEW, BLOCK |
| Calldata, token, address, wallet | `verdict`: PASS, REVIEW, BLOCK, UNVERIFIED |
| URL Sentinel | `verdict`: KNOWN_MALICIOUS, SUSPICIOUS, CAUTION, UNVERIFIED |

---

## 6. Core Security Capabilities

### 6.1 URL and domain security — Implemented

URL Sentinel parses and evaluates submitted URL text. It does not open, crawl, or download the submitted website. Local checks include URL syntax, suspicious host structure, Unicode and bidirectional-control characters, punycode, known-brand lookalikes, and comparisons with expected or trusted domains supplied independently by the caller.

External reputation checks are opt-in. When a request sets `checkReputation: true`, URL Sentinel can query PhishTank (phishing) and URLhaus (malware-distribution URLs) using their separate server-side credentials. A PhishTank listing is a confirmed match only when the record is both verified and valid. Provider results are aggregated into explicit states such as `MATCH`, `NO_MATCH`, `PARTIAL`, `UNAVAILABLE`, and `NOT_CONFIGURED`. A no-match result is not proof that a domain is legitimate. Query strings are withheld from reputation lookups, and sensitive path segments are redacted.

Passive domain intelligence is a separate optional check. When `checkDomainIntelligence: true` is supplied to the URL Analysis API, PayGuard can query IANA RDAP and Certificate Transparency data from crt.sh using the registrable domain, resolve DNS records through the server's system-configured Node.js DNS resolver, and inspect the hostname's TLS certificate. These registration, DNS, network and certificate observations are contextual evidence; they do not authenticate the site or establish that it is safe. DNSSEC validation is not available through the system resolver and remains `NOT_CHECKED`.

Provider availability, API keys, coverage and freshness affect the returned status. An unavailable or unconfigured provider remains unknown rather than being treated as a clean result.

### 6.1.1 Caller-supplied passive website snapshot — Implemented

`POST /api/scan-website-snapshot` accepts bounded caller-supplied HTML, response headers, and redirect metadata. It makes no network requests, does not retrieve the submitted website, and does not execute JavaScript. Checks cover selected security headers, password inputs on HTTP pages, forms posting to HTTP or another origin, mixed-content references, and inline-script inventory. The response identifies the snapshot as caller-supplied, redacts query values and sensitive path segments, and reports `NO_OBVIOUS_ISSUES_IN_SUPPLIED_SNAPSHOT` rather than `SAFE` when no checks fire. Snapshot origin and freshness are not independently verified.
### 6.2 Token and smart-contract security — Partially Supported

Token checks query multi-signal threat intelligence for Base Mainnet and map flags to findings:

| Flag | Condition | Effect |
| :--- | :--- | :--- |
| `is_honeypot` | true | BLOCK, critical |
| `owner_change_balance` | true | BLOCK, critical |
| `cannot_sell_all` | true | BLOCK, critical |
| Buy or sell tax | above threshold | BLOCK or REVIEW |
| `transfer_pausable` | true | REVIEW |
| `is_airdrop_scam` | true | BLOCK |
| `is_open_source` | false | REVIEW |
| Canonical symbol at a non-canonical address | mismatch | BLOCK (impersonation) |

This is provider reputation data. It is not an independent smart-contract audit, and PayGuard does not analyze bytecode itself. That limit is why this area is marked Partially Supported. Requests time out after 3 seconds, responses are capped at 64 KB and successful results are cached in memory for 10 minutes.

### 6.3 Wallet and address security — Partially Supported

- **Address screening** uses external address threat intelligence for phishing, sanctions, cybercrime and similar records.
- **Wallet token scanner** discovers ERC-20 holdings in two tiers. Tier 1 uses an on-chain asset indexer. If the indexer is unavailable (for example, bot protection), Tier 2 calls `eth_call` on Base RPC for seven canonical tokens plus any `customTokenAddresses` and reports `discoveryMode: REGISTRY_AND_CUSTOM_PARTIAL`.

Wallet discovery can be incomplete. A partial scan cannot see unsolicited tokens, and the response says so.

### 6.4 Transaction calldata inspection — Partially Supported

The inspector decodes three selectors: `approve` (`0x095ea7b3`), `transfer` (`0xa9059cbb`) and `transferFrom` (`0x23b872dd`). It flags unlimited allowances, malformed data and violations of caller-supplied policy (`allowedTargets`, `allowedSpenders`, `allowedRecipients`, `maxAllowance`, `maxNativeValue`). It makes no network calls.

Any other method returns an advisory `REVIEW`. Permit and Permit2 signatures, EIP-712 typed data, `setApprovalForAll`, EIP-7702 authorizations, multicalls and transaction simulation are **not supported**.

### 6.5 x402 payment-policy verification — Implemented

The guard compares a payment requirement with an explicit policy: `expectedResourceUrl`, `maxAmountAtomic`, `allowedNetworks`, `allowedAssets`, `allowedPayTo`, `allowedSchemes`, `maxTimeoutSeconds`. An incomplete policy returns `REVIEW`. A recipient, amount, asset or network outside the policy returns `BLOCK`. When a request offers several payment options, each is evaluated.

The guard checks the supplied data against the supplied policy. It does not authenticate the merchant or judge whether a price is fair. For x402 SDK clients, `registerPayGuardX402(client, options)` attaches the guard to the client's `onBeforePaymentCreation` hook so a rejected payment is aborted before a payload is created.

---

## 7. System Architecture and Security Intelligence Layers

```mermaid
flowchart TD
    C["Users, applications and AI clients"] --> I["Dashboard, REST API and MCP"]
    I --> V["Input validation and size limits"]
    V --> L["Local deterministic analysis"]
    V --> P["Fixed provider and Base RPC evidence"]
    L --> R["Evidence mapping and report"]
    P --> R
    R --> O["Structured result, source, status and limitations"]
```

**Local deterministic layer.** URL parsing and lookalike checks, calldata decoding for supported selectors, payment-policy comparison, input validation, and evidence normalization run in the application code.

**Provider and chain layer.** Depending on the requested tool, PayGuard can call GoPlus, Blockscout, Base RPC, optional PhishTank and URLhaus reputation checks, and optional RDAP, DNS, and Certificate Transparency sources. Provider endpoints are fixed by the implementation; the URL Analysis tools do not fetch the submitted target website.

**Evidence and report layer.** Tool outcomes are normalized into explicit states and returned with source attribution and limitations. A missing, stale, partial, or unavailable result is not promoted to verified status.

**Agent library.** The deterministic agent modules can normalize tool results, assemble a bounded investigation from an explicit caller-supplied plan, and correlate a supplied payment option with supported decoded transfer calldata. This library does not autonomously decide what to inspect and does not execute transactions.

## 8. Evidence-Based Risk Assessment

PayGuard treats a verdict as a summary of evidence, not as a prediction.

- **Every check is listed.** Results carry an array of checks with an id, a status and a detail sentence.
- **Absence of evidence is not safety.** If a provider cannot answer, the result is `UNVERIFIED`.
- **Limitations travel with the result.** Responses include a `limitations` field stating what was not checked.
- **Provider claims are attributed.** Token and address findings state that they come from the provider.
- **No unsupported claims.** Statements about detection, protection or coverage are made only where code and tests support them. Where a feature has not been exercised against live services, this paper says so.

---

## 9. Base Ecosystem Integration

PayGuard is Base-first because the risks above are concentrated where value and new users are arriving: consumer apps, tokens launched by anyone, and agents that pay in stablecoins.

| Integration | Detail | Status |
| :--- | :--- | :--- |
| Chain scope | Base Mainnet, chain ID 8453, for provider-backed checks | Implemented |
| Canonical registry | WETH, native USDC, cbETH, VIRTUAL, DAI, USDbC, AERO addresses for impersonation checks | Implemented |
| Official domain registry | Base and Coinbase domains for impersonation checks | Implemented |
| Base RPC | `https://mainnet.base.org` for balance reads | Implemented |
| x402 | Policy guard, client hook, discovery metadata at `/.well-known/x402-bazaar.json` | Implemented |
| Base Sepolia (84532) | Provider checks return `UNVERIFIED / UNSUPPORTED_CHAIN` | Not supported for provider data |
| Other chains | Not supported | Planned (Section 14) |

Registry addresses should be re-verified against official sources before each release.

---

## 10. Agent security: shipped boundary and future coordination

### 10.1 StockShield Agent shipped in the dashboard

The dashboard includes a dedicated **StockShield Agent** section for tokenized-stock policy review on Base. It displays the agent identity and version, allowed capabilities, the latest blocked policy event, machine-readable error codes, x402 preflight availability, and the advisory-only boundary.

The public PayGuard landing page presents the same boundary through an Agent showcase. Its 3D orbit is a presentation-only visualization of evidence, policy, and advisory output. It does not represent a live execution path or an on-chain control loop.

The agent can:

- evaluate a deterministic guarded paper portfolio against a mandate;
- verify issuer references and exact contract addresses on Base Mainnet, chain ID 8453;
- check price or NAV freshness, reported liquidity, and oracle status;
- show blocked assets and the reason code that caused the decision;
- compare x402 payment requirements with network, asset, payee, amount, cumulative-spend, and approval-threshold rules.

The agent cannot sign, approve, settle, transfer, trade, or execute a payment. An allowed preflight result is a structured recommendation for a separate, independently controlled executor.

### 10.2 Evidence and uncertainty

The policy engine is deterministic. The explanation layer may describe the decision but may not change it. Missing issuer, contract, market, liquidity, or oracle evidence keeps the asset blocked or unverified according to the mandate. The dashboard preserves the evidence trail and the machine-readable error code.

### 10.3 Deterministic agent library and next integration step

The repository now includes a deterministic evidence and orchestration library. It can normalize results from the existing seven core tool families, execute a caller-supplied bounded plan, produce an evidence report, and correlate supplied x402 payment requirements with decoded ERC-20 transfer calldata. This is a deterministic library—not an autonomous language-model planner—and it does not independently discover user intent or authorize transactions.

The next integration step is the composite MCP tool proposed in [PR #15](https://github.com/technea/PayGuard/pull/15), followed by the synthetic offline evaluation suite in [PR #16](https://github.com/technea/PayGuard/pull/16). Those changes remain unmerged. Any later model-based explanation must not change deterministic findings, must keep missing evidence explicit, and must map every factual statement to a source record.

```mermaid
flowchart LR
    Q["Agent request"] --> P["Deterministic policy preflight"]
    P --> E["Evidence and error code"]
    E --> G{"Allowed by mandate?"}
    G -- "no" --> B["Blocked; execution disabled"]
    G -- "yes" --> A["Advisory result; separate executor required"]
```

---

## 11. MCP Integration and Agent Interoperability

PayGuard exposes its existing security capabilities to MCP-compatible clients. The configured remote endpoint is:

```text
https://pay-guard-orcin.vercel.app/mcp
```

It uses the MCP **Streamable HTTP** transport (JSON-RPC 2.0), with session handling and protocol-version negotiation. Local stdio integration remains available for developers running the repository themselves. When `MCP_ENABLE_STOCKSHIELD_TOOLS=true` and StockShield backend configuration is available, the server can register **19 core PayGuard tools plus 18 StockShield tools (37 total)**. This is a configuration-dependent tool inventory, not a guarantee that every upstream data provider is available. Tool discovery, authentication, and live data availability must be verified in the target client and deployment.

### 11.1 Tool groups

| Group | Coverage |
| :--- | :--- |
| Core PayGuard tools (15) | URL/domain analysis, threat-report drafting, token/address and wallet screening, calldata inspection, payment-policy checks, and read-only exchange inspection/decoding |
| StockShield tools (20) | Stock directory search/details, price and liquidity observations, market overview and comparison, contract verification, issuer NAV, consolidated risk report, historical quantitative risk statistics, constrained position sizing, portfolio covariance/correlation and risk contribution, ATR-based and historical VaR/CVaR-based position sizing, and transaction preparation |

The StockShield tool names are `search_stocks`, `get_stock_details`, `get_stock_price`, `get_stock_liquidity`, `get_stock_market_overview`, `compare_stock_markets`, `verify_stock_contract`, `get_stock_nav`, `get_stock_risk_report`, `analyze_stock_quantitative_risk`, `analyze_stock_portfolio_risk`, `calculate_stock_position_with_atr`, `calculate_stock_position_with_historical_risk`, `get_usdc_funding_options`, `prepare_usdc_funding_quote`, `calculate_position`, `calculate_risk`, `prepare_stock_buy_intent`, `prepare_stock_sell_quote`, and `calculate_pre_transaction_safety`.

### 11.2 Connect a remote MCP client

1. Open the MCP or custom-connector settings in your AI client.
2. Add a remote MCP server using the endpoint above and select Streamable HTTP (or the client's supported remote HTTP MCP option).
3. Configure authentication as **Bearer token**. The request header must be `Authorization: Bearer <your-access-token>`.
4. Save the connection and refresh the available tools. The client should discover the tools through MCP `tools/list`.
5. Ask the agent to search for a Base tokenized stock, inspect a contract, compare market observations, or analyze a URL. Review the returned evidence, statuses and limitations.

**Access and credentials.** The endpoint is protected. Each user must obtain an access token from the PayGuard operator through the published access channel before connecting. The server-side `MCP_AUTH_TOKEN` is a secret and must never be placed in the public website, whitepaper, source repository, screenshots, or client-side JavaScript. Do not reuse a shared token in public examples. If the operator has not issued a token, the endpoint correctly returns HTTP 401.

### 11.3 Claude client setup

For Claude Desktop or another Claude client that supports remote custom connectors, open **Settings → Connectors** (the exact labels may vary by client version), add a custom remote connector, paste the endpoint, and configure the issued token as Bearer authentication. Save, then verify that PayGuard tools appear in the connector's available-tool list.

For Claude Code, add the same remote endpoint using the client's HTTP MCP server configuration and supply the token through a protected environment variable or secret manager. Avoid putting a literal token in a shared project config or shell command history.

### 11.4 What to ask your AI agent

Once the connector is added and its tools are visible, users can ask questions in ordinary language. A useful request names the asset or URL, specifies Base Mainnet where relevant, and asks the agent to show evidence and uncertainty rather than guessing.

**Examples users can copy:**

```text
Search the Base stock directory for AAPLc. Show its exact contract address and issuer identity.
```

```text
Check this Base contract. Report token identity, contract-security findings, source evidence and any UNVERIFIED or NOT_CHECKED fields separately.
```

```text
Compare AAPLc and NVDAc using the available price, 24-hour change, volume, liquidity and NAV observations. Clearly label missing or stale values.
```

```text
Analyze this URL for phishing or Base/Coinbase impersonation signals. Do not open or fetch the submitted URL.
```

**Guidelines for reliable answers:**

- Ask for the exact contract address, chain and issuer reference; do not identify an asset by ticker alone.
- Request the source, timestamp, status and limitations for each important finding.
- Keep UNVERIFIED, NOT_CHECKED, unavailable and stale evidence explicit. Unknown does not mean safe.
- Distinguish provider-reported liquidity from executable exit depth, and observed price from a guaranteed quote.
- For position or risk calculations, provide the assumptions (equity, risk percentage, entry, stop and target) and treat the result as arithmetic scenario analysis—not a trade instruction.
- Never provide seed phrases, private keys, passwords or server secrets to an AI client. Use the client's secure credential settings for the issued MCP access token.
- Review the result yourself. MCP tools are read-only and advisory; a tool response is not permission to sign, approve, transfer, trade or pay.

The [Agentic setup guide](/agentic) provides the visual connection walkthrough. This whitepaper section is the reference for asking clear questions and interpreting tool output safely.

### 11.5 Using the tools safely

MCP tools return structured evidence; they do not create an independent guarantee of safety. Missing or stale data must remain `UNVERIFIED`, `NOT_CHECKED`, or unavailable as returned by the underlying service. Market prices and pool liquidity are provider observations, not guaranteed executable depth. Position and risk calculators are arithmetic utilities using caller-supplied assumptions, not investment recommendations.

All tools are advisory and read-only. They do not connect a wallet, sign or broadcast transactions, approve tokens, transfer assets, trade, or settle payments. An agent must not treat a successful tool call as authorization to execute an external action.

Schemas and detailed input/output examples are maintained in [MCP Tools](mcp-tools.md). The website's [Agentic setup guide](/agentic) provides the user-facing connection walkthrough.

---

## 12. Security, Privacy and Non-Custodial Design

| Principle | What it means in practice |
| :--- | :--- |
| Non-custodial | No private keys, seed phrases or user funds. PayGuard does not sign for users. |
| Read-only | Security checks and MCP tools do not submit transactions, trade, settle payments or change onchain state. |
| Advisory | A result is evidence for review, not permission to take an external action or a guarantee of safety. |
| Minimal outbound surface | Fixed provider endpoints only. User-supplied URLs are never fetched by URL Analysis. |
| Fail closed | Missing, stale, partial, timed-out or unavailable evidence remains explicit and is not treated as safe. |
| Credential isolation | Provider credentials and the MCP server token remain server-side and are not returned in tool results. |

**Data handling.** The submitted URL is parsed locally. When optional reputation checks are requested, a redacted URL scope is sent to configured reputation providers; query parameters are withheld. When passive domain intelligence is requested, the registrable domain—not the page content or full URL—is sent to RDAP, DNS and certificate-data providers. Contract and address checks send the queried identifiers to their respective providers or Base RPC. These external services can observe the requests they receive.

PayGuard does not intentionally persist submitted inputs in a durable application database. Some provider outputs are cached in process memory using module-specific lifetimes; that cache is not a durable audit log. Provider keys remain in server environment variables. Remote MCP requests require Bearer-token authentication; this is separate from authentication for the general REST API. See [Security Model](security-model.md) for the detailed trust boundaries.

## 13. Current Implementation and Technical Limitations

### 13.1 Status table

| Capability | Status | Verified scope and limitation |
| :--- | :--- | :--- |
| URL structure and lookalike analysis | Implemented | Local URL parsing and deterministic structural checks; the submitted site is not fetched. |
| External URL reputation | Partially supported | Opt-in PhishTank phishing and URLhaus malware-URL checks; each provider key and upstream availability are required. No continuous feed refresh is implemented on `main`. |
| Passive domain intelligence | Implemented, supplemental | Optional RDAP, DNS and Certificate Transparency evidence; not a domain-safety certification. |
| Token and address security | Partially supported | Provider-backed signals for supported Base Mainnet checks; not an independent smart-contract audit. |
| Wallet token discovery | Partially supported | Coverage depends on the configured indexer; the RPC fallback is explicitly partial. |
| Calldata inspection | Partially supported | The library and MCP tool cover selected ERC-20 selectors; unsupported methods remain review/unknown. |
| x402 payment-policy guard | Implemented in library/tool layer | Compares caller-supplied requirements with explicit policy; does not authorize or execute payment. |
| StockShield Agent | Implemented, read-only | Dashboard policy/explanation surface; no wallet signing, trading or transaction execution. |
| Remote MCP | Implemented | Streamable HTTP endpoint with Bearer-token authentication. The optional 11-tool StockShield extension depends on configuration. |
| General REST API | Partially secured | Rate and concurrency limits exist, but there is no general API-key/JWT authentication layer on the main REST routes. |
| Continuous threat-feed ingestion | Not implemented | Periodic feed ingestion, durable storage and freshness monitoring are not part of this release. Provider lookups are per request. |
| Deterministic agent evidence and orchestration library | Partially implemented | Evidence normalization, bounded explicit-plan execution, reports and payment/transfer correlation are in `main`; this is not an autonomous LLM planner. |
| Composite agent MCP tool | Not merged | [PR #15](https://github.com/technea/PayGuard/pull/15) remains open; the composite tool is not registered in the main MCP plugin. |
| Agent evaluation benchmark | Not merged | [PR #16](https://github.com/technea/PayGuard/pull/16) remains open; its proposed fixtures are synthetic, not real-world accuracy evidence. |

### 13.2 Known limitations

- **REST authentication:** the general REST API has no built-in API-key or JWT identity layer. Remote MCP Bearer authentication does not protect unrelated REST routes.
- **Rate limiting:** the Node server applies an in-memory per-IP limit (default 120 requests per 60 seconds), a concurrency cap (default 100) and a 64 KB request-body limit. These are not durable per-user quotas and are not shared across serverless instances.
- **Trusted proxies:** the limiter uses the socket peer unless it is listed in `TRUSTED_PROXY_IPS`; only a single `X-Real-IP` value from a trusted peer is accepted. `X-Forwarded-For` is intentionally ignored.
- **Outbound egress controls:** fixed provider destinations are used by current checks, but a complete deployment-level egress policy and the passive-collection protections proposed in PR #5 are not established by the application code alone.
- **Provider quality and freshness:** PayGuard does not independently audit external threat-intelligence source data or scoring. New or unindexed threats can be missed.
- **Base scope:** provider-backed token/address checks are focused on Base Mainnet (chain ID 8453).
- **Discovery completeness:** public indexer limitations can force a curated-token RPC fallback. Such results are explicitly partial.
- **Build and test evidence:** a fixed test count is intentionally not quoted because it changes with each commit. The generated CommonJS bundle and its CI export/syntax checks must pass in the current build before a release is called complete.
- **Repository trust:** `.env.example` is present, but `LICENSE` and `SECURITY.md` are absent from the audited root of `main`. Public repository visibility alone does not establish an open-source license.
- **Independent assurance:** no independent security audit or external review report is published.

See [Limitations and Roadmap](limitations-roadmap.md) for further technical detail.

## 14. Development Roadmap

This roadmap is a status-based engineering plan, not a release commitment. The checkpoint below reflects a repository inspection of `main` on 18 December 2026. These numbered roadmap phases are separate from the agent-module labels Phase B, C, D, E and F used in implementation documents and feature branches.

| Phase | Focus | Deliverables | Evidence that it is done |
| :--- | :--- | :--- | :--- |
| 1. Foundation | Repository trust | Fix the CommonJS build, add LICENSE, SECURITY.md and `.env.example`, align public claims | Green CI, files present |
| 2. Production safety | Operating the API safely | API-key or JWT authentication, quotas, trusted-proxy handling, egress controls | Tests for auth and quota paths, documented deployment |
| 3. Threat intelligence | Evidence beyond one provider | Live feed refresh with secure storage, URL Sentinel integration, passive scanner review | Live-feed run recorded; tests |
| 4. Coverage | Close known gaps | Permit and Permit2, EIP-712, EIP-7702, multicall decoding, simulation, NEAR adapter | Per-feature tests and documented limits |
| 5. Coordinating AI Agent | Investigation and correlation | Cross-tool agent, evidence correlation, reporting, evaluation suite | Evaluation results published with method |
| 6. Assurance | Independent validation | External security review, testnet demonstration | Review report and findings addressed |

---

### 14.1 Verified implementation checkpoint — 18 December 2026

| Roadmap phase | Current status | What is already present | What is still outstanding |
| :--- | :--- | :--- | :--- |
| **1. Foundation** | **Incomplete** | `.env.example`, build scripts, source and test structure are present. | Root `LICENSE` and `SECURITY.md` are missing. A green current CI result for the CommonJS build/export gate still needs to be recorded. |
| **2. Production safety** | **Partial** | Per-IP rate limiting, concurrency/body limits, and explicit trusted-proxy handling exist. Remote MCP uses Bearer authentication. | General REST API-key/JWT authentication, durable per-identity quotas, and deployment-level egress controls are not complete. |
| **3. Threat intelligence** | **Partial** | Opt-in PhishTank/URLhaus reputation checks, provider-state aggregation, and optional RDAP/DNS/CT integration are present. | Continuous feed ingestion/refresh, secure persistent feed storage and freshness monitoring are not present. The new caller-supplied passive snapshot endpoint makes no network requests and does not fetch sites. |
| **5. Coordinating AI Agent** | **Partial** | Evidence normalization, bounded explicit-plan orchestration, deterministic reports, and payment-to-transfer correlation exist in `src/agent/`. | Composite MCP tool [PR #15](https://github.com/technea/PayGuard/pull/15) and benchmark [PR #16](https://github.com/technea/PayGuard/pull/16) remain open. The library is not an autonomous planner, and no published real-world evaluation exists. |

**Interpretation.** The claim that Phases 1, 2, 3 and 5 are all complete is not supported by the current `main` tree. Phase 3's opt-in provider lookups and caller-supplied snapshot analyzer are implemented in this branch, but its continuous feed-refresh/storage exit criteria are not met. Phase 5 has meaningful deterministic foundations, but its composite MCP registration and evaluation deliverables are not merged. A single total test count is not quoted here because a commit-specific CI run and its full job logs were not available for independent confirmation.

## 15. Ecosystem Impact and Potential Adoption

PayGuard has no measured adoption today. The sections below describe where it could be useful, not where it is used.

- **Base users** could check a link, token or approval before connecting or signing.
- **Application developers** could call the API or library to screen links and tokens inside their own product.
- **Agent builders** could place the x402 hook or MCP tools in front of an agent's payments as a policy gate.
- **Researchers** could use the evidence-and-limitations output format as a basis for comparison and for reporting new attack patterns.

Credible adoption signals to track in future are installs, API integrations, agent frameworks that adopt the hook, and independent reviews. None are claimed here.

---

## 16. Repository, Licensing and Sustainability

PayGuard is maintained in a publicly accessible GitHub repository. The audited `main` branch does not yet contain a root `LICENSE` file, although some project documentation refers to MIT. Until the license file is added, the repository should not be described as formally licensed open-source software; public visibility alone does not establish reuse permissions.

The intended product model is free access to read-only security intelligence, with sustainability considered separately from custody or transaction execution. A `SECURITY.md` disclosure policy, clear contribution guidance, reproducible CI, and independent review remain repository-trust priorities.

### Grant proposal outline

PayGuard has not received a grant. Any future proposal should distinguish shipped code from work still requiring integration and validation. The priority evidence is the Phase 1–5 checkpoint in Section 14: repository trust, API security, durable threat intelligence, merged agent integration, and independent evaluation.

## 17. Conclusion

PayGuard currently combines local URL analysis, provider-backed token and address signals, wallet discovery, selected calldata checks, x402 policy comparison, StockShield evidence, and remote MCP access. Each result is only as complete as the evidence available to that specific check. Provider outages, partial discovery, stale data, unsupported operations and missing credentials must remain visible.

The implementation is primarily Node.js JavaScript using native ES modules, with HTML/CSS/browser JavaScript for the interface and Markdown for technical documentation. The product remains read-only and advisory; it does not sign, trade, transfer, or settle.

The next priorities are concrete: complete repository licensing and security disclosure, add authentication and durable quotas to REST endpoints, establish deployment egress controls, finish threat-feed refresh/storage, merge the composite agent integration and evaluation work, and obtain independent assurance. Until those items have their own tests and deployment evidence, the corresponding roadmap phases should remain partial or incomplete.
