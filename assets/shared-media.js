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
 if(!file||!/^image\//i.test(file.type)||file.type==="image/svg+xml"||file.size>25*1024*1024)throw Error("Select a JPG, PNG or WebP photo under 25 MB.");
 const maxW=kind==="player"?256:600,maxH=kind==="player"?256:840,limit=kind==="player"?15*1024:40*1024;
 const objectUrl=URL.createObjectURL(file);
 try{
  const img=new Image();img.src=objectUrl;await img.decode();
  if(!img.naturalWidth||!img.naturalHeight)throw Error("Could not read this image.");
  const ratio=Math.min(1,maxW/img.naturalWidth,maxH/img.naturalHeight),canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
  if(!ctx)throw Error("Image compression unavailable.");
  for(const scale of [1,.9,.8,.7,.6]){
   canvas.width=Math.max(1,Math.round(img.naturalWidth*ratio*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*ratio*scale));
   ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.imageSmoothingQuality="high";ctx.drawImage(img,0,0,canvas.width,canvas.height);
   for(const quality of [.86,.76,.66,.56]){
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/webp",quality));
    if(!blob||blob.type!=="image/webp")throw Error("This browser cannot produce WebP. Use an authorized image URL instead.");
    if(blob.size<=limit)return blob;
   }
  }
  throw Error("Image cannot fit the storage limit. Crop it tightly and try again.");
 }finally{URL.revokeObjectURL(objectUrl);}
}
function sameUser(user){return String(currentUser?.id||"")===user;}
function requireUser(user,admin=false){if(!sameUser(user)||(admin&&!AdminMode.isActive()))throw Error("Session changed. Sign in or enable Admin Mode again.");}
async function upload(file,kind,id,user,admin){
 const blob=await compress(file,kind);requireUser(user,admin);
 const name=kind==="player"?"players/"+id+"/portrait.webp":"cards/"+id+"/front.webp";
 const {error}=await supabaseClient.storage.from(bucket).upload(name,blob,{contentType:"image/webp",cacheControl:"3600",upsert:admin});
 if(error)throw error;
 return prefix+name;
}
function updateCard(cardId,uuid,path){
 const c=getSupabaseCard(cardId);if(c)c.front_image_path=path;
 const master=getCard(cardId);if(master)master.front_image_path=path;
 const db=allSupabaseCards.find(x=>String(x.id)===String(uuid));if(db)db.front_image_path=path;
 CatalogExplorer.invalidate();renderAllScreens();
}
async function contribute(owned,cardId,user,photos){
 if(!photos?.front||!photos.share||!sameUser(user)||front(getCard(cardId)))return;
 try{
  const {data:card,error}=await supabaseClient.from("cards").select("id,front_image_path,game_catalog_blocked").eq("id",owned.card_id).single();
  if(error||!card||card.front_image_path||card.game_catalog_blocked||!sameUser(user))return;
  const path=await upload(photos.front,"card",card.id,user,false);requireUser(user);
  const result=await supabaseClient.rpc("set_shared_card_front",{p_card_id:card.id,p_path:path});
  if(result.error)throw result.error;
  if(sameUser(user))updateCard(cardId,card.id,path);
 }catch(e){console.warn("Optional shared image not saved",e?.message||e);}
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
root.SharedMedia={url,front,portrait,resolvePlayer,compress,contribute,edit,close};
})(globalThis);
