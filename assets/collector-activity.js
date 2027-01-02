/* Visible time counts for five minutes after the last interaction. */
(function(root){
 "use strict";
 const INTERVAL=30000,IDLE=300000;
 let lastInput=Date.now(),owner="",running=false,inFlight=false,resume=true,failedAt=0;
 const cache=new Map(),requests=new Map();
 let offlineQueue=[],segmentStart=null,offlineSyncing=false,offlineRetryAt=0;
 let suspended=false,session=0,revision=0,timer;
 function schedule(){
  if(timer!==undefined)clearInterval(timer);
  timer=setInterval(()=>void tick(),INTERVAL);
 }
 const visible=()=>!suspended&&document.visibilityState==="visible";
 const user=()=>String(typeof currentUser!=="undefined"?currentUser?.id||"":"");
 function syncOwner(){
  const id=user();
  if(id!==owner){
   session++;owner=id;running=false;resume=true;failedAt=0;lastInput=Date.now();
   inFlight=false;offlineSyncing=false;offlineRetryAt=0;segmentStart=null;
   offlineQueue=id?readOfflineQueue(id):[];cache.clear();requests.clear();
  }
  return id;
 }
 const offlineKey=id=>"sports-card-offline-activity:"+id;
 const isOnline=()=>typeof navigator==="undefined"||navigator.onLine!==false;
 function readOfflineQueue(id){
  try{if(typeof localStorage==="undefined")return [];const rows=JSON.parse(localStorage.getItem(offlineKey(id))||"[]");return Array.isArray(rows)?rows.filter(x=>x&&x.id&&x.day&&Number(x.seconds)>0):[];}catch{return [];}
 }
 function writeOfflineQueue(){
  try{if(typeof localStorage==="undefined")return false;localStorage.setItem(offlineKey(owner),JSON.stringify(offlineQueue));return true;}catch{return false;}
 }
 // Only queue intervals that haven't been submitted to the server clock.
 // Receipts survive an iOS page freeze and can safely be retried.
 function saveTail(now=Date.now()){
  if(!owner||segmentStart===null)return;
  let from=segmentStart;
  const end=Math.min(now,lastInput+IDLE);
  segmentStart=null;
  // Avoid credit for large gaps caused by device sleep or clock changes.
  if(now-from>65000)return;
  while(from<end){
   const day=new Date(from).toISOString().slice(0,10);
   const boundary=Math.min(end,(Math.floor(from/86400000)+1)*86400000);
   const seconds=Math.floor(boundary/1000)-Math.floor(from/1000);
   if(seconds>0){
    const row=offlineQueue.find(x=>x.day===day&&!x.locked&&x.seconds+seconds<=86400);
    if(row)row.seconds+=seconds;
    else offlineQueue.push({id:crypto.randomUUID(),day,seconds,locked:false});
    writeOfflineQueue();
    paintPending();
   }
   from=boundary;
  }
 }
 function pendingText(){
  const seconds=offlineQueue.reduce((sum,row)=>sum+Number(row.seconds),0);
  return seconds?duration(seconds)+" awaiting sync":"";
 }
 function paintPending(){
  document.querySelectorAll("[data-activity-pending]").forEach(el=>{el.textContent=pendingText();});
 }
 function refreshStats(){
  paintPending();
  revision++;cache.clear();requests.clear();
  if(!visible())return;
  const panels=new Set();
  document.querySelectorAll("[data-collector-activity]").forEach(el=>{
   if(el.getClientRects().length)panels.add(el.dataset.collectorActivity);
  });
  for(const key of panels)void load(...key.split(":"));
  root.CollectorGame?.refreshTimeBoard?.();
  root.CollectorXpGoals?.refreshActivity?.();
 }
 async function syncOfflineTime(){
  const id=syncOwner(),token=session;
  if(!id||!isOnline()||offlineSyncing||Date.now()<offlineRetryAt||!offlineQueue.length)return;
  offlineSyncing=true;
  try{
   while(offlineQueue.length&&isOnline()&&user()===id&&session===token){
    const row=offlineQueue.find(x=>!x.locked)||offlineQueue[0];row.locked=true;writeOfflineQueue();
    const {data,error}=await supabaseClient.rpc("collector_activity_sync_offline",{
     p_day:row.day,p_seconds:row.seconds,p_request_id:row.id
    });
    if(session!==token||id!==user())return;
    if(error)throw error;
    offlineQueue=offlineQueue.filter(x=>x.id!==row.id);writeOfflineQueue();
    if(Number(data?.xp)>0)showToast("Active time synced · +"+Number(data.xp)+" XP","success");
   }
   offlineRetryAt=0;
   refreshStats();
   if(visible()&&typeof CollectorGame!=="undefined")void CollectorGame.refresh({force:true});
  }catch(error){
   if(session===token){offlineRetryAt=Date.now()+60000;console.warn("Activity sync is waiting",error);}
  }finally{if(session===token)offlineSyncing=false;}
 }
 function duration(value){
  const seconds=Math.max(0,Math.floor(Number(value)||0));
  const h=Math.floor(seconds/3600),m=Math.floor(seconds/60)%60;
  return (h?h+"h ":"")+m+"m "+seconds%60+"s";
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
  const u=syncOwner(),token=session,version=revision;if(!u)return;
  const key=keyFor(kind,id),cached=cache.get(key);
  if(cached&&Date.now()-cached.at<60000){paint(key,cached);return;}
  if(requests.has(key))return requests.get(key);
  const task=(async()=>{
   try{
    const {data,error}=await supabaseClient.rpc("collector_activity_summary",{p_user_id:kind==="community"?null:kind==="personal"?u:id});
    if(error||!data)throw error||Error("No activity data");
    if(user()!==u||token!==session||version!==revision)return;
    const entry={data,at:Date.now()};cache.set(key,entry);paint(key,entry);
   }catch(error){
    if(user()!==u||token!==session||version!==revision)return;
    const entry={error:true,at:Date.now()};cache.set(key,entry);paint(key,entry);
   }finally{if(token===session&&version===revision)requests.delete(key);}
  })();
  requests.set(key,task);return task;
 }
 function panel(kind,id=""){
  if(!["personal","community","profile"].includes(kind)||kind==="profile"&&!/^[0-9a-f-]{36}$/i.test(id))return "";
  const key=keyFor(kind,id),entry=owner===user()?cache.get(key):null;
  queueMicrotask(()=>void load(kind,id));
  const title=kind==="community"?"Community active time":kind==="profile"?"Collector active time":"Your active time";
  return '<section class="game-panel" data-collector-activity="'+key+'"><div class="game-section-title"><h3>'+title+'</h3></div><div data-activity-content>'+content(kind,entry?.data,entry?.error)+'</div>'+(kind==="personal"?'<small data-activity-pending>'+pendingText()+'</small>':"")+'<p class="muted">Visible use · pauses after 5 minutes without interaction · UTC periods</p></section>';
 }
 async function tick(){
  const u=syncOwner(),token=session,now=Date.now(),age=now-lastInput;
  if(!u||!visible())return;
  if(isOnline()&&offlineQueue.length)void syncOfflineTime();
  const idle=age>=IDLE;
  if(idle&&!running&&segmentStart===null)return;
  if(!isOnline()||failedAt){
   saveTail(now);resume=true;running=false;
   if(!idle)segmentStart=now;
   if(!isOnline()||now-failedAt<INTERVAL||idle)return;
   failedAt=0;
  }
  if(inFlight)return;
  if(resume&&segmentStart!==null&&segmentStart<now)saveTail(now);
  // Finish a partial idle window even when it is below the server's
  // 10-second heartbeat minimum. Keep delayed intervals under the sleep cap.
  if(segmentStart!==null&&((idle&&lastInput+IDLE-segmentStart<10000)||
     (now-segmentStart>35000&&now-segmentStart<=65000))){
   saveTail(now);resume=true;running=false;void syncOfflineTime();
   if(idle)return;
  }
  // A server heartbeat assigns its entire interval to the current UTC day.
  // Split at midnight and resume the clock to avoid crossing periods.
  if(segmentStart!==null&&Math.floor(segmentStart/86400000)!==Math.floor(now/86400000)){
   saveTail(now);resume=true;running=false;void syncOfflineTime();
   if(idle)return;
  }
  const starting=resume||!running;
  if(starting)schedule();
  inFlight=true;resume=false;running=true;segmentStart=idle?null:now;
  try{
   const {data,error}=await supabaseClient.rpc("collector_activity_track",{
    p_resume:starting,p_idle_seconds:Math.max(0,Math.floor(age/1000))
   });
   if(error)throw error;
   if(user()!==u||session!==token)return;
   if(idle&&Date.now()-lastInput>=IDLE){running=false;resume=true;}
   if(Number(data?.xp)>0&&visible()){
    showToast("Active time reward · +"+Number(data.xp)+" XP","success");
    if(typeof CollectorGame!=="undefined")void CollectorGame.refresh({force:true});
   }
   refreshStats();
  }catch{
   if(token===session){resume=true;running=false;failedAt=Date.now();}
  }finally{
   if(token===session){
    inFlight=false;
    if(resume&&visible()&&!failedAt&&isOnline()&&Date.now()-lastInput<IDLE)void tick();
   }
  }
 }
 function start(){
  if(!syncOwner()||!visible()||running||segmentStart!==null)return;
  lastInput=Date.now();segmentStart=lastInput;resume=true;void tick();
 }
 function pause(){
  saveTail();running=false;resume=true;
  if(owner&&user()===owner&&isOnline())void syncOfflineTime();
 }
 function interact(){
  if(!visible()||!owner||owner!==user())return;
  const now=Date.now(),wasIdle=now-lastInput>=IDLE;
  if(wasIdle)saveTail(now);
  lastInput=now;
  if(wasIdle){running=false;resume=true;start();}
 }
 ["pointerdown","pointermove","keydown","touchstart","scroll"].forEach(e=>window.addEventListener(e,interact,{passive:true}));
 document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState==="visible"){suspended=false;start();}
  else{suspended=true;pause();}
 });
 window.addEventListener("pagehide",()=>{suspended=true;pause();});
 window.addEventListener("pageshow",()=>{suspended=false;start();});
 window.addEventListener("offline",()=>{
  if(!visible()||!owner)return;
  saveTail();running=false;resume=true;
  if(Date.now()-lastInput<IDLE)segmentStart=Date.now();
 });
 window.addEventListener("online",()=>{
  if(!owner)return;
  saveTail();failedAt=0;offlineRetryAt=0;resume=true;running=false;
  void syncOfflineTime();
  if(visible()&&Date.now()-lastInput<IDLE)void tick();
 });
 schedule();
 start();
 root.CollectorActivity={panel,syncOfflineTime,start,pause,syncOwner,duration};
})(globalThis);
