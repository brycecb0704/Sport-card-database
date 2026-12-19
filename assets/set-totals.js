/* Set coverage totals. Published totals are separate from loaded catalog counts. */
(function(root){
"use strict";
const number=v=>Number.isFinite(Number(v))&&Number(v)>0?Number(v):0;
function summarize(aliases,loaded,records){
 const rows=[...new Set(aliases)].map(id=>records.get(String(id))).filter(Boolean);
 const saved=rows.reduce((n,r)=>n+number(r.loaded_count),0);
 const published=[...new Set(rows.map(r=>number(r.official_total)).filter(Boolean))];
 const known=Math.max(number(loaded),saved);
 const conflict=published.length>1||(published.length===1&&published[0]<known);
 return {known,total:conflict?null:published[0]||null,conflict,
  source:conflict?"":rows.find(r=>number(r.official_total)&&/^https:\/\/[^\s]+$/i.test(r.source_url||""))?.source_url||""};
}
if(typeof module!=="undefined"&&module.exports){module.exports={summarize};return;}
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=n=>Number(n||0).toLocaleString();
let owner="",records=new Map(),attempted=false,task=null;
function reset(){owner=String(currentUser?.id||"");records=new Map();attempted=false;task=null;}
function ensure(){if(owner!==String(currentUser?.id||""))reset();}
function load(){
 ensure();if(task)return task;if(attempted||!owner)return Promise.resolve(false);
 attempted=true;const user=owner;
 task=(async()=>{try{
  const {data,error}=await supabaseClient.rpc("get_collector_set_totals");
  if(error)throw error;if(owner!==user||String(currentUser?.id||"")!==user)return false;
  records=new Map((Array.isArray(data)?data:[]).map(r=>[String(r.set_id),r]));return true;
 }catch{return false;}finally{if(owner===user)task=null;}})();
 return task;
}
function markup(g,s,types=[],numbers=null){
 ensure();const summary=summarize(g.aliases,s.total,records),missing=Math.max(0,summary.known-s.unique);
 const total=summary.total||summary.known;
 const label=summary.conflict?"Conflicting published totals":summary.total?"Published set total": "Known catalog minimum";
 const pct=total?Math.min(100,100*s.unique/total):0;
 const base=CatalogExplorer.baseReference(g),baseRow=types.find(r=>r.label==="Base / standard"),baseOwned=numbers?.owned??Math.min(base?.total||0,baseRow?.unique||0);
 const missingNumbers=numbers?'<details><summary>Missing base card numbers ('+fmt(numbers.missing.length)+')</summary><p>'+numbers.missing.map(n=>"#"+n).join(", ")+'</p></details>':"";
 const baseHtml=base?'<p><strong>Published base set: '+fmt(baseOwned)+' / '+fmt(base.total)+'</strong> · '+fmt(base.total-baseOwned)+' remaining</p><progress max="'+base.total+'" value="'+baseOwned+'" aria-label="Base set completion"></progress><p><a href="'+esc(base.source)+'" target="_blank" rel="noopener noreferrer">Topps base checklist</a> · Inserts and parallels are additional.</p>':"";
 return '<div class="browse-progress set-master-progress"><div><strong>Set completion</strong><span>'+esc(label)+'</span></div>'+
  '<h3>'+fmt(s.unique)+' owned <small>/ '+fmt(total)+(summary.total?' total':' known minimum')+'</small></h3>'+
  '<progress max="'+Math.max(1,total)+'" value="'+Math.min(total,s.unique)+'" aria-label="Set completion"></progress>'+
  '<p>'+fmt(Math.max(0,total-s.unique))+(summary.total?' remaining':' known missing at minimum')+' · '+fmt(missing)+' loaded entries missing'+
  (summary.total?' · '+pct.toFixed(1)+'% complete':' · Full published total not recorded')+'</p>'+
  baseHtml+missingNumbers+(summary.source?'<p><a href="'+esc(summary.source)+'" target="_blank" rel="noopener noreferrer">Published total source</a></p>':'')+
  '<button type="button" class="btn" data-show-missing>Show missing cards</button></div>';
}
function mountAdmin(){
 const panel=document.getElementById("setTotalsAdmin");if(!panel||!AdminMode.isActive())return;
 const button=panel.querySelector("[data-refresh-totals]"),status=panel.querySelector("[data-totals-status]"),
  form=panel.querySelector("form"),search=panel.querySelector("[data-set-search]"),select=panel.querySelector("select");
 function choices(){
  const q=search.value.trim().toLowerCase();
  const sets=allSupabaseSets.filter(s=>[s.name,s.year,s.brand,s.series].join(" ").toLowerCase().includes(q)).slice(0,100);
  select.innerHTML='<option value="">Choose a set</option>'+sets.map(s=>'<option value="'+esc(s.id)+'">'+esc([s.year,s.brand,s.name,s.series].filter(Boolean).join(" · "))+'</option>').join("");
 }
 choices();search.oninput=choices;
 button.onclick=async()=>{
  if(!AdminMode.isActive())return;button.disabled=true;status.textContent="Refreshing all database set counts…";
  try{const {data,error}=await supabaseClient.rpc("refresh_collector_set_totals");if(error)throw error;
   reset();await load();const refs=CatalogExplorer.setCoverageDiagnostics();status.textContent="Refreshed "+fmt(data?.sets)+" database sets. "+fmt(refs.sourced)+" catalog set groups have published base counts; "+fmt(refs.unknown)+" lack a published base count. Full-set totals require a source.";
  }catch(e){status.textContent="Database refresh failed. Apply migration 024 and confirm Admin Mode is active. Published base counts still display on matching sets. "+String(e.message||e);}
  finally{button.disabled=false;}
 };
 form.onsubmit=async e=>{
  e.preventDefault();if(!AdminMode.isActive())return;
  const id=select.value,total=Number(form.elements.total.value),source=form.elements.source.value.trim();
  if(!id||!Number.isInteger(total)||total<1||!/^https:\/\/[^\s]+$/i.test(source)){status.textContent="Choose a set, positive total and HTTPS source.";return;}
  const submit=form.querySelector("button");submit.disabled=true;
  try{const {error}=await supabaseClient.rpc("admin_set_published_total",{p_set_id:id,p_total:total,p_source:source});if(error)throw error;
   reset();await load();status.textContent="Published total saved.";form.reset();choices();
  }catch(err){status.textContent="Could not save total. "+String(err.message||err);}
  finally{submit.disabled=false;}
 };
}
root.SetTotals={load,markup,mountAdmin,reset,summary:(g,s)=>{ensure();return summarize(g.aliases,s.total,records);}};
})(globalThis);
