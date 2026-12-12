// Server-owned master catalog lookup. Never accept a sheet URL, ID column,
// rarity flag, or verified status from an untrusted browser.
const SHEET_ID="11AXYyiJEzQDKZjIvtz0UppIR_By5aF6vv5-KNqvy4zI";
type Column={id?:string,label?:string,type?:string};
type SheetTable={cols?:Column[],rows?:{c?:({v?:unknown}|null)[]}[]};
export type TrustedCard={
  card_id:string;name:string;year_made:number;card_number:string;card_brand:string;
  set_name:string;card_series:string;sport:string;parallel:string;variant_type:string|null;
  rookie:boolean;autographed:boolean;relic:boolean;patch:boolean;numbered:boolean;
  print_run:number|null;insert_card:boolean;short_print:boolean;variation:boolean;
};
const str=(v:unknown)=>String(v??"").trim();
const field=(v:unknown)=>str(v).toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,"");
const truth=(v:unknown)=>["true","yes","y","1","x"].includes(str(v).toLowerCase());
export const stableId=(v:unknown)=>/^[-a-zA-Z0-9_:.]{1,180}$/.test(str(v))&&!/^google-card-\d+$/i.test(str(v));
export function parseSheet(body:string):SheetTable {
  const match=body.match(/google\.visualization\.Query\.setResponse\((.*)\);?\s*$/s);
  if(!match)throw Error("Master sheet response invalid");
  const data=JSON.parse(match[1]);
  if(data.status==="error"||!Array.isArray(data.table?.cols)||!Array.isArray(data.table?.rows))throw Error("Master sheet query failed");
  return data.table;
}
export function sheetRows(table:SheetTable):Record<string,unknown>[] {
  const cols=(table.cols||[]).map((c,i)=>field(c.label||c.id||"column_"+i));
  return (table.rows||[]).map(row=>Object.fromEntries(cols.map((key,i)=>[key,row.c?.[i]?.v??""])));
}
export function canonicalCard(row:Record<string,unknown>):TrustedCard|null {
  // Exported AI entries are catalog copies, not independent verification.
  if(str(row.source).toLowerCase()==="ai catalog export")return null;
  const id=str(row.card_id)||str(row.id),year=Number(row.year),brand=str(row.brand),set=str(row.set_name),number=str(row.card_number);
  if(!stableId(id)||!Number.isInteger(year)||year<1880||year>new Date().getUTCFullYear()+2||!brand||!set||!number)return null;
  const print=str(row.print_run),run=/^\d+$/.test(print)?Number(print):null;
  return {
    card_id:id,name:str(row.player_name)||set+" #"+number,year_made:year,card_number:number,
    card_brand:brand,set_name:set,card_series:str(row.series)||set,sport:"Baseball",
    parallel:str(row.parallel),variant_type:str(row.variant)||null,rookie:truth(row.rookie),
    autographed:truth(row.autograph),relic:truth(row.relic),patch:truth(row.patch),
    numbered:truth(row.numbered)||(run!==null&&run>0),
    print_run:run!==null&&Number.isSafeInteger(run)&&run>0&&run<=2147483647?run:null,
    insert_card:truth(row.insert),short_print:truth(row.short_print),variation:truth(row.variation)
  };
}
export function exactCards(rows:Record<string,unknown>[],ids:string[]):Map<string,TrustedCard> {
  const out=new Map<string,TrustedCard>(),counts=new Map<string,number>(),wanted=new Set(ids);
  for(const row of rows){
    const id=str(row.card_id)||str(row.id);
    if(!wanted.has(id))continue;
    counts.set(id,(counts.get(id)||0)+1);
    const card=canonicalCard(row);
    if(card)out.set(id,card);
  }
  for(const [id,count] of counts)if(count!==1)out.delete(id);
  return out;
}
export function buildIdQuery(columns:Column[],ids:string[]):string|null {
  const keyCols=columns.filter(c=>["card_id","id"].includes(field(c.label||c.id))&&/^[A-Z]+$/.test(c.id||""));
  const filters:string[]=[];
  for(const id of [...new Set(ids)].filter(stableId)){
    for(const c of keyCols){
      if(c.type==="number"){
        if(/^\d+$/.test(id)&&Number.isSafeInteger(Number(id)))filters.push(c.id+" = "+Number(id));
      }else if(c.type==="string")filters.push(c.id+" = '"+id+"'");
    }
  }
  return filters.length?"select * where ("+filters.join(" or ")+") limit 100":null;
}
let metadata:{cols:Column[],until:number}|null=null;
async function querySheet(query:string):Promise<SheetTable>{
  const url=new URL("https://docs.google.com/spreadsheets/d/"+SHEET_ID+"/gviz/tq");
  url.searchParams.set("tqx","out:json");url.searchParams.set("sheet","Cards");url.searchParams.set("tq",query);
  const response=await fetch(url,{signal:AbortSignal.timeout(7000)});
  if(!response.ok)throw Error("Master sheet unavailable");
  return parseSheet(await response.text());
}
// A batch is limited and fail-closed: missing IDs, duplicate IDs, unknown
// headers, network errors and unstable row-number IDs never become trusted.
export async function lookupTrustedCards(ids:string[]):Promise<Map<string,TrustedCard>>{
  const wanted=[...new Set(ids)].filter(stableId).slice(0,10);
  if(!wanted.length)return new Map();
  if(!metadata||metadata.until<Date.now()){
    const header=await querySheet("select * limit 1");
    metadata={cols:header.cols||[],until:Date.now()+15*60000};
  }
  const query=buildIdQuery(metadata.cols,wanted);
  if(!query)return new Map();
  const table=await querySheet(query);
  const rows=sheetRows(table);
  if(rows.length>=100)return new Map();
  return exactCards(rows,wanted);
}
export function trustedRarity(card:TrustedCard){
  return {rookie:card.rookie,autographed:card.autographed,relic:card.relic,patch:card.patch,
    numbered:card.numbered,print_run:card.print_run,insert_card:card.insert_card,
    short_print:card.short_print,variation:card.variation,variant_type:card.variant_type};
}
