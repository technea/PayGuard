/**
 * @module stockshield/assessment-state
 * Normalizes incomplete-state detection for the existing PayGuard evidence report.
 * A degraded report is never represented as a fully clean StockShield result.
 */
const INCOMPLETE_STATUSES = new Set(["ERROR", "UNVERIFIED", "NOT_CHECKED", "PENDING"]);

export function isAssessmentIncomplete(report) {
  if (!report || typeof report !== "object") return true;
  if (INCOMPLETE_STATUSES.has(report.overallStatus)) return true;
  if (report.degraded === true) return true;
  if (Number(report.metrics?.unresolvedRequiredCount) > 0) return true;
  if (Array.isArray(report.unresolved) && report.unresolved.length > 0) return true;
  return false;
}
