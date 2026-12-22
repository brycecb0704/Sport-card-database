// Normalize incomplete scans without inventing missing catalog facts.
const text=(value:unknown,max=160):string=>typeof value==="string"?value.trim().replace(/\s+/g," ").slice(0,max):"";
const known=(value:unknown,max=160):string|null=>{
 const s=text(value,max);
 return s&&!/^(unknown|uncertain|unconfirmed|ambiguous|none|n\/a)$/i.test(s)?s:null;
};
export function validBatchRequestId(value:unknown):value is string{
 return typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
export function pendingBatchFacts(card:Record<string,unknown>,currentYear=new Date().getUTCFullYear()){
 const raw=String(card.year_made??card.year??"").trim();
 const y=/^\d{4}$/.test(raw)?Number(raw):0;
 const year=y>=1880&&y<=currentYear+2?y:null;
 const set=known(card.set_name??card.set,120);
 return {
  name:known(card.name??card.player_name,120)||"Unidentified card",
  year,number:known(card.card_number,36),brand:known(card.card_brand,80),
  sport:known(card.sport,50),set,series:known(card.card_series,120)||set,
  parallel:known(card.parallel,80),variant:known(card.variant_type,80),
  team:known(card.team,120)
 };
}
