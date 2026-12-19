import { analyzeSecurityHeaders } from "./header-analysis.mjs";
import { analyzeHtmlSnapshot } from "./html-analysis.mjs";
import { validateWebsiteSnapshot } from "./input-validation.mjs";

const SEVERITY_ORDER = ["critical", "high", "medium", "low", "info"];
function highestSeverity(findings) {
  return SEVERITY_ORDER.find(severity => findings.some(finding => finding.severity === severity)) || "none";
}

function reportUrl(url) {
  const copy = new URL(url.toString());
  copy.search = "";
  copy.hash = "";
  copy.username = "";
  copy.password = "";
  copy.pathname = copy.pathname.split("/").map(segment => {
    let decoded = segment;
    try { decoded = decodeURIComponent(segment); } catch { /* Keep the encoded segment. */ }
    if (segment.length > 32 || /(?:token|secret|session|reset|recovery|private.?key|signature|auth.?code|invite.?code)/i.test(decoded)) {
      return "[REDACTED]";
    }
    return segment;
  }).join("/");
  return copy.origin + copy.pathname;
}

/**
 * Analyze a caller-supplied response snapshot. This module never fetches
 * the target, follows redirects, opens sockets, or executes JavaScript.
 */
export function analyzeWebsiteSnapshot(input) {
  const snapshot = validateWebsiteSnapshot(input);
  const findings = [
    ...analyzeSecurityHeaders(snapshot.responseHeaders, snapshot.finalUrl),
    ...analyzeHtmlSnapshot(snapshot.html, snapshot.finalUrl)
  ];
  if (snapshot.finalUrl.origin !== snapshot.targetUrl.origin) {
    findings.push({
      id: "cross_origin_redirect",
      category: "redirect_chain",
      severity: "low",
      confidence: "high",
      title: "The supplied final URL has a different origin",
      evidence: "The supplied finalUrl origin differs from targetUrl. The redirect chain itself has not been independently verified.",
      remediation: "Confirm that the cross-origin destination is expected and controlled by the website owner."
    });
  }
  return {
    scanner: "payguard-passive-website-snapshot",
    scannerVersion: "0.2.0",
    scanMode: "passive_snapshot",
    source: "caller_supplied_snapshot",
    networkRequestsMade: 0,
    urlOpened: false,
    target: snapshot.targetUrl.origin,
    finalUrl: reportUrl(snapshot.finalUrl),
    redirectCount: snapshot.redirects.length,
    assessment: findings.length > 0 ? "FINDINGS_OBSERVED" : "NO_OBVIOUS_ISSUES_IN_SUPPLIED_SNAPSHOT",
    highestSeverity: highestSeverity(findings),
    findingCount: findings.length,
    findings,
    limitations: [
      "Analysis is limited to caller-supplied HTML, response headers and URL metadata; PayGuard did not retrieve or independently verify them.",
      "A report with no findings is not proof that a website is safe or legitimate.",
      "This passive snapshot analysis does not test authentication, authorization, server-side code, APIs, business logic or exploitability.",
      "No active scan, crawling, DNS lookup, TLS handshake or vulnerability exploitation was performed.",
      "HTML checks are bounded heuristic inspections of supplied markup, not a browser DOM or JavaScript execution."
    ],
    analyzedAt: new Date().toISOString()
  };
}

export { validateWebsiteSnapshot } from "./input-validation.mjs";
