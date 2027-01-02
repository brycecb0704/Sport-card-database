const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
let now=1000000,interval;const events={},docEvents={},calls=[];
class Clock extends Date {static now(){return now;}}
const document={visibilityState:"visible",addEventListener:(k,f)=>docEvents[k]=f,querySelector:()=>null,querySelectorAll:()=>[]};
const storage=new Map();let serial=0;
const context={crypto:{randomUUID:()=>String(++serial)},navigator:{onLine:true},localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},Date:Clock,document,window:{addEventListener:(k,f)=>events[k]=f},
 currentUser:{id:"00000000-0000-0000-0000-000000000001"},
 supabaseClient:{rpc:async(name,args)=>{calls.push([name,{...args}]);return {data:{xp:0}};}},
 setInterval:f=>{interval=f;},queueMicrotask,showToast:()=>{},console};
vm.runInNewContext(fs.readFileSync("assets/collector-activity.js","utf8"),context);
const flush=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
 await flush();assert.equal(calls[0][0],"collector_activity_track");assert.equal(calls[0][1].p_resume,true);
 now+=30000;interval();await flush();assert.equal(calls[1][1].p_resume,false);assert.equal(calls[1][1].p_idle_seconds,30);
 for(let n=0;n<8;n++){now+=30000;interval();await flush();}assert.equal(calls.at(-1)[1].p_idle_seconds,270);
 now+=30000;interval();await flush();assert.equal(calls.at(-1)[1].p_idle_seconds,300);
 now+=30000;interval();await flush();assert.equal(calls.length,11);
 events.pointermove();await flush();assert.equal(calls.at(-1)[1].p_resume,true);
 document.visibilityState="hidden";docEvents.visibilitychange();now+=30000;interval();await flush();assert.equal(calls.length,12);
 document.visibilityState="visible";docEvents.visibilitychange();await flush();assert.equal(calls.at(-1)[1].p_resume,true);
 const saved=()=>calls.filter(([name])=>name==="collector_activity_sync_offline").map(([,args])=>args);
 const hide=()=>{document.visibilityState="hidden";docEvents.visibilitychange();events.pagehide();};
 const show=()=>{document.visibilityState="visible";docEvents.visibilitychange();events.pageshow();};
 now+=17000;hide();await flush();
 assert.deepEqual(saved().map(r=>r.p_seconds),[17],"Visibility and pagehide must flush once");
 now+=3600000;interval();await flush();show();await flush();
 assert.equal(saved().length,1,"Background time must not be counted");
 now+=6000;context.navigator.onLine=false;events.offline();
 now+=30000;interval();await flush();
 now+=11000;context.navigator.onLine=true;events.online();await flush();
 assert.deepEqual(saved().map(r=>r.p_seconds),[17,47],"Save both sides of a network change");
 assert.equal(calls.at(-1)[1].p_resume,true);
 hide();await flush();
 now=Date.parse("2027-01-01T23:59:50Z");show();await flush();now+=30000;interval();await flush();
 assert.deepEqual(saved().slice(-2).map(r=>[r.p_day,r.p_seconds]),[["2027-01-01",10],["2027-01-02",20]]);
 assert.equal(context.CollectorActivity.duration(90061),"25h 1m 1s");
 // App starts before authentication. Signing in starts the clock immediately.
 context.currentUser=null;context.CollectorActivity.syncOwner();now+=10000;
 context.currentUser={id:"second"};context.CollectorActivity.start();await flush();
 assert.equal(calls.at(-1)[1].p_resume,true);
 const count=calls.length;
 context.CollectorActivity.start();await flush();assert.equal(calls.length,count);
 // The last offline interval stops at five minutes, including a partial tick.
 context.navigator.onLine=false;events.offline();
 for(let n=0;n<10;n++){now+=31000;interval();await flush();}
 now+=60000;context.navigator.onLine=true;events.online();await flush();
 assert.equal(saved().at(-1).p_seconds,300);
 assert.equal(storage.get("sports-card-offline-activity:second"),"[]");
 // Start another session with a four-second remainder at the idle boundary.
 hide();await flush();show();await flush();
 now+=4000;events.pointerdown();now+=26000;interval();await flush();
 for(let n=0;n<10;n++){now+=30000;interval();await flush();}
 assert.equal(saved().at(-1).p_seconds,4);
 console.log("Active time, offline replay, midnight, background and idle checks passed.");
})().catch(e=>{console.error(e);process.exitCode=1;});
