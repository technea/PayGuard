/**
 * Shared URL-analysis services.
 *
 * These are the exact analysis pipelines behind POST /api/analyze-url and POST /api/stock-url-analysis,
 * moved here unchanged so the HTTP routes and the MCP tools run ONE implementation. Nothing here opens or
 * fetches the submitted URL. Importing this module also registers the services with the base plugin so the
 * MCP tools (payguard_analyze_url, payguard_analyze_stock_url, ...) return the same enriched evidence.
 */
import { analyzeUrlSecurity, registerPayGuardServices } from "./plugin.mjs";
import { analyzeStockUrl } from "./stock-url-analysis.mjs";
import { inspectDomainIntelligence } from "./domain-intelligence.mjs";
import { inspectThreatIntelligence, inspectThreatAddress, getThreatIntelligenceSourceStatus } from "./threat-intelligence.mjs";
import { lookupLocalBaseEcosystem } from "./base-ecosystem-catalog.mjs";
import { resolveDomainIdentity } from "./domain-identity.mjs";
import { analyzeWebsiteSnapshot } from "./website-scanner/index.mjs";

/** POST /api/analyze-url pipeline. `options.onVerdict(tool, verdict)` is optional metrics hook. */
export async function analyzeUrlWithEvidence(input, options = {}) {
    let domainHostname = null;
    if (typeof input?.url === "string") {
      try {
        domainHostname = new URL(input.url).hostname;
      } catch {}
    }
    const [baseResult, domainIntelligence, threatIntelligence] = await Promise.all([
      analyzeUrlSecurity(input),
      input?.checkDomainIntelligence === true
        ? inspectDomainIntelligence(domainHostname)
        : Promise.resolve({ status: "NOT_REQUESTED", domain: null }),
      input?.checkThreatIntelligence === false || !domainHostname
        ? Promise.resolve({ status: "NOT_REQUESTED", findings: [], sources: [] })
        : inspectThreatIntelligence(input.url).catch(error => {
            // A URL the threat feeds cannot parse (for example embedded credentials) must still get the
            // analyzer's own verdict. Report the lookup as unavailable instead of failing the whole request.
            if (error?.statusCode !== 422) throw error;
            return { status: "UNAVAILABLE", verdict: "UNKNOWN", matched: false, findings: [], sources: [],
              source_coverage: { available: 0, total: 0 },
              coverage: { complete: false, exact_match: false, summary: "The threat-intelligence lookup could not parse this URL, so nothing was checked against threat data. This is unknown, not safe.", available_sources: [], unavailable_sources: [] } };
          })
    ]);
    // Base ecosystem directory membership is the product's SAFE eligibility signal.
    // Exact malicious and fuzzy-lookalike threat evidence retains precedence.
    const baseEcosystem = lookupLocalBaseEcosystem(input?.url);
    const combinedResult = { ...baseResult };
    if (threatIntelligence.status === "MATCH") {
      combinedResult.verdict = "KNOWN_MALICIOUS";
      combinedResult.riskLevel = "CRITICAL";
      combinedResult.statusCategory = "HIGH RISK";
      combinedResult.summary = "A configured threat-intelligence blocklist returned an exact match for this hostname.";
      combinedResult.recommendation = "Do not open the link, connect a wallet, sign, pay, or enter credentials.";
      combinedResult.checks = [...(combinedResult.checks || []), {
        id: "multi_source_threat_intelligence_match", severity: "critical", status: "fail",
        detail: "Exact malicious-domain match returned by: " + threatIntelligence.findings.filter(item => item.type === "EXACT_BLOCKLIST_MATCH").map(item => item.source).join(", ") + "."
      }];
    } else if (threatIntelligence.verdict === "SUSPICIOUS_LOOKALIKE" &&
      !["KNOWN_MALICIOUS", "SUSPICIOUS"].includes(combinedResult.verdict)) {
      combinedResult.verdict = "SUSPICIOUS";
      combinedResult.riskLevel = "MEDIUM";
      combinedResult.statusCategory = "SUSPICIOUS";
      combinedResult.summary = "Threat intelligence returned a fuzzy lookalike-domain signal. Independently verify the exact hostname.";
      combinedResult.checks = [...(combinedResult.checks || []), {
        id: "multi_source_lookalike_signal", severity: "medium", status: "warning",
        detail: "A configured threat-intelligence source returned a fuzzy lookalike match."
      }];
    }
    // No-match is not a safety signal. Always retain the coverage finding, even when
    // a separate exact first-party or ecosystem policy supplies the main SAFE verdict.
    if (["NO_MATCH", "PARTIAL", "UNAVAILABLE"].includes(threatIntelligence.status)) {
      const coverageSummary = threatIntelligence.coverage?.summary ||
        (threatIntelligence.status === "NO_MATCH"
          ? "No exact match was returned by the configured domain blocklists. This is not proof that the website is safe or genuine."
          : "Threat-intelligence coverage was incomplete.");
      if (combinedResult.verdict === "UNVERIFIED") {
        combinedResult.verdict = "UNVERIFIED";
        combinedResult.riskLevel = "UNKNOWN";
        combinedResult.statusCategory = "UNVERIFIED";
        combinedResult.summary = coverageSummary +
          " The URL remains UNVERIFIED / UNKNOWN; no-match results do not establish domain legitimacy or page safety.";
      }
      combinedResult.checks = [...(combinedResult.checks || []), {
        id: "threat_intelligence_coverage",
        severity: "info",
        status: threatIntelligence.status === "NO_MATCH" ? "observed" : "unknown",
        detail: coverageSummary
      }];
    }
    if (baseEcosystem?.is_part_of_base_ecosystem === true &&
      !["KNOWN_MALICIOUS", "SUSPICIOUS"].includes(combinedResult.verdict)) {
      combinedResult.verdict = "SAFE";
      combinedResult.riskLevel = "LOW";
      combinedResult.statusCategory = "SAFE";
      combinedResult.summary = "This domain is registered in the Base ecosystem directory and is marked SAFE under the Base ecosystem membership policy. Detailed project and threat evidence is shown below.";
      combinedResult.recommendation = "The domain is listed in the Base ecosystem directory. Review the project details and findings before connecting a wallet or signing.";
      combinedResult.checks = [...(combinedResult.checks || []), {
        id: "base_ecosystem_safe_policy", severity: "info", status: "pass",
        detail: "SAFE by Base ecosystem directory registration. Exact malicious or suspicious-lookalike threat evidence takes precedence."
      }];
    }
    // Resolve exact first-party identity only after malicious/lookalike verdicts have been applied.
    // A threat verdict causes resolveDomainIdentity to withhold the identity, so it cannot grant SAFE.
    const domainIdentity = resolveDomainIdentity({
      hostname: domainHostname, baseEcosystem, threatIntelligence, baseVerdict: combinedResult.verdict
    });
    // "Official" now means first-party verified. The reference-list flag stays available separately.
    combinedResult.referenceListed = combinedResult.referenceListed === true || combinedResult.isOfficialBaseProject === true;
    combinedResult.isOfficialBaseProject = domainIdentity.status === "OFFICIAL_DOMAIN_VERIFIED";
    // Exact first-party Base hostnames have their own SAFE policy; directory membership is separate.
    const firstPartyBaseDomain = domainIdentity.status === "OFFICIAL_DOMAIN_VERIFIED" && domainIdentity.organisation === "Base";
    if (firstPartyBaseDomain && combinedResult.verdict === "UNVERIFIED") {
      combinedResult.verdict = "SAFE";
      combinedResult.riskLevel = "LOW";
      combinedResult.statusCategory = "SAFE";
      combinedResult.summary = "This exact hostname is named by Base’s first-party publication as an official Base web property and is marked SAFE under the Base first-party domain policy. This confirms hostname identity only; threat coverage and URL findings remain visible, and malicious or lookalike signals take precedence.";
      combinedResult.recommendation = "This is an exact Base first-party web property. Review URL-specific findings before entering credentials or connecting a wallet; never share a seed phrase or private key.";
      combinedResult.checks = [...(combinedResult.checks || []), {
        id: "first_party_base_domain_safe_policy", severity: "info", status: "pass",
        detail: "SAFE under Base’s first-party domain policy because this exact hostname is documented by Base’s own channel. Exact malicious or suspicious-lookalike findings take precedence; this is not a guarantee that every page or interaction is safe."
      }];
    }
    const membershipCheck = baseEcosystem
      ? {
          id: "base_ecosystem_membership",
          severity: "info",
          status: baseEcosystem.is_part_of_base_ecosystem ? "verified" : "not_listed",
          detail: firstPartyBaseDomain && !baseEcosystem.is_part_of_base_ecosystem
            ? "This hostname is not listed as a project in the current ecosystem directory snapshot. Directory membership is a separate signal and does not negate first-party domain identity."
            : baseEcosystem.is_part_of_base_ecosystem
              ? "SAFE: the registrable domain is registered in the Base ecosystem directory. Project details and threat findings remain available below; exact malicious or suspicious-lookalike threat evidence takes precedence."
              : "The registrable domain is not listed in the current Base ecosystem directory snapshot. Directory absence does not establish that a domain is outside Base’s first-party infrastructure or malicious."
        }
      : {
          id: "base_ecosystem_membership",
          severity: "info",
          status: "unknown",
          detail: "Base ecosystem membership could not be checked."
        };
    const identityCheck = firstPartyBaseDomain
      ? [{
          id: "first_party_base_domain_identity",
          severity: "info",
          status: "verified",
          detail: "This hostname is identified by Base’s first-party source as a Base web property. This confirms exact hostname identity; the separate SAFE policy applies only when no malicious or lookalike signal takes precedence and does not guarantee every page or interaction is safe."
        }]
      : [];
    combinedResult.checks = [...(Array.isArray(combinedResult.checks) ? combinedResult.checks : []), ...identityCheck, membershipCheck];
    options.onVerdict?.("analyze_url", combinedResult.verdict);
    return {
      ...combinedResult, domainIntelligence, baseEcosystem, domainIdentity,
      baseEcosystemSource: baseEcosystem?.source || "BUNDLED_LOCAL_SNAPSHOT",
      threatIntelligence
    };
}

export async function analyzeStockUrlWithEvidence(input, options = {}) {
    if (typeof input?.url !== "string" || !input.url.trim() || input.url.length > 2048) {
      const error = new Error("Enter a valid company website URL.");
      error.statusCode = 422;
      throw error;
    }
    let initial;
    try {
      initial = analyzeStockUrl(input.url.trim());
    } catch (error) {
      if (error instanceof TypeError && !Number.isInteger(error.statusCode)) error.statusCode = 422;
      throw error;
    }

    const [domainIntelligence, reputationAnalysis, threatIntelligence] = await Promise.all([
      input.checkDomainIntelligence === true
        ? inspectDomainIntelligence(initial.host)
        : Promise.resolve({ status: "NOT_REQUESTED", domain: initial.registered_domain || null }),
      input.checkReputation === true
        ? analyzeUrlSecurity({ url: input.url.trim(), checkReputation: true })
        : Promise.resolve(null),
      input.checkThreatIntelligence === false
        ? Promise.resolve({ status: "NOT_REQUESTED", findings: [], sources: [] })
        : inspectThreatIntelligence(input.url.trim())
    ]);
    const reputation = reputationAnalysis?.reputation || {
      status: "NOT_REQUESTED",
      provider: null,
      providers: [],
      sources: [],
      threatTypes: [],
      lookupScope: "not_requested"
    };
    const threatIntel = input.checkReputation === true ? {
      provider: reputation.provider || "Configured reputation providers",
      status: reputation.status,
      matched: reputation.status === "MATCH",
      riskLevel: reputation.status === "MATCH" ? "HIGH" : "UNKNOWN",
      sourceFlags: Array.isArray(reputation.sources) ? reputation.sources : [],
      matchScope: "URL"
    } : null;
    const result = analyzeStockUrl(input.url.trim(), { threatIntel });
    options.onVerdict?.("stock_url_analysis", result.verdict);
    return { ...result, domain_intelligence: domainIntelligence, reputation, threat_intelligence: { ...result.threat_intelligence, multi_source: threatIntelligence } };
}

registerPayGuardServices({
  analyzeUrl: analyzeUrlWithEvidence,
  analyzeStockUrl: analyzeStockUrlWithEvidence,
  analyzeWebsiteSnapshot,
  inspectThreatAddress,
  getThreatIntelligenceSourceStatus
});
