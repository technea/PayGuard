# Base Ecosystem Domain Intelligence

This feature extends the existing PayGuard URL analysis flow. It is deliberately implemented in the existing Node API and domain-intelligence module before any MCP/Claude tool wrappers are added.

## Scope

The current directory snapshot is the 596 importable project records from the Base first-party ecosystem directory. It is a directory snapshot, not a security allowlist and not ML training data.

## Separate evidence layers

- `baseEcosystem`: Base ecosystem directory membership only. `BASE_ECOSYSTEM_VERIFIED` means the submitted hostname's registrable domain appears in the ecosystem directory snapshot; the root domain and its subdomains inherit membership for this display only. `exact_hostname_match` separately indicates whether the exact hostname itself is listed. This does not verify domain ownership, endorsement or website safety. `NOT_LISTED_IN_BASE_ECOSYSTEM_DIRECTORY` means the registrable domain is absent from the current snapshot. Directory absence does not establish that a domain is outside Base's first-party infrastructure or that it is malicious. The bundled snapshot supplies this deterministic lookup without a runtime backend/API call.
- `baseEcosystemSource`: identifies the bundled `BUNDLED_LOCAL_SNAPSHOT` used for deterministic, offline directory membership checks. The snapshot is synchronized daily through a reviewed PR.
- `verdict`: Existing URL phishing/threat assessment. Base directory membership never changes this verdict.
- `registrable_domain_source`: the bundled Mozilla-licensed Public Suffix List (ICANN and PRIVATE sections), used locally to derive the registrable domain. Its scan-time parser performs no network request.
- `domainIntelligence.rdap`: IANA RDAP registration date, domain age, age classification, registrar and expiry where returned.
- `domainIntelligence.dns`: DNS A/AAAA/MX/NS/CAA/TXT, DMARC, MTA-STS and SMTP TLS-reporting records queried through Node's standard DNS resolver and the host's configured recursive DNS servers. SPF, DMARC, MTA-STS and TLS-reporting are informational email-domain posture signals only. The native resolver does not expose the DNSSEC AD validation bit, so DNSSEC is explicitly `NOT_CHECKED`; successful DNS resolution is not presented as DNSSEC validation.
- `domainIntelligence.hosting`: Public A/AAAA address and NS samples, plus optional IP-to-BGP-origin enrichment through Team Cymru's DNS TXT zones. This requires no HTTP API or API key, but it does query a third-party DNS data service. Results identify the network announcing an IP and may show a CDN/shared/anycast edge rather than the origin host.
- `domainIntelligence.tls_certificate`: A direct TLS handshake against a resolved public address with the submitted hostname as SNI; certificate issuer/subject, hostname match, trust-chain status, protocol, validity window and SHA-256 fingerprint where available.
- `domainIntelligence.certificate_transparency`: Public CT observations from crt.sh, including dates and recent certificate metadata.
- `domainIntelligence.independent_audits`: CertiK is explicitly `NOT_CHECKED` until an independent audit-data source is integrated.

## Status semantics

| Status | Meaning |
|---|---|
| `VERIFIED` | The exact registrable domain appears in the Base ecosystem directory snapshot. This is directory membership only, not domain ownership or security verification. |
| `RELATED_SUBDOMAIN_UNVERIFIED` | The registrable domain is listed, but the exact hostname is not an exact directory record. |
| `NOT_LISTED_IN_BASE_ECOSYSTEM_DIRECTORY` | Registrable domain absent from the bundled directory snapshot; this does not determine first-party domain identity or maliciousness. |
| `UNKNOWN` | Directory lookup could not establish membership; not a malicious verdict. |
| `NOT_CHECKED` | No source/provider lookup was performed. |
| `AVAILABLE` | The named provider returned usable evidence. |
| `PARTIAL` | Some requested evidence was returned; other evidence is unavailable or stale. |
| `VALID` (TLS) | Certificate hostname identity, validity period and trust-chain checks passed at inspection time. |
| `EXPIRED`, `HOSTNAME_MISMATCH`, `INVALID_CHAIN` | TLS certificate validation failed for the corresponding reason. |

## Privacy and safety

- URL query values are not included in the domain-intelligence lookup; lookups use the parsed public hostname / registered domain.
- TLS connects only to a resolved public IP address. Private, loopback, link-local and other non-public address ranges are rejected before the connection.
- TLS uses the submitted hostname for SNI and performs an explicit hostname check, validity-date check and CA-chain status check.
- ASN attribution sends the resolved public IP address in a Team Cymru DNS query. It does not send the submitted path, query string or fragment. The response is contextual BGP-origin information, not domain ownership or security verification.
- Native DNS checks use the runtime's configured resolver; DNSSEC validation is not asserted when the resolver API does not expose an authenticated-data flag.
- RDAP age, DNS, TLS, CT and audit records are contextual evidence. They do not prove project legitimacy.
- The submitted page is not fetched, rendered or crawled by this feature. A TLS handshake may be established to inspect the certificate.
- Do not convert missing provider evidence to a clean or safe verdict.
- The URL Analysis API does not call the experimental URL ML endpoint. ML inference belongs in a separate ML workflow and must not affect the URL Analysis verdict or Base directory membership result.

## Current limitations

- The 596-project Base snapshot is not an exhaustive on-chain census. Exact hostname matching is intentional: an unlisted subdomain is not automatically promoted because its parent registrable domain is listed. The frontend's bundled copy is rebuilt daily from Base's public first-party `ecosystem.json` source using the locally bundled PSL, then proposed in a reviewed pull request. The workflow does not access the private backend repository. This is an offline lookup at scan time, not a second catalog service.
- Team Cymru DNS ASN attribution is best-effort and can be unavailable, especially where outbound DNS TXT queries are restricted. It can identify CDN/shared-network operators instead of origin hosting.
- The system DNS resolver does not expose the DNSSEC authenticated-data bit through the current Node interface; DNSSEC remains `NOT_CHECKED`.
- CertiK or other audit provider integrations are not implemented yet.
- Project ownership proof, Base contract deployment history and project launch-date evidence require separate trusted sources.
- The domain-age classification is a display heuristic based on RDAP creation date, not a security score.
- Public Suffix List rules are bundled in `data/public_suffix_list.dat` (MPL-2.0) and refreshed daily through a reviewed GitHub pull request from the canonical publicsuffix.org endpoint. The scanner never calls the list service at runtime.

## MCP handoff later

Expose these existing structured fields as read-only MCP tools only after manual API behavior and tests are stable. Keep the MCP layer as an orchestration wrapper; do not duplicate RDAP, DNS, TLS, CT or Base catalogue logic in a second backend.

## Domain identity vs security verdict

`/api/analyze-url` returns a `domainIdentity` object separately from `verdict`. Exact first-party Base hostnames recorded in `src/domain-identity.mjs` also qualify for the SAFE first-party-domain policy when no malicious or lookalike verdict takes precedence. Directory membership and first-party identity are separate evidence paths.

| `domainIdentity.status` | Meaning |
|---|---|
| `OFFICIAL_DOMAIN_VERIFIED` | The exact hostname is named by the operator's own channel. The record in `src/domain-identity.mjs` carries the source URL and quoted statement. It verifies the domain name only. |
| `FIRST_PARTY_LINKED_SERVICE` | The exact hostname is linked by first-party documentation as a service (for example an RPC endpoint or block explorer). The link does not prove the operator owns that service domain. |
| `KNOWN_REFERENCE_UNREVIEWED` | On the known Base/Coinbase hostname list, but no first-party evidence is attached yet. Not verified. |
| Base first-party web properties | Exact-hostname records include `base.org`, `www.base.org`, `bridge.base.org` and `docs.base.org`. These qualify for SAFE under the first-party Base domain policy unless malicious or lookalike evidence takes precedence. This confirms the official hostname, not the safety of every page or interaction. |
| `BASE_DIRECTORY_LISTED` | Directory membership only. Not ownership. |
| `WITHHELD_SECURITY_EVIDENCE` | An exact malicious match, a lookalike signal or a suspicious verdict exists. No identity is asserted. |
| `NOT_ESTABLISHED` | Nothing names this exact hostname. |

Matching is by exact hostname. Subdomains of a listed domain are not official. TLS, DNS, RDAP, Certificate Transparency, Base directory and DefiLlama results never establish ownership or safety. Add a record only after the operator's own site, docs or help centre names the exact hostname.

`threatIntelligence.coverage` states which sources answered and which did not. Domain coverage is calculated only from the two configured domain blocklists (MetaMask and ScamSniffer domain database). ScamSniffer address data and the DefiLlama protocol directory are context feeds, not domain blocklists; their outages do not change domain-blocklist coverage. Partial or unavailable domain-blocklist coverage normally keeps unlisted hostnames `UNVERIFIED`/`UNKNOWN`. The exception is an exact first-party Base hostname: it may receive `SAFE` under the explicit first-party-domain policy while blocklist coverage remains visible. An exact malicious match or suspicious lookalike always takes precedence. Credential-bearing URLs are reduced to the parsed hostname for domain-feed checks; URL username/password, path, query and fragment are not sent to domain feeds. URLhaus also strips username/password, query and fragment and redacts sensitive path segments before lookup.
