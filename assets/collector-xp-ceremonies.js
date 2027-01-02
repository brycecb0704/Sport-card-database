/* Period XP totals, goal progress and optional award ceremonies. */
(function(root){
 "use strict";
 const labels={day:"Daily",week:"Weekly",month:"Monthly",lifetime:"Lifetime"};
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const num=v=>Math.max(0,Number(v)||0).toLocaleString();
 let owner="",state=null,stamp=0,request=null,tab="day",dialog=null,serial=0,snooze=0;
 const publicCache=new Map();
 const user=()=>String(typeof currentUser!=="undefined"?currentUser?.id||"":"");
 function reset(){
  owner="";state=null;stamp=0;request=null;tab="day";serial++;snooze=0;publicCache.clear();
  if(dialog){dialog.remove();dialog=null;}
 }
 function sync(){const id=user();if(id!==owner){reset();owner=id;}return id;}
 function panel(){queueMicrotask(()=>void load());return '<section class="game-panel" data-xp-goals><p class="muted">Loading XP goals…</p></section>';}
 function publicPanel(id){
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return "";
  queueMicrotask(()=>void loadPublic(id));
  return '<section class="game-panel" data-xp-public="'+esc(id)+'"><h3>XP by period</h3><p class="muted">Loading XP…</p></section>';
 }
 function totals(rows){
  return '<div class="xp-period-totals">'+rows.map(p=>'<div><strong>'+num(p.total_xp)+'</strong><span>'+esc(labels[p.period]||p.period)+' XP</span></div>').join("")+'</div>';
 }
 function duration(s){if(root.CollectorActivity?.duration)return root.CollectorActivity.duration(s);const m=Math.floor((Number(s)||0)/60);return m>=60?Math.floor(m/60)+"h "+(m%60)+"m":m+"m";}
 function draw(){
  const el=document.querySelector("[data-xp-goals]");if(!el||!state)return;
  const periods=Array.isArray(state.periods)?state.periods:[],p=periods.find(x=>x.period===tab)||periods[0];
  if(!p)return;
  const goals=Array.isArray(p.goals)?p.goals:[],count=goals.filter(g=>g.unlocked).length;
  const legacy=goals.some(g=>g.metric==="card_xp");
  const score=legacy?p.qualifying_xp:p.total_xp;
  el.innerHTML='<div class="game-section-title"><div><span class="game-kicker">XP CEREMONIES</span><h3>XP by period</h3></div></div>'+
   totals(periods)+'<p class="muted">'+(legacy?"These medals still count only card and copy XP.":"XP medals count all XP earned in the selected period, including bonuses.")+' Time medals count active use.</p>'+
   '<div class="xp-period-tabs" role="group" aria-label="XP goal period">'+periods.map(x=>'<button type="button" class="btn '+(x.period===p.period?"btn-primary":"")+'" data-xp-tab="'+esc(x.period)+'" aria-pressed="'+(x.period===p.period)+'">'+esc(labels[x.period])+'</button>').join("")+'</div>'+
   '<p class="muted">'+count+' / '+goals.length+' medals unlocked · '+num(score)+(legacy?' card XP':' XP')+' · '+duration(p.active_seconds)+' active'+(p.ends_on?' · Resets '+esc(p.ends_on)+' UTC':' · Never resets')+'</p>'+
   '<div class="game-missions">'+goals.map(g=>{
    const timed=g.metric==="seconds",target=Math.max(1,Number(g.target)||1),progress=g.unlocked?target:Math.min(target,Number(timed?p.active_seconds:score)||0);
    const format=v=>timed?duration(v):num(v)+(legacy?" card XP":" XP");
    return '<div class="game-mission '+(g.unlocked?"game-complete":"")+'"><div><strong>'+esc(g.title)+'</strong><span>'+esc(g.ceremony)+'</span></div><strong>+'+num(g.xp)+' XP</strong><progress class="game-xp-bar" max="'+target+'" value="'+progress+'" aria-label="'+esc(g.title)+' progress"></progress><span>'+(g.unlocked?"Medal unlocked":format(progress)+" / "+format(target))+'</span></div>';
   }).join("")+'</div>'+
   (state.pending?.length?'<button class="btn btn-primary xp-ceremony-open" type="button" data-xp-ceremony>View award ceremony</button>':"");
  el.querySelectorAll("[data-xp-tab]").forEach(b=>b.onclick=()=>{tab=b.dataset.xpTab;draw();});
  const button=el.querySelector("[data-xp-ceremony]");if(button)button.onclick=()=>ceremony();
 }
 async function load(force=false){
  const u=sync();if(!u)return;
  if(request&&!force)return request;
  if(!force&&state&&Date.now()-stamp<15000){draw();maybeCeremony();return;}
  const seq=++serial;
  const task=(async()=>{
   try{
    const {data,error}=await supabaseClient.rpc("collector_xp_goal_status");
    if(error||!data)throw error||Error("No XP data");
    if(user()!==u||seq!==serial)return;
    state=data;stamp=Date.now();draw();maybeCeremony();
    if(Number(data.awarded_now)>0&&typeof CollectorGame!=="undefined")void CollectorGame.refresh({force:true});
   }catch{
    if(user()===u&&seq===serial){const el=document.querySelector("[data-xp-goals]");if(el)el.innerHTML='<h3>XP ceremonies</h3><p class="muted">XP goals are unavailable. Check that migration 031 is installed.</p>';}
   }finally{if(seq===serial)request=null;}
  })();
  request=task;return task;
 }
 async function loadPublic(id){
  const u=sync();if(!u)return;
  const cached=publicCache.get(id);
  const paint=data=>document.querySelectorAll("[data-xp-public]").forEach(el=>{if(el.dataset.xpPublic===id)el.innerHTML='<h3>XP by period</h3>'+(data?totals(data):'<p class="muted">XP statistics unavailable.</p>');});
  if(cached&&Date.now()-cached.at<60000){paint(cached.data);return;}
  if(cached?.loading)return;
  publicCache.set(id,{loading:true});
  try{
   const {data,error}=await supabaseClient.rpc("collector_xp_period_summary",{p_user_id:id});
   if(error)throw error;if(user()!==u)return;
   publicCache.set(id,{data,at:Date.now()});paint(data);
  }catch{if(user()===u){publicCache.set(id,{data:null,at:Date.now()});paint(null);}}
 }
 function maybeCeremony(){
  const el=document.querySelector("[data-xp-goals]");
  if(el&&el.getClientRects().length&&state?.pending?.length&&!dialog&&Date.now()>=snooze)ceremony();
 }
 function ceremony(){
  if(dialog||!state?.pending?.length)return;
  const awards=state.pending.slice(),u=user();
  dialog=document.createElement("dialog");const d=dialog;d.className="xp-ceremony-dialog";
  d.innerHTML='<div class="xp-ceremony-inner"><div class="xp-medal" aria-hidden="true">★</div><span class="game-kicker">AWARD CEREMONY</span>'+
   '<h2>Milestones unlocked</h2><p class="muted">Your XP has been added. Celebrate your new collector awards.</p>'+
   '<div class="xp-ceremony-list">'+awards.map(a=>'<div><strong>'+esc(a.title)+'</strong><span>'+esc(a.ceremony)+' · +'+num(a.xp)+' XP</span></div>').join("")+'</div>'+
   '<p class="xp-ceremony-error" role="status"></p><button class="btn btn-primary" type="button" data-ack>Continue</button>'+
   '<button class="btn" type="button" data-later hidden>Close for now</button></div>';
  document.body.appendChild(d);d.showModal();
  const dismiss=()=>{d.close();d.remove();if(dialog===d)dialog=null;};
  d.querySelector("[data-later]").onclick=()=>{snooze=Date.now()+300000;dismiss();};
  const acknowledge=async()=>{
   const b=d.querySelector("[data-ack]");b.disabled=true;
   try{
    if(user()!==u)throw Error("Session changed");
    const {error}=await supabaseClient.rpc("collector_ack_xp_goals",{p_keys:awards.map(a=>a.goal_key)});
    if(error)throw error;
    if(state)state.pending=state.pending.filter(a=>!awards.some(x=>x.goal_key===a.goal_key));
    dismiss();draw();stamp=0;void load(true);
   }catch{
    d.querySelector(".xp-ceremony-error").textContent="Could not save your acknowledgement. Retry or close for now.";
    d.querySelector("[data-later]").hidden=false;b.disabled=false;
   }
  };
  d.querySelector("[data-ack]").onclick=acknowledge;
  d.addEventListener("cancel",e=>{e.preventDefault();void acknowledge();});
 }
 function refreshActivity(){
  stamp=0;
  if(document.querySelector("[data-xp-goals]")?.getClientRects().length)void load(true);
 }
 root.CollectorXpGoals={panel,publicPanel,reset,refreshActivity};
})(globalThis);
