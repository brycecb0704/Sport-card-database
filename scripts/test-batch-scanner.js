const assert=require("node:assert/strict");
const {difference,createGate,cardCrop}=require("../assets/batch-scanner.js");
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

// Framing samples the preview on a timer. Only the shutter may invoke capture.
const shutter='$(\"[data-shutter]\").onclick=()=>void capture();';
assert(source.includes(shutter));
assert(!/\bcapture\b(?=\s*[(,)])/.test(source.replace(shutter,"").replace("async function capture()","")),"Unexpected automatic capture.");
assert(source.includes('data-shutter')&&source.includes('data-done'));
assert(source.includes("void pump()"),"Scans should start automatically after capture.");
assert(!source.includes("Include in bulk add"),"All resolved cards are included automatically.");



const matchSource=source.slice(source.indexOf("function matchItem("),source.indexOf("function refresh("));
let decision;
const matchContext=vm.createContext({getAddCardScanPlan:()=>decision});
vm.runInContext(matchSource,matchContext);
const card={card_id:"exact"},item={data:{name:"Player"}};
decision={match:card,create:false};matchContext.matchItem(item);
assert.equal(item.match,card);assert.equal(item.newCard,false);
decision={match:null,create:false};matchContext.matchItem(item);
assert.equal(item.match,null);assert.equal(item.newCard,false);
decision={match:null,create:true};matchContext.matchItem(item);
assert.equal(item.newCard,true);
console.log("Batch uses the shared Add Card scan plan.");

// Exercise the actual shared Add Card decision with a catalog response.
const html=fs.readFileSync("index.html","utf8");
const start=html.indexOf("function getAutomaticAddCardMatch("),end=html.indexOf("function showAutomaticCatalogMatch(",start);
const shared=vm.createContext({clean:v=>String(v??"").trim(),firstCardValue:(d,...ks)=>ks.map(k=>d[k]).find(v=>v!=null&&String(v).trim()!=="")||""});
vm.runInContext(html.slice(start,end),shared);
const scan={name:"Player",year_made:2018,card_number:"12",card_brand:"Topps",set_name:"Finest",sport:"Baseball",parallel:"Base",confidence:"medium"};
const empty={exact:[],possible:[],blocking:[],complete:true};
assert.equal(shared.getAddCardScanPlan(scan,empty).create,true);
assert.equal(shared.getAddCardScanPlan({...scan,card_number:""},empty).create,false);
assert.equal(shared.getAddCardScanPlan({...scan,recognition_fallback:true},empty).create,true);
assert.equal(shared.getAddCardScanPlan(scan,{...empty,blocking:[{}]}).create,false);
const exact={...empty,exact:[card]};
assert.equal(shared.getAddCardScanPlan(scan,exact).match,card);
assert.equal(shared.getAddCardScanPlan({...scan,recognition_fallback:true},exact).match,card);
assert.equal(shared.getAddCardScanPlan({...scan,confidence:"low"},exact).match,null);
console.log("Shared Add Card automatic creation decisions passed.");

async function testBulkResolution(){
 const snippet=source.slice(source.indexOf("async function resolveBatchCard("),source.indexOf("function cacheBatchCard("));
 const ctx=vm.createContext({ensureSupabaseCard:async c=>({path:"existing",c}),resolveNew:async()=>({path:"new"})});
 vm.runInContext(snippet,ctx);
 assert.equal((await ctx.resolveBatchCard({match:{}})).path,"existing");
 assert.equal((await ctx.resolveBatchCard({newCard:true})).path,"new");
 await assert.rejects(ctx.resolveBatchCard({state:"error"}),/identity/);
 await assert.rejects(ctx.resolveBatchCard({data:{name:"Player"}}),/identity/);
 assert(!source.includes("Review in Add Card"),"Bulk import must not require individual review.");
 console.log("Only identified cards are imported.");
}
testBulkResolution().catch(e=>{console.error(e);process.exitCode=1;});

const priceSource=source.slice(source.indexOf("function queueBatchPricing("),source.indexOf("async function resolveNew("));
(async()=>{
 const calls=[];
 const ctx=vm.createContext({priceQueue:new Map(),pricingWorker:null,dialog:null,currentUser:{id:"u"},setTimeout,
  getPrice:id=>id==="cached"?{estimated_value:15,source:"admin_manual"}:null,showToast:()=>{},
  resolveCatalogCardId:id=>id,priceAttemptResults:new Map(),updateUserInterface:()=>{},renderAllScreens:()=>{},
  refreshCardPrice:async(id,force,silent)=>{calls.push([id,force,silent]);return true;},console});
 vm.runInContext(priceSource,ctx);
 const a={priceUuid:"a"},b={priceUuid:"a"},c={priceUuid:"cached"};
 ctx.queueBatchPricing([a,b,c],"u");
 await vm.runInContext("pricingWorker",ctx);
 assert.equal(calls.length,1);assert.deepEqual(calls[0],["a",false,true]);
 assert.equal(a.priceStatus,"Price updated");assert.equal(b.priceStatus,"Price updated");assert.equal(c.priceStatus,"Price available");
 console.log("Batch pricing queue checks passed.");
})().catch(e=>{console.error(e);process.exitCode=1;});


const choose=html.slice(html.indexOf("async function chooseCardFromLibrary("),html.indexOf("// OPEN ADD CARD",html.indexOf("async function chooseCardFromLibrary(")));
const create=html.slice(html.indexOf("async function createIdentifiedCard("),html.indexOf("// Reuse the normal Add Card review",html.indexOf("async function createIdentifiedCard(")));
assert(choose.includes('closeModal("addCardModal")')&&!choose.includes("openOwnershipEditor("),"A successful catalog add should return to the previous page.");
const success=create.slice(create.indexOf("const ownership=await saveIdentifiedOwnership"),create.indexOf("  } catch (error)"));
assert(success.includes('closeModal("addCardModal")')&&!success.includes("openOwnershipEditor("),"A successful scanned add should return to the previous page.");
assert(source.indexOf("queueBatchPricing([item],session)")<source.indexOf("async function syncBatchOwnership("),"Pricing starts as soon as the ownership save is confirmed.");
assert(!source.slice(source.indexOf("async function saveAll("),source.indexOf("async function syncBatchOwnership(")).includes("loadDatabase("),"Pricing must not wait for a full catalog reload.");
console.log("Post-save navigation and pricing checks passed.");

const pairSource=source.slice(source.indexOf("function discardFront("),source.indexOf("function updateCapture("));
const paired=[];
const pairContext=vm.createContext({crypto:{randomUUID:()=>"draft-id"},persistDraft:async()=>{},singleCapture:null,pendingFront:null,release:()=>{},urlFor:()=> "blob:front",updateCapture:()=>{},add:(...args)=>paired.push(args),items:[],MAX:50,message:()=>{}});
vm.runInContext(pairSource,pairContext);
pairContext.stageFront("front","front.jpg");
pairContext.finishPair("back");
assert.deepEqual(paired,[["front","front.jpg","back","draft-id"]]);
assert.equal(pairContext.pendingFront,null);
pairContext.stageFront("front2","front2.jpg");pairContext.finishPair();
assert.deepEqual(paired[1],["front2","front2.jpg",null,"draft-id"]);
console.log("Front/back pairing checks passed.");
for(const [w,h] of [[1920,1080],[1080,1920],[1000,1000]])for(const landscape of [false,true]){
 const r=cardCrop(w,h,landscape),ratio=landscape?7/5:5/7;
 assert(Math.abs(r.width/r.height-ratio)<1e-9);
 assert(r.x>=0&&r.y>=0&&r.x+r.width<=w&&r.y+r.height<=h);
 assert(Math.abs(r.x*2+r.width-w)<1e-9&&Math.abs(r.y*2+r.height-h)<1e-9);
}
console.log("Centered portrait and landscape capture checks passed.");

const controls=source.match(/<div class="batch-floating-top">.*?<strong data-count>/)?.[0];
assert(controls && controls.includes("data-close") && controls.indexOf("data-close")<controls.indexOf("data-rotate-guide"),"Close precedes rotate in the floating controls.");
assert(source.includes('rotate.onclick=')&&source.includes('guide.classList.toggle("wide")'),'Rotate guide remains available.');

const {visibleCardCrop}=require("../assets/batch-scanner.js");
assert.deepEqual(visibleCardCrop(1000,1000,{left:0,top:0,width:500,height:500},{left:100,top:50,width:300,height:400}),{x:200,y:100,width:600,height:800});
assert.deepEqual(visibleCardCrop(1600,900,{left:10,top:20,width:450,height:900},{left:10,top:20,width:450,height:900}),{x:575,y:0,width:450,height:900});
assert.equal(visibleCardCrop(0,0,{},{}),null);
assert(source.includes('classList.add("batch-fullscreen")')&&source.includes('classList.remove("batch-fullscreen")'),"Only capture uses full screen.");

assert(source.includes("if(items.every(item=>item.saved))")&&source.includes("returnToOrigin();"),"Return to the original page after all cards save.");
assert(source.includes("window.scrollTo(0,previousScroll)"),"Restore the original scroll position.");
assert(source.includes("retry<3")&&source.includes("429,500,502,503,504"),"Retry temporary pricing failures.");

const {previewTracker}=require('../assets/batch-scanner.js');
function preview(deg,dx=0,light=215,wide=false){
 const buffer=new Uint8ClampedArray(96*160*4),r=deg*Math.PI/180;
 for(let y=0;y<160;y++)for(let x=0;x<96;x++){
  const a=x-48-dx,b=y-80;
  const u=a*Math.cos(r)+b*Math.sin(r),v=b*Math.cos(r)-a*Math.sin(r);
  const inside=Math.abs(u)<(wide?35:25)&&Math.abs(v)<(wide?25:35);
  const i=(y*96+x)*4;
  buffer[i]=buffer[i+1]=buffer[i+2]=inside?light:45;buffer[i+3]=255;
 }
 return buffer;
}

for(const [angle,offset,light,wide] of [[0,0,215,false],[9,8,215,false],[-12,2,215,false],[28,0,215,false],[6,6,72,false],[12,3,220,true]]){
 const tracker=previewTracker(),pixels=preview(angle,offset,light,wide);
 let box;
 for(let tick=0;tick<4&&!box?.locked;tick++)box=tracker.update(pixels,96,160);
 assert(box?.locked,"Preview failed at "+angle);
 assert(Math.abs(box.angle*180/Math.PI-angle)<5);
 assert(Math.abs(box.x*96-48-offset)<4);
 assert.equal(box.width*96>box.height*160,wide);
 const blank=preview(0,0,45);
 assert(tracker.update(blank,96,160)?.locked);
 assert.equal(tracker.angle,0,"A missed frame cannot steer the shutter");
 tracker.update(blank,96,160);
 assert.equal(tracker.update(blank,96,160),null);
}
const desk=preview(0,0,45);
desk.fill(225,96*80*4);
assert.equal(previewTracker().update(desk,96,160),null);
console.log("Tilted, low contrast, landscape, missed frame and empty preview tests passed");
