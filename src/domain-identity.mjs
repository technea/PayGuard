/**
 * Domain identity is a separate question from the security verdict.
 *
 *   identity: "Is this exact hostname a domain its operator publishes as its own?"
 *   verdict : "Does any threat evidence say this URL is dangerous?"
 *
 * Only an exact hostname backed by a first-party statement is OFFICIAL_DOMAIN_VERIFIED.
 * Base ecosystem / DefiLlama membership, TLS, DNS, RDAP and CT are context. They
 * never establish ownership or safety, and no identity result can soften or
 * override a threat-intelligence match or a lookalike signal.
 */

/**
 * Evidence-backed official-domain records. Add an entry only after the operator's
 * OWN channel (its site, docs or help centre) names the exact hostname, and record
 * that statement and its URL here.
 */
export const OFFICIAL_DOMAIN_RECORDS = Object.freeze([
  {
    organisation: "Coinbase",
    hostnames: ["www.coinbase.com"],
    evidence: [{
      source: "Coinbase Help Center: phishing",
      url: "https://help.coinbase.com/en/coinbase/privacy-and-security/avoiding-phishing-and-scams/avoiding-cryptocurrency-scams/phishing",
      statement: "One of the best ways to avoid phishing sites is to always make sure you're accessing https://www.coinbase.com directly.",
      controlled_by: "Coinbase (help.coinbase.com)",
      reviewed_on: "2026-12-19"
    }]
  },
  {
    organisation: "Coinbase",
    hostnames: ["help.coinbase.com"],
    evidence: [{
      source: "Coinbase blog: Security PSA",
      url: "https://www.coinbase.com/blog/security-psa-search-engine-phishing",
      statement: "...you can find other ways to contact us at help.coinbase.com.",
      controlled_by: "Coinbase (www.coinbase.com)",
      reviewed_on: "2026-12-19"
    }]
  },
  {
    organisation: "Base",
    hostnames: ["docs.base.org"],
    evidence: [{
      source: "Base documentation home",
      url: "https://docs.base.org/",
      statement: "Base documentation is published at docs.base.org.",
      controlled_by: "Base (docs.base.org)",
      reviewed_on: "2026-12-19"
    }]
  },
  {
    organisation: "Base",
    hostnames: ["base.org", "www.base.org", "bridge.base.org"],
    evidence: [{
      source: "Base blog: Open Sourcing Base’s Contracts and Frontend",
      url: "https://www.base.org/blog/open-sourcing-bases-contracts-and-frontend",
      statement: "We have also open sourced all of Base’s web properties including base.org, docs.base.org, and bridge.base.org.",
      controlled_by: "Base (www.base.org)",
      reviewed_on: "2026-12-19"
    }, {
      source: "Base homepage (first-party publication host)",
      url: "https://www.base.org/",
      statement: "Base’s first-party publication, including the blog post above, is served from www.base.org, the homepage of Base’s web properties.",
      controlled_by: "Base (www.base.org)",
      reviewed_on: "2026-12-19"
    }]
  }
]);

/**
 * Third-party services explicitly linked by first-party Base documentation.
 * The link is ecosystem recognition, not evidence that Base owns the service domain.
 */
export const FIRST_PARTY_LINKED_SERVICE_RECORDS = Object.freeze([
  {
    organisation: "Base",
    hostnames: ["mainnet.base.org", "sepolia.base.org", "basescan.org", "sepolia.basescan.org"],
    evidence: [{
      source: "Base documentation home",
      url: "https://docs.base.org/",
      statement: "Base documentation lists mainnet.base.org and sepolia.base.org as RPC endpoints, and basescan.org and sepolia.basescan.org as block explorers. This is an ecosystem reference, not a claim that Base owns these domains.",
      controlled_by: "Base (docs.base.org)",
      reviewed_on: "2026-12-19"
    }]
  }
]);

/**
 * Hostnames kept as a known Base/Coinbase reference without first-party evidence
 * attached yet. They are reported as unreviewed, never as verified.
 */
export const UNREVIEWED_REFERENCE_HOSTNAMES = Object.freeze([
  "api.base.org", "learn.base.org", "status.base.org",
  "ecosystem.base.org", "builder.base.org", "developer.base.org", "coinbase.com", "wallet.coinbase.com"
]);

const NEVER_PROOF = Object.freeze([
  "Base ecosystem or DefiLlama directory membership is a listing, not ownership.",
  "TLS, DNS, RDAP and Certificate Transparency records are context, not proof of ownership or safety."
]);

function normalise(host) {
  return typeof host === "string" ? host.trim().toLowerCase().replace(/\.$/, "") : "";
}

/**
 * @param {{hostname:string, baseEcosystem?:object|null, threatIntelligence?:object|null, baseVerdict?:string}} input
 */
export function resolveDomainIdentity({ hostname, baseEcosystem = null, threatIntelligence = null, baseVerdict = null } = {}) {
  const host = normalise(hostname);
  const result = {
    status: "NOT_ESTABLISHED",
    hostname: host || null,
    organisation: null,
    basis: "No first-party source names this exact hostname.",
    evidence: [],
    directory_listing: baseEcosystem?.is_part_of_base_ecosystem === true
      ? { status: "LISTED", note: "Listed in the Base ecosystem directory. Membership only." } : { status: "NOT_LISTED_OR_UNKNOWN" },
    never_proof: NEVER_PROOF
  };

  const riskVerdicts = new Set(["KNOWN_MALICIOUS", "SUSPICIOUS", "SUSPICIOUS_LOOKALIKE", "HIGH_RISK", "RISK_DETECTED", "PHISHING", "BLOCKED"]);
  const threatSignal = threatIntelligence?.matched === true || threatIntelligence?.verdict === "KNOWN_MALICIOUS" ||
    threatIntelligence?.verdict === "SUSPICIOUS_LOOKALIKE" || threatIntelligence?.status === "MATCH" ||
    riskVerdicts.has(String(baseVerdict || "").toUpperCase());
  if (threatSignal) {
    result.status = "WITHHELD_SECURITY_EVIDENCE";
    result.basis = "Security evidence for this URL takes precedence. No identity is asserted while it stands.";
    return result;
  }

  const record = OFFICIAL_DOMAIN_RECORDS.find(item => item.hostnames.includes(host));
  if (record) {
    result.status = "OFFICIAL_DOMAIN_VERIFIED";
    result.organisation = record.organisation;
    result.basis = "This exact hostname is named by " + record.organisation + "'s own channel. This verifies the domain name only, not the safety of the page.";
    result.evidence = record.evidence.map(item => ({ ...item }));
    return result;
  }
  const linkedService = FIRST_PARTY_LINKED_SERVICE_RECORDS.find(item => item.hostnames.includes(host));
  if (linkedService) {
    result.status = "FIRST_PARTY_LINKED_SERVICE";
    result.organisation = linkedService.organisation;
    result.basis = "This exact hostname is linked by " + linkedService.organisation + "'s first-party documentation as an ecosystem service. This does not establish domain ownership or website safety.";
    result.evidence = linkedService.evidence.map(item => ({ ...item }));
    return result;
  }
  if (UNREVIEWED_REFERENCE_HOSTNAMES.includes(host)) {
    result.status = "KNOWN_REFERENCE_UNREVIEWED";
    result.organisation = host.endsWith("coinbase.com") ? "Coinbase" : "Base";
    result.basis = "Listed as a known Base/Coinbase hostname, but first-party evidence is not yet attached to this record. Not marked verified.";
    return result;
  }
  if (result.directory_listing.status === "LISTED") {
    result.status = "BASE_DIRECTORY_LISTED";
    result.basis = "Listed in the Base ecosystem directory. This is not domain-ownership verification.";
  }
  return result;
}
