/* Capture locally, identify one card at a time, and review before importing. */
(function(root){
"use strict";
function difference(a,b){
 if(!a||!b||a.length!==b.length)return Infinity;
 let sum=0;for(let i=0;i<a.length;i+=4)sum+=(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]))/3;
 return sum/(a.length/4);
}
function createGate(){
 let baseline=null,previous=null,last=null,stable=0,armed=true;
 return {
  reset(){baseline=previous=last=null;stable=0;armed=true;},
  captured(frame){last=frame.slice();armed=false;stable=0;},
  sample(frame){
   if(!baseline){baseline=frame.slice();previous=frame.slice();return false;}
   const motion=difference(frame,previous);previous=frame.slice();
   if(difference(frame,baseline)<7){armed=true;stable=0;return false;}
   stable=motion<4?stable+1:0;
   if(stable>=3&&(armed||difference(frame,last)>12)){this.captured(frame);return true;}
   return false;
  }
 };
}
if(typeof module!=="undefined"&&module.exports){module.exports={difference,createGate};return;}
const MAX=50,esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let dialog=null,stream=null,starting=false,timer=null,gate=createGate(),items=[],busy=false,saving=false,session="",controller=null,urls=new Set(),sequence=0;
const $=sel=>dialog?.querySelector(sel);
const sameUser=()=>session&&String(currentUser?.id||"")===session;
function status(message){const el=$("[data-status]");if(el)el.textContent=message;}
function stopCamera(){
 clearInterval(timer);timer=null;stream?.getTracks().forEach(t=>t.stop());stream=null;
 const video=$("video");if(video)video.srcObject=null;const camera=$(".batch-camera");if(camera)camera.hidden=true;
 gate.reset();const start=$("[data-camera]");if(start)start.textContent="Start camera";
}
function close(){
 if(saving){status("Import is in progress. Please wait for the current saves.");return;}
 controller?.abort();controller=null;sequence++;stopCamera();
 for(const url of urls)URL.revokeObjectURL(url);urls.clear();items=[];busy=false;
 dialog?.close();dialog?.remove();dialog=null;
}
function open(){
 if(!currentUser?.id){showToast("Sign in to scan cards.","error");return;}
 if(dialog)return;
 session=String(currentUser.id);items=[];busy=false;saving=false;
 dialog=document.createElement("dialog");dialog.className="batch-scanner";
 dialog.innerHTML='<header><div><h2>Batch card scanner</h2><p>Capture a stack, review matches, then add to your collection.</p></div><button type="button" data-close aria-label="Close scanner">×</button></header>'+
 '<div class="batch-body"><section><h3>1. Capture cards</h3><p>Place your phone above a plain surface. Start with the guide empty, then slide one card into the frame at a time.</p>'+
 '<div class="batch-camera" hidden><div class="batch-actions"><label hidden>Capture side <select data-side><option value="front">Front</option><option value="back">Back</option></select></label><label data-target-label hidden>Match back to front <select data-target></select></label></div><div class="batch-view"><video autoplay playsinline muted></video><div class="batch-guide"></div></div><label><input type="checkbox" data-auto checked> Automatically capture when stable</label><div class="batch-actions"><button type="button" data-capture>Capture now</button><button type="button" data-calibrate>Reset empty frame</button></div></div>'+
 '<div class="batch-actions"><button type="button" data-camera>Start camera</button><label class="batch-upload">Upload multiple photos<input type="file" data-files accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple></label></div>'+
 '<p>Start with the front of each card. Optionally add a rear photo for identification, just like normal Add Card. Only the front can be saved to the card profile. Keep this window open until saves are confirmed.</p></section>'+
 '<section><h3>2. Identify and review</h3><div class="batch-actions"><button type="button" data-identify>Identify pending photos</button><button type="button" data-approve>Approve exact matches</button></div><p data-status role="status" aria-live="polite"></p><div data-list class="batch-list"></div></section></div>'+
 '<footer><label><input type="checkbox" data-share checked> Save front photo to the card profile when missing</label><small>The optional back photo is used only for identification and is not saved.</small><button type="button" data-save>Add approved cards</button><button type="button" data-close-footer>Close</button></footer>';
 document.body.appendChild(dialog);dialog.showModal();
 dialog.addEventListener("cancel",e=>{e.preventDefault();close();});
 $("[data-close]").onclick=close;$("[data-close-footer]").onclick=close;
 $("[data-camera]").onclick=()=>stream?stopCamera():void startCamera();
 $("[data-capture]").onclick=()=>capture();
 $("[data-side]").onchange=()=>{gate.reset();render();status("Leave the guide empty briefly to calibrate the selected side.");};
 $("[data-target]").onchange=()=>{gate.reset();status("Leave the guide empty briefly to calibrate.");};
 $("[data-calibrate]").onclick=()=>{gate.reset();status("Keep the guide empty while the new baseline is captured.");};
 $("[data-files]").onchange=async e=>{
  const current=dialog,files=[...e.target.files];e.target.value="";
  busy=true;render();
  try{
   for(const file of files){if(items.length>=MAX)break;
    status("Preparing photo "+(files.indexOf(file)+1)+" of "+files.length+"…");
    try{const blob=await normalize(file);if(dialog!==current)return;addBlob(blob,file.name);render();}
    catch(err){status("Could not open "+file.name+". Try a JPG, PNG or WebP photo.");}
   }
  }finally{if(dialog===current){busy=false;render();}}
 };
 $("[data-identify]").onclick=()=>void identify();
 $("[data-approve]").onclick=()=>{if(busy)return;for(const item of items)if((item.match||item.newCard)&&!item.saved)item.approved=true;render();};
 $("[data-save]").onclick=()=>void save();
 render();
}
function attachBack(item,blob){
 if(!item||item.saved||busy)return;
 if(item.backUrl){URL.revokeObjectURL(item.backUrl);urls.delete(item.backUrl);}
 item.backBlob=blob;item.backUrl=URL.createObjectURL(blob);urls.add(item.backUrl);
 resetIdentification(item);
}
function resetIdentification(item){
 item.state="pending";item.approved=false;item.match=null;item.data=null;item.candidates=[];item.newCard=false;item.error="";
}
function addBlob(blob,name){
 if(items.length>=MAX){status("Batch limit reached. Review and add these cards first.");return;}
 const url=URL.createObjectURL(blob);urls.add(url);
 items.push({id:crypto.randomUUID(),blob,url,name:name||"Camera capture",state:"pending",approved:false,quantity:1});
}
async function normalize(file){
 if(file.size>20*1024*1024)throw Error("Photo is too large.");
 const url=URL.createObjectURL(file);
 try{
  const img=new Image();img.src=url;await img.decode();
  const scale=Math.min(1,1440/Math.max(img.naturalWidth,img.naturalHeight));
  const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
  canvas.getContext("2d").drawImage(img,0,0,canvas.width,canvas.height);
  return await blobFrom(canvas);
 }finally{URL.revokeObjectURL(url);}
}
function blobFrom(canvas){return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error("Capture failed.")),"image/jpeg",0.86));}
function rect(video){
 const w=video.videoWidth,h=video.videoHeight,width=Math.min(w*.72,h*.88*5/7),height=width*7/5;
 return {x:(w-width)/2,y:(h-height)/2,width,height,w,h};
}
function frame(){
 const video=$("video");if(!video?.videoWidth)return null;
 const r=rect(video),canvas=document.createElement("canvas");canvas.width=18;canvas.height=25;
 const ctx=canvas.getContext("2d",{willReadFrequently:true});ctx.drawImage(video,r.x,r.y,r.width,r.height,0,0,18,25);
 return ctx.getImageData(0,0,18,25).data;
}
async function startCamera(){
 if(starting)return;
 if(!navigator.mediaDevices?.getUserMedia){status("Camera access requires HTTPS and a supported browser. You can upload photos instead.");return;}
 const current=dialog;starting=true;
 try{
  const incoming=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"},width:{ideal:1920},height:{ideal:1080}},audio:false});
  if(dialog!==current){incoming.getTracks().forEach(t=>t.stop());return;}
  stream=incoming;const video=$("video");video.srcObject=stream;$(".batch-camera").hidden=false;
  await video.play();if(dialog!==current)return;
  const r=rect(video),guide=$(".batch-guide");
  Object.assign(guide.style,{left:100*r.x/r.w+"%",top:100*r.y/r.h+"%",width:100*r.width/r.w+"%",height:100*r.height/r.h+"%"});
  $("[data-camera]").textContent="Stop camera";gate.reset();status("Leave the guide empty briefly to calibrate.");
  timer=setInterval(()=>{
   if(!stream||!sameUser()||(items.length>=MAX&&$("[data-side]").value==="front")){stopCamera();return;}
   const f=frame();if(f&&$("[data-auto]")?.checked&&gate.sample(f))void capture(f);
  },500);
 }catch(e){if(dialog===current){stopCamera();status("Camera unavailable. Check browser permissions or upload photos. "+String(e.message||e));}}finally{starting=false;}
}
async function capture(sample=null){
 const video=$("video");if(!video?.videoWidth)return;
 const side=$("[data-side]").value,targetId=$("[data-target]").value;
 const target=items.find(x=>x.id===targetId&&!x.saved);
 if(side==="back"&&!target){status("Select the matching front first.");return;}
 if(side==="front"&&items.length>=MAX)return;
 const current=dialog,r=rect(video),canvas=document.createElement("canvas"),scale=Math.min(1,1440/Math.max(r.width,r.height));
 canvas.width=Math.round(r.width*scale);canvas.height=Math.round(r.height*scale);
 canvas.getContext("2d").drawImage(video,r.x,r.y,r.width,r.height,0,0,canvas.width,canvas.height);
 if(!sample){const f=frame();if(f)gate.captured(f);}
 try{const blob=await blobFrom(canvas);if(dialog!==current)return;if(side==="back"){attachBack(target,blob);stopCamera();$("[data-side]").value="front";}else addBlob(blob,"Camera capture");
 render();status(side==="back"?"Rear photo attached for identification only. Camera stopped.":"Captured "+items.length+" card(s). Remove the card before the next one.");}
 catch(e){status(String(e.message||e));}
}
async function identify(ids=null){
 if(busy||!sameUser())return;
 const current=dialog;stopCamera();busy=true;controller=new AbortController();const signal=controller.signal;render();
 try{
  for(const item of items){
   if(signal.aborted||!sameUser())break;
   if(ids&&!ids.includes(item.id))continue;
   if(!["pending","error"].includes(item.state))continue;
   item.state="reading";status("Identifying photo "+(items.indexOf(item)+1)+" of "+items.length+"…");render();
   try{
    const payload=await fileToBase64(new File([item.blob],"scan.jpg",{type:"image/jpeg"}));
    const back=item.backBlob?await fileToBase64(new File([item.backBlob],"back.jpg",{type:"image/jpeg"})):null;
    if(signal.aborted||!sameUser())break;
    const {data,error}=await supabaseClient.functions.invoke("identify-card",{signal,timeout:65000,body:{image:payload.base64,mime_type:payload.mimeType,file_name:"scan.jpg",...(back?{back_image:back.base64,back_mime_type:back.mimeType,back_file_name:"back.jpg"}:{})}});
    if(error){let msg=error.message;try{msg=(await error.context?.clone().json())?.error||msg;}catch{}throw Error(msg);}
    if(!data?.card)throw Error("No card details returned.");
    item.data=data.card;
    const result=findAIInCatalog(item.data);
    item.match=result.exact.length===1?result.exact[0]:null;
    item.candidates=[...result.exact,...result.possible].filter((c,i,a)=>a.findIndex(x=>x.card_id===c.card_id)===i).slice(0,8);
    item.canCreate=result.complete&&!result.exact.length&&!(result.blocking||result.possible).length&&
     ["name","year_made","card_number","card_brand","set_name","sport"].every(k=>String(item.data[k]||"").trim());
    item.newCard=!!item.canCreate;item.approved=!!(item.match||item.newCard);item.state="review";
   }catch(e){item.state="error";item.error=String(e.message||e);}
   render();
  }
 }finally{if(dialog===current){busy=false;controller=null;render();status("Identification finished. Review matches before adding. Retry any failed photos.");}}
}
function label(c){return [c.name,c.year_made,getSetName(c)||c.set_name,c.card_number?"#"+c.card_number:"",c.parallel].filter(Boolean).join(" · ");}
function render(){
 if(!dialog)return;
 const list=$("[data-list]");
 const side=$("[data-side]"),target=$("[data-target]"),previous=target.value;
 const eligible=items.filter(x=>!x.saved&&!x.backBlob);
 target.innerHTML='<option value="">Select a front</option>'+eligible.map(x=>'<option value="'+esc(x.id)+'">Card '+(items.indexOf(x)+1)+' · '+esc(x.name)+'</option>').join("");
 target.value=eligible.some(x=>x.id===previous)?previous:eligible[0]?.id||"";
 $("[data-target-label]").hidden=side.value!=="back";
 list.innerHTML=items.map((item,i)=>{
  const d=item.data||{},choices=item.candidates||[],ready=item.state==="review",canSave=!!(item.match||item.newCard);
  const state=item.saved?"Added":item.state==="reading"?"Scanning…":ready?"Review":item.state==="error"?"Needs attention":"Ready to scan";
  return '<article class="batch-item" data-i="'+i+'"><div class="batch-thumbs"><img src="'+esc(item.url)+'" alt="Card front '+(i+1)+'">'+(item.backUrl?'<img src="'+esc(item.backUrl)+'" alt="Card back '+(i+1)+'">':"")+'</div>'+
  '<div class="batch-card-content"><div class="batch-card-heading"><strong>'+esc(d.name||"Card "+(i+1))+'</strong><span class="batch-badge">'+esc(state)+'</span></div>'+
  (item.state==="reading"?'<progress aria-label="Scanning card"></progress><small>Reading the front'+(item.backUrl?" and back":"")+'…</small>':"")+
  (ready?'<p class="batch-description">'+esc([d.year_made,d.set_name||d.card_brand,d.card_number?"#"+d.card_number:"",d.parallel].filter(Boolean).join(" · "))+'</p><small>Confidence: '+esc(d.confidence||"low")+'</small><details><summary>Scanner notes</summary><p>'+esc(d.notes||"No additional notes.")+'</p></details>':"")+
  (item.error?'<p class="batch-error" role="alert">'+esc(item.error)+'</p>':"")+
  (item.imageNote?'<small>'+esc(item.imageNote)+'</small>':"")+
  (ready&&!canSave?'<p class="batch-error">Choose the exact catalog card below, or scan again if the details are incomplete.</p>':"")+
  (ready&&!item.saved?
   '<label>Card to add<select data-match><option value="">Choose a catalog match</option>'+choices.map((c,k)=>'<option value="'+k+'" '+(item.match?.card_id===c.card_id&&!item.newCard?"selected":"")+'>'+esc(label(c))+'</option>').join("")+
   (item.canCreate?'<option value="new" '+(item.newCard?"selected":"")+'>Create identified card</option>':"")+'</select></label>'+
   '<details '+(!canSave?"open":"")+'><summary>Find another catalog match</summary><label>Search<input data-search type="search" placeholder="Player, year, set or number"></label><div data-results></div></details>'+
   '<div class="batch-card-actions"><label>Copies <input data-qty type="number" min="1" max="100" value="'+item.quantity+'"></label>'+
   '<button type="button" class="batch-primary" data-save-one '+(!canSave?"disabled":"")+'>Add to collection</button></div>'+
   '<label class="batch-approve"><input data-approved type="checkbox" '+(item.approved?"checked":"")+' '+(!canSave?"disabled":"")+'> Include in bulk add</label>':"")+
  (!item.saved?'<div class="batch-card-tools"><label class="batch-upload">'+(item.backUrl?"Replace back":"Add back photo")+'<input type="file" data-back-file accept="image/*"></label>'+
   (item.backUrl?'<button type="button" data-remove-back>Remove back</button>':'<button type="button" data-capture-back>Camera back</button>')+
   (["pending","error","review"].includes(item.state)?'<button type="button" data-retry>Scan again</button>':"")+
   '<button type="button" data-remove>Remove</button></div>':"")+'</div></article>';
 }).join("")||'<p class="batch-empty">Your captured photos will appear here.</p>';
 for(const row of list.querySelectorAll("[data-i]")){
  const item=items[Number(row.dataset.i)];
  const one=row.querySelector("[data-save-one]");if(one)one.onclick=()=>{if(busy)return;item.approved=true;void save([item.id]);};
  const retry=row.querySelector("[data-retry]");if(retry)retry.onclick=()=>{if(busy)return;resetIdentification(item);render();void identify([item.id]);};
  const captureBack=row.querySelector("[data-capture-back]");if(captureBack)captureBack.onclick=async()=>{
   if(busy)return;
   $("[data-side]").value="back";render();$("[data-target]").value=item.id;gate.reset();
   if(!stream)await startCamera();else status("Leave the guide empty briefly, then capture the rear of this card.");
   $(".batch-camera")?.scrollIntoView({block:"nearest"});
  };
  const backFile=row.querySelector("[data-back-file]");if(backFile)backFile.onchange=async()=>{
   const file=backFile.files[0],current=dialog;if(!file)return;
   try{const blob=await normalize(file);if(dialog!==current||!items.includes(item)||busy)return;attachBack(item,blob);render();status("Back attached. Identify this card again.");}catch(e){status("Could not open back photo. Try JPG, PNG or WebP.");}
  };
  row.querySelector("[data-remove-back]")?.addEventListener("click",()=>{if(busy)return;item.backBlob=null;if(item.backUrl){URL.revokeObjectURL(item.backUrl);urls.delete(item.backUrl);}item.backUrl=null;resetIdentification(item);render();});
  row.querySelector("[data-remove]")?.addEventListener("click",()=>{if(busy)return;URL.revokeObjectURL(item.url);urls.delete(item.url);if(item.backUrl){URL.revokeObjectURL(item.backUrl);urls.delete(item.backUrl);}items.splice(items.indexOf(item),1);render();});
  const match=row.querySelector("[data-match]");if(match)match.onchange=()=>{
   item.match=match.value==="new"?null:match.value===""?null:item.candidates[Number(match.value)];item.newCard=match.value==="new";item.approved=false;render();
  };
  const qty=row.querySelector("[data-qty]");if(qty)qty.onchange=()=>{item.quantity=Math.max(1,Math.min(100,Math.floor(Number(qty.value)||1)));qty.value=item.quantity;};
  const approved=row.querySelector("[data-approved]");if(approved)approved.onchange=()=>{item.approved=approved.checked;$("[data-save]").disabled=busy||!items.some(x=>x.approved&&!x.saved&&(x.match||x.newCard));};
  const search=row.querySelector("[data-search]");if(search){
   let timeout;search.oninput=()=>{clearTimeout(timeout);timeout=setTimeout(()=>{
    const terms=search.value.toLowerCase().trim().split(/\s+/).filter(Boolean),results=row.querySelector("[data-results]");
    if(terms.join("").length<2){results.replaceChildren();return;}
    const found=getAddCardLibraryCards().filter(c=>terms.every(t=>[c.name,c.year_made,c.card_number,c.card_brand,c.card_series,c.set_name,c.parallel].join(" ").toLowerCase().includes(t))).slice(0,8);
    results.innerHTML=found.map((c,k)=>'<button type="button" data-pick="'+k+'">'+esc(label(c))+'</button>').join("")||"<small>No matching catalog cards.</small>";
    results.querySelectorAll("[data-pick]").forEach(b=>b.onclick=()=>{const c=found[Number(b.dataset.pick)];item.candidates=[c,...(item.candidates||[]).filter(x=>x.card_id!==c.card_id)];item.match=c;item.newCard=false;item.approved=false;render();});
   },250);};
  }
 }
 for(const el of dialog.querySelectorAll("[data-camera],[data-files],[data-capture],[data-calibrate],[data-back-file],[data-remove-back],[data-capture-back],[data-side],[data-target],[data-share]"))el.disabled=busy;
 if(busy)for(const el of dialog.querySelectorAll("select,[data-search],[data-qty],[data-approved],[data-remove]"))el.disabled=true;
 $("[data-identify]").disabled=busy||!items.some(x=>["pending","error"].includes(x.state));
 $("[data-approve]").disabled=busy||!items.some(x=>(x.match||x.newCard)&&!x.saved);
 $("[data-save]").disabled=busy||!items.some(x=>x.approved&&!x.saved);
}
async function resolveNew(item){
 const d=item.data;
 const check=findAIInCatalog(d);
 if(check.exact.length===1)return ensureSupabaseCard(check.exact[0]);
 if(!check.complete||check.exact.length||(check.blocking||check.possible).length)throw Error("Catalog changed or a possible match exists. Select the exact card before retrying.");
 const {data,error}=await supabaseClient.functions.invoke("create-identified-card",{body:{card:{
  name:d.name,sport:d.sport,team:d.team,year_made:d.year_made,card_number:d.card_number,card_brand:d.card_brand,
  set_name:d.set_name,card_series:d.card_series||d.set_name,parallel:d.parallel,variant_type:d.variant_type,
  print_run:d.print_run,numbered:d.numbered,rookie:d.rookie,autographed:d.autographed,relic:d.relic,patch:d.patch,
  insert_card:d.insert_card,short_print:d.short_print,variation:d.variation
 }}});
 if(error){let message=error.message;try{message=(await error.context?.clone().json())?.error||message;}catch{}throw Error(message||"Could not create the shared card.");}
 if(!data?.card?.id)throw Error("Could not create the shared card.");
 const c=data.card;
 supabaseCardById.set(String(c.id),c);supabaseCardByCatalogId.set(String(c.card_id),c);
 if(!allSupabaseCards.some(x=>x.id===c.id))allSupabaseCards.push(c);
 if(!getCard(c.card_id)){
  const local={...c,card_id:String(c.card_id),name:c.name,player_name:c.name,sport:d.sport,team:d.team||"",set_name:d.set_name};
  allCards.push(local);cardById.set(local.card_id,local);CatalogExplorer.invalidate();
 }
 return c;
}
// Prefer the transactional receipt RPC. Older deployments can still insert a
// first ownership row safely without changing any existing collection entry.
async function saveBatchOwnership(cardId,item){
 const result=await supabaseClient.rpc("add_scanned_card_copy",{p_card_id:cardId,p_request_id:item.id,p_quantity:item.quantity});
 if(!result.error){if(!result.data?.saved)throw Error("Save was not confirmed.");return;}
 if(!["PGRST202","42883"].includes(result.error.code))throw Error(result.error.message||"Import failed.");
 if(!sameUser())throw Error("Session changed.");
 const inserted=await supabaseClient.from("card_ownership").upsert(
   {user_id:session,card_id:cardId,quantity:item.quantity,possession:"Collection"},
   {onConflict:"user_id,card_id",ignoreDuplicates:true}
 ).select("*").maybeSingle();
 if(inserted.error)throw Error(inserted.error.message||"Could not add this card.");
 if(!inserted.data)throw Error("This card already exists or its save was not confirmed. Check My Collection before retrying. Bulk duplicate imports require migration 026.");
}
async function save(ids=null){
 if(busy||!sameUser())return;
 const share=$("[data-share]").checked;
 const approved=items.filter(x=>x.approved&&!x.saved&&(x.match||x.newCard)&&(!ids||ids.includes(x.id)));
 if(!approved.length||!confirm("Add "+approved.length+" approved photo(s) to your collection? Each photo adds its selected number of copies."))return;
 busy=saving=true;render();stopCamera();
 try{
  for(const item of approved){
   if(!sameUser())break;
   status("Adding "+(approved.indexOf(item)+1)+" of "+approved.length+"…");
   try{
    const card=item.match?await ensureSupabaseCard(item.match):await resolveNew(item);
    if(!sameUser())throw Error("Session changed.");
    await saveBatchOwnership(card.id,item);
    item.saved=true;item.approved=false;item.error="";
    if(share&&typeof SharedMedia!=="undefined"){
     const front=new File([item.blob],"front.jpg",{type:"image/jpeg"});
     const frontOk=await SharedMedia.contribute({card_id:card.id},card.card_id,session,{front,share:true});
     item.imageNote=frontOk?"Front image saved or already available.":"Card added. The front image could not be saved.";
    }
   }catch(e){item.error=String(e.message||e);}
   render();
  }
 }finally{
  saving=busy=false;render();
  status(items.filter(x=>x.saved).length+" photo(s) added. Failed entries remain available to retry.");
  if(sameUser()){try{await loadDatabase(true);renderAllScreens();updateUserInterface();}catch(e){console.warn("Collection refresh failed",e);}}
 }
}
root.BatchScanner={open,close};
})(globalThis);
