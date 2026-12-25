/* Device-local ownership writes that could not reach the database. */
(function(root){
 "use strict";
 const KEY="sports-card-offline-collection-v1";
 let banner=null,hideTimer=0;
 function status(text,temporary=false){
  if(!document.body){window.addEventListener("DOMContentLoaded",()=>status(text,temporary),{once:true});return;}
  if(!banner){banner=document.createElement("div");banner.setAttribute("role","status");banner.setAttribute("aria-live","polite");Object.assign(banner.style,{position:"fixed",zIndex:"2147483000",top:"calc(env(safe-area-inset-top, 0px) + 8px)",left:"50%",transform:"translateX(-50%)",maxWidth:"calc(100vw - 24px)",padding:"10px 16px",borderRadius:"999px",background:"#172554",color:"#fff",font:"600 14px system-ui,sans-serif",boxShadow:"0 4px 18px #17255444",textAlign:"center",pointerEvents:"none"});document.body.appendChild(banner);}
  banner.textContent=text;banner.hidden=false;clearTimeout(hideTimer);if(temporary)hideTimer=setTimeout(()=>{if(banner)banner.hidden=true;},5000);
 }
 function connectionStatus(){if(navigator.onLine===false)status("Offline · changes are saved on this device.");else status("Back online · syncing saved changes…",true);}
 function read(){
  try{const value=JSON.parse(localStorage.getItem(KEY)||"[]");return Array.isArray(value)?value:[];}catch{return [];}
 }
 function write(rows){try{localStorage.setItem(KEY,JSON.stringify(rows));return true;}catch{return false;}}
 function add(row){
  if(!row?.owner||!row?.cardId||!row?.data)return Promise.reject(Error("Offline collection entry is incomplete."));
  const rows=read(),existing=rows.findIndex(x=>x.id===row.id);
  if(existing<0)rows.push({...row,queuedAt:Date.now()});else rows[existing]={...rows[existing],...row};
  if(!write(rows))return Promise.reject(Error("This device could not save the offline collection change."));
  if(navigator.onLine===false)status("Offline · changes are saved on this device.");
  window.dispatchEvent(new Event("offline-collection-change"));
  return Promise.resolve(true);
 }
 function list(owner){return read().filter(row=>!owner||String(row.owner)===String(owner));}
 function remove(id){return Promise.resolve(write(read().filter(row=>row.id!==id)));}
 root.OfflineCollectionQueue={add,list,remove};
 window.addEventListener("offline",connectionStatus);
 window.addEventListener("online",connectionStatus);
 if(navigator.onLine===false)window.addEventListener("DOMContentLoaded",connectionStatus,{once:true});
})(globalThis);
