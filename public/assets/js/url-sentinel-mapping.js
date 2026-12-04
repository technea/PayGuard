/**
 * Shared fail-safe URL Sentinel verdict & evidence mapping for PayGuard UIs.
 * Ensures dangerous, suspicious, unverified, and unknown verdicts NEVER map to SAFE.
 */
(function (root) {
  function mapEvidenceTag(item, fallbackTag) {
    if (!item || typeof item === "string") return fallbackTag;
    const status = String(item.status || "").toLowerCase();
    const severity = String(item.severity || "").toLowerCase();
    if (status === "fail" || severity === "critical" || severity === "high") return "CRIT";
    if (status === "pass") return "PASS";
    if (status === "warning" || status === "unknown" || severity === "medium" || severity === "low") return "WARN";
    return fallbackTag;
  }

  function mapEvidenceText(item) {
    if (typeof item === "string") return item;
    if (!item || typeof item !== "object") return String(item);
    return item.detail || item.message || item.name || item.id || JSON.stringify(item);
  }

  function mapDirectApiResult(apiResult, query, activeMod) {
    const rawVerdict = String(apiResult && apiResult.verdict ? apiResult.verdict : "").trim().toUpperCase();
    const rawEvidence = Array.isArray(apiResult?.checks) && apiResult.checks.length > 0
      ? apiResult.checks
      : (Array.isArray(apiResult?.signals) && apiResult.signals.length > 0
          ? apiResult.signals
          : (Array.isArray(apiResult?.findings) ? apiResult.findings : []));

    const hasSevereCheck = rawEvidence.some(item => {
      if (!item || typeof item !== "object") return false;
      const st = String(item.status || "").toLowerCase();
      const sv = String(item.severity || "").toLowerCase();
      return st === "fail" || sv === "critical" || sv === "high";
    });

    let verdict;
    let score;
    let action;
    let badgeText;
    let defaultTag;

    if (rawVerdict === "KNOWN_MALICIOUS" || rawVerdict === "BLOCK" || rawVerdict === "CRITICAL" || rawVerdict === "MALICIOUS") {
      verdict = "CRITICAL";
      score = 95;
      action = "BLOCK TRANSACTION EXECUTION";
      badgeText = "CRITICAL THREAT INTERCEPTED";
      defaultTag = "CRIT";
    } else if (rawVerdict === "SUSPICIOUS") {
      verdict = "WARNING";
      score = 65;
      action = "REVIEW BEFORE PROCEEDING";
      badgeText = "ADVISORY WARNING";
      defaultTag = "WARN";
    } else if (rawVerdict === "CAUTION" || rawVerdict === "REVIEW" || rawVerdict === "WARNING") {
      verdict = "WARNING";
      score = 55;
      action = "REVIEW BEFORE PROCEEDING";
      badgeText = "ADVISORY WARNING";
      defaultTag = "WARN";
    } else if (rawVerdict === "NO_KNOWN_THREAT") {
      verdict = "ADVISORY";
      score = 30;
      action = "NO KNOWN THREAT — VERIFY INDEPENDENTLY";
      badgeText = "ADVISORY — NOT VERIFIED SAFE";
      defaultTag = "WARN";
    } else if (rawVerdict === "EXPECTED_DOMAIN_MATCH") {
      if (hasSevereCheck) {
        verdict = "WARNING";
        score = 55;
        action = "REVIEW BEFORE PROCEEDING";
        badgeText = "ADVISORY WARNING";
        defaultTag = "WARN";
      } else {
        verdict = "SAFE";
        score = 5;
        action = "EXPECTED DOMAIN MATCHED (ADVISORY)";
        badgeText = "EXPECTED DOMAIN MATCHED";
        defaultTag = "PASS";
      }
    } else if (rawVerdict === "PASS") {
      if (hasSevereCheck) {
        verdict = "WARNING";
        score = 55;
        action = "REVIEW BEFORE PROCEEDING";
        badgeText = "ADVISORY WARNING";
        defaultTag = "WARN";
      } else {
        verdict = "SAFE";
        score = 5;
        action = "ADVISORY CHECKS PASSED";
        badgeText = "ADVISORY CHECKS PASSED";
        defaultTag = "PASS";
      }
    } else {
      // UNVERIFIED or any unknown/unrecognized backend verdict fails closed (never SAFE)
      verdict = "UNVERIFIED";
      score = 55;
      action = "VERIFY INDEPENDENTLY BEFORE PROCEEDING";
      badgeText = "UNVERIFIED — TREAT AS UNKNOWN RISK";
      defaultTag = "WARN";
    }

    const vectors = rawEvidence.length > 0
      ? rawEvidence.map(item => ({
          tag: mapEvidenceTag(item, defaultTag),
          text: mapEvidenceText(item)
        }))
      : [{
          tag: defaultTag === "CRIT" ? "CRIT" : "WARN",
          text: "No detailed backend checks or threat-intelligence evidence returned; treat as unverified."
        }];

    return {
      target: query,
      type: (apiResult && apiResult.threatType) || String(activeMod || "URL").toUpperCase(),
      verdict,
      backendVerdict: rawVerdict || "UNVERIFIED",
      score,
      badgeText,
      summary: (apiResult && (apiResult.summary || apiResult.explanation)) || "Evaluated through PayGuard API intelligence.",
      ml: apiResult && apiResult.ml && typeof apiResult.ml === "object" ? apiResult.ml : null,
      vectors,
      action,
      explanation: (apiResult && apiResult.recommendation) || "Policy enforced by PayGuard multi-source telemetry."
    };
  }

  function mapReviewDomainVerdict(verdict) {
    const normalized = String(verdict || "UNVERIFIED").trim().toUpperCase();
    const mapping = {
      EXPECTED_DOMAIN_MATCH: "PASS",
      KNOWN_MALICIOUS: "BLOCK",
      SUSPICIOUS: "REVIEW",
      CAUTION: "REVIEW",
      NO_KNOWN_THREAT: "UNVERIFIED",
      UNVERIFIED: "UNVERIFIED"
    };
    return mapping[normalized] || "UNVERIFIED";
  }

  const exported = { mapDirectApiResult, mapReviewDomainVerdict };
  if (typeof globalThis !== "undefined") {
    globalThis.PayGuardUrlSentinel = exported;
  }
  if (root && root !== globalThis) {
    root.PayGuardUrlSentinel = exported;
  }
})(typeof window !== "undefined" ? window : globalThis);

