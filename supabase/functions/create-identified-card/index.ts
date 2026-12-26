// Secure, deduplicated shared-card creation from a reviewed AI identification.
// Unverified AI details are never represented as verified catalog facts.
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
async function querySheet(query:string,timeout=7000):Promise<SheetTable>{
  const url=new URL("https://docs.google.com/spreadsheets/d/"+SHEET_ID+"/gviz/tq");
  url.searchParams.set("tqx","out:json");url.searchParams.set("sheet","Cards");url.searchParams.set("tq",query);
  const response=await fetch(url,{signal:AbortSignal.timeout(timeout)});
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
const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,apikey,x-client-info,content-type","Access-Control-Allow-Methods":"POST,OPTIONS"};
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{...cors,"Content-Type":"application/json"}});
const clean=(v:unknown,max=160)=>String(v??"").trim().replace(/\s+/g," ").slice(0,max);
const norm=(v:unknown)=>clean(v).normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
const key=(...parts:unknown[])=>parts.map(norm).join("|");
const uuid=()=>crypto.randomUUID();
const bool=(v:unknown)=>v===true||/^(yes|true|1|y)$/i.test(String(v??"").trim());
const printRun=(v:unknown)=>{const n=Number(v);return Number.isSafeInteger(n)&&n>0&&n<=2147483647?n:null;};

const baselineBaseballTeams:string[]=["Arizona Diamondbacks","Atlanta Braves","Baltimore Orioles","Boston Red Sox","Chicago Cubs","Chicago White Sox","Cincinnati Reds","Cleveland Guardians","Colorado Rockies","Detroit Tigers","Houston Astros","Kansas City Royals","Los Angeles Angels|Angels","Los Angeles Dodgers|LA Dodgers|Dodgers","Miami Marlins","Milwaukee Brewers","Minnesota Twins","New York Mets|Mets","New York Yankees|Yankees","Oakland Athletics|Athletics","Philadelphia Phillies","Pittsburgh Pirates","San Diego Padres|Padres","San Francisco Giants","Seattle Mariners","St. Louis Cardinals|St Louis Cardinals|Cardinals|St. Louis|St Louis","Tampa Bay Rays","Texas Rangers","Toronto Blue Jays","Washington Nationals","Brooklyn Dodgers","Cleveland Indians","California Angels","Anaheim Angels","Montreal Expos|Montréal Expos","New York Giants","Milwaukee Braves","Florida Marlins","St. Louis Browns|St Louis Browns|Browns","Tampa Bay Devil Rays","Philadelphia Athletics","Washington Senators","Kansas City Athletics","Homestead Grays","New York Mets","Yomiuri Giants|Tokyo Yomiuri Giants","Hanshin Tigers","Yokohama DeNA BayStars|DeNA BayStars","Hiroshima Toyo Carp|Hiroshima Carp","Tokyo Yakult Swallows|Yakult Swallows","Chunichi Dragons","Fukuoka SoftBank Hawks|SoftBank Hawks","Hokkaido Nippon-Ham Fighters|Nippon-Ham Fighters","Chiba Lotte Marines|Lotte Marines","Tohoku Rakuten Golden Eagles|Rakuten Golden Eagles","Saitama Seibu Lions|Seibu Lions","Orix Buffaloes","Japan National Team|Team Japan","LSU Tigers|LSU|Louisiana State Tigers","Texas Longhorns|Texas","Florida Gators|Florida","Tennessee Volunteers|Tennessee","Vanderbilt Commodores|Vanderbilt","Arkansas Razorbacks|Arkansas","Ole Miss Rebels|Ole Miss","Mississippi State Bulldogs|Mississippi State","Alabama Crimson Tide|Alabama","Auburn Tigers|Auburn","Georgia Bulldogs|Georgia","Kentucky Wildcats|Kentucky","South Carolina Gamecocks|South Carolina","Texas A&M Aggies|Texas A&M","Missouri Tigers|Missouri","Oklahoma Sooners|Oklahoma","Florida State Seminoles|Florida State","Miami Hurricanes|Miami (FL)","Clemson Tigers|Clemson","Virginia Cavaliers|Virginia","North Carolina Tar Heels|North Carolina","Wake Forest Demon Deacons|Wake Forest","Duke Blue Devils|Duke","Georgia Tech Yellow Jackets|Georgia Tech","Louisville Cardinals|Louisville","NC State Wolfpack|NC State","East Carolina Pirates|East Carolina","Stanford Cardinal|Stanford","UCLA Bruins|UCLA","USC Trojans|USC","Oregon Ducks|Oregon","Oregon State Beavers|Oregon State","Arizona Wildcats|Arizona","Arizona State Sun Devils|Arizona State","Cal State Fullerton Titans|Cal State Fullerton","UC Santa Barbara Gauchos|UC Santa Barbara","Texas Tech Red Raiders|Texas Tech","TCU Horned Frogs|TCU","Baylor Bears|Baylor","Oklahoma State Cowboys|Oklahoma State","Nebraska Cornhuskers|Nebraska","Michigan Wolverines|Michigan","Michigan State Spartans|Michigan State","Ohio State Buckeyes|Ohio State","Indiana Hoosiers|Indiana","Illinois Fighting Illini|Illinois","Maryland Terrapins|Maryland","Penn State Nittany Lions|Penn State","Notre Dame Fighting Irish|Notre Dame","Coastal Carolina Chanticleers|Coastal Carolina","Dallas Baptist Patriots|Dallas Baptist","Rice Owls|Rice","Houston Cougars|Houston","Louisiana Ragin' Cajuns|Louisiana","Cal Bears|California Golden Bears"];
const baselineOtherTeams:Record<string,string[]>={"football":["Dallas Cowboys","Kansas City Chiefs","Philadelphia Eagles","Green Bay Packers","San Francisco 49ers","Buffalo Bills","Chicago Bears","New York Giants","New York Jets","Pittsburgh Steelers","Baltimore Ravens","Cincinnati Bengals","Detroit Lions","Minnesota Vikings","Denver Broncos","Los Angeles Rams","Los Angeles Chargers","Seattle Seahawks","Miami Dolphins","New England Patriots","Tampa Bay Buccaneers","Houston Texans","Atlanta Falcons","New Orleans Saints","Carolina Panthers","Jacksonville Jaguars","Indianapolis Colts","Tennessee Titans","Cleveland Browns","Las Vegas Raiders","Arizona Cardinals","Washington Commanders","New York Jets"],"basketball":["Los Angeles Lakers","Boston Celtics","Chicago Bulls","Golden State Warriors","New York Knicks","Miami Heat","Dallas Mavericks","Denver Nuggets","Philadelphia 76ers","Milwaukee Bucks","Phoenix Suns","San Antonio Spurs","Los Angeles Clippers","Indiana Pacers","Cleveland Cavaliers","Oklahoma City Thunder","Houston Rockets","Orlando Magic","Minnesota Timberwolves","Memphis Grizzlies","Brooklyn Nets","Toronto Raptors","Detroit Pistons","Atlanta Hawks","Charlotte Hornets","Washington Wizards","Portland Trail Blazers","Utah Jazz","Sacramento Kings","New Orleans Pelicans"],"hockey":["Boston Bruins","Chicago Blackhawks","Detroit Red Wings","Toronto Maple Leafs","Montreal Canadiens","New York Rangers","Pittsburgh Penguins","Edmonton Oilers","Colorado Avalanche","Vegas Golden Knights","Tampa Bay Lightning","Dallas Stars","Florida Panthers","Washington Capitals","Carolina Hurricanes","Los Angeles Kings","Vancouver Canucks","Calgary Flames","Ottawa Senators","Winnipeg Jets","Philadelphia Flyers","New Jersey Devils","New York Islanders","St. Louis Blues","Nashville Predators","Seattle Kraken","Minnesota Wild","Buffalo Sabres","Anaheim Ducks","San Jose Sharks","Columbus Blue Jackets","Utah Mammoth"],"soccer":["Manchester United","Manchester City","Liverpool","Arsenal","Chelsea","Tottenham Hotspur|Tottenham","Newcastle United","Aston Villa","Everton","West Ham United","Real Madrid","Barcelona|FC Barcelona","Atletico Madrid","Bayern Munich","Borussia Dortmund","Paris Saint-Germain|PSG","Inter Milan","AC Milan","Juventus","Napoli","Ajax","Benfica","Porto","Celtic","Rangers","Inter Miami CF|Inter Miami","LA Galaxy","Los Angeles FC","Seattle Sounders FC","Japan National Team|Team Japan"]};
const baselineCollegeTeams=baselineBaseballTeams.slice(baselineBaseballTeams.findIndex(x=>x.startsWith("LSU Tigers")));
const baselineTeamKey=(v:unknown)=>clean(v,240).normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g,"").replace(/[.'’]/g,"").replace(/[^\p{L}\p{N}&]+/gu," ").trim();
const baselineTeamMaps=new Map<string,Map<string,string>>();
for(const [sportName,teams] of Object.entries({baseball:baselineBaseballTeams,...baselineOtherTeams}) as [string,string[]][]){
 const map=new Map<string,string>();
 for(const entry of [...teams,...(["football","basketball"].includes(sportName)?baselineCollegeTeams:[])]){const [name,...aliases]=entry.split("|");for(const v of [name,...aliases])map.set(baselineTeamKey(v),name);}
 baselineTeamMaps.set(sportName,map);
}
function canonicalTeam(value:unknown,sportName:unknown){
 const map=baselineTeamMaps.get(norm(sportName));if(!map)return "";
 const keyValue=baselineTeamKey(value),exact=map.get(keyValue);if(exact)return exact;
 if(!/^\d/.test(keyValue))return "";
 const hits=[...map].filter(([alias])=>alias.length>=4&&keyValue.includes(alias)).sort((a,b)=>b[0].length-a[0].length);
 if(!hits.length)return "";
 const longest=hits[0][0].length,names=new Set(hits.filter(([alias])=>alias.length===longest).map(([,name])=>name));
 return names.size===1?[...names][0]:"";
}
const variant=(v:unknown)=>/^(base|base card|regular|standard)$/.test(norm(v))?"":norm(v);
Deno.serve(async request=>{
  if(request.method==="OPTIONS")return new Response("ok",{headers:cors});
  if(request.method!=="POST")return json({error:"POST required"},405);
  const url=Deno.env.get("SUPABASE_URL"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const token=request.headers.get("Authorization");
  if(!url||!service)return json({error:"Service configuration unavailable"},503);
  if(!token?.startsWith("Bearer "))return json({error:"Sign in required"},401);
  const adminHeaders={apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"};
  const get=async(path:string)=>{const r=await fetch(url+"/rest/v1/"+path,{headers:adminHeaders});if(!r.ok){const detail=await r.text();console.error("Catalog read failed",path.split("?")[0],r.status,detail.slice(0,400));throw Error("Catalog database read failed (HTTP "+r.status+").");}return await r.json();};
  const post=async(path:string,body:unknown)=>{const r=await fetch(url+"/rest/v1/"+path,{method:"POST",headers:{...adminHeaders,Prefer:"return=representation"},body:JSON.stringify(body)});return {ok:r.ok,status:r.status,rows:r.ok?await r.json():[],detail:r.ok?"":await r.text()};};
  const patch=async(path:string,body:unknown)=>{const r=await fetch(url+"/rest/v1/"+path,{method:"PATCH",headers:{...adminHeaders,Prefer:"return=representation"},body:JSON.stringify(body)});return {ok:r.ok,rows:r.ok?await r.json():[]};};
  async function resolveCardTeam(value:unknown,sportId:string|null,sportName:unknown){
    const name=canonicalTeam(value,sportName);
    if(!sportId||!name)return null;
    const escaped=name.replace(/[\\%_]/g,ch=>"\\"+ch);
    const find=async()=>{
      const rows=await get("teams?sport_id=eq."+encodeURIComponent(sportId)+"&name=ilike."+encodeURIComponent(escaped)+"&select=id,name&limit=100");
      return rows.find((r:Record<string,unknown>)=>norm(r.name)===norm(name))?.id??null;
    };
    const found=await find();if(found)return found;
    // Only names resolved from the sport baseline may enter the shared table.
    const made=await post("teams",{name,sport_id:sportId});
    if(made.ok)return made.rows[0]?.id??null;
    return await find();
  }
  async function resolveBridgeSet(set:string,year:number,brand:string,series:string,sport:string,sportId:string|null,userId:string){
    if(!set)return null;
    const setKey=key(set,year,sport,brand,series);
    let sets=await get("card_sets?identity_key=eq."+encodeURIComponent(setKey)+"&select=id&limit=1");
    let setId:string|null=sets[0]?.id??null;
    if(!setId){
      const existingSets=await get("card_sets?name=ilike."+encodeURIComponent(set)+"&year=eq."+year+"&select=id,name,brand,series,sport_id&limit=100");
      setId=existingSets.find((item:Record<string,unknown>)=>norm(item.name)===norm(set)&&norm(item.brand)===norm(brand)&&
        norm(item.series)===norm(series)&&String(item.sport_id??"")===String(sportId??""))?.id??null;
    }
    if(!setId){
      const made=await post("card_sets",{name:set,year,brand:brand||null,series:series||null,
        sport_id:sportId,identity_key:setKey,source:"Google Sheets bridge",verified:false,created_by:userId});
      if(made.ok)setId=made.rows[0]?.id??null;
      else {
        sets=await get("card_sets?identity_key=eq."+encodeURIComponent(setKey)+"&select=id&limit=1");
        setId=sets[0]?.id??null;
      }
    }
    return setId;
  }
  try{
    const auth=await fetch(url+"/auth/v1/user",{headers:{apikey:service,Authorization:token}});
    if(!auth.ok)return json({error:"Invalid session"},401);
    const user=await auth.json();
    if(!user?.id||typeof user.id!=="string")return json({error:"Invalid session"},401);
    const payload=await request.json();
    // Admin-only, bounded backfill. The client supplies only a pagination cursor,
    // never card facts or a list of IDs to mark trusted.
    if(payload?.mode==="sync-game-catalog"){
      const check=await fetch(url+"/rest/v1/rpc/is_catalog_admin",{method:"POST",headers:{apikey:service,Authorization:token,"Content-Type":"application/json"},body:"{}"});
      if(!check.ok||await check.json()!==true)return json({error:"Active Admin Mode required"},403);
      const cursor=clean(payload.cursor,36);
      if(cursor&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursor))return json({error:"Invalid sync cursor"},422);
      const rows=await get("cards?source=eq."+encodeURIComponent("Google Sheets bridge")+"&game_catalog_blocked=eq.false&or=(and(verified.eq.false,game_catalog_trusted.eq.false),team_id.is.null)"+
        "&select=id,card_id,name,year_made,card_number,card_brand,card_series,parallel,sport_id,team_id,verified,game_catalog_trusted,card_set_id,updated_at,card_sets(name,year,brand,series,sport_id)&order=id.asc&limit=10"+
        (cursor?"&id=gt."+encodeURIComponent(cursor):""));
      if(!rows.length)return json({success:true,processed:0,trusted:0,skipped:0,next_cursor:null});
      let matches:Map<string,TrustedCard>;
      try{matches=await lookupTrustedCards(rows.map((row:Record<string,unknown>)=>String(row.card_id)));}
      catch(error){console.warn("Master catalog verification unavailable",error);return json({error:"Master sheet is unavailable; no cards were changed. Retry the same page."},503);}
      const sports=await get("sports?name=ilike.Baseball&select=id,name&limit=30");
      const sportId=sports.find((item:Record<string,unknown>)=>norm(item.name)==="baseball")?.id??null;
      if(!sportId)return json({error:"Baseball sport is missing from the shared database."},422);
      let trusted=0,skipped=0,failed=0;
      for(const existing of rows){
        const canonical=matches.get(String(existing.card_id));
        const same=canonical&&norm(existing.name)===norm(canonical.name)&&Number(existing.year_made)===canonical.year_made&&
          norm(existing.card_number)===norm(canonical.card_number)&&norm(existing.card_brand)===norm(canonical.card_brand)&&
          norm(existing.card_series)===norm(canonical.card_series)&&variant(existing.parallel)===variant(canonical.parallel)&&
          (!existing.sport_id||String(existing.sport_id)===String(sportId));
        if(!canonical||!same){skipped++;continue;}
        let setId=existing.card_set_id;
        if(setId){
          const set=existing.card_sets;
          if(!set||norm(set.name)!==norm(canonical.set_name)||Number(set.year)!==canonical.year_made||
            norm(set.brand)!==norm(canonical.card_brand)||norm(set.series)!==norm(canonical.card_series)||
            String(set.sport_id??"")!==String(sportId)){skipped++;continue;}
        }else{
          setId=await resolveBridgeSet(canonical.set_name,canonical.year_made,canonical.card_brand,canonical.card_series,canonical.sport,sportId,user.id);
        }
        if(!setId){skipped++;continue;}
        const teamId=existing.team_id||await resolveCardTeam(canonical.team,sportId,canonical.sport);
        const needsTrust=!existing.verified&&!existing.game_catalog_trusted;
        if(!needsTrust&&!teamId){skipped++;continue;}
        const changes:Record<string,unknown>={};
        if(!existing.team_id&&teamId)changes.team_id=teamId;
        if(needsTrust)Object.assign(changes,trustedRarity(canonical),{sport_id:sportId,card_set_id:setId,game_catalog_trusted:true});
        if(!Object.keys(changes).length){skipped++;continue;}
        const saved=await patch("cards?id=eq."+encodeURIComponent(existing.id)+"&game_catalog_blocked=eq.false&updated_at=eq."+encodeURIComponent(existing.updated_at),changes);
        if(saved.ok&&saved.rows.length)trusted++;else failed++;
      }
      return json({success:true,processed:rows.length,trusted,skipped,failed,next_cursor:rows.length===10?rows[rows.length-1].id:null});
    }
    if(payload?.mode==="admin-set-team"){
      const check=await fetch(url+"/rest/v1/rpc/is_catalog_admin",{method:"POST",headers:{apikey:service,Authorization:token,"Content-Type":"application/json"},body:"{}"});
      if(!check.ok||await check.json()!==true)return json({error:"Active Admin Mode required"},403);
      const id=clean(payload.card?.id,36);
      if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return json({error:"Invalid card ID"},422);
      const rows=await get("cards?id=eq."+encodeURIComponent(id)+"&select=id,sport_id,updated_at&limit=1");
      if(!rows[0]?.sport_id)return json({error:"Card needs a sport before setting its team"},422);
      const sportRows=await get("sports?id=eq."+encodeURIComponent(rows[0].sport_id)+"&select=name&limit=1");
      const team=await resolveCardTeam(payload.card?.team,rows[0].sport_id,sportRows[0]?.name||"");
      if(clean(payload.card?.team)&&!team)return json({error:"Team is not in the approved baseline for this sport"},422);
      const saved=await patch("cards?id=eq."+encodeURIComponent(id)+"&updated_at=eq."+encodeURIComponent(rows[0].updated_at),{team_id:team});
      if(!saved.ok||!saved.rows.length)return json({error:"Card changed or team could not be saved"},409);
      const teams=team?await get("teams?id=eq."+encodeURIComponent(team)+"&select=id,name&limit=1"):[];
      return json({success:true,card:saved.rows[0],team:teams[0]||null});
    }
    const card=payload?.card;
    if(!card||typeof card!=="object")return json({error:"Card details required"},400);
    // Store incomplete batch scans immediately as unverified cards. The
    // request ID makes retries idempotent and missing facts stay null.
    // Bridge existing Google Sheets catalog IDs without permitting clients
    // to write arbitrary shared card rows directly.
    // A repair is an optional, separate request. Ownership creation never waits
    // on a full spreadsheet export or on repairing a pre-existing row.
    if(payload?.mode==="repair-number"){
      const catalogId=clean(card.card_id,180);
      if(!stableId(catalogId))return json({error:"Invalid catalog ID"},422);
      const found=await get("cards?card_id=eq."+encodeURIComponent(catalogId)+"&select=*&limit=1");
      const existing=found[0];
      if(!existing)return json({error:"Catalog record not found"},404);
      if(clean(existing.card_number,36)||existing.game_catalog_blocked||!["Google Sheets bridge","Cardboard Checklist"].includes(String(existing.source)))return json({success:true,repaired:false,card:existing});
      const canonical=await lookupSheetNumber(catalogId);
      if(canonical&&norm(existing.name)===norm(canonical.name)&&Number(existing.year_made)===canonical.year_made&&(!existing.card_brand||norm(existing.card_brand)===norm(canonical.card_brand))){
        const updated=await patch("cards?id=eq."+encodeURIComponent(existing.id)+"&updated_at=eq."+encodeURIComponent(existing.updated_at)+"&game_catalog_blocked=eq.false",{card_number:canonical.card_number});
        if(updated.ok&&updated.rows.length===1)return json({success:true,repaired:true,card:updated.rows[0]});
      }
      return json({success:true,repaired:false,card:existing});
    }
    if(payload?.mode==="bridge"){
      const catalogId=clean(card.card_id,180);
      if(!catalogId||!/^[-a-zA-Z0-9_:.]+$/.test(catalogId))return json({error:"Invalid catalog ID"},422);
      const found=await get("cards?card_id=eq."+encodeURIComponent(catalogId)+"&select=*&limit=1");
      if(found[0])return json({success:true,created:false,card:found[0]});
      let canonical:TrustedCard|null=null;
      // Fast exact-ID lookup only. Never download the entire catalog in an add
      // request. If Google is slow, save the previously loaded row as unverified.
      try{
        if(!metadata||metadata.until<Date.now()){
          const header=await querySheet("select * limit 1",1800);
          metadata={cols:header.cols||[],until:Date.now()+15*60000};
        }
        const query=buildIdQuery(metadata.cols,[catalogId]);
        if(query)canonical=exactCards(sheetRows(await querySheet(query,1800)),[catalogId]).get(catalogId)??null;
      }catch(error){console.warn("Optional master lookup failed; saving unverified bridge",String(error));}
      const facts=canonical||card;
      const name=clean(facts.name,120),number=clean(facts.card_number,36),brand=clean(facts.card_brand,80);
      const year=Number(facts.year_made),sport=clean(facts.sport,50);
      const set=clean(facts.set_name,120),series=clean(facts.card_series,120)||set;
      if(!name||!Number.isInteger(year)||year<1880||year>new Date().getUTCFullYear()+2)
        return json({error:"Catalog card needs a name and valid year"},422);
      let sportId:string|null=null;
      if(sport){
        const sports=await get("sports?name=ilike."+encodeURIComponent(sport)+"&select=id,name&limit=30");
        sportId=sports.find((item:Record<string,unknown>)=>norm(item.name)===norm(sport))?.id??null;
      }
      const setId=await resolveBridgeSet(set,year,brand,series,sport,sportId,user.id);
      const identity=key("sheets-bridge",catalogId);
      const teamId=await resolveCardTeam(facts.team||card.team,sportId,sport);
      const row={card_id:catalogId,name,team_id:teamId,card_number:number||null,year_made:year,card_brand:brand||null,
        sport_id:sportId,card_set_id:setId,card_series:series||null,
        parallel:clean(facts.parallel,80)||null,
        ...(canonical&&sportId&&setId?{...trustedRarity(canonical),game_catalog_trusted:true}:{}),
        identity_key:identity,source:"Google Sheets bridge",verified:false,created_by:user.id};
      const created=await post("cards",row);
      if(created.ok)return json({success:true,created:true,card:created.rows[0]});
      const retry=await get("cards?card_id=eq."+encodeURIComponent(catalogId)+"&select=*&limit=1");
      if(retry[0])return json({success:true,created:false,card:retry[0]});
      console.error("Bridge create failed",created.status,created.detail.slice(0,300));
      let code="";try{code=String(JSON.parse(created.detail).code||"");}catch{}
      return json({error:"Unable to save the catalog link (database HTTP "+created.status+(code?", "+code:"")+").",stage:"catalog_insert"},502);
    }
    const name=clean(card.name??card.player??card.player_name,120);
    const year=Number(card.year_made??card.year);
    const number=clean(card.card_number??card.number,36);
    const brand=clean(card.card_brand??card.brand,80);
    const set=clean(card.set_name??card.set??card.card_series??card.series,120);
    const series=clean(card.card_series??card.series??set,120);
    const parallel=clean(card.parallel??card.variant_type,80);
    const run=printRun(card.print_run);
    if (/\b(unknown|uncertain|unconfirmed|ambiguous)\b/i.test(parallel)) return json({error:"Exact variant must be identified before creating a shared card."},422);
    const sport=clean(card.sport,50);
    if(!name||!Number.isInteger(year)||year<1880||year>new Date().getUTCFullYear()+2||!number||!brand||!set||!sport)
      return json({error:"Identification needs player, sport, year, brand, set and card number before a shared card can be created."},422);
    const sports=await get("sports?name=ilike."+encodeURIComponent(sport)+"&select=id,name&limit=30");
    const sportId=sports.find((row:Record<string,unknown>)=>norm(row.name)===norm(sport))?.id??null;
    const existing=await get("cards?year_made=eq."+year+"&card_number=eq."+encodeURIComponent(number)+"&select=*&limit=200");
    const matchingSets=await get("card_sets?name=ilike."+encodeURIComponent(set)+"&year=eq."+year+"&select=id,name,year,brand,series,sport_id&limit=100");
    const matchingSetIds=new Set(matchingSets.filter((row:Record<string,unknown>)=>
      norm(row.name)===norm(set)&&norm(row.brand)===norm(brand)&&
      norm(row.series)===norm(series)&&String(row.sport_id??"")===String(sportId??"")
    ).map((row:Record<string,unknown>)=>String(row.id)));
    const candidates=existing.filter((c:Record<string,unknown>)=>
      norm(c.name)===norm(name)&&norm(c.card_brand)===norm(brand)&&
      norm(c.card_series)===norm(series)&&variant(c.parallel)===variant(parallel)&&
      (!run||!Number(c.print_run)||Number(c.print_run)===run)&&
      (!sportId||!c.sport_id||String(c.sport_id)===String(sportId)));
    const exact=candidates.find((c:Record<string,unknown>)=>
      Boolean(c.card_set_id&&matchingSetIds.has(String(c.card_set_id)))&&(!run||Number(c.print_run)===run));
    if(exact){
      if(!exact.team_id&&card.team){
        const teamId=await resolveCardTeam(card.team,sportId,sport);
        if(teamId){
          const saved=await patch("cards?id=eq."+encodeURIComponent(exact.id)+"&team_id=is.null&updated_at=eq."+encodeURIComponent(exact.updated_at),{team_id:teamId});
          if(saved.ok&&saved.rows[0])return json({success:true,created:false,card:saved.rows[0]});
        }
      }
      return json({success:true,created:false,card:exact});
    }
    // Older Sheets bridge rows may not have a set UUID. Never silently
    // create a near-identical AI record when an existing card is plausible.
    if(candidates.length)return json({error:"A similar card already exists in the catalog. Review its set and parallel before adding a new shared card.",possible_duplicates:candidates.slice(0,5).map((c:Record<string,unknown>)=>({card_id:c.card_id,name:c.name,year_made:c.year_made,card_number:c.card_number}))},409);
    // Create or reuse shared set. Concurrent requests resolve via unique identity_key.
    const setKey=key(set,year,sport,brand,series);
    let sets=await get("card_sets?identity_key=eq."+encodeURIComponent(setKey)+"&select=id&limit=1");
    let setId=sets[0]?.id??[...matchingSetIds][0]??null;
    if(!setId){
      const result=await post("card_sets",{name:set,year,brand,series,sport_id:sportId,identity_key:setKey,source:"AI identified (unverified)",verified:false,created_by:user.id});
      if(result.ok)setId=result.rows[0]?.id;
      else {
        sets=await get("card_sets?identity_key=eq."+encodeURIComponent(setKey)+"&select=id&limit=1");
        setId=sets[0]?.id??null;
      }
    }
    if(!setId)return json({error:"Unable to resolve the shared set. Try again."},502);
    const teamId=await resolveCardTeam(card.team??card.team_name,sportId,sport);
    const identity=key("ai-card",name,year,brand,set,series,number,variant(parallel),sport)+(run?"|run-"+run:"");
    const slug="ai-"+identity.replace(/[^a-z0-9]+/g,"-").slice(0,110)+"-"+uuid().slice(0,8);
    const record={card_id:slug,name,team_id:teamId,card_number:number,card_set_id:setId,sport_id:sportId,year_made:year,card_brand:brand,card_series:series,parallel:parallel||null,variant_type:clean(card.variant_type,80)||null,
      print_run:run,numbered:bool(card.numbered)||run!==null,rookie:bool(card.rookie),autographed:bool(card.autographed),
      relic:bool(card.relic),patch:bool(card.patch),insert_card:bool(card.insert_card),short_print:bool(card.short_print),variation:bool(card.variation),
      identity_key:identity,source:"AI identified (unverified)",verified:false,created_by:payload?.origin==="batch"?null:user.id};
    const inserted=await post("cards",record);
    if(inserted.ok)return json({success:true,created:true,card:inserted.rows[0]});
    // Identity-key uniqueness is the final concurrency guard.
    const conflict=await get("cards?identity_key=eq."+encodeURIComponent(identity)+"&select=*&limit=1");
    if(conflict[0])return json({success:true,created:false,card:conflict[0]});
    console.error("Card create failed",inserted.status,inserted.detail.slice(0,300));
    let code="";try{code=String(JSON.parse(inserted.detail).code||"");}catch{}
    return json({error:"Could not save the new shared card (database HTTP "+inserted.status+(code?", "+code:"")+").",stage:"catalog_insert"},502);
  }catch(error){console.error("create-identified-card",error);return json({error:error instanceof Error&&error.message.startsWith("Catalog database read failed")?error.message:"Unable to process the identified card. Check the creation function logs.",stage:"catalog_processing"},500);}
});
