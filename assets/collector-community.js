/* Collector community: read-only public profiles and active collection data.
   Uses the existing in-memory catalog, with an optional small community-only refresh. */
(function(root){
"use strict";
const esc=v=>escapeHtml(v),norm=v=>String(v??"").trim().toLowerCase(),num=v=>Number(v)||0;
let session="",profileId="",mode="collectors",query="",sport="",status="",sort="name",page=1,live=null,refreshing=false,notice="",seq=0,attempted=false;
const size=24;
let inventoryCache=null,summaryCache=null;
const progressCache=new Map(),visitedProfiles=new Set();
function reset(){session=String(currentUser?.id||"");profileId="";mode="collectors";query="";sport="";status="";sort="name";page=1;live=null;refreshing=false;notice="";attempted=false;inventoryCache=null;summaryCache=null;progressCache.clear();visitedProfiles.clear();seq++;const t=document.getElementById("communityResults");if(t)t.replaceChildren();}
function ensure(){if(session!==String(currentUser?.id||""))reset();return !!session;}
function publicProfile(p){return {id:String(p.id),display_name:p.display_name,username:p.username,bio:p.bio,created_at:p.created_at};}
function label(p){return [p.display_name,p.username].map(v=>String(v||"").trim()).find(v=>v&&!/^(collector(?:-[a-f0-9-]+)?|user)$/i.test(v))||(p.id===session?"You":"Collector");}
function inventory(){
 if(inventoryCache&&inventoryCache.live===live&&inventoryCache.profiles===allProfiles&&inventoryCache.ownership===allOwnership&&inventoryCache.profile===currentProfile&&inventoryCache.cards===allCards&&inventoryCache.ownershipCount===allOwnership.length&&inventoryCache.cardCount===allCards.length)return inventoryCache.people;
 const profiles=(live?.profiles||allProfiles).filter(p=>p?.id).map(publicProfile);
 if(currentProfile?.id===session){const i=profiles.findIndex(p=>p.id===session);if(i>=0)profiles[i]=publicProfile(currentProfile);else profiles.push(publicProfile(currentProfile));}
 const byId=new Map(profiles.map(p=>[p.id,{...p,rows:[],copies:0,sports:new Set(),sale:0}]));
 const input=live?[...live.rows.filter(o=>String(o.user_id)!==session),...allOwnership.filter(o=>String(o.user_id)===session)]:allOwnership;
 const seen=new Map();
 for(const o of input){
  if(!o||num(o.quantity)<=0||!["Collection","For Sale"].includes(o.possession))continue;
  const id=String(o.user_id),key=id+"|"+String(o.card_id);
  if(!byId.has(id))continue;
  if(!seen.has(key)||num(seen.get(key).quantity)<num(o.quantity))seen.set(key,o);
 }
 for(const o of seen.values()){
  const p=byId.get(String(o.user_id)),c=getCard(o.card_id);
  const sp=c?resolveCardSport(c)||"Unclassified":"Unclassified";
  // Explicit field projection: no private ownership data enters the view model.
  const row={card:c,cardId:String(o.card_id),quantity:num(o.quantity),possession:o.possession,grade:o.grade,grading_company:o.grading_company,for_sale_price:o.possession==="For Sale"?o.for_sale_price:null,sport:sp};
  p.rows.push(row);p.copies+=row.quantity;p.sports.add(sp);if(row.possession==="For Sale")p.sale+=row.quantity;
 }
 const people=[...byId.values()];
 inventoryCache={live,profiles:allProfiles,ownership:allOwnership,profile:currentProfile,cards:allCards,ownershipCount:allOwnership.length,cardCount:allCards.length,people};
 return people;
}
function switchMode(next){mode=next;profileId="";query="";sport="";status="";sort="name";page=1;draw();}
async function recordVisit(id){
 if(!id||id===session||visitedProfiles.has(id))return;
 const user=session;visitedProfiles.add(id);
 try{
  const {data,error}=await supabaseClient.rpc("collector_record_community_visit",{p_visited:id});
  if(error)throw error;
  if(session!==user||String(currentUser?.id||"")!==user)return;
  if(Number(data?.xp)>0){
   showToast("Community achievement unlocked · +"+Number(data.xp).toLocaleString()+" XP","success");
   void CollectorGame.refresh({force:true});
  }
 }catch(error){if(session===user)visitedProfiles.delete(id);console.warn("Community achievement unavailable",error);}
}
function open(id){if(!ensure())return;profileId=String(id);void recordVisit(profileId);mode="collectors";query="";sport="";status="";sort="name";page=1;if(activeScreen!=="community")showScreen("community");else draw();window.scrollTo(0,0);}
function directory(){switchMode("collectors");window.scrollTo(0,0);}
function pagination(n){const pages=Math.max(1,Math.ceil(n/size));page=Math.min(page,pages);return pages>1?'<div class="community-pagination"><button class="btn" data-page="-1" '+(page<=1?"disabled":"")+'>Previous</button><span>Page '+page+' of '+pages+'</span><button class="btn" data-page="1" '+(page>=pages?"disabled":"")+'>Next</button></div>':"";}
const metric=(n,l)=>'<div><strong>'+esc(n)+'</strong><small>'+esc(l)+'</small></div>';
function avatar(p){return '<span class="community-avatar" aria-hidden="true">'+esc(initials(label(p)))+'</span>';}
function options(items,value){return items.map(([v,l])=>'<option value="'+esc(v)+'" '+(v===value?"selected":"")+'>'+esc(l)+'</option>').join("");}
function canonicalTeamLabel(card,sportName,db,teamNames){
 const reference=teamNames?.get(String(db?.team_id||""))||"";
 return CatalogExplorer.canonicalTeam(reference,sportName)||CatalogExplorer.canonicalTeam(card?.team,sportName)||"";
}
// Community totals use active public holdings and shared catalog estimates only.
function summarizeCommunity(people){
 if(summaryCache&&summaryCache.people===people&&summaryCache.prices===allPrices&&summaryCache.priceCount===allPrices.length)return summaryCache.data;
 const cards=new Set(),players=new Set(),sets=new Set(),priced=new Set(),values=new Map();
 const sports=new Map(),teams=new Map(),years=new Map(),playerCopies=new Map(),setCopies=new Map();
 const teamNames=new Map(allTeams.map(t=>[String(t.id),t.name]));
 const setLabels=new Map(CatalogExplorer.catalogSetOptions());
 const totals={copies:0,value:0,graded:0,rookies:0,autos:0,numbered:0,memorabilia:0,inserts:0,sale:0,unknown:0,leaders:[]};
 const add=(map,key,n)=>{if(key)map.set(key,(map.get(key)||0)+n);};
 for(const person of people){
  let value=0,graded=0;
  for(const row of person.rows){
   const n=row.quantity,c=row.card;totals.copies+=n;
   if(row.possession==="For Sale")totals.sale+=n;
   if(row.grade||row.grading_company){totals.graded+=n;graded+=n;}
   cards.add(row.cardId);
   if(!c){totals.unknown+=n;continue;}
   const db=getSupabaseCard(row.cardId)||c;
   if(db.rookie)totals.rookies+=n;
   if(db.autographed)totals.autos+=n;
   if(db.numbered||num(db.print_run)>0)totals.numbered+=n;
   if(db.patch||db.relic)totals.memorabilia+=n;
   if(db.insert_card)totals.inserts+=n;
   add(sports,row.sport,n);
   add(teams,canonicalTeamLabel(c,row.sport,db,teamNames),n);
   if(c.year_made)add(years,String(c.year_made),n);
   const player=c.player_name||c.name;
   if(player){const key=player+" · "+row.sport;players.add(key);add(playerCopies,key,n);}
   const set=CatalogExplorer.catalogSetKey(c);
   if(set){sets.add(set);add(setCopies,setLabels.get(set)||set,n);}
   if(!values.has(row.cardId))values.set(row.cardId,num(getDisplayValue(c)));
   const estimate=values.get(row.cardId);
   if(estimate>0){priced.add(row.cardId);value+=estimate*n;totals.value+=estimate*n;}
  }
  totals.leaders.push({person,value,graded});
 }
 const data={...totals,unique:cards.size,players:players.size,sets:sets.size,priced:priced.size,sports,teams,years,playerCopies,setCopies};
 summaryCache={people,prices:allPrices,priceCount:allPrices.length,data};return data;
}
function communityOverview(people,stats){
 return '<div class="community-metrics community-overview">'+metric(people.length.toLocaleString(),"Collectors")+
  metric(stats.copies.toLocaleString(),"Community copies")+metric(stats.unique.toLocaleString(),"Distinct cards")+
  metric(stats.priced?money(stats.value):"—","Estimated value")+metric(stats.players.toLocaleString(),"Players")+
  metric(stats.sets.toLocaleString(),"Sets")+'</div>';
}
function communityStatistics(people,stats){
 const list=(map,title)=>{const rows=[...map].sort((a,b)=>b[1]-a[1]).slice(0,10),max=rows[0]?.[1]||1;
  return '<section class="community-ranking"><h3>'+esc(title)+'</h3>'+(rows.map(([name,n])=>
   '<div class="community-rank-row"><div><span>'+esc(name)+'</span><strong>'+n.toLocaleString()+'</strong></div><progress max="'+max+'" value="'+n+'" aria-label="'+esc(name)+'"></progress></div>').join("")||'<p class="muted">No data available.</p>')+'</section>';};
 const leaders=stats.leaders.slice().sort((a,b)=>b.value-a.value||b.person.copies-a.person.copies);
 return (typeof CollectorActivity!=="undefined"?CollectorActivity.panel("community"):"")+communityOverview(people,stats)+'<section class="community-stats"><h3>Collection breakdown</h3><div class="community-metrics">'+
  metric(stats.graded.toLocaleString(),"Graded copies")+metric(stats.rookies.toLocaleString(),"Rookie copies")+
  metric(stats.autos.toLocaleString(),"Autographed copies")+metric(stats.numbered.toLocaleString(),"Numbered copies")+
  metric(stats.memorabilia.toLocaleString(),"Memorabilia copies")+metric(stats.inserts.toLocaleString(),"Insert copies")+
  metric(stats.sale.toLocaleString(),"Copies for sale")+metric(stats.sports.size,"Sports")+'</div>'+
  '<p class="muted">'+stats.priced.toLocaleString()+' of '+stats.unique.toLocaleString()+' distinct cards have catalog estimates. Values include all active copies with estimates.'+
  (stats.unknown?' '+stats.unknown.toLocaleString()+' copies lack loaded catalog details.':"")+'</p></section>'+
  '<div class="community-rankings">'+list(stats.sports,"Sports · copies")+list(stats.teams,"Teams · copies")+
  list(stats.playerCopies,"Top players · copies")+list(stats.setCopies,"Top sets · copies")+list(stats.years,"Years · copies")+
  '<section class="community-ranking"><h3>Collectors by estimated value</h3>'+
  (leaders.filter(l=>l.value>0).slice(0,10).map(l=>'<button class="community-leader" data-collector-id="'+esc(l.person.id)+'"><span>'+esc(label(l.person))+'</span><strong>'+esc(money(l.value))+'</strong></button>').join("")||'<p class="muted">No catalog estimates available.</p>')+'</section></div>';
}
function profileStats(p){
 const sports=new Map(),teams=new Map(),players=new Map(),sets=new Map(),years=new Map(),rarities=new Map(),grades=new Map();
 const teamNames=new Map(allTeams.map(t=>[String(t.id),t.name]));
 const setLabels=new Map(CatalogExplorer.catalogSetOptions());
 let value=0,priced=0,graded=0,highest=null;
 const add=(map,key,n=1)=>{if(key)map.set(key,(map.get(key)||0)+n);};
 for(const r of p.rows){
  const c=r.card;if(!c)continue;
  const db=getSupabaseCard(r.cardId)||c;
  add(sports,r.sport,r.quantity);add(teams,canonicalTeamLabel(c,r.sport,db,teamNames),r.quantity);add(years,String(c.year_made||""),r.quantity);
  if(c.player_name||c.name)add(players,(c.player_name||c.name)+" · "+r.sport,r.quantity);
  const set=CatalogExplorer.catalogSetKey(c);if(set)add(sets,setLabels.get(set)||set,r.quantity);
  if(r.grade||r.grading_company)graded+=r.quantity;
  add(grades,[r.grading_company,r.grade].filter(Boolean).join(" ")||"Ungraded",r.quantity);
  const v=getDisplayValue(c);if(v>0){value+=v*r.quantity;priced++;if(!highest||v>highest.value)highest={name:c.name,value:v};}
  const xp=CollectorGame.rarityXP(db);
  add(rarities,xp?CollectorGame.rarityLabel(xp):"Pending review",r.quantity);
 }
 const breakdown=(map,title)=>'<details class="community-breakdown"><summary>'+esc(title)+'</summary>'+
  ([...map].sort((a,b)=>b[1]-a[1]).map(([label,n])=>'<div><span>'+esc(label)+'</span><strong>'+esc(n.toLocaleString())+'</strong></div>').join("")||'<p>None recorded</p>')+'</details>';
 const progress=progressCache.get(p.id);
 let game='<p class="muted">Loading game statistics…</p>';
 if(progress?.error)game='<p class="muted">Game statistics unavailable. Check the public statistics database migration.</p>';
 else if(progress?.data){
  const d=progress.data,level=CollectorGame.levelInfo(num(d.xp));
  game='<div class="community-metrics">'+metric(num(d.xp).toLocaleString(),"Lifetime XP")+metric(level.level,"Level · "+level.title)+metric(num(d.stars).toLocaleString(),"Collector stars")+metric(num(d.rare_count).toLocaleString(),"Rare rewards")+metric(num(d.weekly_count).toLocaleString(),"Unique rewards this week")+'</div>'+
   '<p class="muted">Rewarded unique cards: '+num(d.rewarded_unique).toLocaleString()+' · Rewarded extra copies: '+num(d.rewarded_extra_copies).toLocaleString()+' · Rare rewards this week: '+num(d.weekly_rare_count).toLocaleString()+'</p>'+
   '<progress class="game-xp-bar" max="100" value="'+level.percent+'" aria-label="Level progress"></progress><p class="muted">'+num(level.remaining).toLocaleString()+' XP to next level · Copy XP: '+num(d.copy_xp).toLocaleString()+' · Milestone XP: '+num(d.milestone_xp).toLocaleString()+' · Weekly bonus XP: '+num(d.weekly_bonus).toLocaleString()+'</p>';
 }
 return '<section class="community-stats"><h3>Collector statistics</h3><div class="community-metrics">'+
  metric(money(value),"Estimated collection value")+metric(players.size,"Players")+metric(sets.size,"Sets")+metric(graded,"Graded copies")+'</div>'+
  '<p class="muted">'+priced+' of '+p.rows.length+' unique cards have a catalog estimate.'+(highest?' Highest individual estimate: '+esc(highest.name)+' · '+esc(money(highest.value))+'.':"")+'</p>'+
  '<h4>Game progress</h4>'+game+(typeof CollectorActivity!=="undefined"?CollectorActivity.panel("profile",p.id):"")+(typeof CollectorXpGoals!=="undefined"?CollectorXpGoals.publicPanel(p.id):"")+'<div class="community-breakdowns">'+breakdown(sports,"Sports · copies")+breakdown(teams,"Teams · copies")+breakdown(rarities,"Rarity · copies")+breakdown(years,"Years · copies")+breakdown(grades,"Grades · copies")+breakdown(players,"Players · copies")+breakdown(sets,"Sets · copies")+'</div></section>';
}
function loadProgress(id){
 if(progressCache.has(id))return;
 const user=session;progressCache.set(id,{loading:true});
 void (async()=>{
  try{
   const {data,error}=await supabaseClient.rpc("collector_public_progress",{p_user_id:id});
   if(error||!data)throw error||Error("No statistics");
   if(session!==user)return;progressCache.set(id,{data});
  }catch{if(session!==user)return;progressCache.set(id,{error:true});}
  if(activeScreen==="community"&&profileId===id)draw();
 })();
}
function cardRows(rows){
 const filtered=rows.filter(r=>(!sport||sport===r.sport)&&(!status||status===r.possession)&&(!query||CatalogExplorer.matches(query,[r.card?.name,r.card?.year_made,r.card?.card_brand,r.card?.card_series,r.card&&getSetName(r.card),r.card?.card_number,r.card?.parallel,r.sport].join(" "))));
 filtered.sort((a,b)=>sort==="quantity"?b.quantity-a.quantity:sort==="year"?num(b.card?.year_made)-num(a.card?.year_made):sort==="value"?getDisplayValue(b.card)-getDisplayValue(a.card):String(a.card?.name||"").localeCompare(String(b.card?.name||"")));
 const pager=pagination(filtered.length),shown=filtered.slice((page-1)*size,page*size);
 return {shown,html:'<p class="muted community-result-count">'+filtered.length+' matching unique cards'+(filtered.length>size?' · showing '+((page-1)*size+1)+'–'+Math.min(page*size,filtered.length):"")+'</p><div class="community-card-grid">'+(shown.length?shown.map((r,i)=>{
  const c=r.card,img=c?getCardImage(c,"front"):"",v=c?getDisplayValue(c):0;
  return '<button class="community-card" type="button" data-community-card="'+i+'" '+(!c?"disabled":"")+'><div class="community-card-image">'+(img?'<img src="'+esc(img)+'" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.hidden=true;this.nextElementSibling.hidden=false"><div hidden class="community-card-placeholder">'+esc(c?.card_number?"#"+c.card_number:"SC")+'</div>':'<div class="community-card-placeholder">'+esc(c?.card_number?"#"+c.card_number:"SC")+'</div>')+'</div><div class="community-card-body"><strong>'+esc(c?.name||"Catalog card unavailable")+'</strong><small>'+esc([c?.year_made,c?.card_brand,c&&getSetName(c),c?.card_number?"#"+c.card_number:"",c?.parallel].filter(Boolean).join(" · "))+'</small><span class="community-card-quantity">'+r.quantity+' '+(r.quantity===1?"copy":"copies")+' · '+esc(r.possession)+'</span>'+((r.grade||r.grading_company)?'<small>'+esc([r.grading_company,r.grade].filter(Boolean).join(" "))+'</small>':"")+'<small>'+esc(r.possession==="For Sale"&&num(r.for_sale_price)>0?"Asking "+money(r.for_sale_price):v>0?"Catalog estimate "+money(v):"Unpriced")+'</small></div></button>';
 }).join(""):'<div class="empty-state"><h3>No matching cards</h3><p>Try different filters or return to the collector directory.</p></div>')+'</div>'+pager};
}
function draw(){
 const target=document.getElementById("communityResults");if(!target||!ensure())return;
 if(!attempted&&!refreshing){attempted=true;void refresh();return;}
 const people=inventory(),stats=summarizeCommunity(people),p=people.find(x=>x.id===profileId),focus=target.contains(document.activeElement)&&document.activeElement?.id==="communitySearch"?"communitySearch":"",selection=focus?document.activeElement.selectionStart:null;
 let shown=[],html='<div class="community-toolbar"><div class="community-tabs"><button class="btn '+(mode==="collectors"?"btn-primary":"")+'" data-community-mode="collectors">Collectors</button><button class="btn '+(mode==="cards"?"btn-primary":"")+'" data-community-mode="cards">Community cards</button><button class="btn '+(mode==="stats"?"btn-primary":"")+'" data-community-mode="stats">Statistics</button></div><button type="button" class="btn" data-community-achievements>Achievements</button><button type="button" class="btn" id="communityRefresh" '+(refreshing?"disabled":"")+'>'+(refreshing?"Refreshing…":"Refresh")+'</button></div><p class="muted community-notice" role="status">'+esc(notice||"Profiles and current collections are visible to signed-in collectors. Purchase details and private notes are not shown.")+'</p>';
 const search=placeholder=>'<input class="search-field" id="communitySearch" type="search" value="'+esc(query)+'" placeholder="'+esc(placeholder)+'" aria-label="'+esc(placeholder)+'">';
 const sorts=choices=>'<label>Sort by<select class="field" id="communitySort">'+options(choices,sort)+'</select></label>';
 const filters=rows=>'<div class="community-filters">'+search("Search cards…")+'<label>Sport<select class="field" id="communitySport">'+options([["","All sports"],...[...new Set(rows.map(r=>r.sport))].sort().map(v=>[v,v])],sport)+'</select></label><label>Status<select class="field" id="communityStatus">'+options([["","All active cards"],["Collection","Collection"],["For Sale","For sale"]],status)+'</select></label>'+sorts([["name","Card name"],["year","Newest year"],["quantity","Most copies"],["value","Highest catalog estimate"]])+'</div>';
 if(profileId&&p){
  loadProgress(p.id);
  html+='<button class="btn community-back" data-community-back>← All collectors</button><section class="community-profile">'+avatar(p)+'<div class="community-profile-text"><h2>'+esc(label(p))+(p.id===session?' <small>(You)</small>':"")+'</h2><p>@'+esc(p.username||"collector")+'</p>'+(p.created_at?'<small>Member since '+esc(formatDate(p.created_at))+'</small>':"")+(p.bio?'<p class="community-bio">'+esc(p.bio)+'</p>':"")+'</div><div class="community-metrics">'+metric(p.rows.length,"Unique cards")+metric(p.copies,"Total copies")+metric(p.sports.size,"Sports")+metric(p.sale,"Copies for sale")+'</div></section>'+profileStats(p)+'<div class="studio-section-head"><div><h2>Collection</h2><p>Read-only collection overview</p></div></div>'+filters(p.rows);
  const result=cardRows(p.rows);shown=result.shown;html+=result.html;
 }else if(mode==="stats"){
  html+=communityStatistics(people,stats);
 }else if(mode==="cards"){
  const combined=new Map();for(const person of people)for(const r of person.rows){if(status&&status!==r.possession)continue;const old=combined.get(r.cardId);if(old){old.quantity+=r.quantity;old.possession=old.possession===r.possession?old.possession:"Mixed ownership";}else combined.set(r.cardId,{...r,grade:null,grading_company:null,for_sale_price:null});}
  const rows=[...combined.values()];html+=filters(rows);const result=cardRows(rows);shown=result.shown;html+=result.html;
 }else{
  const matches=people.filter(p=>!query||CatalogExplorer.matches(query,[label(p),p.username].join(" ")));
  matches.sort((a,b)=>sort==="copies"?b.copies-a.copies:sort==="cards"?b.rows.length-a.rows.length:sort==="value"?stats.leaders.find(l=>l.person.id===b.id).value-stats.leaders.find(l=>l.person.id===a.id).value:label(a).localeCompare(label(b)));
  const pager=pagination(matches.length),visible=matches.slice((page-1)*size,page*size);
  html+=communityOverview(people,stats)+'<div class="community-filters">'+search("Search collectors…")+sorts([["name","Name"],["cards","Most unique cards"],["copies","Most copies"],["value","Highest estimated value"]])+'</div><p class="muted community-result-count">'+matches.length+' collectors</p><div class="community-directory">'+(visible.length?visible.map(p=>'<button class="community-person" type="button" data-collector-id="'+esc(p.id)+'">'+avatar(p)+'<div><strong>'+esc(label(p))+(p.id===session?' (You)':"")+'</strong><small>@'+esc(p.username||"collector")+'</small><small>'+p.rows.length+' unique cards · '+p.copies+' copies</small><small>'+p.sports.size+' sports · '+(stats.leaders.find(l=>l.person.id===p.id).value>0?esc(money(stats.leaders.find(l=>l.person.id===p.id).value))+' estimated':'No estimate')+'</small></div><span class="community-view">View profile →</span></button>').join(""):'<div class="empty-state"><h3>No collectors found</h3></div>')+'</div>'+pager;
 }
 target.innerHTML=html;
 target.querySelectorAll("[data-community-mode]").forEach(b=>b.onclick=()=>switchMode(b.dataset.communityMode));
 target.querySelectorAll("[data-collector-id]").forEach(b=>b.onclick=()=>open(b.dataset.collectorId));
 target.querySelectorAll("[data-community-back]").forEach(b=>b.onclick=directory);
 target.querySelectorAll("[data-page]").forEach(b=>b.onclick=()=>{page+=Number(b.dataset.page);draw();target.scrollIntoView({block:"start"});});
 target.querySelectorAll("[data-community-card]").forEach(b=>b.onclick=()=>{const row=shown[Number(b.dataset.communityCard)];if(row?.card)void openCardDetail(row.card);});
 const bind=(id,callback,event="change")=>{const e=target.querySelector("#"+id);if(e)e.addEventListener(event,()=>{callback(e.value);page=1;if(e.tagName==="SELECT")e.blur();draw();});};
 bind("communitySearch",v=>query=v,"input");bind("communitySport",v=>sport=v);bind("communityStatus",v=>status=v);bind("communitySort",v=>sort=v);
 target.querySelector("[data-community-achievements]").onclick=()=>void CollectorGame.openCommunityAchievements();
 target.querySelector("#communityRefresh").onclick=refresh;
 if(focus){const e=document.getElementById(focus);if(e&&target.contains(e)){e.focus({preventScroll:true});if(selection!==null&&focus==="communitySearch")try{e.setSelectionRange(selection,selection);}catch{}}}
}
async function refresh(){
 if(!ensure()||refreshing)return;
 const user=session,request=++seq;attempted=true;refreshing=true;notice="Refreshing public profiles and active inventory…";draw();
 const read=async(table,fields,order)=>{const rows=[];for(let i=0;i<30;i++){let q=supabaseClient.from(table).select(fields);for(const k of order)q=q.order(k);const {data,error}=await q.range(i*1000,(i+1)*1000-1);if(error)throw error;rows.push(...(data||[]));if(!data||data.length<1000)return rows;}throw Error("Community results exceed the current display limit.");};
 try{
  const [profiles,rows]=await Promise.all([read("profiles","id,username,display_name,bio,created_at",["id"]),read("community_card_ownership","user_id,card_id,quantity,possession,grade,grading_company,for_sale_price",["user_id","card_id"])]);
  if(request!==seq||String(currentUser?.id||"")!==user)return;
  live={profiles,rows,sourceProfiles:allProfiles,sourceOwnership:allOwnership};notice="Community updated.";
 }catch(e){if(request===seq&&String(currentUser?.id||"")===user)notice="Unable to refresh community data. Showing existing loaded data. Check that migration 015 is installed.";}
 finally{if(request===seq&&String(currentUser?.id||"")===user){refreshing=false;if(activeScreen==="community")draw();}}
}
root.CollectorCommunity={draw,open,directory,reset};
})(globalThis);
