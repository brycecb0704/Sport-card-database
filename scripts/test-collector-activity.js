const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
let now=1000000,interval;const events={},docEvents={},calls=[];
class Clock extends Date {static now(){return now;}}
const document={visibilityState:"visible",addEventListener:(k,f)=>docEvents[k]=f,querySelector:()=>null,querySelectorAll:()=>[]};
const context={Date:Clock,document,window:{addEventListener:(k,f)=>events[k]=f},
 currentUser:{id:"00000000-0000-0000-0000-000000000001"},
 supabaseClient:{rpc:async(name,args)=>{calls.push([name,args.p_resume]);return {data:{xp:0}};}},
 setInterval:f=>{interval=f;},queueMicrotask,showToast:()=>{},console};
vm.runInNewContext(fs.readFileSync("assets/collector-activity.js","utf8"),context);
const flush=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
 await flush();assert.deepEqual(calls[0],["collector_activity_tick",true]);
 now+=30000;interval();await flush();assert.deepEqual(calls[1],["collector_activity_tick",false]);
 document.visibilityState="hidden";docEvents.visibilitychange();now+=30000;interval();await flush();assert.equal(calls.length,2);
 document.visibilityState="visible";docEvents.visibilitychange();await flush();assert.deepEqual(calls[2],["collector_activity_tick",true]);
 now+=100000;interval();await flush();assert.equal(calls.length,3);
 events.pointerdown();await flush();assert.deepEqual(calls[3],["collector_activity_tick",true]);
 console.log("Collector activity tracking checks passed.");
})().catch(e=>{console.error(e);process.exitCode=1;});
