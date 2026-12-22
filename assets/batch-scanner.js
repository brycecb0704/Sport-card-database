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

/* Rank a scanned card against loaded catalog records even when a number or
   confidence field is missing. Keep conflicting years/products out of
   automatic selection. */
const catalogNameIndexes=new WeakMap();
function rankCatalogMatches(data,cards,setName=c=>c.set_name||c.card_series||""){
 const norm=v=>String(v??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
 const field=(...keys)=>{for(const k of keys)if(String(data?.[k]??"").trim())return data[k];return "";};
 const name=norm(field("name","Name","player","player_name","playerName"));
 const year=norm(field("year_made","year","Year Made","release_year"));
 const number=norm(String(field("card_number","Card Number","number","card_no")).replace(/^#\s*/,""));
 const brand=norm(field("card_brand","brand","Card Brand"));
 const product=v=>norm(v).split(" ").filter(w=>w&&!/^\d{4}$/.test(w)&&!["baseball","football","basketball","hockey","soccer",...brand.split(" ").filter(Boolean)].includes(w)).join(" ");
 const set=product(field("set_name","Set Name","set","card_series","series"));
 const variant=v=>{const n=norm(v);return ["base","base card","regular","standard"].includes(n)?"base":n;};
 const parallel=variant(field("parallel","Parallel","variant_type","variant"));
 if(!name||!Array.isArray(cards))return [];
 let index=catalogNameIndexes.get(cards);
 if(!index||index.length!==cards.length){
  const names=new Map();
  for(const card of cards)for(const n of new Set([card.name,card.player_name].map(norm).filter(Boolean))){
   if(!names.has(n))names.set(n,[]);names.get(n).push(card);
  }
  index={length:cards.length,names};catalogNameIndexes.set(cards,index);
 }
 return (index.names.get(name)||[]).flatMap(card=>{
  const cy=norm(card.year_made),cn=norm(String(card.card_number??"").replace(/^#\s*/,""));
  const products=[setName(card),card.card_series].map(product),cs=products.includes(set)?set:products[0],cp=variant(card.parallel||card.variant_type||"base");
  const yearMatch=!!year&&year===cy,numberMatch=!!number&&number===cn,setMatch=!!set&&set===cs;
  const yearConflict=!!year&&!!cy&&!yearMatch,numberConflict=!!number&&!!cn&&!numberMatch;
  const variantMatch=!!parallel&&parallel===cp,variantConflict=!!parallel&&!variantMatch;
  const score=100+(yearMatch?25:0)+(numberMatch?35:0)+(setMatch?40:0)+(variantMatch?12:0)
   -(yearConflict?50:0)-(numberConflict?50:0)-(variantConflict?20:0);
  const flagConflict=["autographed","variation","relic","patch"].some(k=>typeof data[k]==="boolean"&&Boolean(card[k])!==data[k]);
  const sport=norm(field("sport","Sport")),cardSport=norm(card.sport);
  const cardBrand=norm(card.card_brand),brandConflict=!!brand&&!!cardBrand&&brand!==cardBrand;
  const safe=yearMatch&&setMatch&&variantMatch&&!brandConflict&&!flagConflict&&(!sport||!cardSport||sport===cardSport)&&!numberConflict&&!variantConflict&&!/\b(unknown|uncertain|unconfirmed)\b/.test(parallel)&&(!number||numberMatch);
  return [{card,score,safe,yearConflict,numberConflict,setMatch}];
 }).sort((a,b)=>b.score-a.score);
}

if(typeof module!=="undefined"&&module.exports){module.exports={difference,createGate,rankCatalogMatches};return;}

const MAX=50,esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let dialog=null,stream=null,items=[],session="",screen="capture",worker=null,saving=false,starting=false,controller=null,urls=new Set(),lastCapture=null;
const $=s=>dialog?.querySelector(s);
const sameUser=()=>session&&String(currentUser?.id||"")===session;
function message(text){const el=$("[data-message]");if(el)el.textContent=text;}
function urlFor(blob){const url=URL.createObjectURL(blob);urls.add(url);return url;}
function release(url){if(url){URL.revokeObjectURL(url);urls.delete(url);}}
function stopCamera(){stream?.getTracks().forEach(t=>t.stop());stream=null;const v=$("video");if(v)v.srcObject=null;}
function close(){
 if(saving){message("Saving cards. Please wait.");return;}
 controller?.abort();stopCamera();for(const u of urls)URL.revokeObjectURL(u);urls.clear();
 dialog?.close();dialog?.remove();dialog=null;items=[];worker=null;lastCapture=null;
}
function open(){
 if(!currentUser?.id){showToast("Sign in to scan cards.","error");return;}
 if(dialog)return;
 session=String(currentUser.id);items=[];screen="capture";saving=false;worker=null;lastCapture=null;controller=new AbortController();
 dialog=document.createElement("dialog");dialog.className="batch-scanner";
 document.body.appendChild(dialog);dialog.showModal();
 dialog.addEventListener("cancel",e=>{e.preventDefault();close();});
 renderCapture();void startCamera();
}
function renderCapture(){
 screen="capture";
 dialog.innerHTML='<header><div><h2>Batch scanner</h2><p>Frame one card and tap the shutter.</p></div><button type="button" data-close aria-label="Close">×</button></header>'+
 '<div class="batch-capture"><div class="batch-view"><video autoplay playsinline muted></video><div class="batch-guide" aria-hidden="true"></div><div class="batch-camera-help" data-camera-help>Starting camera…</div><div class="batch-flash"></div></div>'+
 '<div class="batch-capture-strip"><div data-last></div><div><strong data-count>0 cards captured</strong><p data-message role="status" aria-live="polite">Place a card inside the guide.</p></div></div></div>'+
 '<footer class="batch-capture-controls"><label class="batch-upload">Photos<input type="file" data-files accept="image/*" multiple></label><button type="button" class="batch-shutter" data-shutter disabled aria-label="Take picture"><span></span></button><button type="button" class="batch-primary" data-done disabled>Done</button></footer>';
 $("[data-close]").onclick=close;$("[data-done]").onclick=()=>{stopCamera();renderReview();void pump();};
 $("[data-shutter]").onclick=()=>void capture();
 $("[data-files]").onchange=async e=>{
  const files=[...e.target.files];e.target.value="";const current=dialog;
  for(const file of files){if(dialog!==current||screen!=="capture"||items.length>=MAX)break;
   try{const blob=await normalize(file);if(dialog!==current||screen!=="capture")return;add(blob,file.name);}
   catch{message("Could not open "+file.name+". Try a JPG or PNG.");}
  }
 };
 updateCapture();
}
function updateCapture(){
 if(screen!=="capture"||!dialog)return;
 $("[data-count]").textContent=items.length+" card"+(items.length===1?"":"s")+" captured";
 $("[data-done]").disabled=!items.length;
 const last=$("[data-last]");last.innerHTML=lastCapture?'<img src="'+esc(lastCapture.url)+'" alt="Last captured card">':"";
 const pending=items.filter(x=>x.state==="pending"||x.state==="reading").length;
 if(items.length)message(pending?"Captured. Identifying "+pending+" card(s)…":"Captured cards are ready for review.");
}
async function startCamera(){
 if(starting)return;const current=dialog;
 if(!navigator.mediaDevices?.getUserMedia){cameraHelp("Camera unavailable. Use Photos to upload.");return;}
 starting=true;
 try{
  const incoming=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"},width:{ideal:1920},height:{ideal:1080}},audio:false});
  if(dialog!==current||screen!=="capture"){incoming.getTracks().forEach(t=>t.stop());return;}
  stream=incoming;const v=$("video");v.srcObject=stream;await v.play();
  if(dialog!==current||screen!=="capture")return;
  positionGuide();cameraHelp("");$("[data-shutter]").disabled=false;
 }catch(e){if(dialog===current){stopCamera();cameraHelp("Camera access unavailable. Use Photos or retry.");
   const help=$("[data-camera-help]");if(help)help.onclick=()=>void startCamera();}}
 finally{starting=false;}
}
function cameraHelp(text){const el=$("[data-camera-help]");if(el){el.textContent=text;el.hidden=!text;}}
function cropRect(v){
 const w=v.videoWidth,h=v.videoHeight,width=Math.min(w*.72,h*.88*5/7),height=width*7/5;
 return {x:(w-width)/2,y:(h-height)/2,width,height};
}
async function capture(){
 const v=$("video");if(!v?.videoWidth||items.length>=MAX)return;
 const current=dialog,r=cropRect(v),canvas=document.createElement("canvas"),scale=Math.min(1,1440/Math.max(r.width,r.height));
 canvas.width=Math.round(r.width*scale);canvas.height=Math.round(r.height*scale);
 canvas.getContext("2d").drawImage(v,r.x,r.y,r.width,r.height,0,0,canvas.width,canvas.height);
 const flash=$(".batch-flash");if(flash){flash.classList.remove("active");void flash.offsetWidth;flash.classList.add("active");}
 if(navigator.vibrate)navigator.vibrate(35);
 try{const blob=await blobFrom(canvas);if(dialog===current&&screen==="capture")add(blob,"Camera capture");}
 catch{message("Capture failed. Try again.");}
}
function add(blob,name){
 if(items.length>=MAX){message("Maximum of 50 cards per batch.");return;}
 const item={id:crypto.randomUUID(),blob,url:urlFor(blob),name,state:"pending",quantity:1,match:null,newCard:false,candidates:[],error:"",saved:false};
 items.push(item);lastCapture=item;updateCapture();void pump();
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

function label(c){return [c.name,c.year_made,getSetName(c)||c.set_name,c.card_number?"#"+c.card_number:"",c.parallel].filter(Boolean).join(" · ");}
function positionGuide(){
 const v=$("video"),g=$(".batch-guide");if(!v?.videoWidth||!g)return;
 const view=$(".batch-view");if(view)view.style.maxWidth="calc(60dvh * "+(v.videoWidth/v.videoHeight)+")";
 const r=cropRect(v);Object.assign(g.style,{left:100*r.x/v.videoWidth+"%",top:100*r.y/v.videoHeight+"%",width:100*r.width/v.videoWidth+"%",height:100*r.height/v.videoHeight+"%"});
}
async function pump(){
 if(worker||!dialog)return worker;
 const current=dialog,signal=controller.signal;
 worker=(async()=>{
  while(dialog===current&&!signal.aborted&&sameUser()){
   const item=items.find(x=>x.state==="pending");if(!item)break;
   item.state="reading";refresh();
   try{
    const payload=await fileToBase64(new File([item.blob],"scan.jpg",{type:"image/jpeg"}));
    const back=item.backBlob?await fileToBase64(new File([item.backBlob],"back.jpg",{type:"image/jpeg"})):null;
    if(signal.aborted||!sameUser())break;
    const {data,error}=await supabaseClient.functions.invoke("identify-card",{signal,timeout:65000,body:{image:payload.base64,mime_type:payload.mimeType,file_name:"scan.jpg",...(back?{back_image:back.base64,back_mime_type:back.mimeType,back_file_name:"back.jpg"}:{})}});
    if(error){let msg=error.message;try{msg=(await error.context?.clone().json())?.error||msg;}catch{}throw Error(msg||"Scan failed.");}
    if(!data?.card)throw Error("No card details returned.");
    item.data=data.card;matchItem(item);item.state="review";item.error="";
   }catch(e){item.state="error";item.error=String(e.message||e);}
   refresh();
  }
 })();
 try{await worker;}finally{if(dialog===current){worker=null;refresh();}}
}
function matchItem(item){
 const result=findAIInCatalog(item.data);
 const ranked=rankCatalogMatches(item.data,getAddCardLibraryCards(),c=>getSetName(c)||c.set_name||c.card_series||"");
 const safe=ranked.filter(r=>r.safe);
 item.match=result.exact.length===1?result.exact[0]:!result.exact.length&&safe.length===1?safe[0].card:null;
 item.suggested=!!item.match&&result.exact.length!==1;
 item.candidates=[...result.exact,...ranked.map(r=>r.card),...result.possible].filter((c,i,a)=>a.findIndex(x=>x.card_id===c.card_id)===i).slice(0,8);
 item.canCreate=!!(result.complete&&!result.exact.length&&!ranked.some(r=>r.yearConflict===false&&r.setMatch)&&!(result.blocking||result.possible).length&&
  ["name","year_made","card_number","card_brand","set_name","sport"].every(k=>String(item.data[k]||"").trim()));
 item.newCard=item.canCreate;
}
function refresh(){
 if(!dialog)return;
 if(screen==="capture")updateCapture();else renderReview();
}
function ready(item){return !item.saved&&(!!item.match||item.newCard);}
function renderReview(){
 screen="review";stopCamera();
 dialog.innerHTML='<header><div><h2>Review scanned cards</h2><p>Matches are selected automatically when identified.</p></div><button type="button" data-close aria-label="Close">×</button></header>'+
 '<div class="batch-review"><div data-message role="status" aria-live="polite"></div><div class="batch-grid" data-list></div></div>'+
 '<footer class="batch-review-controls"><button type="button" data-more>Add more photos</button><button type="button" class="batch-primary" data-save> </button></footer>';
 $("[data-close]").onclick=close;
 $("[data-more]").onclick=()=>{if(saving)return;renderCapture();void startCamera();};
 $("[data-save]").onclick=()=>void saveAll();
 fillReview();
}
function fillReview(){
 const list=$("[data-list]");if(!list)return;
 const pending=items.filter(x=>x.state==="pending"||x.state==="reading").length;
 const readyCount=items.filter(ready).length;
 const saved=items.filter(x=>x.saved).length;
 message(pending?"Identifying "+pending+" card(s)…":saved+" added · "+readyCount+" ready · "+items.filter(x=>!x.saved&&!ready(x)).length+" need attention");
 const button=$("[data-save]");button.textContent=saving?"Adding cards…":"Add "+readyCount+" card"+(readyCount===1?"":"s")+" to collection";
 button.disabled=saving||!!pending||!readyCount;
 $("[data-more]").disabled=saving;
 list.innerHTML=items.map((item,i)=>{
  const d=item.data||{},title=d.name||"Card "+(i+1);
  const status=item.saved?"Added":item.state==="reading"||item.state==="pending"?"Scanning…":ready(item)?"Ready":"Needs match";
  return '<article class="batch-tile" data-i="'+i+'"><div class="batch-tile-image"><img src="'+esc(item.url)+'" alt="Scanned front '+(i+1)+'"><span>'+esc(status)+'</span></div>'+
  '<div class="batch-tile-body"><strong>'+esc(title)+'</strong>'+
  (item.data?'<p>'+esc([d.year_made,d.set_name||d.card_brand,d.card_number?"#"+d.card_number:"",d.parallel].filter(Boolean).join(" · "))+'</p>':"")+
  (item.match?'<small>'+(item.suggested?"Suggested catalog match: ":"Catalog match: ")+esc(label(item.match))+'</small>':item.newCard?'<small>New catalog card</small>':"")+
  (item.error?'<p class="batch-error">'+esc(item.error)+'</p>':"")+
  (item.imageNote?'<small>'+esc(item.imageNote)+'</small>':"")+
  (!item.saved&&item.state==="review"?
   '<details '+(!ready(item)?"open":"")+'><summary>'+(ready(item)?"Change catalog match":"Suggested catalog matches")+'</summary><div class="batch-choices">'+(item.candidates||[]).map((c,k)=>'<button type="button" data-choice="'+k+'">'+esc(label(c))+'</button>').join("")+
   '<input type="search" data-search placeholder="Search catalog if needed"><div data-results></div></div></details>':"")+
  (!item.saved&&ready(item)?'<label class="batch-quantity">Copies <input type="number" min="1" max="100" data-qty value="'+item.quantity+'"></label>':"")+
  (!item.saved?'<div class="batch-tile-tools"><label class="batch-upload">Back photo<input type="file" data-back accept="image/*"></label>'+
   '<button type="button" data-retry>Scan again</button><button type="button" data-remove>Remove</button></div>':"")+'</div></article>';
 }).join("");
 for(const row of list.querySelectorAll("[data-i]")){
  const item=items[Number(row.dataset.i)];
  row.querySelectorAll("[data-choice]").forEach(b=>b.onclick=()=>{item.match=item.candidates[Number(b.dataset.choice)];item.suggested=false;item.newCard=false;fillReview();});
  const qty=row.querySelector("[data-qty]");if(qty)qty.onchange=()=>{item.quantity=Math.max(1,Math.min(100,Math.floor(Number(qty.value)||1)));qty.value=item.quantity;};
  const remove=row.querySelector("[data-remove]");if(remove)remove.onclick=()=>{if(saving||item.state==="reading")return;release(item.url);items.splice(items.indexOf(item),1);fillReview();};
  const retry=row.querySelector("[data-retry]");if(retry)retry.onclick=()=>{if(saving||item.state==="reading")return;item.state="pending";item.match=null;item.newCard=false;item.error="";fillReview();void pump();};
  const back=row.querySelector("[data-back]");if(back)back.onchange=async()=>{
   if(!back.files[0]||saving||item.state==="reading")return;
   try{item.backBlob=await normalize(back.files[0]);item.state="pending";item.match=null;item.newCard=false;item.error="";fillReview();void pump();}
   catch{item.error="Could not read back photo.";fillReview();}
  };
  const search=row.querySelector("[data-search]");if(search){let timeout;search.oninput=()=>{clearTimeout(timeout);timeout=setTimeout(()=>{
   const terms=search.value.toLowerCase().trim().split(/\s+/).filter(Boolean),out=row.querySelector("[data-results]");
   if(terms.join("").length<2){out.replaceChildren();return;}
   const found=getAddCardLibraryCards().filter(c=>terms.every(t=>[c.name,c.year_made,c.card_number,c.card_brand,c.card_series,c.set_name,c.parallel].join(" ").toLowerCase().includes(t))).slice(0,8);
   out.innerHTML=found.map((c,k)=>'<button type="button" data-found="'+k+'">'+esc(label(c))+'</button>').join("")||"<small>No matches.</small>";
   out.querySelectorAll("[data-found]").forEach(b=>b.onclick=()=>{item.match=found[Number(b.dataset.found)];item.suggested=false;item.newCard=false;fillReview();});
  },250);};}
 }
 if(saving)list.querySelectorAll("button,input").forEach(el=>el.disabled=true);
}
async function saveAll(){
 if(saving||worker||!sameUser())return;
 const selected=items.filter(ready);if(!selected.length)return;
 saving=true;fillReview();
 try{
  for(const item of selected){
   if(!sameUser())break;
   message("Adding "+(selected.indexOf(item)+1)+" of "+selected.length+"…");
   try{
    const card=item.match?await ensureSupabaseCard(item.match):await resolveNew(item);
    if(!sameUser())throw Error("Session changed.");
    await saveBatchOwnership(card.id,item);item.saved=true;item.error="";
    if(typeof SharedMedia!=="undefined"){
     try{const front=new File([item.blob],"front.jpg",{type:"image/jpeg"});
      await SharedMedia.contribute({card_id:card.id},card.card_id,session,{front,share:true});
     }catch{item.imageNote="Card saved; front image could not be saved.";}
    }
   }catch(e){item.error=String(e.message||e);}
  }
 }finally{
  saving=false;fillReview();
  if(sameUser())try{await loadDatabase(true);renderAllScreens();updateUserInterface();}catch(e){console.warn("Collection refresh failed",e);}
 }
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

root.BatchScanner={open,close};
})(globalThis);
