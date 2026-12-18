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

The remote MCP service exposes 15 core PayGuard tools. When `MCP_ENABLE_STOCKSHIELD_TOOLS=true` and StockShield backend configuration is available, an additional 11 StockShield tools can be registered. The remote MCP endpoint uses Bearer-token authentication. The general REST API does not yet have built-in API-key or JWT authentication.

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
| URL Sentinel | `verdict`: KNOWN_MALICIOUS, SUSPICIOUS, CAUTION, NO_KNOWN_THREAT, EXPECTED_DOMAIN_MATCH, UNVERIFIED |

---

## 6. Core Security Capabilities

### 6.1 URL and domain security — Implemented

URL Sentinel parses and evaluates submitted URL text. It does not open, crawl, or download the submitted website. Local checks include URL syntax, suspicious host structure, Unicode and bidirectional-control characters, punycode, known-brand lookalikes, and comparisons with expected or trusted domains supplied independently by the caller.

External reputation checks are opt-in. When a request sets `checkReputation: true`, the main-branch implementation can query Google Web Risk and PhishTank using server-side credentials. Provider results are retained separately and aggregated into explicit states such as `MATCH`, `NO_MATCH`, `PARTIAL`, `UNAVAILABLE`, and `NOT_CONFIGURED`. A no-match result is not proof that a domain is legitimate. Query strings are withheld from reputation lookups, and sensitive path segments are redacted.

Passive domain intelligence is a separate optional check. When `checkDomainIntelligence: true` is supplied to the URL Analysis API, PayGuard can query IANA RDAP, Cloudflare DNS over HTTPS, and Certificate Transparency data from crt.sh using the registrable domain. These registration, DNS, and certificate observations are contextual evidence; they do not authenticate the site or establish that it is safe.

Provider availability, API keys, coverage and freshness affect the returned status. An unavailable or unconfigured provider remains unknown rather than being treated as a clean result.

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

**Provider and chain layer.** Depending on the requested tool, PayGuard can call GoPlus, Blockscout, Base RPC, optional Google Web Risk and PhishTank reputation checks, and optional RDAP, DNS, and Certificate Transparency sources. Provider endpoints are fixed by the implementation; the URL Analysis tools do not fetch the submitted target website.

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

### 10.3 Future coordinating agent

A later coordinating agent may call the existing PayGuard tools and assemble a report across URLs, token contracts, addresses, calldata, and payments. That work remains planned. It must preserve the same rules: tools produce evidence, the model explains it, uncertainty is explicit, untrusted input remains data, and every recommendation links to its source evidence.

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

PayGuard exposes its existing security capabilities to MCP-compatible clients. The production remote endpoint is:

```text
https://pay-guard-orcin.vercel.app/mcp
```

It uses the MCP **Streamable HTTP** transport (JSON-RPC 2.0), with session handling and protocol-version negotiation. Local stdio integration remains available for developers running the repository themselves. When `MCP_ENABLE_STOCKSHIELD_TOOLS=true`, the production registry combines **15 core PayGuard tools + 11 StockShield tools = 26 tools**. The 11 StockShield tools have been exercised in a live Claude client session; availability of provider-backed data still depends on the relevant upstream service and configured credentials.

### 11.1 Tool groups

| Group | Coverage |
| :--- | :--- |
| Core PayGuard tools (15) | URL/domain analysis, threat-report drafting, token/address and wallet screening, calldata inspection, payment-policy checks, and read-only exchange inspection/decoding |
| StockShield tools (11) | Stock directory search/details, price and liquidity observations, market overview and comparison, contract verification, issuer NAV, risk report, and position/risk calculations |

The StockShield tool names are `search_stocks`, `get_stock_details`, `get_stock_price`, `get_stock_liquidity`, `get_stock_market_overview`, `compare_stock_markets`, `verify_stock_contract`, `get_stock_nav`, `get_stock_risk_report`, `calculate_position`, and `calculate_risk`.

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

### 11.5 What to ask your AI agent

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

### 11.4 Using the tools safely

MCP tools return structured evidence; they do not create an independent guarantee of safety. Missing or stale data must remain `UNVERIFIED`, `NOT_CHECKED`, or unavailable as returned by the underlying service. Market prices and pool liquidity are provider observations, not guaranteed executable depth. Position and risk calculators are arithmetic utilities using caller-supplied assumptions, not investment recommendations.

All tools are advisory and read-only. They do not connect a wallet, sign or broadcast transactions, approve tokens, transfer assets, trade, or settle payments. An agent must not treat a successful tool call as authorization to execute an external action.

Schemas and detailed input/output examples are maintained in [MCP Tools](mcp-tools.md). The website's [Agentic setup guide](/agentic) provides the user-facing connection walkthrough.

---

## 12. Security, Privacy and Non-Custodial Design

| Principle | What it means in practice |
| :--- | :--- |
| Non-custodial | No private keys, seed phrases or user funds. PayGuard never signs for users. |
| Advisory | Verdicts are advisory and require user or agent review before external action. |
| Minimal outbound surface | Fixed provider endpoints only. User-supplied URLs are never fetched by the current tools. |
| Fail closed | Timeouts, rate limits and missing data return `UNVERIFIED`. |
| Redaction | Credentials and sensitive query values are removed before any external lookup or report. |
| Credential isolation | Provider API keys live server-side and are not returned in responses. |

**Data handling.** The analyzed URL, address or calldata is processed in memory. Addresses sent to GoPlus, Blockscout and Base RPC leave the server and are visible to those providers. A URL path is sent to Google Web Risk only when reputation lookup is requested, with path segments redacted and query parameters withheld. PayGuard does not persist submitted inputs on its own; cached provider results live in process memory for 10 minutes. See [Security Model](security-model.md) for the full trust-boundary list.

---

## 13. Current Implementation and Technical Limitations

### 13.1 Status table

| Capability | Status | Notes |
| :--- | :--- | :--- |
| URL Sentinel (local analysis) | Implemented | Heuristic; false positives and negatives are possible |
| URL reputation (external threat intelligence) | Partially Supported | Opt-in; needs server key |
| x402 payment-policy guard | Implemented | Checks supplied data against supplied policy |
| x402 client hook | Implemented | Attaches to `onBeforePaymentCreation` |
| Calldata inspector | Partially Supported | Three ERC-20 selectors only |
| Token security | Partially Supported | Provider data, Base 8453 only |
| Address security | Partially Supported | Provider data, Base 8453 only |
| Wallet token scanner | Partially Supported | Full discovery depends on public indexer; fallback is partial |
| MCP server (26 tools when StockShield tools are enabled) | Implemented | Remote Streamable HTTP at `/mcp`; local stdio also available |
| REST API and dashboard | Implemented | No authentication |
| Paid-endpoint x402 mode | Partially Supported | Not verified against live settlement in this review |
| Threat-intelligence feeds (OpenPhish, URLhaus) and passive scanner | Planned for main | Exists on an unmerged branch (PR 5); not part of main |
| Permit, Permit2, EIP-712 inspection | Planned | |
| EIP-7702 delegation inspection | Planned | |
| Transaction simulation | Planned | |
| Authentication, quotas | Planned | |
| StockShield Agent dashboard section | Implemented | Deterministic policy checks, blocked events, evidence trail, theme control, and advisory-only boundary |
| Cross-tool AI orchestration | Partially Supported | MCP exposes existing tools; autonomous multi-step orchestration and evidence correlation remain separate work |

### 13.2 Known limitations

- Base Mainnet only for provider-backed checks.
- No authentication or per-user quota. The API applies a per-IP rate limit (default 120 requests per 60 seconds), a concurrency cap (default 100) and a 64 KB body limit. The limiter reads the client address from forwarded headers, so it is reliable only behind a trusted proxy.
- Provider verdicts depend on upstream threat intelligence and on public RPC and indexer availability, and PayGuard does not audit that data.
- Brand-new contracts may be unindexed and return `UNVERIFIED`.
- The test suite is run with `npm test` and in CI. This paper does not quote a test count because it changes with each commit.
- Public pages load fonts and icons from third-party CDNs.
- A LICENSE file is not yet present in the repository root, although the README states MIT.
- No independent security review has been performed.

Detail is in [Limitations and Roadmap](limitations-roadmap.md).

---

## 14. Development Roadmap

This is a development proposal, ordered by dependency. It is not a commitment, and dates are deliberately omitted.

| Phase | Focus | Deliverables | Evidence that it is done |
| :--- | :--- | :--- | :--- |
| 1. Foundation | Repository trust | Fix the CommonJS build, add LICENSE, SECURITY.md and `.env.example`, align public claims | Green CI, files present |
| 2. Production safety | Operating the API safely | API-key or JWT authentication, quotas, trusted-proxy handling, egress controls | Tests for auth and quota paths, documented deployment |
| 3. Threat intelligence | Evidence beyond one provider | Live feed refresh with secure storage, URL Sentinel integration, passive scanner review | Live-feed run recorded; tests |
| 4. Coverage | Close known gaps | Permit and Permit2, EIP-712, EIP-7702, multicall decoding, simulation, NEAR adapter | Per-feature tests and documented limits |
| 5. Coordinating AI Agent | Investigation and correlation | Cross-tool agent, evidence correlation, reporting, evaluation suite | Evaluation results published with method |
| 6. Assurance | Independent validation | External security review, testnet demonstration | Review report and findings addressed |

---

## 15. Ecosystem Impact and Potential Adoption

PayGuard has no measured adoption today. The sections below describe where it could be useful, not where it is used.

- **Base users** could check a link, token or approval before connecting or signing.
- **Application developers** could call the API or library to screen links and tokens inside their own product.
- **Agent builders** could place the x402 hook or MCP tools in front of an agent's payments as a policy gate.
- **Researchers** could use the evidence-and-limitations output format as a basis for comparison and for reporting new attack patterns.

Credible adoption signals to track in future are installs, API integrations, agent frameworks that adopt the hook, and independent reviews. None are claimed here.

---

## 16. Open-Source Approach and Sustainability

PayGuard is developed in the open on GitHub. The README states an MIT license; a LICENSE file will be added so reuse terms are unambiguous. The core checks are intended to remain free for users. Planned sustainability steps are a documented contribution process, a security-disclosure policy (SECURITY.md), reproducible CI, and optional operator-run hosting. Mandatory paywalls, custody and on-chain control over assets are explicit non-goals.

### Grant proposal outline

PayGuard has not received a grant. If a grant is sought, the work above can be offered as milestones with the evidence listed in Section 14: repository trust and authentication first, then threat-intelligence verification and coverage gaps, then the AI Security Agent, then independent review. What has been built already is the Implemented set in Section 13. What funding would enable is the Planned set, in particular the review and live verification work that a single maintainer cannot credibly self-certify.

---

## 17. Conclusion

PayGuard currently provides read-only checks for supported URLs, token and address signals, wallet holdings, selected ERC-20 calldata and x402 payment requirements. Results include the evidence available to the relevant module and disclose where coverage ends. The present boundaries matter: calldata support is limited to three selectors; token and address findings depend on external providers; provider-backed checks target Base Mainnet; and the public API has no authentication.

The next engineering priorities are to close documented coverage and deployment gaps, validate provider integrations under live conditions, and publish independent assurance evidence. The StockShield Agent now organizes deterministic portfolio and payment-policy evidence in the dashboard, while the landing page explains the same boundary without implying execution. The next agent milestone is cross-tool coordination, with the same read-only and fail-closed boundaries.
