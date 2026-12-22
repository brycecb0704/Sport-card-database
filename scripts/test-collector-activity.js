const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
let now=1000000,interval;const events={},docEvents={},calls=[];
class Clock extends Date {static now(){return now;}}
const document={visibilityState:"visible",addEventListener:(k,f)=>docEvents[k]=f,querySelector:()=>null,querySelectorAll:()=>[]};
const context={Date:Clock,document,window:{addEventListener:(k,f)=>events[k]=f},
 currentUser:{id:"00000000-0000-0000-0000-000000000001"},
 supabaseClient:{rpc:async(name,args)=>{calls.push([name,{...args}]);return {data:{xp:0}};}},
 setInterval:f=>{interval=f;},queueMicrotask,showToast:()=>{},console};
vm.runInNewContext(fs.readFileSync("assets/collector-activity.js","utf8"),context);
const flush=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
 await flush();assert.equal(calls[0][0],"collector_activity_track");assert.equal(calls[0][1].p_resume,true);
 now+=90000;interval();await flush();assert.equal(calls[1][1].p_resume,false);assert.equal(calls[1][1].p_idle_seconds,90);
 now+=209000;interval();await flush();assert.equal(calls[2][1].p_idle_seconds,299);
 now+=30000;interval();await flush();assert.equal(calls[3][1].p_idle_seconds,329);
 now+=30000;interval();await flush();assert.equal(calls.length,4);
 events.pointermove();await flush();assert.equal(calls[4][1].p_resume,true);
 document.visibilityState="hidden";docEvents.visibilitychange();now+=30000;interval();await flush();assert.equal(calls.length,5);
 document.visibilityState="visible";docEvents.visibilitychange();await flush();assert.equal(calls[5][1].p_resume,true);
 console.log("Collector idle tracking checks passed.");
})().catch(e=>{console.error(e);process.exitCode=1;});
