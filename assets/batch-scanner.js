/* Capture locally, identify one card at a time, and review before importing. */
(function(root){
"use strict";
function difference(a,b){
 if(!a||!b||a.length!==b.length)return Infinity;
 let sum=0;for(let i=0;i<a.length;i+=4)sum+=(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]))/3;
 return sum/(a.length/4);
}
function cardCrop(w,h,landscape=false){
 const ratio=landscape?7/5:5/7;
 const width=Math.min(w,h*ratio)*.88,height=width/ratio;
 return {x:(w-width)/2,y:(h-height)/2,width,height};
}
// Map the visible preview through object-fit: cover to the camera image.
function visibleCardCrop(w,h,viewport,guide){
 if(!w||!h||!viewport.width||!viewport.height||!guide.width||!guide.height)return null;
 const scale=Math.max(viewport.width/w,viewport.height/h);
 const ox=(w*scale-viewport.width)/2,oy=(h*scale-viewport.height)/2;
 const x=Math.max(0,(guide.left-viewport.left+ox)/scale);
 const y=Math.max(0,(guide.top-viewport.top+oy)/scale);
 const right=Math.min(w,(guide.left-viewport.left+guide.width+ox)/scale);
 const bottom=Math.min(h,(guide.top-viewport.top+guide.height+oy)/scale);
 return right>x&&bottom>y?{x,y,width:right-x,height:bottom-y}:null;
}
// Evaluate complete rectangles
// so a desk seam or an interior stripe can't win as an isolated edge.
function findCardBounds(pixels,w,h,live=false){
 function candidates(vertical,reverse){
  const size=vertical?w:h,span=vertical?h:w;
  const stride=vertical?4:w*4,across=vertical?w*4:4;
  const edges=[];
  for(let d=2;d<size*.46;d++){
   const pos=reverse?size-1-d:d;
   let score=0;
   const strengths=new Float32Array(span);
   for(let j=0;j<span;j++){
    const i=pos*stride+j*across,a=i-2*stride,b=i+2*stride;
    if(live&&(!pixels[a+3]||!pixels[b+3]))continue;
    const delta=(Math.abs(pixels[a]-pixels[b])+Math.abs(pixels[a+1]-pixels[b+1])+Math.abs(pixels[a+2]-pixels[b+2]))/3;
    if(live){
     // Suppress busy backgrounds: a boundary should show more contrast
     // across the edge than along its outside surface.
     const outer=reverse?b:a,near=outer+(reverse?-stride:stride);
     const noise=(Math.abs(pixels[outer]-pixels[near])+Math.abs(pixels[outer+1]-pixels[near+1])+Math.abs(pixels[outer+2]-pixels[near+2]))/3;
     strengths[j]=Math.min(1,Math.max(0,(delta-5-noise)/23));
    }else strengths[j]=Math.min(1,delta/38);
    if(j>=span*.36&&j<span*.64)score+=strengths[j];
   }
   if(score>span*.055)edges.push({pos,score,strengths});
  }
  const selected=[];
  for(const edge of edges.sort((a,b)=>b.score-a.score)){
   if(selected.every(e=>Math.abs(e.pos-edge.pos)>4))selected.push(edge);
   if(selected.length===(live?7:10))break;
  }
  return selected;
 }
 function coverage(edge,a,b){
  let sum=0;
  for(let j=a;j<b;j++)sum+=edge.strengths[j];
  return sum/(b-a);
 }
 const left=candidates(true,false),right=candidates(true,true);
 const top=candidates(false,false),bottom=candidates(false,true);
 let best=live ? .86:.92,result=null;
 for(const l of left)for(const r of right)for(const t of top)for(const b of bottom){
  const width=r.pos-l.pos,height=b.pos-t.pos;
  const size=Math.max(width/w,height/h);
  if(size<(live ? .36:.44)||Math.min(width/w,height/h)<.17)continue;
  const error=Math.abs(Math.max(width/height,height/width)-1.4);
  if(error>(live ? .20:.16))continue;
  const sides=[coverage(l,t.pos,b.pos),coverage(r,t.pos,b.pos),
   coverage(t,l.pos,r.pos),coverage(b,l.pos,r.pos)];
  const mean=sides.reduce((sum,n)=>sum+n,0)/4;
  if(Math.min(...sides)<.27||mean<.57)continue;
  const score=mean+Math.sqrt(width*height/(w*h))*.5-error*1.1;
  if(score>best){
   best=score;
   // Include the boundary pixels lost during downsampling.
   const pad=Math.max(1,Math.round(Math.min(width,height)*.012));
   const x=Math.max(0,l.pos-pad),y=Math.max(0,t.pos-pad);
   result={score,x:x/w,y:y/h,width:(Math.min(w,r.pos+pad+1)-x)/w,height:(Math.min(h,b.pos+pad+1)-y)/h};
  }
 }
 return result;
}

// Work from the actual shutter frame, even when the live indicator
// hasn't locked. Only the small detection sample is downscaled.
function autoCropCapture(source,hint=0){
 const W=source.width,H=source.height;
 const sample=document.createElement("canvas"),scale=Math.min(1,320/Math.max(W,H));
 const w=sample.width=Math.round(W*scale),h=sample.height=Math.round(H*scale);
 const ctx=sample.getContext("2d",{willReadFrequently:true});
 let best=null;
 for(const degrees of new Set([-hint*180/Math.PI,0,-3,3,-6,6,-9,9,-13,13,-17,17,-21,21,-25,25,-29,29,-33,33,-37,37,-41,41,-45,45])){
  const angle=degrees*Math.PI/180;
  ctx.clearRect(0,0,w,h);ctx.save();ctx.translate(w/2,h/2);ctx.rotate(angle);
  ctx.drawImage(source,-w/2,-h/2,w,h);ctx.restore();
  const box=findCardBounds(ctx.getImageData(0,0,w,h).data,w,h);
  if(!box)continue;
  // Exclude corners outside the original photo after rotation.
  const c=Math.cos(angle),s=Math.sin(angle);
  const inside=[box.x,box.x+box.width].every(x=>[box.y,box.y+box.height].every(y=>{
   const dx=(x-.5)*W,dy=(y-.5)*H;
   return Math.abs(dx*c+dy*s)<=W/2+.01&&Math.abs(dy*c-dx*s)<=H/2+.01;
  }));
  if(!inside)continue;
  if(!best||box.score>best.score+.04)best={...box,angle};
  if(box.score>1.12)break;
 }
 if(!best)return null;

 // The coarse rectangle can lock onto the printed border. Fit the outer
 // edges independently at higher resolution, including small camera tilts.
 const k=Math.min(1,720/Math.max(W,H));
 const side=Math.ceil(Math.hypot(W,H)*k)+8,mid=side/2;
 sample.width=sample.height=side;
 ctx.translate(mid,mid);ctx.rotate(best.angle);ctx.scale(k,k);
 ctx.drawImage(source,-W/2,-H/2);
 const pixels=ctx.getImageData(0,0,side,side).data;
 const bw=best.width*W*k,bh=best.height*H*k;
 const cx=mid+(best.x+best.width/2-.5)*W*k,cy=mid+(best.y+best.height/2-.5)*H*k;

 // Search from outside in. Reward a continuous edge over isolated detail.
 function fit(vertical,sign){
  const span=vertical?bh:bw,depth=vertical?bw:bh;
  const origin=vertical?cx:cy,along=vertical?cy:cx;
  const stride=vertical?4:side*4;
  let winner=null;
  const radius=Math.ceil(depth*.115);
  for(let offset=radius;offset>=-radius;offset--){
   const base=origin+sign*(depth/2+offset);
   for(let tilt=-.12;tilt<=.121;tilt+=.005){
    let score=0,hits=0;
    for(let j=0;j<60;j++){
     const d=(j-29.5)*span*.015;
     const a=Math.floor(base+tilt*d),b=Math.floor(along+d);
     if(a<2||a>=side-2||b<0||b>=side)continue;
     const i=4*(vertical?b*side+a:a*side+b);
     const lo=i-2*stride,hi=i+2*stride;
     if(!pixels[lo+3]||!pixels[hi+3])continue;
     const contrast=(Math.abs(pixels[lo]-pixels[hi])+Math.abs(pixels[lo+1]-pixels[hi+1])+Math.abs(pixels[lo+2]-pixels[hi+2]))/3;
     if(contrast>22)hits++;
     score+=Math.min(1,contrast/55);
    }
    if(hits<42||score<29)continue;
    const rank=score/60+offset/depth*2.8;
    if(!winner||rank>winner.rank)winner={rank,tilt,base:base-origin};
   }
  }
  return winner;
 }
 const l=fit(true,-1),r=fit(true,1),t=fit(false,-1),b=fit(false,1);
 if(!l||!r||!t||!b)return null;
 const angles=[-l.tilt,-r.tilt,t.tilt,b.tilt].map(Math.atan);
 if(Math.max(...angles)-Math.min(...angles)>.13)return null;
 const correction=-angles.reduce((sum,n)=>sum+n,0)/4;
 const angle=best.angle+correction;
 const cos=Math.cos(correction),sin=Math.sin(correction);
 const xs=[],ys=[];
 for(const v of [l,r])for(const u of [t,b]){
  const x=(v.base+v.tilt*u.base)/(1-v.tilt*u.tilt);
  const y=u.base+u.tilt*x;
  const dx=(cx+x-mid)/k,dy=(cy+y-mid)/k;
  xs.push(dx*cos-dy*sin);ys.push(dx*sin+dy*cos);
 }
 // Enclose all four transformed corners, even with mild perspective.
 const pad=Math.max(3,Math.min(bw,bh)*.012)/k;
 const left=Math.floor(Math.min(...xs)-pad),right=Math.ceil(Math.max(...xs)+pad);
 const top=Math.floor(Math.min(...ys)-pad),bottom=Math.ceil(Math.max(...ys)+pad);
 const ratio=(right-left)/(bottom-top);
 if(Math.abs(Math.max(ratio,1/ratio)-1.4)>.16)return null;
 const c=Math.cos(angle),s=Math.sin(angle);
 for(const x of [left,right])for(const y of [top,bottom]){
  if(Math.abs(x*c+y*s)>W/2||Math.abs(y*c-x*s)>H/2)return null;
 }
 // An inner border can look like the edge if the card runs off screen.
 // Require room to see the background beyond each side's midpoint.
 const mx=(left+right)/2,my=(top+bottom)/2;
 const clearance=Math.min(right-left,bottom-top)*.055;
 for(const [x,y] of [[left,my],[right,my],[mx,top],[mx,bottom]]){
  if(Math.abs(x*c+y*s)+clearance>W/2||Math.abs(y*c-x*s)+clearance>H/2)return null;
 }
 const output=document.createElement("canvas");
 output.width=right-left;output.height=bottom-top;
 const out=output.getContext("2d");
 out.translate(-left,-top);out.rotate(angle);
 out.drawImage(source,-W/2,-H/2);
 return output;
}

// Rotate a small, already-read preview. Never request a second video
// readback for another angle, and ignore pixels outside the camera view.
function previewBounds(pixels,w,h,angle,scratch){
 const c=Math.cos(angle),s=Math.sin(angle);
 if(angle){
  scratch.fill(0);
  for(let y=0;y<h;y++){
   let u=w/2-c*w/2-s*(y-h/2),v=h/2-s*w/2+c*(y-h/2);
   for(let x=0;x<w;x++,u+=c,v+=s){
    const a=Math.round(u),b=Math.round(v);
    if(a<0||b<0||a>=w||b>=h)continue;
    const i=(y*w+x)*4,j=(b*w+a)*4;
    scratch[i]=pixels[j];scratch[i+1]=pixels[j+1];scratch[i+2]=pixels[j+2];scratch[i+3]=255;
   }
  }
 }
 const box=findCardBounds(angle?scratch:pixels,w,h,true);
 if(!box)return null;
 const dx=(box.x+box.width/2-.5)*w,dy=(box.y+box.height/2-.5)*h;
 const x=.5+(dx*c-dy*s)/w,y=.5+(dy*c+dx*s)/h;
 const horizontal=(Math.abs(c)*box.width+Math.abs(s)*box.height*h/w)/2;
 const vertical=(Math.abs(s)*box.width*w/h+Math.abs(c)*box.height)/2;
 if(x<horizontal||x>1-horizontal||y<vertical||y>1-vertical)return null;
 return {x,y,width:box.width,height:box.height,angle,score:box.score};
}

// Search common tilts first, then spread larger rotations over later ticks.
// Tracking the preceding angle keeps the steady-state cost low.
function previewTracker(){
 const angles=[0,-4,4,-8,8,-12,12,-16,16,-20,20,-24,24,-28,28,-32,32,-36,36,-40,40,-44,44].map(n=>n*Math.PI/180);
 let cursor=0,last=null,scratch=null,misses=0;
 function reset(){cursor=0;last=null;misses=0;}
 function update(pixels,w,h){
  if(!scratch||scratch.length!==pixels.length){scratch=new Uint8ClampedArray(pixels.length);reset();}
  let best=last&&previewBounds(pixels,w,h,last.angle,scratch);
  if(!best||best.score<1.12){
   for(let i=0;i<5;i++){
    const angle=angles[cursor];cursor=(cursor+1)%angles.length;
    if(last&&last.angle===angle)continue;
    const candidate=previewBounds(pixels,w,h,angle,scratch);
    if(candidate&&(!best||candidate.score>best.score+.025))best=candidate;
    if(best&&best.score>1.16)break;
   }
  }
  if(!best){
   if(last&&++misses<=2)return last;
   last=null;return null;
  }
  misses=0;
  const close=last&&Math.abs(last.angle-best.angle)<.16&&
   ["x","y","width","height"].every(k=>Math.abs(last[k]-best[k])<.065);
  if(close)for(const k of ["x","y","width","height","angle"])best[k]=last[k]*.35+best[k]*.65;
  best.locked=!!close||best.score>=1.16;
  last=best;
  return last;
 }
 return {reset,update,get angle(){return last?.locked&&!misses?last.angle:0;}};
}

let framing=null;
function setupFraming(video,track){
 const toggle=$("[data-auto-frame]");
 const guide=$("[data-manual-guide]"),rotate=$("[data-rotate-guide]");
 rotate.onclick=()=>{
  const wide=guide.classList.toggle("wide");
  rotate.setAttribute("aria-pressed",String(wide));
 };
 const slider=$("[data-zoom]"),readout=$("[data-magnification]");
 const sample=document.createElement("canvas"),ctx=sample.getContext("2d",{willReadFrequently:true});
 const tracker=previewTracker(),outline=$("[data-auto-outline]");
 let automatic=true,timer,closed=false,changing=false;
 let requested=1,hardware=1,zoomCap;
 try{
  zoomCap=track?.getCapabilities?.().zoom;
  hardware=track?.getSettings?.().zoom||1;
 }catch{}
 const initial=hardware;
 function clear(){
  tracker.reset();outline.hidden=true;
  const label=automatic?"Auto frame":"Manual";
  if(toggle.textContent!==label)toggle.textContent=label;
 }
 function measure(){
  if(!automatic||closed||changing||video.readyState<2||document.hidden||!ctx)return null;
  const r=cropRect(video);
  if(!r||r.width<100||r.height<100)return null;
  const scale=160/Math.max(r.width,r.height);
  const w=Math.round(r.width*scale),h=Math.round(r.height*scale);
  if(sample.width!==w||sample.height!==h){sample.width=w;sample.height=h;}
  ctx.drawImage(video,r.x,r.y,r.width,r.height,0,0,w,h);
  return tracker.update(ctx.getImageData(0,0,w,h).data,w,h);
 }
 function scan(){
  if(!automatic||closed||changing||document.hidden)return;
  try{
   const box=measure();
   const label=box?.locked?"Framed":"Auto frame";
   if(toggle.textContent!==label)toggle.textContent=label;
   outline.hidden=!box;
   if(!box)return;
   outline.classList.toggle("locked",box.locked);
   Object.assign(outline.style,{left:box.x*100+"%",top:box.y*100+"%",
    width:box.width*100+"%",height:box.height*100+"%",
    transform:"translate(-50%, -50%) rotate("+box.angle+"rad)"});
  }catch{clear();}
 }
 async function zoom(){
  if(changing||closed)return;
  changing=true;clear();
  try{
   let target;
   do{
    target=requested;
    if(zoomCap&&track.applyConstraints&&track.getSettings){
     const step=zoomCap.step||.01,min=zoomCap.min||1;
     const value=Math.min(zoomCap.max,Math.max(min,min+Math.round((initial*target-min)/step)*step));
     try{
      await track.applyConstraints({advanced:[{zoom:value}]});
      hardware=track.getSettings().zoom||initial;
     }catch{zoomCap=null;}
    }
    if(closed)return;
    // The transformed video rectangle is also used by visibleCardCrop.
    video.style.transform="scale("+Math.max(1,target*initial/hardware)+")";
   }while(target!==requested);
  }finally{changing=false;}
 }
 slider.oninput=()=>{
  requested=Number(slider.value);readout.textContent=requested.toFixed(1)+"×";void zoom();
 };
 toggle.onclick=()=>{
  automatic=!automatic;guide.hidden=rotate.hidden=automatic;
  toggle.textContent=automatic?"Auto frame":"Manual";
  toggle.setAttribute("aria-pressed",String(automatic));clear();
 };
 $("[data-lens]").hidden=false;
 scan();timer=setInterval(scan,80);
 return {clear,stop(){closed=true;clearInterval(timer);},
  get automatic(){return automatic;},
  get angle(){return tracker.angle;},
  crop(){return automatic?cropRect(video):cropRect(video,guide);}
 };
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
if(typeof module!=="undefined"&&module.exports){module.exports={difference,createGate,cardCrop,visibleCardCrop,findCardBounds,previewTracker};return;}

const MAX=50,esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let singleCapture=null;
let originScreen=null,originScroll=0,backgroundLock=null;
let dialog=null,stream=null,items=[],session="",screen="capture",worker=null,saving=false,starting=false,controller=null,urls=new Set(),lastCapture=null,pendingFront=null,captureBusy=false;
let draftId="",draftStorageFailed=false,draftWarningShown=false,closeRequested=false,autoSync=false,autoSyncBusy=false,lastAutoSync=0;
function draftRow(item){return {id:item.id,blob:item.blob,backBlob:item.backBlob||null,name:item.name,quantity:item.quantity||1,data:item.data||null,imageNote:item.imageNote||""};}
function persistDraft(changed=[]){
 if(!draftId||!session||typeof BatchDrafts==="undefined")return Promise.resolve(false);
 const rows=items.filter(x=>!x.saved).map(draftRow);
 if(pendingFront)rows.push(draftRow(pendingFront));
 const ids=new Set(changed.map(x=>x.id));
 const updates=draftStorageFailed?rows:rows.filter(x=>ids.has(x.id));
 const task=rows.length?BatchDrafts.save(session,draftId,rows,updates,{autoSync:autoSync||navigator.onLine===false}):BatchDrafts.remove(session,draftId);
 return task.then(()=>{draftStorageFailed=false;return true;}).catch(error=>{
  draftStorageFailed=true;console.warn("Batch draft storage failed",error);
  if(!draftWarningShown){draftWarningShown=true;showToast("Draft storage unavailable. Keep this tab open until you add your cards.","error");}
  return false;
 });
}
const priceQueue=new Map();let pricingWorker=null;
const $=s=>dialog?.querySelector(s);
const sameUser=()=>session&&String(currentUser?.id||"")===session;
function message(text){const el=$("[data-message]");if(el)el.textContent=text;}
function urlFor(blob){const url=URL.createObjectURL(blob);urls.add(url);return url;}
function release(url){if(url){URL.revokeObjectURL(url);urls.delete(url);}}
function stopCamera(){framing?.stop();framing=null;stream?.getTracks().forEach(t=>t.stop());stream=null;const v=$("video");if(v)v.srcObject=null;}
function lockBackground(){
 if(backgroundLock)return;
 const body=document.body,root=document.documentElement;
 backgroundLock={
  body,root,scrollY:window.scrollY||0,
  bodyPosition:body.style.position,bodyTop:body.style.top,bodyLeft:body.style.left,
  bodyRight:body.style.right,bodyWidth:body.style.width,bodyOverflow:body.style.overflow,
  rootOverflow:root.style.overflow
 };
 body.style.position="fixed";body.style.top="-"+backgroundLock.scrollY+"px";
 body.style.left="0";body.style.right="0";body.style.width="100%";body.style.overflow="hidden";
 root.style.overflow="hidden";
}
function unlockBackground(){
 if(!backgroundLock)return;
 const lock=backgroundLock;backgroundLock=null;
 lock.body.style.position=lock.bodyPosition;lock.body.style.top=lock.bodyTop;
 lock.body.style.left=lock.bodyLeft;lock.body.style.right=lock.bodyRight;
 lock.body.style.width=lock.bodyWidth;lock.body.style.overflow=lock.bodyOverflow;
 lock.root.style.overflow=lock.rootOverflow;
 requestAnimationFrame(()=>window.scrollTo(0,lock.scrollY));
}

function close(){
 if(captureBusy){closeRequested=true;message("Finishing the photo before closing…");return;}
 if(saving){message("Saving cards. Please wait.");return;}
 void persistDraft();
 controller?.abort();stopCamera();for(const u of urls)URL.revokeObjectURL(u);urls.clear();
 dialog?.close();dialog?.remove();dialog=null;singleCapture=null;unlockBackground();items=[];worker=null;lastCapture=null;pendingFront=null;captureBusy=false;draftId="";autoSync=false;
}
async function open(pendingOnly=false,onPair=null){
 if(!currentUser?.id){showToast("Sign in to scan cards.","error");return;}
 if(dialog)return;
 originScreen=typeof activeScreen!=="undefined"?activeScreen:null;originScroll=window.scrollY||0;
 session=String(currentUser.id);items=[];screen="drafts";saving=false;worker=null;lastCapture=null;pendingFront=null;captureBusy=false;
 draftId="";draftStorageFailed=false;draftWarningShown=false;closeRequested=false;autoSync=false;controller=new AbortController();
 dialog=document.createElement("dialog");dialog.className="batch-scanner";
 const current=dialog;
 document.body.appendChild(dialog);lockBackground();dialog.showModal();
 dialog.addEventListener("cancel",e=>{e.preventDefault();close();});
 if(onPair){
  singleCapture=onPair;
  dialog.addEventListener("keydown",e=>{if(e.key==="Escape")e.stopPropagation();});
  renderCapture();void startCamera();return;
 }
 dialog.innerHTML='<header class="batch-header"><button type="button" data-close aria-label="Close">×</button><div><h2>Pending batches</h2><p>Loading saved photos…</p></div></header>';
 $("[data-close]").onclick=close;
 let drafts=[];
 try{if(typeof BatchDrafts==="undefined")throw Error("Storage unavailable");drafts=await BatchDrafts.list(session);}
 catch(error){draftStorageFailed=true;draftWarningShown=true;showToast("Draft storage unavailable. Keep this tab open until you add your cards.","error");}
 if(dialog!==current||!sameUser())return;
 if(drafts.length||pendingOnly){renderDrafts(drafts);return;}
 beginDraft();
}
function beginDraft(){
 draftId=crypto.randomUUID();autoSync=navigator.onLine===false;items=[];pendingFront=null;lastCapture=null;
 renderCapture();void startCamera();
}
function renderDrafts(drafts){
 screen="drafts";dialog.classList.remove("batch-fullscreen");
 dialog.innerHTML='<header class="batch-header"><button type="button" data-close aria-label="Close pending batches">×</button><div><h2>Pending batches</h2><p>Saved on this device until added.</p></div></header>'+
 '<div class="batch-review">'+(drafts.length?drafts.map(d=>'<div class="batch-draft-row"><div><strong>'+d.count+' captured card'+(d.count===1?"":"s")+'</strong><small>'+esc(new Date(d.updatedAt).toLocaleString())+'</small></div><button type="button" data-resume="'+esc(d.id)+'">Resume</button><button type="button" data-discard="'+esc(d.id)+'">Discard</button></div>').join(""):'<p>No pending batches on this device.</p>')+'</div>'+
 '<footer class="batch-review-controls"><button type="button" class="batch-primary" data-new>Start new batch</button></footer>';
 $("[data-close]").onclick=close;$("[data-new]").onclick=beginDraft;
 dialog.querySelectorAll("[data-resume]").forEach(el=>el.onclick=()=>void resumeDraft(el.dataset.resume));
 dialog.querySelectorAll("[data-discard]").forEach(el=>el.onclick=async()=>{
  if(!confirm("Discard these saved photos? This cannot be undone."))return;
  try{await BatchDrafts.remove(session,el.dataset.discard);await openDraftList();}
  catch{showToast("Could not discard this draft.","error");}
 });
}
async function openDraftList(){
 const current=dialog;
 try{const list=await BatchDrafts.list(session);if(dialog===current)renderDrafts(list);}
 catch{showToast("Could not load pending batches.","error");}
}
async function autoSaveReady(){
 if(autoSyncBusy||!autoSync||navigator.onLine===false||!dialog||saving||worker)return;
 const readyItems=items.filter(ready);if(!readyItems.length)return;
 autoSyncBusy=true;
 try{await saveAll();}finally{autoSyncBusy=false;}
}
async function autoSyncPending(){
 if(navigator.onLine===false||!currentUser?.id||autoSyncBusy||typeof BatchDrafts==="undefined")return;
 if(dialog){
  if(!autoSync||!sameUser()||saving||worker)return;
  for(const item of items)if(!item.saved&&(item.state==="waiting"||item.state==="error"&&/failed to send|failed to fetch|network|fetch|offline|load failed|timeout|connection/i.test(item.error))){
   item.state="pending";item.error="";item.data=null;item.match=null;item.newCard=false;
  }
  if(items.some(item=>item.state==="pending"))void pump();
  else void autoSaveReady();
  return;
 }
 if(Date.now()-lastAutoSync<60000)return;
 lastAutoSync=Date.now();
 try{
  const drafts=await BatchDrafts.list(String(currentUser.id));
  const draft=drafts.find(row=>row.autoSync);
  if(!draft||dialog||navigator.onLine===false)return;
  await open(true);
  if(dialog&&sameUser())await resumeDraft(draft.id);
 }catch(error){console.warn("Automatic offline batch sync is waiting",error);}
}
window.addEventListener("online",()=>{lastAutoSync=0;void autoSyncPending();});
window.addEventListener("pageshow",()=>{setTimeout(()=>void autoSyncPending(),2500);});

async function resumeDraft(id){
 const current=dialog;
 try{
  const saved=await BatchDrafts.get(session,id);
  if(dialog!==current||!sameUser())return;
  if(!saved||saved.rows.some(x=>!x?.blob))throw Error("Incomplete draft");
  draftId=id;autoSync=!!saved.meta.autoSync;items=saved.rows.map(row=>{
   const item={...row,url:urlFor(row.blob),state:"pending",match:null,newCard:false,candidates:[],error:"",saved:false};
   if(item.data){
    try{
     item.data=reconcileUnnumberedIssue(item.data,!!item.backBlob);
     matchItem(item);
     item.state=item.match||item.newCard?"review":"unresolved";
     if(item.state==="unresolved")item.error=explainUnresolved(item.data,getAddCardScanPlan(item.data).result);
    }catch{item.state="pending";}
   }
   return item;
  });
  lastCapture=items[items.length-1]||null;renderReview();void pump();
 }catch{showToast("Could not restore this batch. The saved draft was kept.","error");}
}
function renderCapture(){
 screen="capture";dialog.classList.add("batch-fullscreen");
 dialog.innerHTML='<div class="batch-capture">'+
 '<div class="batch-view"><video autoplay playsinline muted></video><div class="batch-camera-help" data-camera-help>Starting camera…</div><div class="batch-flash"></div>'+
 '<div data-auto-outline hidden aria-hidden="true"></div><div data-manual-guide hidden aria-hidden="true"></div>'+
 '<div class="batch-floating-top"><button type="button" data-close aria-label="Save and close batch scanner">×</button><strong data-step>Front</strong><button type="button" data-rotate-guide aria-label="Rotate guide" title="Rotate guide" aria-pressed="false" hidden>↻</button><div data-last></div><strong data-count></strong></div>'+
 '<p data-message role="status" aria-live="polite"></p>'+
 '<div data-lens hidden><button type="button" data-auto-frame aria-label="Automatic card framing" aria-pressed="true">Auto frame</button><input data-zoom type="range" min="1" max="4" step="0.1" value="1" aria-label="Camera zoom"><output data-magnification>1.0×</output></div></div>'+
 '<div class="batch-pair-actions" data-pair-actions hidden><button type="button" data-retake-front>Retake front</button><button type="button" data-skip-back>Use front only</button></div></div>'+
 '<footer class="batch-capture-controls"><label class="batch-upload"><span data-upload-label>Photos</span><input type="file" data-files accept="image/*" multiple></label><div class="batch-shutter-group"><button type="button" class="batch-shutter" data-shutter disabled aria-label="Capture front"><span></span></button><small data-shutter-label>Capture front</small></div><button type="button" class="batch-primary" data-done disabled>Done</button></footer>';

 $("[data-close]").onclick=close;
 if(singleCapture){
  $("[data-close]").setAttribute("aria-label","Close card camera");
  $("[data-done]").style.visibility="hidden";
 }else $("[data-done]").onclick=()=>{if(captureBusy)return;if(pendingFront)finishPair();stopCamera();renderReview();void pump();};
 $("[data-shutter]").onclick=()=>void capture();
 $("[data-retake-front]").onclick=()=>{if(captureBusy)return;discardFront();updateCapture();};
 $("[data-skip-back]").onclick=()=>{if(captureBusy)return;finishPair();};
 $("[data-files]").onchange=async e=>{
  const files=[...e.target.files];e.target.value="";const current=dialog;
  if(captureBusy||!files.length)return;
  captureBusy=true;updateCapture();
  try{
   if(pendingFront){
    const back=await normalize(files[0]);
    if(dialog===current&&screen==="capture")finishPair(back);
   }else if(files.length===1){
    const front=await normalize(files[0]);
    if(dialog===current&&screen==="capture")stageFront(front,files[0].name);
   }else{
    // Multiple selected files are separate fronts. Each can receive a back in review.
    for(const file of files){
     if(dialog!==current||screen!=="capture"||items.length>=MAX)break;
     const blob=await normalize(file);if(dialog!==current||screen!=="capture")break;add(blob,file.name);
    }
   }
  }catch{if(dialog===current)message("Could not open the photo. Try a JPG or PNG.");}
  finally{if(dialog===current){captureBusy=false;updateCapture();if(closeRequested)close();}}
 };
 updateCapture();
}
function discardFront(save=true){
 if(pendingFront)release(pendingFront.url);
 pendingFront=null;if(save)void persistDraft();
}
function stageFront(blob,name){
 if(items.length>=MAX){message("Maximum of 50 cards per batch.");return;}
 discardFront(false);pendingFront={id:crypto.randomUUID(),blob,name,url:urlFor(blob),quantity:1};void persistDraft([pendingFront]);updateCapture();
}
function finishPair(backBlob=null){
 if(!pendingFront)return;
 const front=pendingFront;
 if(singleCapture){
  const deliver=singleCapture;
  captureBusy=false;
  if(!closeRequested&&sameUser()){
   try{deliver(front.blob,backBlob);}
   catch{message("Could not attach photos. Try uploading instead.");return;}
  }
  close();return;
 }
 discardFront(false);add(front.blob,front.name,backBlob,front.id);updateCapture();
}
function updateCapture(){
 if(screen!=="capture"||!dialog)return;
 const paired=!!pendingFront;
 $("[data-count]").textContent=paired?"Flip card":singleCapture?"1 of 2":items.length+" card"+(items.length===1?"":"s");
 $("[data-done]").disabled=captureBusy||(!items.length&&!paired);
 $("[data-shutter]").setAttribute("aria-label",paired?"Capture back":"Capture front");
 $("[data-step]").textContent=paired?"Back":"Front";
 $("[data-shutter-label]").textContent=paired?"Capture back":"Capture front";
 $("[data-upload-label]").textContent=paired?"Back photo":"Photos";
 $("[data-files]").multiple=!paired&&!singleCapture;
 $("[data-pair-actions]").hidden=!paired;
 const last=$("[data-last]"),preview=pendingFront||lastCapture;
 last.innerHTML=preview?'<img src="'+esc(preview.url)+'" alt="'+(paired?"Captured front":"Last captured card")+'">':"";
 const pending=items.filter(x=>x.state==="pending"||x.state==="reading").length;
 if(paired)message("");
 else message(pending?"Identifying "+pending+" card(s)…":"");
}
async function startCamera(){
 if(starting===dialog)return;const current=dialog;
 if(!navigator.mediaDevices?.getUserMedia){cameraHelp("Camera unavailable. Use Photos to upload.");return;}
 starting=current;
 try{
  const incoming=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"},width:{ideal:2560},height:{ideal:1440}},audio:false});
  if(dialog!==current||screen!=="capture"){incoming.getTracks().forEach(t=>t.stop());return;}
  stream=incoming;const v=$("video");v.srcObject=stream;await v.play();
  if(dialog!==current||screen!=="capture")return;
  framing=setupFraming(v,incoming.getVideoTracks?.()[0]);cameraHelp("");$("[data-shutter]").disabled=false;
 }catch(e){if(dialog===current){stopCamera();cameraHelp("Camera access unavailable. Use Photos or retry.");
   const help=$("[data-camera-help]");if(help)help.onclick=()=>void startCamera();}}
 finally{if(starting===current)starting=false;}
}
function cameraHelp(text){const el=$("[data-camera-help]");if(el){el.textContent=text;el.hidden=!text;}}
function cropRect(v,area=v.closest(".batch-view")){
 const view=area.getBoundingClientRect();
 return visibleCardCrop(v.videoWidth,v.videoHeight,v.getBoundingClientRect(),view)||
  {x:0,y:0,width:v.videoWidth,height:v.videoHeight};
}
async function capture(){
 const v=$("video");if(captureBusy||!v?.videoWidth||items.length>=MAX)return;
 const current=dialog,r=framing?.crop()||cropRect(v),canvas=document.createElement("canvas"),scale=Math.min(1,1920/Math.max(r.width,r.height));
 canvas.width=Math.round(r.width*scale);canvas.height=Math.round(r.height*scale);
 canvas.getContext("2d").drawImage(v,r.x,r.y,r.width,r.height,0,0,canvas.width,canvas.height);
 const flash=$(".batch-flash");if(flash){flash.classList.remove("active");void flash.offsetWidth;flash.classList.add("active");}
 if(navigator.vibrate)navigator.vibrate(35);
 captureBusy=true;updateCapture();
 try{
  let photo=canvas;
  if(framing?.automatic){
   try{photo=autoCropCapture(canvas,framing.angle)||canvas;}catch{ /* Preserve the shot if detection fails. */ }
   if(photo===canvas&&typeof showToast==="function")showToast("Card edges unclear. Full photo kept. Use Manual for a tighter crop.","info");
  }
  const blob=await blobFrom(photo,.92);
  if(dialog!==current||screen!=="capture")return;
  framing?.clear();
  if(pendingFront)finishPair(blob);else stageFront(blob,"Camera capture");
 }catch{message("Capture failed. Try again.");}
 finally{if(dialog===current){captureBusy=false;updateCapture();if(closeRequested)close();}}
}
function add(blob,name,backBlob=null,id=crypto.randomUUID()){
 if(items.length>=MAX){message("Maximum of 50 cards per batch.");return;}
 const item={id,blob,backBlob,url:urlFor(blob),name,state:"pending",quantity:1,match:null,newCard:false,candidates:[],error:"",saved:false};
 items.push(item);lastCapture=item;void persistDraft([item]);updateCapture();void pump();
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
function blobFrom(canvas,quality=.86){return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error("Capture failed.")),"image/jpeg",quality));}

function label(c){return [c.name,c.year_made,getSetName(c)||c.set_name,c.card_number?"#"+c.card_number:"",c.parallel].filter(Boolean).join(" · ");}


async function pump(){
 if(worker||!dialog)return worker;
 const current=dialog,signal=controller.signal;
 worker=(async()=>{
  while(dialog===current&&!signal.aborted&&sameUser()){
   const item=items.find(x=>x.state==="pending");if(!item)break;
   if(navigator.onLine===false){autoSync=true;item.state="waiting";item.error="Waiting for connection. This photo is saved on this device.";void persistDraft();break;}
   item.state="reading";refresh();
   try{
    const payload=await fileToBase64(new File([item.blob],"scan.jpg",{type:"image/jpeg"}));
    const back=item.backBlob?await fileToBase64(new File([item.backBlob],"back.jpg",{type:"image/jpeg"})):null;
    if(signal.aborted||!sameUser())break;
    const requestBody={
      image:payload.base64,mime_type:payload.mimeType,file_name:"scan.jpg",
      back_image:back?.base64||"",back_mime_type:back?.mimeType||"",back_file_name:back?"back.jpg":""
    };
    let response;
    for(let attempt=0;attempt<2;attempt++){
     response=await invokeCardIdentifier({signal,timeout:65000,body:requestBody});
     if(!response.error)break;
     const status=response.error.context?.status;
     // Retry a transient gateway failure once. Quota and configuration errors
     // need a later retry or a configuration change.
     if(attempt===0&&[502,503,504].includes(status)&&!signal.aborted){
      await new Promise(resolve=>{
       const finish=()=>{clearTimeout(timer);signal.removeEventListener("abort",finish);resolve();};
       const timer=setTimeout(finish,2000);signal.addEventListener("abort",finish,{once:true});
      });
      if(signal.aborted)break;
     }else break;
    }
    if(signal.aborted)break;
    const {data,error}=response;
    if(error){
     let msg=error.message;try{msg=(await error.context?.clone().json())?.error||msg;}catch{}
     const failure=Error(msg||"Scan failed.");failure.status=error.context?.status;throw failure;
    }
    if(!data?.card)throw Error("No card details returned.");
    item.imageNote="";
    item.data={...data.card,...(data.recognition?.fallback?{recognition_fallback:true}:{})};
    const recovered=recoverCatalogNumber(item.data);
    if(recovered){item.data=recovered;item.imageNote="Card number matched from the catalog.";}
    matchItem(item);
    item.state=item.match||item.newCard?"review":"unresolved";item.error="";
    if(item.state==="unresolved")item.error=explainUnresolved(item.data,getAddCardScanPlan(item.data).result);
    void persistDraft([item]);
   }catch(e){
    if(signal.aborted)break;
    item.state="error";item.error=String(e.message||e);
    if(/failed to fetch|failed to send|network|load failed|offline|connection|timeout/i.test(item.error)){autoSync=true;void persistDraft([item]);setTimeout(()=>void autoSyncPending(),60000);}
    if([429,502,503,504].includes(e.status)||/overload|unavailable|time limit|fetch|timeout/i.test(item.error)){
     item.error="Recognition is unavailable after retry. Your captured photos are still here. Retry scans when ready.";
     for(const queued of items)if(queued.state==="pending")queued.state="waiting";
     break;
    }
   }
   refresh();
  }
 })();
 try{await worker;}finally{if(dialog===current){worker=null;refresh();if(autoSync&&navigator.onLine!==false)void autoSaveReady();}}
}
// Use the same catalog reconciliation and creation rules as Add Card.
// A missing printed number can be recovered only from a unique, otherwise
// matching catalog identity. Never infer a number from the player alone.
function recoverCatalogNumber(data){
 const printed=String(data.card_number??"").trim();
 if((printed&&!/^(unknown|uncertain|unconfirmed|ambiguous)$/i.test(printed))||!["high","medium"].includes(String(data.confidence).toLowerCase()))return null;
 const norm=v=>String(v??"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
 const variant=v=>{const n=norm(v);return ["base","base card","regular","standard"].includes(n)?"base":n;};
 const name=norm(data.name),year=norm(data.year_made),brand=norm(data.card_brand),
   set=norm(data.set_name||data.card_series),sport=norm(data.sport),parallel=variant(data.parallel);
 if(!name||!/^\d{4}$/.test(year)||!brand||!set||!sport||!parallel||/\b(unknown|uncertain|unconfirmed|ambiguous)\b/.test(parallel)||data.variant_uncertain)return null;
 const setKey=v=>norm(v).split(" ").filter(w=>!/^\d{4}$/.test(w)&&w!==brand&&w!==sport).join(" ");
 if(!setKey(set))return null;
 const matches=getAddCardLibraryCards().filter(c=>
   [c.name,c.player_name].some(n=>norm(n)===name)&&norm(c.year_made)===year&&
   norm(c.card_brand)===brand&&setKey(getSetName(c)||c.card_series)===setKey(set)&&norm(c.sport)===sport&&
   variant(c.parallel||c.variant_type)===parallel&&String(c.card_number??"").trim()&&
   (typeof data.autographed!=="boolean"||!!c.autographed===data.autographed)&&
   (!Number(data.print_run)||Number(c.print_run)===Number(data.print_run))
 );
 if(matches.length!==1)return null;
 const enriched={...data,card_number:String(matches[0].card_number)};
 const plan=getAddCardScanPlan(enriched);
 return plan.match&&String(plan.match.card_id)===String(matches[0].card_id)?enriched:null;
}
function explainUnresolved(data,result){
 const missing=[["player",data.name],["year",data.year_made],["card number",data.card_number],
   ["brand",data.card_brand],["set",data.set_name||data.card_series],["sport",data.sport],
   ["parallel",data.parallel]].filter(([,v])=>!String(v??"").trim()||/^(unknown|uncertain|unconfirmed|ambiguous)$/i.test(String(v).trim())).map(([name])=>name);
 if(missing.length)return "Could not read "+missing.join(", ")+". Add a back photo or scan again.";
 if(result.exact.length>1||(result.blocking||result.possible||[]).length)return "Similar catalog cards need a closer match. Add a back photo or scan again.";
 return "Recognition confidence was too low to add this card. Add a back photo or scan again.";
}
function matchItem(item){
 const plan=getAddCardScanPlan(item.data);
 item.match=plan.match;item.canCreate=plan.create;item.newCard=plan.create;
}
function refresh(){
 if(!dialog)return;
 if(screen==="capture")updateCapture();else renderReview();
}
function ready(item){return !item.saved&&item.state==="review"&&!!(item.match||item.newCard);}
function renderReview(){
 screen="review";dialog.classList.remove("batch-fullscreen");stopCamera();
 dialog.innerHTML='<header class="batch-header"><button type="button" data-close aria-label="Close scanned cards" title="Close scanned cards">×</button><div><h2>Scanned cards</h2></div></header>'+
 '<div class="batch-review"><div data-message role="status" aria-live="polite"></div><div class="batch-grid" data-list></div></div>'+
 '<footer class="batch-review-controls"><button type="button" data-more>Add more photos</button><button type="button" data-retry-all hidden>Retry scans</button><button type="button" class="batch-primary" data-save> </button></footer>';
 $("[data-close]").onclick=close;
 $("[data-more]").onclick=()=>{if(saving)return;renderCapture();void startCamera();};
 $("[data-retry-all]").onclick=()=>{
  if(saving||worker)return;
  for(const item of items)if(!item.saved&&["error","waiting","unresolved"].includes(item.state)){
   item.state="pending";item.error="";item.match=null;item.newCard=false;item.data=null;
  }
  fillReview();void pump();
 };
 $("[data-save]").onclick=()=>void saveAll();
 fillReview();
}
function fillReview(){
 const list=$("[data-list]");if(!list)return;
 const pending=items.filter(x=>x.state==="pending"||x.state==="reading").length;
 const readyCount=items.filter(ready).length;
 const saved=items.filter(x=>x.saved).length;
 const retryCount=items.filter(x=>!x.saved&&["error","waiting","unresolved"].includes(x.state)).length;
 const waiting=items.filter(x=>!x.saved&&x.state==="pending").length;
 message(pending&&worker?"Identifying "+pending+" card(s)…":saved+" added · "+readyCount+" ready to add"+(retryCount||waiting?" · Scans need retry · Photos kept in this device's pending batch":""));
 const button=$("[data-save]");button.textContent=saving?"Adding cards…":"Add all "+readyCount+" card"+(readyCount===1?"":"s")+" to collection";
 const retryButton=$("[data-retry-all]");retryButton.hidden=!retryCount;retryButton.disabled=saving||!!worker;
 button.disabled=saving||!!worker||!!pending||!readyCount;
 $("[data-more]").disabled=saving;
 list.innerHTML=items.map((item,i)=>{
  const d=item.data||{},title=d.name||"Card "+(i+1);
  const status=item.saved?"Added":item.state==="reading"||item.state==="pending"?(item.verifying?"Verifying…":"Scanning…"):item.match?"Exact match":item.newCard?"New card":"Needs another scan";
  return '<article class="batch-tile" data-i="'+i+'"><div class="batch-tile-image"><img src="'+esc(item.url)+'" alt="Scanned front '+(i+1)+'"><span>'+esc(status)+'</span></div>'+
  '<div class="batch-tile-body"><strong>'+esc(title)+'</strong>'+
  (item.data?'<p>'+esc([d.year_made,d.set_name||d.card_brand,d.card_number==="NNO"?"NNO (no printed number)":d.card_number?"#"+d.card_number:"",d.parallel].filter(Boolean).join(" · "))+'</p>':"")+
  (item.match?'<small>Catalog match: '+esc(label(item.match))+'</small>':item.newCard?'<small>New card · will be added to the catalog</small>':!item.saved&&ready(item)?'':"")+
  (item.error?'<p class="batch-error">'+esc(item.error)+'</p>':"")+
  (item.backBlob?'<small>Front + back captured</small>':"")+
  (item.imageNote?'<small>'+esc(item.imageNote)+'</small>':"")+
  (item.priceStatus?'<small>'+esc(item.priceStatus)+'</small>':"")+

  (!item.saved&&ready(item)?'<label class="batch-quantity">Copies <input type="number" min="1" max="100" data-qty value="'+item.quantity+'"></label>':"")+
  (!item.saved?'<div class="batch-tile-tools"><label class="batch-upload">Back photo<input type="file" data-back accept="image/*"></label>'+
   '<button type="button" data-retry>Scan again</button><button type="button" data-remove>Remove</button></div>':"")+'</div></article>';
 }).join("");
 for(const row of list.querySelectorAll("[data-i]")){
  const item=items[Number(row.dataset.i)];
  const qty=row.querySelector("[data-qty]");if(qty)qty.onchange=()=>{item.quantity=Math.max(1,Math.min(100,Math.floor(Number(qty.value)||1)));qty.value=item.quantity;void persistDraft([item]);};
  const remove=row.querySelector("[data-remove]");if(remove)remove.onclick=()=>{if(saving||item.state==="reading")return;release(item.url);items.splice(items.indexOf(item),1);void persistDraft();fillReview();};
  const retry=row.querySelector("[data-retry]");if(retry)retry.onclick=()=>{if(saving||item.state==="reading")return;item.state="pending";item.match=null;item.newCard=false;item.error="";fillReview();void pump();};
  const back=row.querySelector("[data-back]");if(back)back.onchange=async()=>{
   if(!back.files[0]||saving||item.state==="reading")return;
   try{item.backBlob=await normalize(back.files[0]);item.state="pending";item.match=null;item.newCard=false;item.error="";void persistDraft([item]);fillReview();void pump();}
   catch{item.error="Could not read back photo.";fillReview();}
  };

 }
 if(saving)list.querySelectorAll("button,input").forEach(el=>el.disabled=true);
}
function returnToOrigin(){
 const previousScreen=originScreen,previousScroll=originScroll;
 close();
 if(previousScreen&&typeof activeScreen!=="undefined"&&activeScreen!==previousScreen)showScreen(previousScreen);
 requestAnimationFrame(()=>window.scrollTo(0,previousScroll));
}
async function saveBatchPhotos(card,item){
 if(!sameUser()||!card?.id)throw Error("Session changed before saving card photos.");
 if(!item.blob&&!item.backBlob)return;
 if(typeof uploadCardImage!=="function")throw Error("Card photo storage is unavailable. The photos remain in this pending batch.");
 const existing=getOwnership(card.id,session)||{};
 const paths={};
 if(item.blob&&!existing.front_photo_path){
  const frontFile=new File([item.blob],"batch-front.jpg",{type:item.blob.type||"image/jpeg"});
  paths.front_photo_path=await uploadCardImage(frontFile,"card-photos","front");
 }
 if(item.backBlob&&!existing.back_photo_path){
  const backFile=new File([item.backBlob],"batch-back.jpg",{type:item.backBlob.type||"image/jpeg"});
  paths.back_photo_path=await uploadCardImage(backFile,"card-photos","back");
 }
 if(Object.keys(paths).length){
  if(!sameUser())throw Error("Session changed while saving card photos.");
  const {error}=await supabaseClient.from("card_ownership").update(paths).eq("user_id",session).eq("card_id",card.id);
  if(error)throw Error("Card was added, but its photo links could not be saved: "+error.message);
  const ownership=getOwnership(card.id,session);
  if(ownership)Object.assign(ownership,paths);
 }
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
    const card=await resolveBatchCard(item);
    if(!sameUser())throw Error("Session changed.");
    const receipt=await saveBatchOwnership(card.id,item);
    await saveBatchPhotos(card,item);
    item.saved=true;item.error="";item.imageNote="";
    await persistDraft([item]);
    item.priceCardId=String(card.card_id);item.priceUuid=String(card.id);
    queueBatchPricing([item],session);
    const previous=getOwnership(card.id,session)||{};
    cacheSavedOwnership({...previous,user_id:session,card_id:card.id,quantity:receipt.quantity??item.quantity,possession:"Collection"},card.card_id,false);
    if(typeof SharedMedia!=="undefined"){
     const front=new File([item.blob],"front.jpg",{type:"image/jpeg"});
     void SharedMedia.contribute({card_id:card.id},card.card_id,session,{front,share:true}).catch(()=>{item.imageNote="Card saved; front image could not be saved.";});
    }
   }catch(e){
    item.error=String(e.message||e);
    if(/failed to fetch|failed to send|network|load failed|offline|connection|timeout/i.test(item.error)){
     autoSync=true;await persistDraft([item]);setTimeout(()=>void autoSyncPending(),60000);
    }
   }
  }
 }finally{
  saving=false;fillReview();
  if(sameUser()){
   updateUserInterface();renderAllScreens();
   const saved=selected.filter(item=>item.saved&&item.priceUuid);
   if(saved.length){
    void syncBatchOwnership(saved,session);void CollectorGame.refresh({force:true,notify:true});
    if(items.every(item=>item.saved)){
     showToast(saved.length+" card"+(saved.length===1?"":"s")+" added. Pricing continues in the background.","success");
     returnToOrigin();
    }
   }
  }
 }
}
// Price saved cards through the same shared pricing path as Add Card.
// Keep requests serial to avoid a burst of marketplace calls.
async function syncBatchOwnership(saved,owner){
 try{
  const ids=[...new Set(saved.map(item=>item.priceUuid))];
  const {data,error}=await supabaseClient.from("card_ownership").select("*").eq("user_id",owner).in("card_id",ids);
  if(error)throw error;
  if(String(currentUser?.id||"")!==owner)return;
  for(const row of data||[])cacheSavedOwnership(row,resolveCatalogCardId(row.card_id),false);
  updateUserInterface();renderAllScreens();
 }catch(error){console.warn("Batch ownership refresh failed",error);}
}
function queueBatchPricing(savedItems,owner){
 for(const item of savedItems){
  // The receipt gives us the database UUID even before the catalog is loaded.
  const uuid=item.priceUuid;if(!uuid){item.priceStatus="Pricing could not be started";continue;}
  const price=getPrice(uuid);
  if(price?.source==="admin_manual"&&Number(price.estimated_value)>0||
     Number(price?.estimated_value)>0&&Date.now()-Date.parse(price.fetched_at)<24*60*60*1000){
   item.priceStatus="Price available";continue;
  }
  const key=owner+"|"+uuid;
  if(!priceQueue.has(key))priceQueue.set(key,{uuid,owner,items:[]});
  priceQueue.get(key).items.push(item);item.priceStatus="Pricing queued";
 }
 startBatchPricing();
}
function startBatchPricing(){
 if(pricingWorker||!priceQueue.size)return;
 pricingWorker=drainBatchPricing().catch(error=>console.warn("Batch pricing failed",error)).finally(()=>{
  pricingWorker=null;
  if(priceQueue.size)startBatchPricing();
 });
}
async function drainBatchPricing(){
 let priced=0,noMatch=0,failed=0;const owner=String(currentUser?.id||"");
 while(priceQueue.size){
  const [key,entry]=priceQueue.entries().next().value;
  if(String(currentUser?.id||"")!==entry.owner){priceQueue.delete(key);continue;}
  for(const item of entry.items)item.priceStatus="Pricing…";
  if(dialog&&screen==="review")fillReview();
  let ok=false,attempt=null;
  const attemptKey=String(resolveCatalogCardId(entry.uuid)||entry.uuid);
  // Retry transient gateway/rate-limit failures without blocking collection saves.
  for(let retry=0;retry<3;retry++){
   if(String(currentUser?.id||"")!==entry.owner)break;
   priceAttemptResults.delete(attemptKey);
   try{ok=await refreshCardPrice(entry.uuid,false,true);}
   catch(error){console.warn("Batch pricing failed",error);recordPriceAttempt(entry.uuid,"error",String(error.message||error),null,0);}
   attempt=priceAttemptResults.get(attemptKey);
   const transient=attempt?.status==="error"&&([0,429,500,502,503,504].includes(attempt.httpStatus)||
    /rate.limit|temporar|timeout|timed out|fetch|network|gateway|unavailable|failed to send/i.test(attempt.message||""));
   if(ok||!transient||retry===2)break;
   for(const item of entry.items)item.priceStatus="Pricing retry "+(retry+1)+" of 2";
   await new Promise(resolve=>setTimeout(resolve,[3000,8000][retry]));
  }
  const status=ok?"Price updated":attempt?.status==="error"?"Pricing failed · retry from card details":
    attempt?.status==="review"?"Card details need correction":"No reliable price found";
  if(ok)priced++;else if(attempt?.status==="error")failed++;else noMatch++;
  for(const item of entry.items)item.priceStatus=status;
  priceQueue.delete(key);
  if(dialog&&screen==="review")fillReview();
  if(priceQueue.size)await new Promise(resolve=>setTimeout(resolve,1500));
 }
 if(String(currentUser?.id||"")===owner&&(priced||noMatch||failed)){
  updateUserInterface();renderAllScreens();
  showToast("Batch pricing: "+priced+" priced · "+noMatch+" without a reliable value · "+failed+" failed.",priced?"success":"info");
 }
}
async function resolveNew(item){
 const d=item.data;
 const check=findAIInCatalog(d);
 if(check.exact.length===1)return ensureSupabaseCard(check.exact[0]);
 if(!getAddCardScanPlan(d,check).create)throw Error("Card identity needs another scan.");
 const {data,error}=await supabaseClient.functions.invoke("create-identified-card",{body:{origin:"batch",card:{
  name:d.name,sport:d.sport,team:d.team,year_made:d.year_made,card_number:d.card_number,card_brand:d.card_brand,
  set_name:d.set_name,card_series:d.card_series||d.set_name,parallel:d.parallel,variant_type:d.variant_type,
  print_run:d.print_run,numbered:d.numbered,rookie:d.rookie,autographed:d.autographed,relic:d.relic,patch:d.patch,
  insert_card:d.insert_card,short_print:d.short_print,variation:d.variation
 }}});
 if(error){let message=error.message;try{message=(await error.context?.clone().json())?.error||message;}catch{}throw Error(message||"Could not create the shared card.");}
 if(!data?.card?.id)throw Error("Could not create the shared card.");
 return cacheBatchCard(data.card,d);
}
async function resolveBatchCard(item){
 if(item.match)return ensureSupabaseCard(item.match);
 if(item.newCard)return resolveNew(item);
 throw Error("Card identity needs another scan.");
}
function cacheBatchCard(c,d){
 supabaseCardById.set(String(c.id),c);supabaseCardByCatalogId.set(String(c.card_id),c);
 if(!allSupabaseCards.some(x=>x.id===c.id))allSupabaseCards.push(c);
 if(!getCard(c.card_id)){
  const local={...c,card_id:String(c.card_id),name:c.name,player_name:c.name,sport:d.sport||"",team:d.team||"",set_name:d.set_name||""};
  allCards.push(local);cardById.set(local.card_id,local);CatalogExplorer.invalidate();
 }
 return c;
}
// Prefer the transactional receipt RPC. Older deployments can still insert a
// first ownership row safely without changing any existing collection entry.
async function saveBatchOwnership(cardId,item){
 const result=await supabaseClient.rpc("add_scanned_card_copy",{p_card_id:cardId,p_request_id:item.id,p_quantity:item.quantity});
 if(!result.error){if(!result.data?.saved)throw Error("Save was not confirmed.");return result.data;}
 if(!["PGRST202","42883"].includes(result.error.code))throw Error(result.error.message||"Import failed.");
 if(!sameUser())throw Error("Session changed.");
 const inserted=await supabaseClient.from("card_ownership").upsert(
   {user_id:session,card_id:cardId,quantity:item.quantity,possession:"Collection"},
   {onConflict:"user_id,card_id",ignoreDuplicates:true}
 ).select("*").maybeSingle();
 if(inserted.error)throw Error(inserted.error.message||"Could not add this card.");
 if(!inserted.data)throw Error("This card already exists or its save was not confirmed. Check My Collection before retrying. Bulk duplicate imports require migration 026.");
 return inserted.data;
}

root.BatchScanner={open,openSingle:onPair=>open(false,onPair),openPending:()=>open(true),close};
})(globalThis);
