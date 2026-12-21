// Chrome's reflective finish alone does not identify a Refractor.
export function resolveParallel(name: string, evidenceType: string, evidence: string): string {
  const parallel = name.trim();
  const kind = evidenceType.trim().toLowerCase();
  const detail = evidence.trim().toLowerCase();
  if (kind === "base_design") return "Base";
  if (!parallel) return "Unknown";
  if (!/refractor/i.test(parallel)) return parallel;
  if (kind === "printed_name" && /\brefractor\b/.test(detail) &&
      !/uncertain|unreadable|not visible|no refractor|glare/.test(detail)) return parallel;
  // A generic rainbow or shine is insufficient. Require a described
  // diffraction pattern distinguished from the base design.
  if (kind === "distinctive_pattern" && /diffraction|diffraction grating/.test(detail) &&
      /distinct from base|different from base|compared (?:with|to) base/.test(detail) &&
      !/glare|lighting only|uncertain|unconfirmed/.test(detail)) return parallel;
  return "Unknown";
}
