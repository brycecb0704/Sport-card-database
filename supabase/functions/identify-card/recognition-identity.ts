// Photographs can support a certification label, not independent authentication.
export function confirmedAutograph(claim: boolean, type: string, evidence: string): boolean {
  if (!claim) return false;
  const kind=type.trim().toLowerCase(), text=evidence.trim().toLowerCase().replace(/\s+/g," ");
  if (/facsimile|reproduction|printed signature|pre.printed|digital signature|not authentic/.test(text)) return false;
  if (kind==="authenticated_aftermarket")
    return /\b(?:psa\/dna|jsa|beckett|bgs)\b/.test(text) &&
      /autograph|signature/.test(text) && /authentic(?:ated)?|certified|guaranteed/.test(text);
  if (!["certified_on_card","certified_sticker"].includes(kind)) return false;
  return /\b(?:certified\s+(?:on.card\s+|sticker\s+)?autograph(?:\s+issue)?|certified\s+signature|authentic\s+autograph|autograph\s+(?:is\s+)?(?:certified|guaranteed))\b/.test(text);
}
export function resolveEdition(claim: boolean, name: string, evidence: string): string {
  if (!claim || !evidence.trim() || /uncertain|unconfirmed|maybe|guess/i.test(evidence)) return "";
  if (!/\b(?:reprint|reproduction|facsimile edition)\b/i.test(evidence)) return "";
  return "Reprint" + (name.trim() && !/^(?:reprint|reproduction)$/i.test(name.trim()) ? " - "+name.trim().slice(0,48) : "");
}
export function resolveDesign(claim: boolean, name: string, evidenceType: string, evidence: string): string {
  const title=name.trim(), detail=evidence.trim(), kind=evidenceType.trim().toLowerCase();
  if (!claim || !title || !detail || /uncertain|unconfirmed|maybe|guess|glare/i.test(detail)) return "";
  if (/^(?:design|variation|alternate design|unknown)$/i.test(title)) return "";
  if (kind==="printed_name" && detail.toLowerCase().includes(title.toLowerCase())) return "Design - "+title.slice(0,48);
  if (kind==="design_comparison" && /base|standard|original/i.test(detail) &&
      /border|layout|frame|stock|design|artwork/i.test(detail) && /different|distinct|compared/i.test(detail))
    return "Design - "+title.slice(0,48);
  return "";
}
export function confirmedShortPrint(claim: boolean, evidence: string): boolean {
  return claim && !/uncertain|unconfirmed|maybe|guess|numbered only/i.test(evidence) &&
    /\b(?:short print|super short print|ssp|sp)\b/i.test(evidence) &&
    /printed|label|designation|checklist/i.test(evidence);
}
