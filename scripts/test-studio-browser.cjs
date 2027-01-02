// Real Chromium browser smoke tests, using local fixtures only. Never sign in
// to the production project or make a live Supabase/Google/eBay request.
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const mime = {".html":"text/html",".css":"text/css",".js":"application/javascript"};
const root=process.cwd();
const server=http.createServer((req,res)=>{
  const file=path.resolve(root,"."+new URL(req.url,"http://localhost").pathname.replace(/^\/$/,"/index.html"));
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);return res.end();}
  res.setHeader("Content-Type",mime[path.extname(file)]||"text/plain");fs.createReadStream(file).pipe(res);
});
const stub=`window.supabase={createClient:()=>{
 const q=()=>{const b={select:()=>b,eq:()=>b,order:()=>b,range:()=>b,limit:()=>b,single:async()=>({data:null,error:null}),maybeSingle:async()=>({data:null,error:null}),then:resolve=>Promise.resolve({data:[],error:null}).then(resolve)};return b;};
 return {auth:{getSession:async()=>({data:{session:null}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},channel:()=>({on(){return this},subscribe(){return this}}),from:q,storage:{from:()=>({getPublicUrl:()=>({data:{publicUrl:""}})})},rpc:async(name)=>({data:name==="collector_game_state"?{xp:160,earned_count:5,pending_count:0,weekly_count:3,weekly_rare_count:1,rare_count:1,active_count:5,blocked_count:0,recent_rewards:[]}:name==="collector_admin_mode"?{eligible:false,active:false}:[],error:null})};
}};`;
(async()=>{
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const url="http://127.0.0.1:"+server.address().port;
 const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
 try{
  for(const viewport of [{width:1440,height:900},{width:390,height:844},{width:320,height:740}]){
   const page=await browser.newPage({viewport});
   const errors=[];page.on("pageerror",e=>errors.push(e.message));
   await page.route("**/*",route=>{const u=route.request().url();if(u.startsWith(url))return route.continue();if(u.includes("supabase-js"))return route.fulfill({contentType:"application/javascript",body:stub});if(u.includes("JsBarcode"))return route.fulfill({contentType:"application/javascript",body:"window.JsBarcode=()=>{};"});return route.abort();});
   await page.goto(url);await page.waitForFunction(()=>typeof showApplication==="function"&&typeof CollectorGame!=="undefined");
   await page.waitForTimeout(100);
   // Public catalog caching: real IndexedDB, isolated test data; no live requests.
   await page.evaluate(async()=>{
    const key=GOOGLE_CATALOG_SHEET_ID+":normalized-v1",old=loadGoogleSheetTab;
    let calls=0,fail=false;
    try{
     loadGoogleSheetTab=async(name)=>{calls++;if(fail)throw Error("Fixture offline");return name==="Cards"?[{card_id:"cache-fixture",player_name:"Fixture Player",year:"2026",brand:"Topps",set_name:"Series 1",series:"Series 1",card_number:"001"}]:[{set_id:"fixture-set",year:"2026",brand:"Topps",set_name:"Series 1",series:"Series 1"}];};
     const first=await loadCatalogFromGoogleSheets(true);
     if(first.cards[0].card_number!=="001"||calls!==2)throw Error("First catalog load failed");
     // Wait for the actual browser storage transaction.
     for(let i=0;i<25&&!await PublicCatalogCache.read(key);i++)await new Promise(r=>setTimeout(r,20));
     const second=await loadCatalogFromGoogleSheets();
     if(!second.cached||calls!==2||second.cards[0].card_number!=="001")throw Error("Cache was not reused");
     fail=true;
     const offline=await loadCatalogFromGoogleSheets(true);
     if(!offline.stale||offline.cards.length!==1)throw Error("Offline catalog recovery failed");
    }finally{loadGoogleSheetTab=old;}
   });
   // Exercise recovery UI with a fake auth service. No email or actual password change.
   await page.evaluate(()=>{supabaseClient.auth.resetPasswordForEmail=async(email,options)=>{window.testReset={email,redirect:options.redirectTo};return {error:null};};});
   await page.locator("#forgotPasswordButton").click();
   await page.locator("#resetEmail").fill("collector@example.invalid");
   await page.locator('#forgotPasswordForm button[type="submit"]').click();
   await page.waitForFunction(()=>window.testReset?.email==="collector@example.invalid");
   assert((await page.evaluate(()=>window.testReset.redirect)).endsWith("?password-reset=1"));
   await page.locator("#forgotPasswordForm button").filter({hasText:"Back to login"}).click();
   assert(await page.locator("#loginForm").isVisible());
   await page.evaluate(()=>{passwordRecovery=true;passwordRecoveryUser="recovery-fixture";displayPasswordRecovery();supabaseClient.auth.getSession=async()=>({data:{session:{user:{id:"recovery-fixture"}}}});supabaseClient.auth.updateUser=async({password})=>{window.testChanged=password;return {error:null};};supabaseClient.auth.signOut=async()=>({error:null});});
   await page.locator("#recoveryPassword").fill("fixture-only-123");
   await page.locator("#recoveryConfirm").fill("fixture-only-123");
   await page.locator('#recoveryPasswordForm button[type="submit"]').click();
   await page.waitForFunction(()=>window.testChanged==="fixture-only-123"&&!passwordRecovery);
   assert(await page.locator("#loginForm").isVisible());
   await page.evaluate(()=>{
    supabaseClient.auth.getSession=async()=>({data:{session:null}});

    currentUser={id:"collector-fixture",email:"test@example.invalid"};
    currentProfile={id:currentUser.id,username:"collector",display_name:"Collector",role:"user"};
    allProfiles=[currentProfile];
    allSports=[{id:"baseball",name:"Baseball"},{id:"football",name:"Football"}];
    allSets=[{card_set_id:"set-2025",name:"2025 Topps Baseball",sport:"Baseball",year_made:2025,card_brand:"Topps",card_series:"Series 1",card_count:350},{card_set_id:"set-football",name:"2025 Panini Prizm",sport:"Football",year_made:2025,card_brand:"Panini",card_series:"Prizm",card_count:300}];
    allCards=Array.from({length:14},(_,i)=>({card_id:"fixture-"+i,id:"00000000-0000-4000-8000-"+String(i+1).padStart(12,"0"),name:i===0?"A long player name with several parts":i===1?"Player Two":"Player "+(i+1),player_name:i===0?"A long player name with several parts":i===1?"Player Two":"Player "+(i+1),sport:i<10?"Baseball":"Football",team:i===0?"LSU Tigers":i===1?"千葉ロッテマリーンズ":"",year_made:2025,card_brand:i<10?"Topps":"Panini",card_series:i<10?"Series 1":"Prizm",card_set_id:i<10?"set-2025":"set-football",card_number:String(i+1),parallel:i===1?"Gold Refractor":"Base",print_run:i===1?99:null,verified:i<3,rookie:i===2,game_catalog_trusted:i<3,numbered:i===1}));
    allSupabaseCards=allCards;
    cardById=new Map(allCards.map(c=>[c.card_id,c]));setById=new Map(allSets.map(c=>[c.card_set_id,c]));
    supabaseCardById=new Map(allCards.map(c=>[c.id,c]));supabaseCardByCatalogId=new Map(allCards.map(c=>[c.card_id,c]));
    allOwnership=[0,1,2,3,4].map((n,i)=>({user_id:currentUser.id,card_id:allCards[n].id,quantity:i===0?2:1,possession:i===4?"Sold":"Collection",created_at:new Date(Date.now()-i*86400000).toISOString(),value:9999}));
    ownershipByUserCard=new Map(allOwnership.map(o=>[o.user_id+"|"+o.card_id,o]));ownershipsByCard=new Map(allOwnership.map(o=>[o.card_id,[o]]));
    allPrices=[{card_id:allCards[0].id,source:"ebay_active_asking",estimated_value:2.5,fetched_at:new Date().toISOString(),listing_count:5},{card_id:allCards[1].id,source:"ebay_active_asking",estimated_value:20,fetched_at:new Date().toISOString(),listing_count:2}];
    CatalogExplorer.invalidate();populateAllFilters();showApplication();updateUserInterface();showScreen("home");
   });
   await page.waitForTimeout(200);
   const checkOverflow=async label=>{const result=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));assert(result.scroll<=result.width+2,label+" horizontal overflow: "+JSON.stringify(result));};
   await checkOverflow("home "+viewport.width);
   assert.equal(await page.locator("#statCollectionValue").innerText(),"$25.00");
   assert.equal(await page.locator("#statMyCards").innerText(),"4");
   assert.equal(await page.locator("#studioPriceCoverage").innerText(),"2 of 4 cards priced");
   assert.equal(await page.locator("#studioCoveragePercent").innerText(),"50%");
   assert.equal(await page.locator("#studioRecentCards .studio-recent-row").count(),4);
   await page.screenshot({path:"artifacts/home-"+viewport.width+".png",fullPage:true});
   if(viewport.width<=800){await page.locator(".brand-menu").click();assert(await page.locator("#studioMenuModal").isVisible());await page.locator("#studioMenuModal button").filter({hasText:"Players"}).click();}else await page.locator("#navPlayers").click();
   await checkOverflow("players "+viewport.width);
   // Keep the same input mounted across debounced updates, including trailing spaces.
   const playerSearch=page.locator('#playersResults [data-browse-filter="search"]');
   const searchNode=await playerSearch.elementHandle();
   await playerSearch.pressSequentially("A long",{delay:35});
   await page.waitForTimeout(300);
   await playerSearch.press("Space");
   await page.waitForTimeout(300);
   assert.equal(await playerSearch.inputValue(),"A long ");
   assert(await searchNode.evaluate(node=>node===document.activeElement&&node.isConnected));
   await playerSearch.pressSequentially("player",{delay:35});
   await page.waitForTimeout(300);
   assert.equal(await playerSearch.inputValue(),"A long player");
   assert.equal(await page.locator("#playersResults [data-browse-open]").count(),1);
   await playerSearch.fill("");
   await page.waitForTimeout(300);
   await searchNode.dispose();
   assert((await page.locator("#playersResults .browse-directory-card").count())>0);
   await page.locator("#playersResults .browse-directory-card").first().click();await checkOverflow("player profile "+viewport.width);
   await page.evaluate(()=>showScreen("sets"));await page.locator("#setsResults .browse-directory-card").first().click();await checkOverflow("set detail "+viewport.width);
   await page.evaluate(()=>showScreen("catalog"));await checkOverflow("catalog "+viewport.width);
   assert.equal(await page.locator("#catalogResults .card-tile").count(),14);
   await page.locator("#catalogFilterPanel").evaluate(panel=>panel.open=true);
   await page.locator("#catalogTeam").selectOption("LSU Tigers");
   assert.equal(await page.locator("#catalogResults .card-tile").count(),1);
   await page.locator("#catalogTeam").selectOption("Chiba Lotte Marines");
   assert.equal(await page.locator("#catalogResults .card-tile").count(),1);
   await page.locator("#catalogTeam").selectOption("");
   if(viewport.width<=800)await page.locator("#catalogFilterPanel").evaluate(panel=>panel.open=false);
   assert.equal(await page.locator("#catalogResults .studio-card-placeholder").count(),14);
   await page.screenshot({path:"artifacts/catalog-"+viewport.width+".png",fullPage:true});
   // Real client compression and front-only image display; no external calls.
   const png=await page.evaluate(async()=>{
     const c=document.createElement("canvas");c.width=1200;c.height=1680;
     const ctx=c.getContext("2d");const grad=ctx.createLinearGradient(0,0,1200,1680);grad.addColorStop(0,"#274acd");grad.addColorStop(1,"#eee");ctx.fillStyle=grad;ctx.fillRect(0,0,c.width,c.height);ctx.font="80px sans-serif";ctx.fillStyle="#fff";ctx.fillText("Fixture card",100,200);
     const blob=await new Promise(r=>c.toBlob(r,"image/png"));
     for(const [kind,maxW,maxH,cap] of [["card",600,840,40960],["player",256,256,15360]]){
       const compressed=await SharedMedia.compress(blob,kind);const bitmap=await createImageBitmap(compressed);
       if(compressed.type!=="image/webp"||compressed.size>cap||bitmap.width>maxW||bitmap.height>maxH)throw Error("Compact image limits exceeded");bitmap.close();
     }
     // Simulate Safari returning PNG when WebP encoding is unavailable.
     const original=HTMLCanvasElement.prototype.toBlob;
     try{
      HTMLCanvasElement.prototype.toBlob=function(callback,type,quality){return original.call(this,callback,type==="image/webp"?"image/png":type,quality);};
      for(const [kind,maxW,maxH,cap] of [["card",600,840,40960],["player",256,256,15360]]){
       const compressed=await SharedMedia.compress(blob,kind),bitmap=await createImageBitmap(compressed);
       if(compressed.type!=="image/jpeg"||compressed.size>cap||bitmap.width>maxW||bitmap.height>maxH)throw Error("Safari JPEG fallback limits exceeded");
       bitmap.close();
      }
     }finally{HTMLCanvasElement.prototype.toBlob=original;}
     return c.toDataURL("image/png").split(",")[1];
   });
   await page.route("https://media-fixture.invalid/**",route=>route.fulfill({contentType:"image/png",body:Buffer.from(png,"base64")}));
   // Shared front save recovery: simulated upload conflict from a previous
   // successful object upload, plus explicit failure status for policy errors.
   await page.evaluate(async()=>{
     const user=currentUser.id,c=allCards[1],other=allCards[2];
     const canvas=document.createElement("canvas");canvas.width=100;canvas.height=140;canvas.getContext("2d").fillRect(0,0,100,140);
     const front=await new Promise(r=>canvas.toBlob(r,"image/png"));
     const oldFrom=supabaseClient.from,oldStorage=supabaseClient.storage.from,oldRpc=supabaseClient.rpc;
     let uploads=0,links=0,denied=false;
     try{
      supabaseClient.from=table=>table==="cards"?{select(){return this},eq(){return this},single:async()=>({data:{id:denied?other.id:c.id,front_image_path:null,game_catalog_blocked:false},error:null})}:oldFrom(table);
      supabaseClient.storage.from=name=>name==="shared-card-media"?{upload:async()=>{uploads++;return {error:{message:denied?"row level security policy":"Object already exists"}};},getPublicUrl:()=>({data:{publicUrl:"https://media-fixture.invalid/front.png"}})}:oldStorage(name);
      supabaseClient.rpc=async(name,args)=>{if(name!=="set_shared_card_front")return oldRpc(name,args);links++;return denied?{error:{message:"Permission denied"}}:{data:args.p_path,error:null};};
      const ok=await SharedMedia.contribute(allOwnership[1],c.card_id,user,{front,share:true});
      if(!ok||uploads!==1||links!==1||!c.front_image_path?.endsWith("/front.webp")||SharedMedia.status(c.card_id)?.state!=="saved")throw Error("Interrupted image link not recovered");
      denied=true;
      const fail=await SharedMedia.contribute(allOwnership[2],other.card_id,user,{front,share:true});
      if(fail||SharedMedia.status(other.card_id)?.state!=="error"||other.front_image_path)throw Error("Image error was hidden or falsely reported");
     }finally{delete c.front_image_path;supabaseClient.from=oldFrom;supabaseClient.storage.from=oldStorage;supabaseClient.rpc=oldRpc;}
   });

   await page.evaluate(()=>{
     allCards[0].front_image_path="https://media-fixture.invalid/front.png";
     allCards[0].back_image_path="https://media-fixture.invalid/back.png";
     allPlayers=[{id:"portrait-fixture",name:allCards[0].name,sport_id:"baseball",headshot_path:"https://media-fixture.invalid/player.png"}];
     CatalogExplorer.invalidate();showScreen("catalog");
   });
   assert.equal(await page.locator('#catalogResults img[src="https://media-fixture.invalid/front.png"]').count(),1);
   assert.equal(await page.locator('#catalogResults img[src="https://media-fixture.invalid/back.png"]').count(),0);
   assert.equal(await page.locator('#catalogResults img[src="https://media-fixture.invalid/front.png"]').getAttribute("loading"),"lazy");
   await page.evaluate(()=>CatalogExplorer.openPlayerSubject(allCards[0].name,"Baseball"));
   await page.locator(".shared-player-portrait").waitFor({state:"visible"});
   assert.equal(await page.locator(".shared-player-portrait").getAttribute("src"),"https://media-fixture.invalid/player.png");
   await checkOverflow("player portrait "+viewport.width);
   await page.evaluate(()=>openCardDetail(allCards[0]));
   assert.equal(await page.locator('#cardDetailBody img[src="https://media-fixture.invalid/front.png"]').count(),1);
   assert.equal(await page.locator('#cardDetailBody img[src="https://media-fixture.invalid/back.png"]').count(),0);
   await page.evaluate(()=>closeModal("cardDetailModal"));

   await page.evaluate(()=>showScreen("collection"));await checkOverflow("collection "+viewport.width);
   await page.locator('[data-collection-status="Collection"]').click();assert.equal(await page.locator("#collectionResults .card-tile").count(),4);
   await page.locator("#collectionListView").click();assert(await page.locator("#collectionResults").evaluate(e=>e.classList.contains("collection-list")));await checkOverflow("list "+viewport.width);
   await page.locator("#collectionGridView").click();
   await page.evaluate(()=>showScreen("leaderboard"));await checkOverflow("game center "+viewport.width);
   await page.evaluate(()=>openAccountModal());assert(await page.locator("#accountModal").isVisible());await checkOverflow("account "+viewport.width);await page.evaluate(()=>closeModal("accountModal"));
   await page.evaluate(()=>openAddCardModal());assert(await page.locator("#addCardModal").isVisible());await checkOverflow("add card "+viewport.width);
   await page.screenshot({path:"artifacts/add-card-"+viewport.width+".png",fullPage:true});
   await page.locator("[data-batch-open]").click();
   assert(await page.locator(".batch-scanner").isVisible());
   assert.equal(await page.locator("[data-files]").getAttribute("multiple"),"");
   assert(await page.locator("[data-shutter]").isVisible());
   assert(await page.locator("[data-done]").isDisabled());
   assert.equal(await page.locator("[data-auto]").count(),0);
   await page.locator(".batch-scanner [data-close]").click();
   assert.equal(await page.locator(".batch-scanner").count(),0);
   // Batch review uses the ordinary Add Card UI and stages a selection
   // without writing an ownership row.
   const bridge=await page.evaluate(async()=>{
    const card=allCards[0],before=allOwnership.length;let selected=null,cancelled=false;
    const opened=openBatchCardReview({name:card.name,year_made:card.year_made,card_number:card.card_number,
      card_brand:card.card_brand,set_name:getSetName(card),sport:card.sport,parallel:card.parallel||"Base",confidence:"high"},
      "",s=>selected=s,()=>cancelled=true);
    await chooseCardFromLibrary(card.card_id);
    return {opened,selected:selected?.cardId===card.card_id,cancelled,unchanged:before===allOwnership.length};
   });
   assert(bridge.opened&&bridge.selected&&!bridge.cancelled&&bridge.unchanged);
   assert.equal(await page.locator("#addCardModal").isVisible(),false);
   const cancelled=await page.evaluate(async()=>{let called=false;openBatchCardReview({name:"Test"},"",()=>{},()=>called=true);closeModal("addCardModal");await Promise.resolve();return called;});
   assert(cancelled);
   // An incomplete scan must still be included by the single bulk button.
   await page.evaluate(()=>{
    const oldInvoke=supabaseClient.functions,oldRpc=supabaseClient.rpc,oldLoad=loadDatabase,oldMedia=SharedMedia.contribute,oldUpload=uploadCardImage,oldFrom=supabaseClient.from.bind(supabaseClient);
    window.batchCalls=[];window.batchBacks=[];window.batchPhotoUploads=[];window.batchPhotoLinks=[];
    window.installBatchPhotoMocks=()=>{
     uploadCardImage=async(file,bucket,folder)=>{window.batchPhotoUploads.push([bucket,folder]);return "fixture/"+folder+"/photo.jpg";};
     supabaseClient.from=table=>table==="card_ownership"?{update:paths=>({eq:()=>({eq:async()=>{window.batchPhotoLinks.push(paths);return {error:null};}})})}:oldFrom(table);
    };
    let scanAttempts=0;
    supabaseClient.functions={invoke:async(name,options)=>{
     window.batchCalls.push([name,options.body.origin||"identify"]);
     if(name==="identify-card"){
      window.batchBacks.push(!!options.body.back_image);
      if(++scanAttempts<=2)return {error:{message:"Unavailable",context:new Response(JSON.stringify({error:"Gemini is temporarily overloaded or unavailable."}),{status:503})}};
      return {data:{card:{name:"Batch Fixture",year_made:2025,card_number:"999",card_brand:"Topps",set_name:"2025 Topps Test",sport:"Baseball",parallel:"Base",confidence:"high"}},error:null};
     }
     if(name==="refresh-card-price")return {data:{card_id:"00000000-0000-4000-8000-000000009999",source:"ebay_active_asking",estimated_value:12,fetched_at:new Date().toISOString()},error:null};
     if(name==="create-identified-card"&&options.body.origin==="batch")return {data:{card:{id:"00000000-0000-4000-8000-000000009999",card_id:"batch-pending-fixture",name:"Batch Fixture"}},error:null};
     throw Error("Unexpected fixture call");
    }};
    supabaseClient.rpc=async(name,args)=>{window.batchCalls.push([name,args.p_quantity]);return {data:{saved:true},error:null};};
    loadDatabase=async()=>{};SharedMedia.contribute=async()=>true;
    window.restoreBatchFixture=()=>{supabaseClient.functions=oldInvoke;supabaseClient.rpc=oldRpc;loadDatabase=oldLoad;SharedMedia.contribute=oldMedia;uploadCardImage=oldUpload;supabaseClient.from=oldFrom;allPrices=allPrices.filter(p=>p.card_id!=="00000000-0000-4000-8000-000000009999");allOwnership=allOwnership.filter(o=>o.card_id!=="00000000-0000-4000-8000-000000009999");ownershipByUserCard.delete(String(currentUser.id)+"|00000000-0000-4000-8000-000000009999");ownershipByUserCard.delete(String(currentUser.id)+"|batch-pending-fixture");ownershipsByCard.delete("00000000-0000-4000-8000-000000009999");ownershipsByCard.delete("batch-pending-fixture");allCards=allCards.filter(c=>c.card_id!=="batch-pending-fixture");allSupabaseCards=allSupabaseCards.filter(c=>c.card_id!=="batch-pending-fixture");cardById.delete("batch-pending-fixture");supabaseCardById.delete("00000000-0000-4000-8000-000000009999");supabaseCardByCatalogId.delete("batch-pending-fixture");};
    BatchScanner.open();
   });
   // Manual rotation is exercised with a live simulated camera in test-batch-drafts.
   assert(await page.locator("[data-rotate-guide]").isHidden());
   assert.equal(await page.locator("[data-step]").innerText(),"Front");
   await page.locator("[data-files]").setInputFiles({name:"scan.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=","base64")});
   await page.locator("[data-skip-back]:visible").waitFor();
   await page.locator("[data-files]").setInputFiles({name:"back.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=","base64")});
   await page.locator("[data-pair-actions]").waitFor({state:"hidden"});
   await page.locator("[data-done]").click();
   await page.waitForFunction(()=>window.batchBacks.length>0);
   assert.equal(await page.evaluate(()=>window.batchBacks[0]),true);
   await page.locator("[data-retry-all]:visible").waitFor();
   await page.locator("[data-retry-all]").click();
   await page.locator("[data-save]:enabled").waitFor();
   await page.evaluate(()=>window.installBatchPhotoMocks());
   await page.locator("[data-save]").click();
   await page.waitForFunction(()=>window.batchCalls.some(x=>x[0]==="add_scanned_card_copy"));
   await page.locator(".batch-scanner").waitFor({state:"detached"});
   assert.deepEqual(await page.evaluate(()=>window.batchPhotoUploads.map(x=>x[1])),["front","back"]);
   assert.deepEqual(await page.evaluate(()=>Object.keys(window.batchPhotoLinks[0]).sort()),["back_photo_path","front_photo_path"]);
   await page.waitForFunction(()=>window.batchCalls.some(x=>x[0]==="refresh-card-price"));
   await page.waitForFunction(()=>allPrices.some(p=>p.card_id==="00000000-0000-4000-8000-000000009999"&&p.estimated_value===12));
   assert.equal(await page.evaluate(()=>window.batchCalls.filter(x=>x[0]==="create-identified-card"&&x[1]==="batch").length),1);
   await page.evaluate(()=>window.restoreBatchFixture());
   // Use cached fixture price to avoid any automatic external request.
   await page.evaluate(()=>openCardDetail(allCards[0]));assert(await page.locator("#cardDetailModal").isVisible());await checkOverflow("card detail "+viewport.width);
   await page.screenshot({path:"artifacts/detail-"+viewport.width+".png",fullPage:true});await page.evaluate(()=>closeModal("cardDetailModal"));
   // Community: include empty profiles, only active cards, and no private fields.
   await page.evaluate(()=>{
    allProfiles.push({id:"friend-fixture",username:"friend",display_name:"Friend Collector",bio:"Baseball fan",email:"private@example.invalid"},{id:"empty-fixture",username:"empty",display_name:"Empty Collector"});
    allOwnership.push({user_id:"friend-fixture",card_id:allCards[0].id,quantity:3,possession:"Collection",grade:"9",purchase_price:12345,notes:"PRIVATE-FIXTURE-NOTE",front_photo_path:"https://private.invalid/photo.jpg"},{user_id:"friend-fixture",card_id:allCards[1].id,quantity:1,possession:"For Sale",for_sale_price:18},{user_id:"friend-fixture",card_id:allCards[2].id,quantity:1,possession:"Sold"});
    const originalFrom=supabaseClient.from.bind(supabaseClient);
    const originalRpc=supabaseClient.rpc.bind(supabaseClient);
    window.restoreCommunityFixture=()=>{supabaseClient.from=originalFrom;supabaseClient.rpc=originalRpc;};
    supabaseClient.rpc=(name,args)=>name==="collector_public_progress"?Promise.resolve({data:{xp:125,rare_count:2,weekly_count:1,rewarded_unique:2,rewarded_extra_copies:2,copy_xp:20,milestone_xp:25,weekly_bonus:0},error:null}):originalRpc(name,args);
    supabaseClient.from=table=>{
      if(table!=="profiles"&&table!=="community_card_ownership")return originalFrom(table);
      const data=table==="profiles"?allProfiles:allOwnership;
      const q={select:()=>q,order:()=>q,range:()=>Promise.resolve({data,error:null})};return q;
    };
    CollectorCommunity.reset();showScreen("community");
   });
   await page.waitForFunction(()=>document.querySelectorAll(".community-person").length===3);
   assert.equal(await page.locator(".community-person").count(),3);
   await checkOverflow("community directory "+viewport.width);
   await page.locator('[data-community-mode="stats"]').click();
   await page.getByText("Autographed copies",{exact:true}).waitFor();
   await page.getByText("Top players · copies",{exact:true}).waitFor();
   assert(!(await page.locator("#communityResults").innerText()).includes("PRIVATE-FIXTURE-NOTE"));
   await checkOverflow("community statistics "+viewport.width);
   await page.locator('[data-community-mode="collectors"]').click();
   await page.locator("#communitySearch").fill("Friend");
   assert.equal(await page.locator(".community-person").count(),1);
   await page.locator(".community-person").click();
   assert.equal(await page.locator(".community-card").count(),2);
   assert.match(await page.locator(".community-profile").innerText(),/Friend Collector/);
   await page.getByText("Lifetime XP",{exact:true}).waitFor();
   assert.match(await page.locator(".community-stats").innerText(),/125/);
   await page.getByText("Sports · copies",{exact:true}).click();
   assert(await page.locator(".community-breakdown[open]").count()===1);
   assert.match(await page.locator(".community-profile").innerText(),/4\s*Total copies/);
   assert(!(await page.locator("#communityResults").innerText()).includes("PRIVATE-FIXTURE-NOTE"));
   assert(!(await page.locator("#communityResults").innerText()).includes("private@example.invalid"));
   assert.equal(await page.locator('#communityResults img[src*="private.invalid"]').count(),0);
   await page.locator("#communityStatus").selectOption("For Sale");
   assert.equal(await page.locator(".community-card").count(),1);
   assert.match(await page.locator(".community-card").innerText(),/Asking \$18.00/);
   await checkOverflow("community profile "+viewport.width);
   await page.locator("[data-community-back]").click();
   await page.locator('[data-collector-id="empty-fixture"]').click();
   assert.equal(await page.locator(".community-card").count(),0);
   await page.evaluate(()=>{
    window.restoreCommunityFixture();
    allProfiles=allProfiles.filter(p=>!["friend-fixture","empty-fixture"].includes(p.id));
    allOwnership=allOwnership.filter(o=>o.user_id!=="friend-fixture");CollectorCommunity.reset();
   });
   // Admin UI fixture: only mock authorization inside the local browser.
   await page.evaluate(()=>{
     AdminMode.isActive=()=>true;
     currentProfile.role="admin";
     const original=supabaseClient.from.bind(supabaseClient);
     supabaseClient.from=table=>{
       if(table!=="support_requests")return original(table);
       const row={id:"request-fixture",user_id:currentUser.id,card_id:null,category:"bug",subject:"Fixture report",details:"Test review queue",status:"open",created_at:new Date().toISOString()};
       const q={select:()=>q,in:()=>q,eq:()=>q,order:()=>q,range:()=>Promise.resolve({data:[row],count:1,error:null})};return q;
     };
     showScreen("admin");
   });
   await page.locator("#adminQueueItems .collector-review-item").first().waitFor();
   await checkOverflow("admin review queue "+viewport.width);
   await page.locator("#adminQueueSearch").fill("not a matching request");assert(await page.locator("#adminSearchEmpty").isVisible());
   await page.locator("#adminQueueSearch").fill("");
   await page.locator('[data-admin-tab="catalog"]').click();await page.locator("#adminCatalogSearch").fill("Player Two");assert.equal(await page.locator("#adminCatalogResults .admin-directory-row").count(),1);
   await page.locator('[data-admin-tab="users"]').click();assert.equal(await page.locator("#adminCollectorRows .admin-directory-row").count(),1);
   await checkOverflow("admin collectors "+viewport.width);
   await page.locator('[data-admin-tab="health"]').click();assert(await page.locator("#adminHealthMetrics").isVisible());await checkOverflow("admin catalog health "+viewport.width);
   await page.locator("#adminHealthFilter").selectOption("failed");assert(await page.locator("#adminHealthRows").isVisible());
   await page.locator('[data-admin-tab="activity"]').click();assert(await page.locator("#adminActivityRows").isVisible());
   await page.locator('[data-admin-tab="system"]').click();assert(await page.locator("#adminSystemStatus").isVisible());
   await page.locator('[data-admin-tab="queue"]').click();await page.locator("#adminQueueItems .collector-review-item").first().waitFor();
   await page.screenshot({path:"artifacts/admin-"+viewport.width+".png",fullPage:true});
   await page.evaluate(()=>{AdminMode.isActive=()=>false;resetCollectorAdminWorkspace();showScreen("admin");});
   assert(!(await page.locator("#screen-admin").isVisible()),"Non-admin cannot navigate to admin workspace");
   // A just-created promo must work by UUID and catalog key without a reload.
   await page.evaluate(()=>{
    const promo={id:"00000000-0000-4000-8000-000000000555",card_id:"ai-ai-card-test-promo",name:"Albert Pujols",year_made:2006,card_number:"NNO",card_brand:"Christian Family Day",sport_id:"baseball"};
    allSupabaseCards=[...allSupabaseCards];
    cacheIdentifiedCard(promo,{sport:"Baseball",team:"St. Louis Cardinals",set_name:"Christian Family Day"});
    if(getCard(promo.id)!==getCard(promo.card_id))throw Error("Catalog key not registered");
    const owned={user_id:currentUser.id,card_id:promo.id,quantity:2,notes:"Original note",possession:"Collection"};
    cacheSavedOwnership(owned,promo.card_id,false);
    const oldFrom=supabaseClient.from;
    supabaseClient.from=table=>table!=="card_ownership"?oldFrom(table):{
      select(){return this},eq(key,value){if(value!==owned[key])throw Error("Wrong owner/card");return this},
      maybeSingle:async()=>({data:owned,error:null}),
      upsert(data){window.savedPromo=data;Object.assign(owned,data);return this}
    };
    CollectorGame.refresh=async()=>{};
    window.refreshCardPrice=async()=>true;
    closeAllModals();
    showPriceBatchReport([{id:promo.card_id,name:getCard(promo.card_id).name,identity:"NNO",status:"pending"}],0,true);
    openModal("priceBatchReport");
   });
   assert.equal(await page.locator("#priceBatchResults button").count(),0);
   await page.locator("#priceBatchReport .modal-close").click();
   await page.evaluate(()=>openCardDetail("ai-ai-card-test-promo"));
   await page.locator("#cardDetailModal button").filter({hasText:"Edit my card"}).click();
   await page.locator("#ownershipModal").waitFor({state:"visible"});
   assert(!(await page.locator("#priceBatchReport").isVisible()));
   assert.equal(await page.locator("#ownershipCardName").innerText(),"Albert Pujols");
   assert.equal(await page.locator("#ownershipQuantity").inputValue(),"2");
   await page.locator("#ownershipQuantity").fill("3");
   await page.locator("#ownershipForm button[type=submit]").click();
   await page.waitForFunction(()=>window.savedPromo?.quantity===3);
   assert.equal(await page.evaluate(()=>window.savedPromo.card_id),"00000000-0000-4000-8000-000000000555");
   assert.equal(await page.evaluate(()=>window.savedPromo.notes),"Original note");
   assert.deepEqual(errors,[],"Unexpected browser error at "+viewport.width);
   await page.close();console.log("PASS: rendered screens, navigation, filters, ownership/price dashboard and overflow at "+viewport.width+"px");
  }
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
