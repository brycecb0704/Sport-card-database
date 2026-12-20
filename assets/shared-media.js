/* Compact shared images. No background lookups, no image copies in the database. */
(function(root){
"use strict";
const bucket="shared-card-media",prefix=bucket+"/",norm=v=>String(v??"").trim().toLowerCase().replace(/\s+/g," ");
const safeUrl=v=>{try{const u=new URL(String(v));return u.protocol==="https:"&&!u.username&&!u.password?u.href:"";}catch{return "";}};
function url(path){
 const p=String(path??"").trim();if(!p)return "";
 if(/^https:\/\//i.test(p))return safeUrl(p);
 if(/^[a-z][a-z0-9+.-]*:/i.test(p)||p.startsWith("/")||p.includes(".."))return "";
 try{return p.startsWith(prefix)?supabaseClient.storage.from(bucket).getPublicUrl(p.slice(prefix.length)).data?.publicUrl||"":catalogSupabase.storage.from("catalog-images").getPublicUrl(p).data?.publicUrl||"";}catch{return "";}
}
function back(card){return url(getSupabaseCard(card?.card_id)?.back_image_path||card?.back_image_path||"");}
function cardPath(card){return getSupabaseCard(card?.card_id)?.front_image_path||card?.front_image_path||"";}
function front(card){return url(cardPath(card));}
function resolvePlayer(g){
 if(!g||g.playerIds?.size>1)return null;
 const ids=[...(g.playerIds||[])],sport=allSports.find(s=>norm(s.name)===norm(g.sport));
 if(!sport)return null;
 const matches=allPlayers.filter(p=>String(p.sport_id)===String(sport.id)&&norm(p.name)===norm(g.name));
 if(ids.length===1)return matches.find(p=>String(p.id)===String(ids[0]))||null;
 return matches.length===1?matches[0]:null;
}
function portrait(g){return url(resolvePlayer(g)?.headshot_path);}
async function compress(file,kind){
 if(!file||(file.type&&!/^image\//i.test(file.type))||file.type==="image/svg+xml"||file.size>25*1024*1024)throw Error("Select a photo under 25 MB.");
 const maxW=kind==="player"?256:600,maxH=kind==="player"?256:840,limit=kind==="player"?15*1024:40*1024;
 let objectUrl="",bitmap=null;
 try{
  if(typeof createImageBitmap==="function"){try{bitmap=await createImageBitmap(file);}catch{}}
  let img=bitmap;
  if(!img){objectUrl=URL.createObjectURL(file);img=new Image();img.src=objectUrl;await img.decode();}
  const w=img.naturalWidth||img.width,h=img.naturalHeight||img.height;
  if(!w||!h)throw Error("Could not read this image. Try a JPG or PNG.");
  const ratio=Math.min(1,maxW/w,maxH/h),canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
  if(!ctx)throw Error("Image compression unavailable.");
  let format="image/webp";
  const encode=async(type,quality)=>{
   try{return await new Promise(resolve=>canvas.toBlob(resolve,type,quality));}catch{return null;}
  };
  for(const scale of [1,.9,.8,.7,.6,.5,.4,.32]){
   canvas.width=Math.max(1,Math.round(w*ratio*scale));canvas.height=Math.max(1,Math.round(h*ratio*scale));
   ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.imageSmoothingQuality="high";ctx.drawImage(img,0,0,canvas.width,canvas.height);
   for(const quality of [.86,.76,.66,.56,.46]){
    let blob=await encode(format,quality);
    // Safari may return a PNG, null or throw for unsupported WebP encoding.
    if(format==="image/webp"&&(!blob||blob.type!==format)){
     format="image/jpeg";blob=await encode(format,quality);
    }
    if(!blob||blob.type!==format)throw Error("Could not compress this photo. Try a JPEG or PNG file.");
    if(blob.size<=limit)return blob;
   }
  }
  throw Error("Image cannot fit the storage limit. Crop it tightly and try again.");
 }finally{bitmap?.close();if(objectUrl)URL.revokeObjectURL(objectUrl);}
}
function sameUser(user){return String(currentUser?.id||"")===user;}
function requireUser(user,admin=false){if(!sameUser(user)||(admin&&!AdminMode.isActive()))throw Error("Session changed. Sign in or enable Admin Mode again.");}
async function upload(file,kind,id,user,admin,side="front"){
 const blob=await compress(file,kind);requireUser(user,admin);
 const name=kind==="player"?"players/"+id+"/portrait.webp":"cards/"+id+"/"+side+".webp";
 // Keep the legacy object key fixed even for JPEG: the HTTP Content-Type
 // comes from the actual encoded bytes, not the key suffix. This prevents
 // a separate JPEG and WebP object for the same card or player.
 const {error}=await supabaseClient.storage.from(bucket).upload(name,blob,{contentType:blob.type,cacheControl:"3600",upsert:admin});
 if(error){
  if(blob.type==="image/jpeg"&&/mime|content.type|media.type|not supported|not allowed/i.test(String(error.message||error)))throw Error("JPEG uploads need database migration 019 applied in Supabase.");
  throw error;
 }
 return prefix+name;
}
function updateCard(cardId,uuid,path){
 const c=getSupabaseCard(cardId);if(c)c.front_image_path=path;
 const master=getCard(cardId);if(master)master.front_image_path=path;
 const db=allSupabaseCards.find(x=>String(x.id)===String(uuid));if(db)db.front_image_path=path;
 CatalogExplorer.invalidate();renderAllScreens();
 // Refresh the open card's image without reloading ownership or pricing.
 const panel=document.getElementById("sharedFrontStatus");
 if(panel?.dataset.cardId===String(cardId)){
  const box=document.querySelector("#cardDetailBody .detail-image-box"),source=url(path);
  if(box&&source){
   const image=document.createElement("img");image.alt=master?.name||"Card front";image.decoding="async";image.referrerPolicy="no-referrer";
   const fallback=document.createElement("div");fallback.className="shared-media-fallback";fallback.hidden=true;
   if(master)fallback.innerHTML=studioCardPlaceholder(master);
   image.onerror=()=>{image.hidden=true;fallback.hidden=false;};
   box.replaceChildren(image,fallback);image.src=source;
  }
 }
}
// Bound in-memory jobs: no permanent copies of the original camera file.
const jobs=new Map(),statuses=new Map();
function report(cardId,user,state,message){
 if(!sameUser(user))return;
 const key=user+"|"+cardId;statuses.delete(key);statuses.set(key,{state,message});
 if(statuses.size>50)statuses.delete(statuses.keys().next().value);
 const panel=document.getElementById("sharedFrontStatus");
 if(panel&&panel.dataset.cardId===String(cardId)){panel.textContent=message;panel.dataset.state=state;}
 const retry=document.getElementById("sharedFrontRetry");
 if(retry&&retry.dataset.cardId===String(cardId))retry.hidden=retry.dataset.eligible!=="true"||state==="saving"||state==="saved"||state==="existing";
}
function status(cardId){return statuses.get(String(currentUser?.id||"")+"|"+cardId)||null;}
async function contributeBack(card,user,file){
 if(!file||!card?.id||!sameUser(user))return false;
 const key=user+"|back|"+card.id;if(jobs.has(key))return jobs.get(key);
 const task=(async()=>{
  try{
   requireUser(user);
   const read=async()=>{const {data,error}=await supabaseClient.from("cards").select("id,back_image_path,game_catalog_blocked").eq("id",card.id).single();if(error||!data)throw error||Error("Card unavailable.");return data;};
   const update=path=>{for(const c of [getSupabaseCard(card.card_id),getCard(card.card_id),allSupabaseCards.find(x=>String(x.id)===String(card.id))])if(c)c.back_image_path=path;};
   const existing=await read();if(existing.back_image_path){update(existing.back_image_path);return true;}
   if(existing.game_catalog_blocked)throw Error("Card needs admin correction.");
   const path=prefix+"cards/"+card.id+"/back.webp";
   const bind=async()=>{requireUser(user);const {error}=await supabaseClient.rpc("set_shared_card_back",{p_card_id:card.id,p_path:path});if(error)throw error;};
   try{await upload(file,"card",card.id,user,false,"back");}catch(error){try{await bind();update(path);return true;}catch{throw error;}}
   await bind();update(path);return true;
  }catch(e){console.warn("Shared back image could not be saved",e);return false;}
 })();
 jobs.set(key,task);try{return await task;}finally{jobs.delete(key);}
}
async function contribute(owned,cardId,user,photos){
 if(!photos?.front||!photos.share||!sameUser(user)||!owned?.card_id)return false;
 const key=user+"|"+cardId;
 if(jobs.has(key))return jobs.get(key);
 const task=(async()=>{
  report(cardId,user,"saving","Saving shared front image…");
  const canonical=prefix+"cards/"+owned.card_id+"/front.webp";
  try{
   const read=async()=>{const {data,error}=await supabaseClient.from("cards").select("id,front_image_path,game_catalog_blocked").eq("id",owned.card_id).single();if(error||!data)throw error||Error("Catalog record unavailable");return data;};
   const card=await read();requireUser(user);
   if(String(card.front_image_path||"").trim()){
    updateCard(cardId,card.id,card.front_image_path);
    report(cardId,user,"existing","Already has a shared front image.");return true;
   }
   if(card.game_catalog_blocked)throw Error("Card identity needs admin correction before attaching an image.");
   if(front(getCard(cardId))){report(cardId,user,"existing","Already has a catalog image.");return true;}
   const bind=async()=>{requireUser(user);const {error}=await supabaseClient.rpc("set_shared_card_front",{p_card_id:card.id,p_path:canonical});if(error)throw error;};
   let failure;
   for(let attempt=0;attempt<2;attempt++){
    try{
     requireUser(user);
     try{await upload(photos.front,"card",card.id,user,false);}
     catch(error){
      // A previous upload may have succeeded before the database link failed.
      // The RPC validates the exact deterministic storage object and ownership.
      try{await bind();failure=null;break;}catch{throw error;}
     }
     await bind();failure=null;break;
    }catch(error){
     failure=error;requireUser(user);
     const latest=await read();
     if(String(latest.front_image_path||"").trim()){
      updateCard(cardId,card.id,latest.front_image_path);
      report(cardId,user,"existing","Shared front image is saved.");return true;
     }
     if(attempt===0&&!/permission|policy|not authorized|bucket not found|403|42501|compression|WebP|could not read|storage limit/i.test(String(error?.message||error)))await new Promise(r=>setTimeout(r,700));
     else break;
    }
   }
   if(failure)throw failure;
   requireUser(user);updateCard(cardId,card.id,canonical);
   report(cardId,user,"saved","Shared front image saved.");return true;
  }catch(e){
   if(sameUser(user)){
    const msg=String(e?.message||e);
    report(cardId,user,"error","Card saved; front image not saved. "+msg+" Retry from this card.");
    showToast("Card saved. Photo not saved — open the card to retry.","info");
   }
   console.warn("Shared image save failed",e?.message||e);return false;
  }
 })();
 jobs.set(key,task);try{return await task;}finally{jobs.delete(key);}
}
function mountRetry(container,card,owned){
 const panel=container?.querySelector("#sharedFrontStatus"),button=container?.querySelector("#sharedFrontRetry");
 if(!panel||!button)return;
 const id=String(card.card_id),user=String(currentUser?.id||"");
 panel.dataset.cardId=id;button.dataset.cardId=id;
 const saved=front(card),previous=status(id);
 panel.textContent=previous?.message||(saved?"Shared front image available.":"No shared front image yet.");
 const eligible=!!owned&&Number(owned.quantity)>0&&["Collection","For Sale"].includes(owned.possession);
 button.hidden=!eligible||!!saved||previous?.state==="saving";
 button.dataset.eligible=String(eligible);
 button.onclick=()=>{
  if(!sameUser(user)||!eligible)return;
  const input=document.createElement("input");input.type="file";input.accept="image/*";
  input.onchange=()=>{
   const file=input.files?.[0];if(!file||!sameUser(user))return;
   if(!confirm("Share the front photo of this exact card and variant with all collectors?"))return;
   void contribute(owned,id,user,{front:file,share:true});
  };
  input.click();
 };
}
let editSeq=0;
function edit(kind,subject){
 if(!currentUser||!AdminMode.isActive())return;
 const user=String(currentUser.id),seq=++editSeq;
 const dlg=document.getElementById("sharedMediaDialog");if(!dlg)return;
 const player=kind==="player",label=player?subject.name:subject.name+" #"+(subject.card_number||"—");
 const title=dlg.querySelector("h3"),form=dlg.querySelector("form"),status=dlg.querySelector("[role=status]"),file=dlg.querySelector('input[type=file]'),link=dlg.querySelector('input[type=url]'),save=dlg.querySelector('button[type=submit]');
 title.textContent=player?"Player portrait — "+label:"Card front — "+label;
 form.reset();status.textContent="One image per "+(player?"player. Max 15 KB for uploads.":"card. Max 40 KB for uploads.");
 save.disabled=false;
 form.onsubmit=async e=>{
  e.preventDefault();if(seq!==editSeq||!sameUser(user)||!AdminMode.isActive())return;
  const selected=file.files?.[0],external=link.value.trim();
  if((!selected&&!external)||(selected&&external)){status.textContent="Choose one image file or one authorized HTTPS image URL.";return;}
  if(external&&!safeUrl(external)){status.textContent="Enter a valid HTTPS image URL.";return;}
  if(!confirm("Save this shared image? Confirm it shows the exact "+(player?"player":"card and variant")+" and that you have permission to use it."))return;
  save.disabled=true;status.textContent="Saving image…";
  try{
   requireUser(user,true);
   let id,cardId;
   if(player){
    const sport=allSports.find(s=>norm(s.name)===norm(subject.sport));
    if(!sport||subject.playerIds?.size>1)throw Error("Player identity is ambiguous or the sport is not linked.");
    const {data,error}=await supabaseClient.rpc("admin_resolve_portrait_player",{p_name:subject.name,p_sport_id:sport.id,p_player_id:resolvePlayer(subject)?.id||null});
    if(error||!data)throw error||Error("Could not identify player");id=data;
   }else{
    cardId=subject.card_id;
    const card=await ensureSupabaseCard(subject);id=card.id;
   }
   requireUser(user,true);
   const path=selected?await upload(selected,kind,id,user,true):safeUrl(external);
   requireUser(user,true);
   const {error}=await supabaseClient.rpc(player?"admin_set_player_portrait":"set_shared_card_front",player?{p_player_id:id,p_path:path}:{p_card_id:id,p_path:path});
   if(error)throw error;
   if(!sameUser(user)||!AdminMode.isActive()||seq!==editSeq)return;
   if(player){
    const p=allPlayers.find(x=>String(x.id)===String(id));
    if(p)p.headshot_path=path;
    else{const sport=allSports.find(s=>norm(s.name)===norm(subject.sport));allPlayers.push({id,name:subject.name,sport_id:sport.id,headshot_path:path});}
    CatalogExplorer.invalidate();renderAllScreens();
   }else updateCard(cardId,id,path);
   status.textContent="Image saved. Everyone shares this single image.";showToast("Shared image saved.","success");dlg.close();
   if(!player)void openCardDetail(cardId);
  }catch(e){if(seq===editSeq)status.textContent=String(e?.message||e);}
  finally{if(seq===editSeq)save.disabled=false;}
 };
 dlg.showModal();
}
function close(){const dlg=document.getElementById("sharedMediaDialog");editSeq++;if(dlg?.open)dlg.close();dlg?.querySelector("form")?.reset();}
root.SharedMedia={url,front,back,contributeBack,portrait,resolvePlayer,compress,contribute,mountRetry,status,edit,close};
})(globalThis);
