/* Visible time counts for five minutes after the last interaction. */
(function(root){
 "use strict";
 const INTERVAL=30000,IDLE=300000;
 let lastInput=Date.now(),owner="",running=false,inFlight=false,resume=true,failedAt=0;
 const cache=new Map(),requests=new Map();
 const user=()=>String(typeof currentUser!=="undefined"?currentUser?.id||"":"");
 function syncOwner(){
  const id=user();
  if(id!==owner){owner=id;running=false;resume=true;failedAt=0;lastInput=Date.now();cache.clear();requests.clear();}
  return id;
 }
 function duration(value){
  const seconds=Math.max(0,Math.floor(Number(value)||0)),minutes=Math.floor(seconds/60);
  if(minutes<1)return seconds+"s";
  const hours=Math.floor(minutes/60),days=Math.floor(hours/24);
  return days?days+"d "+(hours%24)+"h":hours?hours+"h "+(minutes%60)+"m":minutes+"m "+(seconds%60)+"s";
 }
 function keyFor(kind,id){return kind==="profile"?"profile:"+id:kind;}
 function content(kind,data,error){
  if(error)return '<p class="muted">Activity statistics unavailable. Check that migration 030 is installed.</p>';
  if(!data)return '<p class="muted">Loading activity…</p>';
  const metrics=[["Today",data.today_seconds],["This week",data.week_seconds],["This month",data.month_seconds],["Lifetime",data.total_seconds]];
  const cells=metrics.map(([label,n])=>'<div><strong>'+duration(n)+'</strong><small>'+label+'</small></div>').join("");
  const sec=Number(data.today_seconds)||0,xp=Number(data.today_xp)||0;
  const reward=kind==="community"?"<p class=\"muted\">Active collectors today · "+(Number(data.active_collectors_today)||0)+"</p>":
   '<p class="muted">Time XP today: '+xp+' / 30 · Lifetime time XP: '+(Number(data.total_xp)||0)+'</p>'+
   (kind==="personal"?(xp>=30?'<p class="muted">Daily time XP limit reached.</p>':
    '<progress class="game-xp-bar" max="600" value="'+(sec%600)+'" aria-label="Progress to next time reward"></progress><p class="muted">Earn 5 XP per 10 active minutes, up to 30 XP per UTC day.</p>'):"");
  return '<div class="community-metrics">'+cells+'</div>'+reward;
 }
 function paint(key,entry){
  document.querySelectorAll("[data-collector-activity]").forEach(el=>{
   if(el.dataset.collectorActivity===key)el.querySelector("[data-activity-content]").innerHTML=content(key==="personal"?"personal":key==="community"?"community":"profile",entry?.data,entry?.error);
  });
 }
 async function load(kind,id){
  const u=syncOwner();if(!u)return;
  const key=keyFor(kind,id),cached=cache.get(key);
  if(cached&&Date.now()-cached.at<60000){paint(key,cached);return;}
  if(requests.has(key))return requests.get(key);
  const task=(async()=>{
   try{
    const {data,error}=await supabaseClient.rpc("collector_activity_summary",{p_user_id:kind==="community"?null:kind==="personal"?u:id});
    if(error||!data)throw error||Error("No activity data");
    if(user()!==u)return;
    const entry={data,at:Date.now()};cache.set(key,entry);paint(key,entry);
   }catch(error){
    if(user()!==u)return;
    const entry={error:true,at:Date.now()};cache.set(key,entry);paint(key,entry);
   }finally{if(owner===u)requests.delete(key);}
  })();
  requests.set(key,task);return task;
 }
 function panel(kind,id=""){
  if(!["personal","community","profile"].includes(kind)||kind==="profile"&&!/^[0-9a-f-]{36}$/i.test(id))return "";
  const key=keyFor(kind,id),entry=owner===user()?cache.get(key):null;
  queueMicrotask(()=>void load(kind,id));
  const title=kind==="community"?"Community active time":kind==="profile"?"Collector active time":"Your active time";
  return '<section class="game-panel" data-collector-activity="'+key+'"><div class="game-section-title"><h3>'+title+'</h3></div><div data-activity-content>'+content(kind,entry?.data,entry?.error)+'</div><p class="muted">Visible use · pauses after 5 minutes without interaction · UTC periods</p></section>';
 }
 async function tick(forceResume=false){
  const u=syncOwner(),age=Date.now()-lastInput;
  if(!u||document.visibilityState!=="visible"){running=false;resume=true;return;}
  const idle=age>=IDLE;
  if(idle&&(!running||resume))return;
  if(failedAt&&Date.now()-failedAt<300000)return;
  if(forceResume)resume=true;
  if(inFlight)return;
  const starting=resume||!running;inFlight=true;resume=false;running=true;
  try{
   const {data,error}=await supabaseClient.rpc("collector_activity_track",{
    p_resume:starting,p_idle_seconds:Math.max(0,Math.floor(age/1000))
   });
   if(error)throw error;
   if(user()!==u)return;
   if(idle&&Date.now()-lastInput>=IDLE){running=false;resume=true;}
   if(Number(data?.xp)>0){
    showToast("Active time reward · +"+Number(data.xp)+" XP","success");
    if(typeof CollectorGame!=="undefined")void CollectorGame.refresh({force:true});
   }
   cache.delete("personal");cache.delete("profile:"+u);cache.delete("community");
   if(document.querySelector('[data-collector-activity="personal"]'))void load("personal");
   if(document.querySelector('[data-collector-activity="community"]'))void load("community");
  }catch{resume=true;running=false;failedAt=Date.now();}
  finally{inFlight=false;}
 }
 function interact(){
  const now=Date.now(),wasIdle=now-lastInput>=IDLE;lastInput=now;
  if(wasIdle&&document.visibilityState==="visible"){
   running=false;resume=true;void tick(true);
  }
 }
 ["pointerdown","pointermove","keydown","touchstart","scroll"].forEach(e=>window.addEventListener(e,interact,{passive:true}));
 document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState!=="visible"){running=false;resume=true;}
  else{lastInput=Date.now();void tick(true);}
 });
 setInterval(()=>void tick(),INTERVAL);
 void tick(true);
 root.CollectorActivity={panel};
})(globalThis);
