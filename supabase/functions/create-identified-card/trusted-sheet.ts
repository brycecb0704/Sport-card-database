// Server-owned master catalog lookup. Never accept a sheet URL, ID column,
// rarity flag, or verified status from an untrusted browser.
const SHEET_ID="11AXYyiJEzQDKZjIvtz0UppIR_By5aF6vv5-KNqvy4zI";
type Column={id?:string,label?:string,type?:string};
type SheetTable={cols?:Column[],rows?:{c?:({v?:unknown,f?:unknown}|null)[]}[]};
export type TrustedCard={
  card_id:string;name:string;year_made:number;card_number:string;card_brand:string;
  set_name:string;card_series:string;sport:string;team?:string;parallel:string;variant_type:string|null;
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
  return (table.rows||[]).map(row=>Object.fromEntries(cols.map((key,i)=>[key,(["card_number","cardnumber","card_no","card_num","card","number","collector_number","card_id","cardid","id"].includes(key)?row.c?.[i]?.f??row.c?.[i]?.v:row.c?.[i]?.v)??""])));
}
const sheetAliases:Record<string,string[]>={
 card_number:["card_number","cardnumber","card_no","card_num","card","number","collector_number"],
 year:["year","year_made","yearmade","release_year"],
 brand:["brand","card_brand","manufacturer"],
 set_name:["set_name","setname","set","product_name"],
 series:["series","card_series","cardseries"],
 player_name:["player_name","playername","name","player"],
 variant:["variant","variant_type","variation_type"],
 autograph:["autograph","autographed"],
 team:["team","team_name","teamname","school","organization","club"],
 insert:["insert","insert_card"],
 card_id:["card_id","cardid","id"]
};
function sheetValue(row:Record<string,unknown>,key:string):string{
 for(const alias of sheetAliases[key]||[key]){
  const v=str(row[alias]);if(v&&!/^(null|undefined|n\/a)$/i.test(v))return v;
 }
 return "";
}
// CSV export preserves mixed numeric/alphanumeric card numbers and leading zeros.
export function csvRows(csv:string):Record<string,unknown>[]{
 const rows:string[][]=[];let row:string[]=[],cell="",quoted=false;
 for(let i=0;i<csv.length;i++){
  const ch=csv[i];
  if(quoted){if(ch==='"'&&csv[i+1]==='"'){cell+='"';i++;}else if(ch==='"')quoted=false;else cell+=ch;}
  else if(ch==='"'&&!cell)quoted=true;
  else if(ch===","){row.push(cell);cell="";}
  else if(ch==="\n"||ch==="\r"){if(ch==="\r"&&csv[i+1]==="\n")i++;row.push(cell);rows.push(row);row=[];cell="";}
  else cell+=ch;
 }
 if(quoted)throw Error("Incomplete CSV");
 if(cell||row.length){row.push(cell);rows.push(row);}
 const header=(rows.shift()||[]).map(field);
 if(!header.some(h=>sheetAliases.card_id.includes(h))||!header.some(h=>sheetAliases.card_number.includes(h))||!header.some(h=>sheetAliases.player_name.includes(h)))throw Error("Cards CSV headers missing");
 return rows.filter(r=>r.some(Boolean)).map(r=>Object.fromEntries(header.map((h,i)=>[h,r[i]??""])));
}
let csvCache:{rows:Record<string,unknown>[],until:number}|null=null;
async function lookupCsvCards(ids:string[]):Promise<Map<string,TrustedCard>>{
 if(!csvCache||csvCache.until<Date.now()){
  const url=new URL("https://docs.google.com/spreadsheets/d/"+SHEET_ID+"/export");
  url.searchParams.set("format","csv");url.searchParams.set("sheet","Cards");
  const gid=Deno.env.get("GOOGLE_CATALOG_CARDS_GID");if(gid&&/^\d+$/.test(gid))url.searchParams.set("gid",gid);
  const r=await fetch(url,{signal:AbortSignal.timeout(15000)});
  if(!r.ok||Number(r.headers.get("content-length")||0)>25000000)throw Error("Cards CSV unavailable");
  const csv=await r.text();if(csv.length>25000000)throw Error("Cards CSV too large");
  csvCache={rows:csvRows(csv),until:Date.now()+10*60000};
 }
 return exactCards(csvCache.rows,ids);
}
export function canonicalCard(row:Record<string,unknown>):TrustedCard|null {
  // Exported AI entries are catalog copies, not independent verification.
  if(str(row.source).toLowerCase()==="ai catalog export")return null;
  const id=sheetValue(row,"card_id"),year=Number(sheetValue(row,"year")),brand=sheetValue(row,"brand"),set=sheetValue(row,"set_name"),number=sheetValue(row,"card_number");
  if(!stableId(id)||!Number.isInteger(year)||year<1880||year>new Date().getUTCFullYear()+2||!brand||!set||!number)return null;
  const print=str(row.print_run),run=/^\d+$/.test(print)?Number(print):null;
  return {
    card_id:id,name:sheetValue(row,"player_name")||set+" #"+number,year_made:year,card_number:number,
    card_brand:brand,set_name:set,card_series:sheetValue(row,"series")||set,sport:"Baseball",team:sheetValue(row,"team"),
    parallel:str(row.parallel),variant_type:sheetValue(row,"variant")||null,rookie:truth(row.rookie),
    autographed:truth(sheetValue(row,"autograph")),relic:truth(row.relic),patch:truth(row.patch),
    numbered:truth(row.numbered)||(run!==null&&run>0),
    print_run:run!==null&&Number.isSafeInteger(run)&&run>0&&run<=2147483647?run:null,
    insert_card:truth(sheetValue(row,"insert")),short_print:truth(row.short_print),variation:truth(row.variation)
  };
}
export function exactCards(rows:Record<string,unknown>[],ids:string[]):Map<string,TrustedCard> {
  const out=new Map<string,TrustedCard>(),counts=new Map<string,number>(),wanted=new Set(ids);
  for(const row of rows){
    const id=sheetValue(row,"card_id");
    if(!wanted.has(id))continue;
    counts.set(id,(counts.get(id)||0)+1);
    const card=canonicalCard(row);
    if(card)out.set(id,card);
  }
  for(const [id,count] of counts)if(count!==1)out.delete(id);
  return out;
}
export function buildIdQuery(columns:Column[],ids:string[]):string|null {
  const keyCols=columns.filter(c=>sheetAliases.card_id.includes(field(c.label||c.id))&&/^[A-Z]+$/.test(c.id||""));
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
// Repairing a number does not require unrelated metadata or rarity to be complete.
export function exactSheetNumber(rows:Record<string,unknown>[],id:string){
 if(!stableId(id))return null;
 const matches=rows.filter(r=>sheetValue(r,"card_id")===id);
 if(matches.length!==1)return null;
 const r=matches[0],number=sheetValue(r,"card_number"),name=sheetValue(r,"player_name"),year=Number(sheetValue(r,"year")),brand=sheetValue(r,"brand");
 if(!number||!name||!Number.isInteger(year)||year<1880||year>new Date().getUTCFullYear()+2||str(r.source).toLowerCase()==="ai catalog export")return null;
 return {card_number:number,name,year_made:year,card_brand:brand};
}
async function lookupSheetNumber(id:string){
 if(!stableId(id))return null;
 try{
  if(!metadata||metadata.until<Date.now()){const header=await querySheet("select * limit 1");metadata={cols:header.cols||[],until:Date.now()+15*60000};}
  const query=buildIdQuery(metadata.cols,[id]);
  if(query){const rows=sheetRows(await querySheet(query));const match=exactSheetNumber(rows,id);if(match)return match;}
 }catch(e){console.warn("Typed card number lookup failed",String(e));}
 try{await lookupCsvCards([id]);return exactSheetNumber(csvCache?.rows||[],id);}catch(e){console.warn("Raw card number lookup failed",String(e));return null;}
}
export async function lookupTrustedCards(ids:string[]):Promise<Map<string,TrustedCard>>{
  const wanted=[...new Set(ids)].filter(stableId).slice(0,10);
  if(!wanted.length)return new Map();
  let result=new Map<string,TrustedCard>();
  try{
  if(!metadata||metadata.until<Date.now()){
    const header=await querySheet("select * limit 1");
    metadata={cols:header.cols||[],until:Date.now()+15*60000};
  }
  const query=buildIdQuery(metadata.cols,wanted);
  if(!query)throw Error("No stable ID column");
  const table=await querySheet(query);
  const rows=sheetRows(table);
  if(rows.length>=100)throw Error("Ambiguous query");
  result=exactCards(rows,wanted);
  }catch(e){console.warn("Typed sheet lookup unavailable",String(e));}
  const missing=wanted.filter(id=>!result.has(id));
  if(missing.length)try{for(const [id,card] of await lookupCsvCards(missing))result.set(id,card);}catch(e){console.warn("Raw CSV fallback unavailable",String(e));}
  return result;
}
export function trustedRarity(card:TrustedCard){
  return {rookie:card.rookie,autographed:card.autographed,relic:card.relic,patch:card.patch,
    numbered:card.numbered,print_run:card.print_run,insert_card:card.insert_card,
    short_print:card.short_print,variation:card.variation,variant_type:card.variant_type};
}
