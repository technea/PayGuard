/**
 * Keep URL v2 model/catalog diagnostics separate from primary URL security checks.
 * Model output and directory membership are advisory metadata and must not alter
 * the independently computed local verdict or its primary evidence list.
 */
export function buildUrlV2Diagnostics(ml) {
  const diagnostics = [];
  const positions = new Map();
  const add = check => {
    if (!check || typeof check !== "object" || Array.isArray(check)) return;
    const id = typeof check.id === "string" && check.id ? check.id : "url_v2_diagnostic";
    if (positions.has(id)) {
      diagnostics[positions.get(id)] = check;
      return;
    }
    positions.set(id, diagnostics.length);
    diagnostics.push(check);
  };

  for (const check of Array.isArray(ml?.checks) ? ml.checks : []) add(check);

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
  return diagnostics.slice(0, 40);
}
