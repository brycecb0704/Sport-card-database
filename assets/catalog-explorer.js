/* Catalog explorer: derived from the existing shared catalog, never duplicates it. */
(function(root){
"use strict";
const str=v=>String(v??"").trim(),norm=v=>str(v).toLowerCase().replace(/\s+/g," ");
const text=v=>str(v).normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
const id=c=>str(c?.card_id||c?.id);
const truth=v=>v===true||/^(true|yes|1|x|y)$/i.test(str(v));
const year=c=>str(c.year_made??c.year);
const brand=c=>str(c.card_brand||c.brand);
const series=c=>str(c.card_series||c.series);
const sport=c=>str(c.sport||c.sport_name);
const setName=c=>str(c.set_name||c.name);
const positive=v=>Number.isFinite(Number(v))&&Number(v)>0?Number(v):0;
const tokens=q=>text(q).split(/\s+/).filter(Boolean);
const matches=(q,hay)=>tokens(q).every(t=>text(hay).includes(t));
function setIdentity(c){
 const parts=[sport(c),year(c),brand(c),setName(c),series(c)||setName(c)];
 // Do not merge incomplete identities from different sources.
 return parts.every(Boolean)?"set:"+JSON.stringify(parts.map(norm)):"id:"+id(c);
}
function cardSetIdentity(c){
 return setIdentity({card_id:c.card_set_id||("unassigned:"+id(c)),sport:sport(c),year_made:year(c),card_brand:brand(c),name:c.set_name,card_series:series(c)});
}
function subjectName(c){
 // A blank explicit Sheets player_name denotes a non-player/checklist card.
 if(Object.prototype.hasOwnProperty.call(c,"player_name"))return str(c.player_name);
 return str(c.name);
}
function playerIdentity(c){
 const name=subjectName(c);
 if(!name||/^(unknown(?: card| player)?|catalog card)$/i.test(name))return "";
 return "player:"+JSON.stringify([norm(sport(c)),norm(name)]);
}
function type(c){
 const p=norm(c.parallel),v=norm(c.variant_type||c.variant);
 if(truth(c.autographed))return "Autograph";
 if(truth(c.patch)||truth(c.relic))return "Relic";
 if(truth(c.numbered)||positive(c.print_run))return "Numbered";
 if(truth(c.short_print)||truth(c.variation))return "Variation / SP";
 if(p&&!["base","base card","regular","standard","unknown","uncertain","unconfirmed","ambiguous"].includes(p))return "Parallel";
 if(truth(c.insert_card))return "Insert";
 if(/unknown|uncertain|unconfirmed|ambiguous/.test(p+" "+v))return "Unclassified";
 if(v&&!["base","base card","regular","standard","rookie","rookie card"].includes(v))return "Other variant";
 return "Base / standard";
}
function cardTypes(c){
 const out=new Set([type(c)]);
 if(truth(c.rookie))out.add("Rookie");
 if(truth(c.numbered)||positive(c.print_run))out.add("Numbered");
 if(truth(c.autographed))out.add("Autograph");
 if(truth(c.patch)||truth(c.relic))out.add("Relic");
 if(truth(c.short_print)||truth(c.variation))out.add("Variation / SP");
 if(truth(c.insert_card))out.add("Insert");
 const p=norm(c.parallel);if(p&&!["base","base card","regular","standard","unknown","uncertain","unconfirmed","ambiguous"].includes(p))out.add("Parallel");
 return [...out];
}
function buildIndex(cards,sets){
 const groups=new Map(),aliases=new Map(),players=new Map(),cardSets=new Map(),cardPlayers=new Map(),seen=new Set();
 function addSet(s){
  const sid=str(s.card_set_id||s.id||s.card_id);if(!sid)return null;
  const key=setIdentity({...s,card_id:sid}),existing=groups.get(key);
  let g=existing;
  if(!g){g={key,name:str(s.name||s.set_name)||"Unnamed set",sport:sport(s),year:year(s),brand:brand(s),series:series(s),cards:[],declared:new Set(),aliases:new Set(),verified:false};groups.set(key,g);}
  g.aliases.add(sid);aliases.set(sid,key);
  const declared=positive(s.total_cards)||positive(s.card_count);
  if(Number.isInteger(declared)&&declared>0)g.declared.add(declared);
  g.verified=g.verified||truth(s.verified);
  if(!g.imagePath&&s.front_image_path)g.imagePath=str(s.front_image_path);
  return g;
 }
 for(const s of sets)addSet(s);
 for(const c of cards){
  const cid=id(c);if(!cid||seen.has(cid))continue;seen.add(cid);
  let key=aliases.get(str(c.card_set_id));
  if(!key){
   const identity=cardSetIdentity(c);
   key=groups.has(identity)?identity:null;
   if(!key&&str(c.set_name||series(c))){
    key=addSet({card_set_id:c.card_set_id||("unassigned:"+cid),name:c.set_name||series(c),sport:sport(c),year_made:year(c),card_brand:brand(c),card_series:series(c)})?.key;
   }
  }
  if(key&&groups.has(key)){groups.get(key).cards.push(c);cardSets.set(cid,key);}
  const pk=playerIdentity(c);
  if(pk){
   let p=players.get(pk);
   if(!p){p={key:pk,name:subjectName(c),sport:sport(c),cards:[],teams:new Set(),sets:new Set(),years:new Set(),playerIds:new Set()};players.set(pk,p);}
   p.cards.push(c);if(str(c.team))p.teams.add(str(c.team));if(key)p.sets.add(key);
   if(year(c))p.years.add(year(c));if(c.player_id)p.playerIds.add(String(c.player_id));cardPlayers.set(cid,pk);
  }
 }
 return {groups,aliases,players,cardSets,cardPlayers};
}
function ownershipIndex(rows,userId,resolve){
 const result=new Map();
 for(const o of rows){
  if(String(o.user_id)!==String(userId)||!["Collection","For Sale"].includes(o.possession)||!positive(o.quantity))continue;
  const key=str(resolve(o.card_id));if(!key)continue;
  if(!result.has(key)||positive(result.get(key).quantity)<positive(o.quantity))result.set(key,o);
 }
 return result;
}
function stats(cards,owned,valueOf=()=>0){
 let unique=0,copies=0,value=0,priced=0,base=0,baseOwned=0;
 const seen=new Set();
 for(const c of cards){
  const key=id(c);if(!key||seen.has(key))continue;seen.add(key);
  const isBase=type(c)==="Base / standard";if(isBase)base++;
  const o=owned.get(key);if(!o)continue;
  unique++;const qty=positive(o.quantity);copies+=qty;if(isBase)baseOwned++;
  const v=positive(valueOf(c));if(v){value+=qty*v;priced++;}
 }
 return {total:seen.size,unique,copies,value,priced,base,baseOwned,missing:seen.size-unique,percent:seen.size?100*unique/seen.size:0};
}
// Mutually exclusive detailed groups: each unique catalog identity contributes
// once to the master total, even when it has several rarity flags.
function variationGroup(c){
 const t=type(c),p=str(c.parallel),v=str(c.variant_type||c.variant);
 const named=x=>x&&!/^(base|base card|regular|standard|rookie|rookie card|unknown|uncertain|unconfirmed|ambiguous)$/i.test(x);
 if(t==="Base / standard")return "Base / standard";
 if(t==="Unclassified")return "Unclassified";
 const parts=[];
 if(truth(c.autographed))parts.push("Autograph");
 if(truth(c.patch)||truth(c.relic))parts.push("Relic / patch");
 if(truth(c.insert_card))parts.push("Insert");
 if(truth(c.short_print)||truth(c.variation))parts.push("Variation / SP");
 if(named(v)&&!parts.some(x=>norm(x)===norm(v)))parts.push(v);
 if(named(p)&&!parts.some(x=>norm(x)===norm(p)))parts.push(p);
 if(positive(c.print_run))parts.push("/"+c.print_run);
 else if(truth(c.numbered))parts.push("Numbered");
 return parts.join(" · ")||t;
}
// Manufacturer-published base counts. These exclude inserts and parallels.
const baseReferences=[
 [2026,"series 1",350,"https://ripped.topps.com/2026-topps-series-1-baseball-checklist/"],
 [2026,"series 2",350,"https://ripped.topps.com/2026-topps-series-2-baseball-checklist-spotlight/"],
 [2025,"series 1",350,"https://ripped.topps.com/2025-topps-baseball-series-1-checklist-spotlight-product-2/"],
 [2025,"series 2",350,"https://ripped.topps.com/2025-topps-series-2-baseball-checklist/"],
 [2025,"update series",350,"https://ripped.topps.com/topps-2025-update-series-checklist/"],
 [2024,"series 1",350,"https://ripped.topps.com/2024-topps-series-1-baseball-checklist-spotlight/"],
 [2017,"series 2",350,"https://www.cardboardconnection.com/2017-topps-series-2-baseball-cards"],
 [2016,"series 2",350,"https://www.cardboardconnection.com/2016-topps-series-2-baseball-cards"],
 [2016,"update series",300,"https://www.cardboardconnection.com/2016-topps-update-series-baseball-cards"],
 [2019,"opening day",200,"https://www.cardboardconnection.com/2019-topps-opening-day-baseball-cards"],
 [2020,"update series",300,"https://www.psacard.com/cardfacts/baseball-cards/2020-topps-update/33625"]
];
function baseReference(g){
 const n=x=>norm(x).replace(/[^a-z0-9]+/g," ").trim().replace(/\bseries one\b/g,"series 1").replace(/\bseries two\b/g,"series 2");
 if(n(g.sport)!=="baseball")return null;
 const name=n(g.name),ser=n(g.series),year=Number(g.year),brand=n(g.brand);
 if(year===1995&&brand==="score"&&["score","1995 score","score baseball","1995 score baseball"].includes(name)&&["","score","base","base set","baseball"].includes(ser))
  return {total:605,source:"https://opg.beckett.com/baseball/1995/score",first:null};
 if(brand!=="topps")return null;
 for(const [y,series,total,source] of baseReferences){
  if(year!==y)continue;
  const variants=series==="update series"?[series,"update"]: [series];
  for(const label of variants){
   const names=[label,"topps "+label,y+" topps "+label,"topps "+label+" baseball",y+" topps "+label+" baseball",y+" topps baseball "+label,label+" baseball"];
   if(names.includes(name)&&(!ser||names.includes(ser)||ser==="base"||ser==="base set"))return {total,source,first:series==="series 1"?1:null};
  }
 }
 return null;
}
function knownBaseTotal(g){return baseReference(g)?.total||null;}
function baseNumbers(g,owned){
 const ref=baseReference(g);if(!ref?.first)return null;
 const have=new Set();
 for(const c of g.cards){
  const raw=str(c.card_number).replace(/^#/,"");
  if(!/^\d+$/.test(raw)||variationGroup(c)!=="Base / standard"||!owned.has(id(c)))continue;
  const n=Number(raw);if(n>=ref.first&&n<ref.first+ref.total)have.add(n);
 }
 const missing=[];for(let n=ref.first;n<ref.first+ref.total;n++)if(!have.has(n))missing.push(n);
 return {owned:have.size,missing};
}
function breakdown(g,owned){
 const groups=new Map([["base / standard",{label:"Base / standard",total:0,unique:0}]]);
 const seen=new Set();
 for(const c of g.cards){
  const key=id(c);if(!key||seen.has(key))continue;seen.add(key);
  const label=variationGroup(c),k=norm(label);
  if(!groups.has(k))groups.set(k,{label,total:0,unique:0});
  const row=groups.get(k);row.total++;if(owned.has(key))row.unique++;
 }
 const rows=[...groups.values()];
 const expected=knownBaseTotal(g);
 if(expected)rows[0].expected=expected;
 return rows.sort((a,b)=>a.label==="Base / standard"?-1:b.label==="Base / standard"?1:a.label.localeCompare(b.label,undefined,{numeric:true}));
}
function filterCards(cards,owned,f,lookupSet=()=>"",valueOf=()=>0){
 const items=cards.filter(c=>{
  const has=owned.has(id(c));
  if(f.owned==="owned"&&!has||f.owned==="missing"&&has)return false;
  if(f.year&&year(c)!==f.year||f.kind&&!cardTypes(c).includes(f.kind)||f.variation&&norm(variationGroup(c))!==norm(f.variation)||f.set&&lookupSet(c)!==f.set)return false;
  return matches(f.search,[subjectName(c),c.name,c.card_number,year(c),brand(c),c.set_name,series(c),c.parallel,c.variant_type,c.variant,c.team,type(c),c.print_run?" /"+c.print_run:""].join(" "));
 });
 const compareNumber=(a,b)=>str(a.card_number).localeCompare(str(b.card_number),undefined,{numeric:true,sensitivity:"base"});
 return items.sort((a,b)=>f.sort==="year"?Number(year(b)||0)-Number(year(a)||0)||compareNumber(a,b):f.sort==="value"?positive(valueOf(b))-positive(valueOf(a))||compareNumber(a,b):f.sort==="name"?str(a.name).localeCompare(str(b.name))||compareNumber(a,b):compareNumber(a,b)||str(a.name).localeCompare(str(b.name))||str(a.parallel).localeCompare(str(b.parallel)));
}
const pure={baseReference,baseNumbers,directoryCoverage,setIdentity,playerIdentity,type,cardTypes,buildIndex,ownershipIndex,stats,filterCards,matches,variationGroup,breakdown,knownBaseTotal};
if(typeof module!=="undefined"&&module.exports){module.exports=pure;return;}
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const num=v=>Number(v||0).toLocaleString(),pct=v=>Number(v||0).toFixed(v>=10||v===0?0:1)+"%";
const by=id=>document.getElementById(id);
let cached=null,sourceCards=null,sourceSets=null,owned=new Map(),ownerRows=null,ownerUser=null;
let detail={players:null,sets:null},page={players:1,sets:1},filter={players:{},sets:{}},detailFilter={players:{},sets:{}};
const pageSize=48,detailSize=60;
const searchTimers={players:null,sets:null};
let directoryStats=null;
function setBrowseMarkup(target,markup,keepSearch=false){
 const toolbar=target.querySelector(".browse-toolbar");
 if(keepSearch&&toolbar){
  const template=document.createElement("template");template.innerHTML=markup;
  const next=template.content.querySelector(".browse-toolbar");
  if(next){
   while(toolbar.nextSibling)toolbar.nextSibling.remove();
   while(next.nextSibling)target.append(next.nextSibling);
   return;
  }
 }
 target.innerHTML=markup;
}
function index(){
 if(!cached||sourceCards!==allCards||sourceSets!==allSets){
  cached=buildIndex(allCards,allSets);sourceCards=allCards;sourceSets=allSets;ownerRows=null;
 }
 const user=String(currentUser?.id||"");
 if(ownerRows!==allOwnership||ownerUser!==user){
  owned=ownershipIndex(allOwnership,user,resolveCatalogCardId);ownerRows=allOwnership;ownerUser=user;
 }
 return cached;
}
function invalidate(){cached=null;ownerRows=null;}
function invalidateOwnership(){ownerRows=null;}
let totalsRequestedFor="";
function reset(){totalsRequestedFor="";invalidate();detail={players:null,sets:null};page={players:1,sets:1};filter={players:{},sets:{}};detailFilter={players:{},sets:{}};}
function active(kind){return by(kind==="players"?"playersResults":"setsResults");}
function opt(values,selected,first){return '<option value="">'+esc(first)+'</option>'+values.map(v=>'<option value="'+esc(v)+'" '+(v===selected?'selected':'')+'>'+esc(v)+'</option>').join("");}
function select(label,key,values,selected,first){return '<label>'+esc(label)+'<select class="field" data-browse-filter="'+key+'">'+opt(values,selected,first)+'</select></label>';}
function choices(values,selected){return values.map(([v,l])=>'<option value="'+esc(v)+'" '+(v===selected?'selected':'')+'>'+esc(l)+'</option>').join("");}
function optionsSort(key,selected,values){return '<label>Sort<select class="field" data-browse-filter="'+key+'">'+choices(values,selected)+'</select></label>';}
function searchControl(value,placeholder){return '<label class="browse-search">Search<input class="field" type="search" data-browse-filter="search" value="'+esc(value)+'" placeholder="'+esc(placeholder)+'"></label>';}
function incompleteWarning(){
 const partial=(typeof databaseLoadErrors!=="undefined"?databaseLoadErrors:[]).some(e=>/Google Sheets Catalog|\.cards$|\.card_sets$|\.card_ownership$/.test(String(e.table)));
 return partial?'<p class="browse-note" role="status">Some catalog or ownership data could not load. These counts may be incomplete; refresh before relying on the checklist.</p>':"";
}
function imageFor(kind,g){
 if(kind==="players")return ""; // Headshots load only on the player profile.
 const path=g.imagePath;
 if(!path)return "";
 const raw=str(path);if(/^https?:\/\//i.test(raw))return raw;
 if(/^[a-z][a-z0-9+.-]*:/i.test(raw)||raw.startsWith("//"))return "";
 try{return catalogSupabase.storage.from("catalog-images").getPublicUrl(raw).data?.publicUrl||"";}catch{return "";}
}
function progress(s){return '<div class="browse-progress"><div><strong>'+num(s.unique)+' / '+num(s.total)+'</strong><span>'+pct(s.percent)+' catalog coverage</span></div><progress max="'+Math.max(1,s.total)+'" value="'+s.unique+'" aria-label="Catalog cards owned"></progress></div>';}
function setProgress(s,g){
 const base=knownBaseTotal(g),declared=[...(g.declared||[])];
 // No trusted master denominator exists in the current schema. Never show
 // an imported-row count as completion of the manufacturer's entire release.
 return '<div class="browse-progress set-master-progress"><div><strong>Overall completion</strong><span>Full checklist total unknown</span></div><h3>'+num(s.unique)+' owned <small>/ '+num(s.total)+' loaded entries</small></h3><progress max="'+Math.max(1,s.total)+'" value="'+s.unique+'" aria-label="Owned loaded catalog entries"></progress><p>Loaded checklist progress only'+(base?' · '+num(base)+' official base cards':"")+(declared.length===1?' · '+num(declared[0])+' declared entries (scope unconfirmed)':declared.length>1?' · conflicting source totals':"")+'</p></div>';
}
function variationProgress(g,owned){
 const rows=breakdown(g,owned);
 const base=knownBaseTotal(g);
 return '<section class="set-variation-progress"><h3>Completion by card type</h3><p class="muted">Select a type to filter the checklist. Only verified published totals are used for full completion; other rows show loaded entries.</p>'+rows.map((r,i)=>{
  const total=r.expected||r.total,percent=total?100*r.unique/total:0;
  const label=r.expected?num(r.unique)+' / '+num(r.expected):r.total?num(r.unique)+' / '+num(r.total)+' loaded':num(r.unique)+' owned · total unknown';
  return '<button type="button" class="set-progress-row" data-set-variation="'+esc(r.label)+'"><div><strong>'+esc(r.label)+'</strong><span>'+esc(label)+'</span></div>'+(total?'<progress max="'+total+'" value="'+Math.min(total,r.unique)+'" aria-label="'+esc(r.label)+' progress"></progress>':"")+'<small>'+(r.expected?(r.unique>total?"Check duplicate catalog entries":pct(percent)+' complete · '+num(r.total)+' catalog entries loaded'):r.total?num(Math.max(0,r.total-r.unique))+' loaded entries missing · full total unknown':"No classified base entries loaded")+'</small></button>';
 }).join("")+(base?'<p class="browse-note">Official base size: <a href="https://ripped.topps.com/2026-topps-series-1-baseball-checklist/" target="_blank" rel="noopener noreferrer">Topps checklist</a>. Inserts and parallels are additional.</p>':"")+'</section>';
}
function coverageStats(s,isSet=false){return '<div class="browse-stat-grid"><div><span>Catalog entries</span><strong>'+num(s.total)+'</strong></div><div><span>You own</span><strong>'+num(s.unique)+'</strong></div><div><span>'+(isSet?"Missing loaded entries":"Still to collect")+'</span><strong>'+num(s.missing)+'</strong></div><div><span>Copies owned</span><strong>'+num(s.copies)+'</strong></div><div><span>Priced subtotal</span><strong>'+money(s.value)+'</strong><small>'+num(s.priced)+' / '+num(s.unique)+' owned entries priced</small></div></div>';}
function years(values){return [...new Set(values.filter(Boolean))].sort((a,b)=>Number(b)-Number(a)||a.localeCompare(b));}
function alpha(values){return [...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b));}
function pageControls(total,p,size){const count=Math.max(1,Math.ceil(total/size));return '<div class="browse-pages"><button class="btn" data-browse-page="-1" '+(p<=1?'disabled':'')+'>Previous</button><span>Page '+num(p)+' of '+num(count)+' · '+num(total)+' results</span><button class="btn" data-browse-page="1" '+(p>=count?'disabled':'')+'>Next</button></div>';}
// Directory progress uses a published denominator only. Loaded rows are a separate count.
function directoryCoverage(s,base,baseOwned,summary){
 const full=summary?.total;
 if(full)return {total:full,owned:Math.min(s.unique,full),scope:"set"};
 if(base)return {total:base.total,owned:Math.min(baseOwned,base.total),scope:"base"};
 return {total:null,owned:s.unique,scope:"unknown"};
}
function directorySetMarkup(c,s){
 if(!c.total)return '<div class="browse-progress"><strong>'+num(s.unique)+' owned</strong><span>Published total unknown</span></div>';
 const label=c.scope==="base"?"base cards":"total cards";
 return '<div class="browse-progress"><div><strong>'+num(c.owned)+' / '+num(c.total)+' '+label+'</strong></div>'+
 '<progress max="'+c.total+'" value="'+c.owned+'" aria-label="Published '+label+' completion"></progress>'+
 '<small>'+num(c.total-c.owned)+' remaining</small></div>';
}
function draw(kind,keepSearch=false){
 if(kind==="sets"&&typeof SetTotals!=="undefined"&&totalsRequestedFor!==String(currentUser?.id||"")){
  totalsRequestedFor=String(currentUser?.id||"");void SetTotals.load().then(ok=>{if(ok&&activeScreen==="sets")draw("sets");});
 }

 if(!keepSearch){clearTimeout(searchTimers[kind]);searchTimers[kind]=null;}
 const ix=index(),target=active(kind);if(!target)return;
 const map=kind==="players"?ix.players:ix.groups,chosen=map.get(detail[kind]);
 if(chosen){drawDetail(kind,chosen,target,keepSearch);return;}
 detail[kind]=null;
 const f=filter[kind],rows=[...map.values()];
 if(!directoryStats||directoryStats.index!==ix||directoryStats.owned!==owned)directoryStats={index:ix,owned,players:null,sets:null};
 const enriched=directoryStats[kind]||=rows.map(g=>{
  const s=stats(g.cards,owned),base=kind==="sets"?baseReference(g):null;
  const baseOwned=base?(baseNumbers(g,owned)?.owned??breakdown(g,owned).find(r=>r.label==="Base / standard")?.unique??0):0;
  return {g,s,base,baseOwned};
 });
 const coverage=({g,s,base,baseOwned})=>directoryCoverage(s,base,baseOwned,typeof SetTotals!=="undefined"?SetTotals.summary(g,s):null);
 const filtered=enriched.filter(({g,s,base,baseOwned})=>{
  if(f.sport&&g.sport!==f.sport||f.year&&g.year!==f.year||f.brand&&g.brand!==f.brand||f.team&&!g.teams?.has(f.team))return false;
  const c=kind==="sets"?coverage({g,s,base,baseOwned}):null;
  const full=kind==="sets"?(typeof SetTotals!=="undefined"?SetTotals.summary(g,s).total:null):null;
  const missing=kind==="sets"?(s.missing>0||(c.total&&c.scope==="base"&&(baseOwned<c.total))||(full&&s.unique<full)):s.missing>0;
  if(f.owned==="owned"&&!s.unique||f.owned==="complete"&&(kind==="sets"?(!full||s.unique<full):(!s.total||s.unique!==s.total))||f.owned==="missing"&&(!s.unique||!missing))return false;
  return matches(f.search,[g.name,g.sport,g.year,g.brand,g.series,...(g.teams||[])].join(" "));
 });
 filtered.sort((a,b)=>f.sort==="owned"?b.s.unique-a.s.unique||a.g.name.localeCompare(b.g.name):f.sort==="progress"?(kind==="sets"?((coverage(b).total?coverage(b).owned/coverage(b).total:-1)-(coverage(a).total?coverage(a).owned/coverage(a).total:-1)):b.s.percent-a.s.percent)||b.s.unique-a.s.unique:f.sort==="name"?a.g.name.localeCompare(b.g.name):f.sort==="year"?Number(b.g.year||0)-Number(a.g.year||0)||a.g.name.localeCompare(b.g.name):b.s.total-a.s.total||a.g.name.localeCompare(b.g.name));
 page[kind]=Math.min(page[kind],Math.max(1,Math.ceil(filtered.length/pageSize)));
 const visible=filtered.slice((page[kind]-1)*pageSize,page[kind]*pageSize);
 setBrowseMarkup(target,incompleteWarning()+'<div class="browse-toolbar">'+searchControl(f.search||"",kind==="players"?"Find a player or team…":"Find a set, year or brand…")+select("Sport","sport",alpha(rows.map(r=>r.sport)),f.sport,"All sports")+
 (kind==="sets"?select("Year","year",years(rows.map(r=>r.year)),f.year,"All years")+select("Brand","brand",alpha(rows.map(r=>r.brand)),f.brand,"All brands"):select("Team","team",alpha(rows.flatMap(r=>[...r.teams])),f.team,"All teams"))+
 '<label>Collection<select class="field" data-browse-filter="owned">'+choices([["","All"],["owned","I own cards"],["missing","In progress"],["complete","Published set complete"]],f.owned||"")+'</select></label>'+
 optionsSort("sort",f.sort||"count",[["count","Most catalog cards"],["name","Name A–Z"],["owned","Most owned"],["progress","Collection progress"],...(kind==="sets"?[["year","Newest year"]]:[])])+
 '</div><div class="browse-result-heading"><strong>'+num(filtered.length)+' '+kind+'</strong><span>'+(kind==="sets"?"Published base totals exclude inserts and parallels. Unknown totals are marked.":"Coverage reflects the loaded catalog.")+'</span></div><div class="browse-directory">'+visible.map(({g,s,base,baseOwned},i)=>{
 const desc=kind==="players"?[g.sport,[...g.teams].slice(0,2).join(", "),num(g.sets.size)+" sets"].filter(Boolean).join(" · "):[g.year,g.brand,g.series!==g.name?g.series:"",g.sport].filter(Boolean).join(" · ");
 const display=kind==="sets"?coverage({g,s,base,baseOwned}):null;
 const glyph=kind==="players"?g.name.split(/\s+/).slice(0,2).map(x=>x[0]).join("").toUpperCase():g.year||"SET",image=imageFor(kind,g);
 return '<button type="button" class="browse-directory-card" data-browse-open="'+i+'"><div class="browse-directory-top"><span class="browse-avatar">'+esc(glyph)+(image?'<img src="'+esc(image)+'" alt="" loading="lazy" onerror="this.remove()">':"")+'</span><div><strong>'+esc(g.name)+'</strong><span>'+esc(desc)+'</span></div></div>'+(kind==="sets"?directorySetMarkup(display,s):progress(s))+'<div class="browse-directory-footer"><span>'+num(s.total)+' catalog entries</span><strong>Explore →</strong></div></button>';
 }).join("")+'</div>'+(visible.length?"":'<div class="game-empty">No matching '+kind+'. Try different filters.</div>')+pageControls(filtered.length,page[kind],pageSize),keepSearch);
 target.querySelectorAll("[data-browse-open]").forEach(b=>b.onclick=()=>open(kind,visible[Number(b.dataset.browseOpen)].g.key));
 wireFilters(kind,target,false);wirePages(kind,target,false);
}
function wireFilters(kind,target,isDetail){
 const f=isDetail?detailFilter[kind]:filter[kind];
 target.querySelectorAll("[data-browse-filter]").forEach(e=>{
  const key=e.dataset.browseFilter;
  const update=()=>{f[key]=e.value;if(isDetail)f.page=1;else page[kind]=1;};
  if(e.tagName==="INPUT"){
   let composing=false;
   const schedule=()=>{
    update();clearTimeout(searchTimers[kind]);
    searchTimers[kind]=setTimeout(()=>{
     searchTimers[kind]=null;
     if(activeScreen===kind&&e.isConnected)draw(kind,true);
    },180);
   };
   e.oncompositionstart=()=>{composing=true;clearTimeout(searchTimers[kind]);};
   e.oncompositionend=()=>{composing=false;schedule();};
   e.oninput=event=>{update();if(!composing&&!event.isComposing)schedule();};
  }else e.onchange=()=>{update();draw(kind);};
 });
}
function wirePages(kind,target,isDetail){
 target.querySelectorAll("[data-browse-page]").forEach(b=>b.onclick=()=>{const delta=Number(b.dataset.browsePage);if(isDetail)detailFilter[kind].page=(detailFilter[kind].page||1)+delta;else page[kind]+=delta;draw(kind);active(kind)?.scrollIntoView({block:"start"});});
}
function open(kind,key){
 const map=kind==="players"?index().players:index().groups;
 if(!map.has(key))return;
 detail[kind]=key;detailFilter[kind]={sort:kind==="players"?"year":"number",page:1,view:"list"};
 showScreen(kind);active(kind)?.scrollIntoView({block:"start"});
}
function openSet(setId){const ix=index();const key=ix.aliases.get(str(setId))||str(setId);open("sets",key);}
function openCardSet(c){const key=index().cardSets.get(id(c));if(key){closeModal("cardDetailModal");open("sets",key);}}
function openCardPlayer(c){const key=index().cardPlayers.get(id(c));if(key){closeModal("cardDetailModal");open("players",key);}}
function cardLinks(c){
 const ix=index();return (ix.cardPlayers.has(id(c))?'<button type="button" class="btn" id="browseCardPlayer">Player profile →</button>':"")+(ix.cardSets.has(id(c))?'<button type="button" class="btn" id="browseCardSet">Set checklist →</button>':"");
}
function drawDetail(kind,g,target,keepSearch=false){
 if(kind==="sets"&&typeof SetTotals!=="undefined"&&totalsRequestedFor!==String(currentUser?.id||"")){
  totalsRequestedFor=String(currentUser?.id||"");void SetTotals.load().then(ok=>{if(ok&&activeScreen==="sets"&&detail.sets)draw("sets");});
 }
 const f=detailFilter[kind],ix=index(),values=new Map(),valueOf=c=>{const key=id(c);if(!values.has(key))values.set(key,getDisplayValue(c));return values.get(key);},s=stats(g.cards,owned,valueOf);
 const groups=kind==="players"?[...g.sets].map(k=>ix.groups.get(k)).filter(Boolean).sort((a,b)=>Number(b.year||0)-Number(a.year||0)||a.name.localeCompare(b.name)):[];
 const groupLabel=x=>[x.year,x.brand,x.name,x.series!==x.name?x.series:""].filter(Boolean).join(" · ");
 const kinds=alpha(g.cards.flatMap(cardTypes));
 const list=filterCards(g.cards,owned,f,c=>ix.cardSets.get(id(c))||"",valueOf);
 f.page=Math.min(Math.max(1,f.page||1),Math.max(1,Math.ceil(list.length/detailSize)));
 const visible=list.slice((f.page-1)*detailSize,f.page*detailSize);
 
 const details=kind==="players"?[g.sport,[...g.teams].join(" · "),years([...g.years]).slice(-1)[0]&&years([...g.years])[0]?years([...g.years]).slice(-1)[0]+"–"+years([...g.years])[0]:""].filter(Boolean).join(" · "):[g.year,g.brand,g.series!==g.name?g.series:"",g.sport].filter(Boolean).join(" · ");
 const portrait=kind==="players"&&typeof SharedMedia!=="undefined"?SharedMedia.portrait(g):"";
 const portraitControl=kind==="players"&&typeof AdminMode!=="undefined"&&AdminMode.isActive()&&g.playerIds.size<=1?'<button type="button" class="btn" data-player-portrait-edit>Set player portrait</button>':"";
 const ambiguity=kind==="players"&&g.playerIds.size>1?'<p class="browse-note">Multiple player records share this name and sport. This is a catalog subject group, not a confirmed single-person identity.</p>':"";
 setBrowseMarkup(target,incompleteWarning()+'<button type="button" class="btn browse-back" data-browse-back>← All '+kind+'</button><section class="browse-profile"><div class="browse-profile-head shared-player-head">'+(portrait?'<img class="shared-player-portrait" src="'+esc(portrait)+'" alt="'+esc(g.name)+'" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">':"")+'<div><span class="browse-kicker">'+(kind==="players"?"PLAYER COLLECTION":"SET CHECKLIST")+'</span><h2>'+esc(g.name)+'</h2><p>'+esc(details)+'</p>'+portraitControl+'</div></div>'+(kind==="sets"&&typeof SetTotals!=="undefined"?SetTotals.markup(g,s,breakdown(g,owned),baseNumbers(g,owned)):kind==="sets"?setProgress(s,g):progress(s))+coverageStats(s,kind==="sets")+
 (kind==="sets"?variationProgress(g,owned):ambiguity+'<button type="button" class="btn" data-player-ranking>Player collector leaderboard →</button>')+'</section>'+
 '<div class="browse-toolbar">'+searchControl(f.search||"","Search checklist…")+
 '<label>Ownership<select class="field" data-browse-filter="owned">'+choices([["","All cards"],["owned","Owned"],["missing","Missing"]],f.owned||"")+'</select></label>'+
 select("Type","kind",kinds,f.kind,"All types")+
 (kind==="sets"?select("Variation","variation",breakdown(g,owned).map(r=>r.label),f.variation,"All variations"):"")+
 (kind==="players"?select("Year","year",years([...g.years]),f.year,"All years")+'<label>Set<select class="field" data-browse-filter="set">'+choices([["","All sets"],...groups.map(x=>[x.key,groupLabel(x)])],f.set||"")+'</select></label>':"")+
 optionsSort("sort",f.sort,[["number","Card number"],["name","Name A–Z"],["year","Newest year"],["value","Highest cached value"]])+
 '</div><div class="browse-result-heading"><strong>'+num(list.length)+' matching cards</strong><div class="browse-view"><button type="button" data-browse-view="list" aria-pressed="'+(f.view==="list")+'">Checklist</button><button type="button" data-browse-view="grid" aria-pressed="'+(f.view==="grid")+'">Grid</button></div></div>'+
 (f.view==="grid"?'<div class="card-grid">'+visible.map(c=>cardTile(c)).join("")+'</div>':'<div class="browse-checklist">'+visible.map((c,i)=>{
 const o=owned.get(id(c)),v=valueOf(c);const desc=[year(c),brand(c),c.set_name||series(c),c.parallel,type(c),positive(c.print_run)?"/"+c.print_run:""].filter(Boolean).join(" · ");
 return '<div class="browse-check-row"><span class="browse-owned '+(o?'yes':'')+'" aria-label="'+(o?'Owned':'Missing')+'">'+(o?'✓':'○')+'</span><span class="browse-number">#'+esc(c.card_number||"—")+'</span><button type="button" class="browse-card-link" data-browse-card="'+i+'"><strong>'+esc(c.name||"Catalog card")+'</strong><span>'+esc(desc)+'</span></button><div class="browse-price"><strong>'+esc(v>0?money(v):"—")+'</strong><span>'+(o?num(o.quantity)+' owned':"Missing")+'</span></div><button class="btn '+(o?'':'btn-primary')+'" type="button" data-browse-add="'+i+'">'+(o?"Edit":"+ Add")+'</button></div>';
 }).join("")+'</div>')+
 (!visible.length?'<div class="game-empty">No cards match this checklist filter.</div>':"")+pageControls(list.length,f.page,detailSize),keepSearch);
 target.querySelectorAll("[data-set-variation]").forEach(b=>b.onclick=()=>{f.variation=b.dataset.setVariation;f.kind="";f.owned="";f.search="";f.page=1;draw(kind);active(kind)?.querySelector(".browse-toolbar")?.scrollIntoView({block:"start"});});
 target.querySelector("[data-browse-back]").onclick=()=>{detail[kind]=null;draw(kind);};
 target.querySelectorAll("[data-browse-view]").forEach(b=>b.onclick=()=>{f.view=b.dataset.browseView;draw(kind);});
 target.querySelectorAll("[data-browse-card]").forEach(b=>b.onclick=()=>openCardDetail(visible[Number(b.dataset.browseCard)]));
 target.querySelectorAll("[data-browse-add]").forEach(b=>b.onclick=()=>openOwnershipEditor(id(visible[Number(b.dataset.browseAdd)])));
 const missingButton=target.querySelector("[data-show-missing]");if(missingButton)missingButton.onclick=()=>{f.owned="missing";f.variation="";f.kind="";f.search="";f.page=1;draw(kind);active(kind)?.querySelector(".browse-toolbar")?.scrollIntoView({block:"start"});};
 const portraitEdit=target.querySelector("[data-player-portrait-edit]");if(portraitEdit)portraitEdit.onclick=()=>SharedMedia.edit("player",g);
 const rank=target.querySelector("[data-player-ranking]");
 if(rank)rank.onclick=()=>{const sp=allSports.find(x=>norm(x.name)===norm(g.sport));CollectorGame.openPlayerBoard((sp?.id||"unknown")+":"+g.name.trim().toLowerCase(),g.name);};
 wireFilters(kind,target,true);wirePages(kind,target,true);
}
function catalogSetOptions(){
 return [...index().groups.values()].sort((a,b)=>Number(b.year||0)-Number(a.year||0)||a.name.localeCompare(b.name)).map(g=>[g.key,[g.year,g.brand,g.name,g.series!==g.name?g.series:"",g.sport].filter(Boolean).join(" · ")]);
}
function catalogSetKey(c){return index().cardSets.get(id(c))||"";}
function owns(c){index();return owned.has(id(c));}
function openPlayerSubject(name,sportName){
 const key="player:"+JSON.stringify([norm(sportName),norm(name)]);open("players",key);
}
function setCoverageDiagnostics(){const groups=[...index().groups.values()];const sourced=groups.filter(g=>baseReference(g)).length;return {sourced,unknown:groups.length-sourced};}
root.CatalogExplorer={...pure,setCoverageDiagnostics,draw,openSet,openCardSet,openCardPlayer,openPlayerSubject,cardLinks,invalidate,invalidateOwnership,reset,catalogSetOptions,catalogSetKey,owns};
})(globalThis);
