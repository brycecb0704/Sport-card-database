/* Admin checklist input: local parsing and preview, then bounded authorized RPCs. */
(function(root){
"use strict";
const flags=["numbered","rookie","insert_card","patch","relic","autographed","short_print","variation"];
const clean=v=>String(v??"").trim();
function parseCSV(text){
 const records=[];let row=[],cell="",quoted=false;
 const src=String(text).replace(/^\uFEFF/,"");
 for(let i=0;i<src.length;i++){
  const ch=src[i];
  if(quoted){if(ch==='"'&&src[i+1]==='"'){cell+='"';i++;}else if(ch==='"'){quoted=false;}else cell+=ch;continue;}
  if(ch==='"'){if(cell.length)throw Error("Unexpected quote in CSV");quoted=true;}
  else if(ch===","){row.push(cell);cell="";}
  else if(ch==="\n"||ch==="\r"){if(ch==="\r"&&src[i+1]==="\n")i++;row.push(cell);if(row.some(v=>v.trim()))records.push(row);row=[];cell="";}
  else cell+=ch;
 }
 if(quoted)throw Error("Unclosed quoted CSV field");
 row.push(cell);if(row.some(v=>v.trim()))records.push(row);
 if(records.length<2)throw Error("CSV needs headers and at least one card");
 const header=records.shift().map(v=>clean(v).toLowerCase().replace(/[ -]+/g,"_"));
 if(new Set(header).size!==header.length)throw Error("Duplicate CSV headers");
 return records.map((r,i)=>{if(r.length!==header.length)throw Error("CSV row "+(i+2)+" has the wrong number of fields");return Object.fromEntries(header.map((h,j)=>[h,r[j]]));});
}
function parse(text){
 const raw=String(text).replace(/^\uFEFF/,"").trim();
 if(!raw)throw Error("Paste or upload the checklist first");
 if(raw.length>4000000)throw Error("Checklist file is too large");
 const data=raw.startsWith("[")?JSON.parse(raw):parseCSV(raw);
 if(!Array.isArray(data)||data.length<1||data.length>5000)throw Error("Import 1–5,000 cards per file");
 const seen=new Set();
 return data.map((r,i)=>{
  const fail=m=>{throw Error("Row "+(i+1)+": "+m);};
  if(!r||typeof r!=="object"||Array.isArray(r))fail("Expected a card record");
  if(!Object.hasOwn(r,"parallel"))fail("Missing parallel column (use Base or blank for base)");
  const name=clean(r.name??r.player_name),card_number=clean(r.card_number).replace(/^#\s*/,"");
  let parallel=clean(r.parallel),variant_type=clean(r.variant_type??r.variant);
  if(/^(base|base card|regular|standard)$/i.test(parallel))parallel="";
  if(!name||name.length<2||name.length>120||!card_number||card_number.length>36||parallel.length>80||variant_type.length>80)fail("Invalid name, number, parallel or variant");
  if(/\b(unknown|uncertain|unconfirmed|ambiguous)\b/i.test(parallel+" "+variant_type))fail("Resolve the exact variant");
  const rawRun=clean(r.print_run).replace(/^\//,"");
  const print_run=rawRun?Number(rawRun):null;
  if(rawRun&&(!/^[1-9]\d*$/.test(rawRun)||!Number.isSafeInteger(print_run)||print_run>2147483647))fail("Invalid print run");
  const out={name,card_number,parallel,variant_type,print_run};
  for(const flag of flags){
    const value=r[flag]??(flag==="autographed"?r.autograph:flag==="insert_card"?r.insert:undefined);
    if(value===true||/^(true|yes|1|x|y)$/i.test(clean(value)))out[flag]=true;
    else if(value===false||/^(false|no|0|n)?$/i.test(clean(value)))out[flag]=false;
    else fail("Invalid "+flag+" flag");
  }
  if(print_run)out.numbered=true;
  const key=JSON.stringify([name,card_number,parallel,variant_type].map(v=>v.toLowerCase().replace(/\s+/g," ")).concat(print_run));
  if(seen.has(key))fail("Duplicate card identity");
  seen.add(key);return out;
 });
}
if(typeof module!=="undefined"&&module.exports){module.exports={parse,parseCSV};return;}
const esc=v=>clean(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function open(setId,target){
 if(currentProfile?.role!=="admin")return;
 const {data:set,error}=await supabaseClient.from("card_sets").select("*").eq("id",setId).single();
 if(error||!set)throw error||Error("Set not found");
 if(databaseLoadErrors?.length)throw Error("Refresh the catalog successfully before importing. Current catalog data may be incomplete.");
 // This importer is only for missing sets. If the loaded Sheets catalog
 // has the same full identity, stop instead of creating parallel catalog IDs.
 const sport=allSports.find(s=>String(s.id)===String(set.sport_id))?.name||"";
 const key=CatalogExplorer.setIdentity({...set,card_id:set.id,sport});
 const duplicate=allSets.some(s=>String(s.card_set_id||s.id)!==String(set.id)&&CatalogExplorer.setIdentity({...s,card_id:s.card_set_id||s.id})===key);
 if(duplicate)throw Error("A matching set is already in the catalog. Reconcile it before importing a new checklist.");
 if(!sport)throw Error("Resolve the set sport before importing.");
 const old=document.getElementById("collectorChecklistImport");if(old)old.remove();
 const panel=document.createElement("section");panel.id="collectorChecklistImport";panel.className="game-panel collector-checklist-import";
 panel.innerHTML=`<div class="game-section-title"><h3>Import set checklist</h3><button type="button" class="btn" data-close>Close</button></div><strong>${esc([set.year,set.brand,set.name,set.series!==set.name?set.series:"",sport].filter(Boolean).join(" · "))}</strong>
 <p class="muted">Upload an authorized CSV or JSON checklist. Required fields: name, card_number, parallel. Optional: variant_type, print_run and rarity flags. Use one row per exact variant. No ownership is created.</p>
 <label>Checklist source (HTTPS)<input data-source class="field" type="url" placeholder="https://..." maxlength="1000"></label>
 <label>Checklist file<input data-file class="field" type="file" accept=".csv,.json,text/csv,application/json"></label>
 <label>Or paste CSV / JSON<textarea data-text class="field" rows="6" placeholder="name,card_number,parallel,print_run,rookie&#10;Player A,1,Base,,true&#10;Player A,1,Gold,99,true"></textarea></label>
 <div class="collector-review-actions"><button type="button" class="btn" data-preview>Preview checklist</button><button type="button" class="btn btn-primary" data-import disabled>Import reviewed cards</button></div><div data-preview-results></div><p data-status role="status"></p>`;
 target.prepend(panel);
 const $=sel=>panel.querySelector(sel),input=$("[data-text]"),source=$("[data-source]"),file=$("[data-file]"),status=$("[data-status]"),preview=$("[data-preview-results]"),run=$("[data-import]");
 let rows=null,busy=false,offset=0,totals={inserted:0,confirmed:0,unchanged:0},snapshotSource="";
 function reset(){rows=null;offset=0;totals={inserted:0,confirmed:0,unchanged:0};snapshotSource="";run.disabled=true;run.textContent="Import reviewed cards";preview.innerHTML="";}
 input.oninput=reset;source.oninput=reset;
 file.onchange=async()=>{reset();try{const selected=file.files?.[0];if(!selected)return;if(selected.size>4000000)throw Error("File exceeds 4 MB");input.value=await selected.text();status.textContent="File loaded. Preview before importing.";}catch(e){status.textContent=String(e.message||e);}};
 $("[data-close]").onclick=()=>{if(!busy)panel.remove();};
 $("[data-preview]").onclick=()=>{
  reset();try{
   if(!/^https:\/\/[^\s]+$/i.test(source.value.trim()))throw Error("Enter the original HTTPS checklist source");
   rows=parse(input.value);snapshotSource=source.value.trim();
   preview.innerHTML='<p><strong>'+rows.length.toLocaleString()+' exact card rows ready for review.</strong> Previewing the first '+Math.min(12,rows.length)+'.</p><div class="browse-checklist">'+rows.slice(0,12).map(r=>'<div class="browse-check-row"><span class="browse-number">#'+esc(r.card_number)+'</span><div class="browse-card-link"><strong>'+esc(r.name)+'</strong><span>'+esc([r.parallel||"Base",r.variant_type,r.print_run?"/"+r.print_run:""].filter(Boolean).join(" · "))+'</span></div></div>').join("")+'</div>';
   run.disabled=false;status.textContent="Check the source, card numbers, exact variants and flags before approving.";
  }catch(e){status.textContent=String(e.message||e);}
 };
 run.onclick=async()=>{
  if(busy||!rows||currentProfile?.role!=="admin")return;
  if(!confirm("Approve the reviewed checklist rows for this set? Existing verified cards will not be overwritten. Imports run in batches of 100."))return;
  busy=true;const user=String(currentUser?.id||"");panel.querySelectorAll("button,input,textarea").forEach(e=>e.disabled=true);
  try{
   while(offset<rows.length){
    if(String(currentUser?.id||"")!==user||currentProfile?.role!=="admin")throw Error("Session changed");
    const batch=rows.slice(offset,offset+100);
    const {data,error}=await supabaseClient.rpc("admin_import_set_checklist",{p_set_id:set.id,p_source_url:snapshotSource,p_rows:batch});
    if(error)throw error;if(Number(data?.processed)!==batch.length)throw Error("Unexpected import response; retry safely");
    for(const key of Object.keys(totals))totals[key]+=Number(data[key])||0;
    offset+=batch.length;
    status.textContent="Processed "+offset+" / "+rows.length+" · New "+totals.inserted+" · Confirmed "+totals.confirmed+" · Existing "+totals.unchanged;
   }
   status.textContent+=". Import finished. Compare the set against the source and resolve the request when the entire checklist is reviewed.";
   run.textContent="Import complete";
   // Refresh data so newly imported cards and preserved ownership appear together.
   await loadDatabase();renderAllScreens();
  }catch(e){status.textContent="Stopped at "+offset+" / "+rows.length+" ("+totals.inserted+" new, "+totals.confirmed+" confirmed, "+totals.unchanged+" existing). "+String(e.message||e)+". Earlier batches are saved. Retry safely or correct the source and preview again.";run.textContent="Resume import";}
  finally{busy=false;panel.querySelectorAll("button,input,textarea").forEach(e=>e.disabled=false);run.disabled=offset>=rows.length;}
 };
 panel.scrollIntoView({block:"start"});
}
root.ChecklistImport={parse,open};
})(globalThis);
