/**
 * Merge the existing local URL-analysis checks with the URL v2 model/catalog
 * diagnostics. The model is advisory; these records never change the verdict.
 */
export function mergeUrlAnalysisChecks(baseChecks, ml) {
  const merged = [];
  const positions = new Map();
  const add = (check, preferExisting = false) => {
    if (!check || typeof check !== "object" || Array.isArray(check)) return;
    const id = typeof check.id === "string" && check.id ? check.id : "security_check";
    if (positions.has(id)) {
      if (!preferExisting) merged[positions.get(id)] = check;
      return;
    }
    positions.set(id, merged.length);
    merged.push(check);
  };

  for (const check of Array.isArray(baseChecks) ? baseChecks : []) add(check, true);
  for (const check of Array.isArray(ml?.checks) ? ml.checks : []) add(check, false);

  const mlAvailable = ml?.status === "AVAILABLE";
  add({
    id: "url_v2_analysis_service",
    severity: "info",
    status: mlAvailable ? "unknown" : "unavailable",
    detail: mlAvailable
      ? "The URL v2 model and Base catalog service returned a response. The model remains advisory and does not verify domain ownership."
      : "URL v2 model/catalog service " + String(ml?.status || "UNAVAILABLE") + ": " +
        String(ml?.reason || "No URL v2 response was received.") +
        " The independent security verdict was not replaced."
  });

  if (!ml?.baseEcosystem) {
    add({
      id: "base_ecosystem_directory",
      severity: "info",
      status: "unavailable",
      detail: "Base ecosystem directory lookup was unavailable because the URL v2 backend did not return catalog membership."
    });
  }
  return merged.slice(0, 40);
}
