const assert=require("node:assert/strict");
const {difference,createGate,rankCatalogMatches}=require("../assets/batch-scanner.js");
const frame=n=>new Uint8ClampedArray([n,n,n,255,n,n,n,255]);
assert.equal(difference(frame(0),frame(30)),30);
const gate=createGate();
assert.equal(gate.sample(frame(0)),false);
assert.deepEqual([30,30,30,30,30].map(n=>gate.sample(frame(n))),[false,false,false,true,false]);
assert.equal(gate.sample(frame(30)),false);
assert.equal(gate.sample(frame(0)),false);
assert.deepEqual([30,30,30,30].map(n=>gate.sample(frame(n))),[false,false,false,true]);
assert.deepEqual([65,65,65,65].map(n=>gate.sample(frame(n))),[false,false,false,true]);
gate.reset();assert.equal(gate.sample(frame(65)),false);
console.log("Batch scanner capture gate passed.");

const fs=require("node:fs"),vm=require("node:vm");
const source=fs.readFileSync("assets/batch-scanner.js","utf8");
const fn=source.slice(source.indexOf("async function saveBatchOwnership("),source.indexOf("root.BatchScanner"));
async function testSave(){
 let calls=0;
 const context=vm.createContext({session:"user",sameUser:()=>true,supabaseClient:{
  rpc:async()=>({data:{saved:true}}),
  from:()=>({upsert:(row,options)=>{calls++;assert.equal(row.user_id,"user");assert.equal(options.ignoreDuplicates,true);return {select:()=>({maybeSingle:async()=>({data:{id:"owned"}})})}}})
 }});
 vm.runInContext(fn,context);
 await context.saveBatchOwnership("card",{id:"request",quantity:2});assert.equal(calls,0);
 context.supabaseClient.rpc=async()=>({error:{code:"PGRST202"}});
 await context.saveBatchOwnership("card",{id:"request",quantity:2});assert.equal(calls,1);
 context.supabaseClient.from=()=>({upsert:()=>({select:()=>({maybeSingle:async()=>({data:null})})})});
 await assert.rejects(context.saveBatchOwnership("card",{id:"request",quantity:2}),/already exists/);
 context.supabaseClient.rpc=async()=>({error:{code:"42501",message:"Denied"}});
 await assert.rejects(context.saveBatchOwnership("card",{id:"request",quantity:2}),/Denied/);
 console.log("Batch ownership save checks passed.");
}
testSave().catch(e=>{console.error(e);process.exitCode=1;});

assert(!source.includes("setInterval("),"Camera must only capture on shutter press.");
assert(source.includes('data-shutter')&&source.includes('data-done'));
assert(source.includes("void pump()"),"Scans should start automatically after capture.");
assert(!source.includes("Include in bulk add"),"All resolved cards are included automatically.");

const base={card_id:"base",name:"Harrison Bader",year_made:2018,card_number:"12",set_name:"2018 Topps Finest",parallel:"Base"};
const refractor={...base,card_id:"ref",parallel:"Refractor"};
const other={...base,card_id:"other",set_name:"2018 Topps Chrome"};
const scan={name:"Harrison Bader",year_made:2018,set_name:"2018 Topps Finest",parallel:"Base"};
let ranked=rankCatalogMatches(scan,[refractor,other,base]);
assert.equal(ranked.filter(x=>x.safe).length,1);
assert.equal(ranked.find(x=>x.safe).card.card_id,"base");
assert.equal(rankCatalogMatches({...scan,card_number:"99"},[base]).some(x=>x.safe),false);
assert.equal(rankCatalogMatches({...scan,year_made:2020},[base]).some(x=>x.safe),false);
assert.equal(rankCatalogMatches({...scan,parallel:"Unknown"},[base]).some(x=>x.safe),false);
assert.equal(rankCatalogMatches({...scan,autographed:false},[{...base,autographed:true}]).some(x=>x.safe),false);
const ambiguous=rankCatalogMatches(scan,[base,{...base,card_id:"second",card_number:"13"}]);
assert.equal(ambiguous.filter(x=>x.safe).length,2);
console.log("Automatic batch catalog ranking passed.");
