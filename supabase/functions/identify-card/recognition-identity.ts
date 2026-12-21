// Printed signatures are common on base cards. Require explicit certification.
export function confirmedAutograph(claim: boolean, type: string, evidence: string): boolean {
  if (!claim || !["certified_on_card", "certified_sticker"].includes(type.trim().toLowerCase())) return false;
  const text = evidence.trim().toLowerCase().replace(/\s+/g, " ");
  if (/facsimile|reproduction|printed signature|pre.printed|digital signature/.test(text)) return false;
  return /\b(?:certified\s+(?:on.card\s+|sticker\s+)?autograph(?:\s+issue)?|certified\s+signature|authentic\s+autograph|autograph\s+(?:is\s+)?(?:certified|guaranteed))\b/.test(text);
}
