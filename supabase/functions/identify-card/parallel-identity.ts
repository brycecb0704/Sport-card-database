// A serial stamp or reflective surface alone cannot identify a named parallel.
const words = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g) || [];
const uncertain = /\b(?:uncertain|unknown|unconfirmed|unreadable|maybe|possibly|guess|glare)\b/i;
const generic = new Set(["card","parallel","base","refractor","refactor","the","a","an"]);
export function resolveParallel(name: string, evidenceType: string, evidence: string): string {
  const parallel=name.trim(), kind=evidenceType.trim().toLowerCase(), detail=evidence.trim();
  if (!parallel || /^(unknown|uncertain|unconfirmed|ambiguous)$/i.test(parallel)) return "Unknown";
  if (/^(base|base card|standard|regular)$/i.test(parallel))
    return kind==="base_design" && detail && !uncertain.test(detail) ? "Base" : "Unknown";
  if (!detail || uncertain.test(detail)) return "Unknown";
  const required=words(parallel).filter(w=>!generic.has(w));
  const seen=new Set(words(detail));
  if (required.some(w=>!seen.has(w))) return "Unknown";
  if (kind==="printed_name") {
    if (/refractor/i.test(parallel) && !/\brefractor\b/i.test(detail)) return "Unknown";
    return parallel;
  }
  if (kind==="distinctive_pattern" &&
      /distinct from base|different from base|compared (?:with|to) base/i.test(detail) &&
      /border|pattern|diffraction|wave|vibration|geometric|speckle|foil|color|colour|etch|texture|stock|paper|sapphire|holo|metal|finish|negative|mojo|atomic|design/i.test(detail)) {
    if (/refractor/i.test(parallel) && !/diffraction/i.test(detail)) return "Unknown";
    return parallel;
  }
  return "Unknown";
}
export function resolveImageVariation(claim: boolean, name: string, evidenceType: string, evidence: string): string {
  if (!claim || !name.trim() || !evidence.trim() || uncertain.test(evidence)) return "";
  if (/^(?:image |photo |short print )?(?:variation|variant|sp|ssp)$/i.test(name.trim())) return "";
  const kind=evidenceType.trim().toLowerCase();
  if (kind==="printed_name" && /variation|variant|\bssp\b|\bsp\b/i.test(evidence)) return name.trim();
  if (kind==="image_comparison" && /base/i.test(evidence) && /pose|photograph|photo|image|picture/i.test(evidence) &&
      /different|distinct|compared/i.test(evidence)) return name.trim();
  return "";
}
export function readSerial(value: string): {serial: string; run: number | null} {
  const runOnly=value.trim().match(/^\/\s*(\d{1,6})$/);
  if (runOnly && Number(runOnly[1])>0) return {serial:"/"+Number(runOnly[1]),run:Number(runOnly[1])};
  const match=value.trim().match(/^(\d{1,6})\s*\/\s*(\d{1,6})$/);
  if (!match) return {serial:"",run:null};
  const n=Number(match[1]), run=Number(match[2]);
  if (n<1 || run<1 || n>run) return {serial:"",run:null};
  return {serial:n+"/"+run,run};
}
