// Private read-only export for the owner's Google Apps Script.
// Deploy with --no-verify-jwt; this endpoint authenticates its own dedicated token.
function reply(value:unknown,status=200){return new Response(JSON.stringify(value),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});}
async function equalToken(a:string,b:string){
 const enc=new TextEncoder();
 const x=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(a)));
 const y=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(b)));
 let diff=0;for(let i=0;i<x.length;i++)diff|=x[i]^y[i];return diff===0;
}
Deno.serve(async req=>{
 if(req.method!=="POST")return reply({error:"POST required"},405);
 const token=Deno.env.get("CATALOG_SYNC_TOKEN")||"";
 const supplied=req.headers.get("x-catalog-sync-token")||"";
 if(token.length<32||!supplied||!(await equalToken(token,supplied)))return reply({error:"Unauthorized"},401);
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!key)return reply({error:"Missing configuration"},503);
 let body:Record<string,unknown>;try{body=await req.json();if(!body||typeof body!=="object")throw Error("Invalid body");}catch{return reply({error:"Invalid body"},400);}
 if(body.mode==="report-sync"){
  const status=String(body.status||""),added=Number(body.rows_added);
  if(!["complete","partial","failed"].includes(status)||!Number.isSafeInteger(added)||added<0||added>1000000)return reply({error:"Invalid sync report"},400);
  try{
   const r=await fetch(url+"/rest/v1/catalog_sync_health?on_conflict=singleton",{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify({singleton:true,last_run_at:new Date().toISOString(),status,rows_added:added}),signal:AbortSignal.timeout(10000)});
   return r.ok?reply({success:true}):reply({error:"Sync reporting unavailable; apply migration 016"},502);
  }catch{return reply({error:"Sync reporting unavailable"},502);}
 }
 let cursor=String(body.cursor||"");
 if(cursor&&!/^[0-9a-f-]{36}$/i.test(cursor))return reply({error:"Invalid cursor"},400);
 const q=new URLSearchParams({
  select:"id,card_id,name,year_made,card_number,card_brand,card_series,parallel,variant_type,rookie,autographed,relic,patch,numbered,print_run,insert_card,short_print,variation,barcode,source,source_url,verified,game_catalog_blocked,card_sets(name),sports!inner(name),teams(name)",
  "sports.name":"eq.Baseball",source:"eq.AI identified (unverified)",game_catalog_blocked:"eq.false",order:"id.asc",limit:"200"
 });
 if(cursor)q.set("id","gt."+cursor);
 try{
  const r=await fetch(url+"/rest/v1/cards?"+q,{headers:{apikey:key,Authorization:"Bearer "+key},signal:AbortSignal.timeout(10000)});
  if(!r.ok){console.error("Catalog export query failed",r.status);return reply({error:"Catalog query failed"},502);}
  const rows=await r.json();
  return reply({cards:rows.map((c:Record<string,any>)=>({
    card_id:c.card_id,player_name:c.name,year:c.year_made,brand:c.card_brand,set_name:c.card_sets?.name||c.card_series,series:c.card_series,
    card_number:c.card_number,team:c.teams?.name||"",parallel:c.parallel,variant:c.variant_type,rookie:c.rookie,autograph:c.autographed,
    relic:c.relic,patch:c.patch,numbered:c.numbered,print_run:c.print_run,insert:c.insert_card,short_print:c.short_print,variation:c.variation,
    barcode:c.barcode,source:"AI catalog export",source_url:c.source_url,verified:c.verified
  })),next_cursor:rows.length===200?rows[rows.length-1].id:null});
 }catch(e){console.error("Catalog export",String(e));return reply({error:"Catalog export failed"},502);}
});
