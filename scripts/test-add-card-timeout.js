const assert=require("node:assert/strict");
const fs=require("node:fs");
const html=fs.readFileSync("index.html","utf8");
const scan=html.slice(html.indexOf("async function identifyCardFromImage("),html.indexOf("async function fileToBase64("));
const save=html.slice(html.indexOf("function cacheSavedOwnership("),html.indexOf("// SAVE CARD",html.indexOf("async function saveOwnershipRecord(")));
const modal=html.slice(html.indexOf("async function saveOwnershipFromModal("),html.indexOf("// DELETE OWNERSHIP",html.indexOf("async function saveOwnershipFromModal(")));
assert(!modal.includes("await loadDatabase()"),"Save must not reload the master catalog");
assert(!save.includes("await CollectorGame.refresh"),"XP must not block ownership save");
assert(scan.includes("65000"),"Browser deadline leaves room for the bounded backend fallback");
(async()=>{
 const statuses=[],toasts=[],filled=[];
 const nodes={addCardPhotoStatus:{textContent:""}};
 let requestOptions,timerDelay,cleared=false;
 const card={name:"Test player",card_number:"001",confidence:"high"};
 const identify=new Function("supabaseClient","fileToBase64","document","currentUser","showToast","fillCardFormFromAI","IDENTIFY_FUNCTION_NAME","applyScanYearHint","setTimeout","clearTimeout","console",scan+";return identifyCardFromImage;")(
 {functions:{invoke:async(name,options)=>{requestOptions=options;assert.equal(name,"identify-card");return {data:{card}};}}},async()=>({base64:"abc",mimeType:"image/jpeg"}),
 {getElementById:id=>nodes[id]}, {id:"user"},(...a)=>toasts.push(a),c=>filled.push(c),"identify-card",data=>data,
 (fn,ms)=>{timerDelay=ms;return 7;},id=>{assert.equal(id,7);cleared=true;},console);
 assert.deepEqual(await identify({name:"front.jpg"},{name:"back.jpg"}),card);
 assert.equal(timerDelay,65000);assert.equal(requestOptions.timeout,65000);assert.ok(requestOptions.signal instanceof AbortSignal);
 assert.equal(requestOptions.body.back_image,"abc");assert(cleared);assert.deepEqual(filled,[card]);
 const allOwnership=[],ownershipByUserCard=new Map(),ownershipsByCard=new Map();
 let xpCalled=0,invalidated=0;
 const client={from:name=>({upsert:(payload)=>({select:()=>({maybeSingle:async()=>({data:{...payload,id:"owned"}})})})})};
 const saveFn=new Function("currentUser","resolveOwnershipCardId","resolveCatalogCardId","supabaseClient","numberValue","allOwnership","ownershipByUserCard","ownershipsByCard","CatalogExplorer","CollectorGame",save+";return saveOwnershipRecord;")(
 {id:"user"},async()=>"uuid",()=>"catalog",client,Number,allOwnership,ownershipByUserCard,ownershipsByCard,
 {invalidateOwnership:()=>invalidated++},{refresh:()=>{xpCalled++;return new Promise(()=>{});}});
 const saved=await saveFn("catalog",{quantity:2,possession:"Collection"});
 assert.equal(saved.quantity,2);assert.equal(allOwnership.length,1);
 assert.equal(ownershipByUserCard.get("user|catalog"),saved);assert.equal(ownershipByUserCard.get("user|uuid"),saved);
 assert.equal(ownershipsByCard.get("catalog")[0],saved);assert.equal(xpCalled,1);assert.equal(invalidated,1);
 await saveFn("catalog",{quantity:3});assert.equal(allOwnership.length,1);assert.equal(ownershipByUserCard.get("user|catalog").quantity,3);
 // First-copy insert must be idempotent and not reset a pre-existing quantity or grade.
 let stored=null;
 const firstClient={from:()=>({upsert:(payload,options)=>{assert.equal(options.ignoreDuplicates,true);const previous=stored;if(!stored)stored={...payload,id:"first",grade:"PSA 9"};return {select:()=>({maybeSingle:async()=>({data:previous?null:stored})})};},select:()=>({eq:()=>({eq:()=>({maybeSingle:async()=>({data:stored})})})})})};
 const firstFn=new Function("currentUser","supabaseClient","cacheSavedOwnership",save.slice(save.indexOf("async function ensureFirstOwnership("),save.indexOf("async function saveOwnershipRecord("))+";return ensureFirstOwnership;")({id:"user"},firstClient,()=>{});
 const first=await firstFn({id:"uuid",card_id:"catalog"},"user");assert.equal(first.quantity,1);stored.quantity=7;const again=await firstFn({id:"uuid",card_id:"catalog"},"user");assert.equal(again.quantity,7);assert.equal(again.grade,"PSA 9");
 assert(!html.slice(html.indexOf("async function createIdentifiedCard()"),html.indexOf("function clearAIIdentificationReview()")).includes("Shared card created. Add your copy."));
 assert(html.includes("await saveIdentifiedOwnership(created,ownerId)"));
 console.log("Scan deadline, front/back request, timer cleanup and nonblocking ownership saves passed");
})().catch(e=>{console.error(e);process.exitCode=1;});
