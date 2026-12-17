const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const html=fs.readFileSync("index.html","utf8");
const community=fs.readFileSync("assets/collector-community.js","utf8");
function extract(start,end){
 const a=html.indexOf(start),b=html.indexOf(end,a+start.length);
 assert.ok(a>=0&&b>a,start);
 return html.slice(a,b);
}
(async()=>{
 const calls=[];
 const context={
  supabaseClient:{},
  safeTableLoad:async(client,source,table,fields,filter)=>{
   const chain={eq:(...args)=>{calls.push(args);return chain;},order:()=>chain};
   filter(chain);assert.equal(table,"card_ownership");return [{user_id:"me"}];
  }
 };
 const load=vm.runInNewContext(extract("async function loadSessionOwnership","function loadDatabase(")+";loadSessionOwnership",context);
 assert.equal((await load("me")).length,1);
 assert.deepEqual(calls,[["user_id","me"]]);
 const catalog=extract("  async function loadCatalogFromGoogleSheets","  const communityOwnershipFields");
 assert.match(catalog,/if\(cached&&!force\)/);
 assert.match(catalog,/if\(!cached.fresh\)void refreshPublicCatalogSnapshot/);
 assert.match(community,/if\(!attempted&&!refreshing\)/);
 const realtime=extract("  function setupSharedPriceUpdates","  document.addEventListener(\"visibilitychange\"");
 assert.doesNotMatch(realtime,/safeTableLoad/);
 assert.match(realtime,/payload.eventType!=="DELETE"/);
 console.log("Startup loading and price event regression checks passed.");
})().catch(error=>{console.error(error);process.exitCode=1;});
