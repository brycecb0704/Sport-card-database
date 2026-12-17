/* Shared Google Sheets catalog cache only. No session, ownership, pricing or profile data. */
(function(root){
"use strict";
const DB="sports-card-public-catalog",STORE="snapshots",VERSION=1;
const FRESH=60*60*1000,MAX_AGE=7*24*60*60*1000;
let opening=null;
function open(){
 if(!root.indexedDB)return Promise.resolve(null);
 if(!opening)opening=new Promise(resolve=>{
  let settled=false;
  const finish=db=>{if(settled){db?.close();return;}settled=true;clearTimeout(timer);resolve(db);};
  const timer=setTimeout(()=>finish(null),1200);
  try{
   const request=root.indexedDB.open(DB,VERSION);
   request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE);};
   request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>{db.close();opening=null;};finish(db);};
   request.onerror=request.onblocked=()=>finish(null);
  }catch{finish(null);}
 });
 return opening;
}
async function read(key){
 try{
  const db=await open();if(!db)return null;
  const row=await new Promise(resolve=>{
   const timer=setTimeout(()=>resolve(null),2000);
   const req=db.transaction(STORE,"readonly").objectStore(STORE).get(key);
   req.onsuccess=()=>{clearTimeout(timer);resolve(req.result||null);};
   req.onerror=()=>{clearTimeout(timer);resolve(null);};
  });
  if(!row||!Number.isFinite(row.timestamp)||!Array.isArray(row.cards)||!row.cards.length||!Array.isArray(row.sets))return null;
  const age=Date.now()-row.timestamp;
  return age>=0&&age<=MAX_AGE?{cards:row.cards,sets:row.sets,age,fresh:age<FRESH}:null;
 }catch{return null;}
}
async function write(key,catalog){
 try{
  if(!Array.isArray(catalog?.cards)||!catalog.cards.length||!Array.isArray(catalog.sets))return;
  const db=await open();if(!db)return;
  await new Promise(resolve=>{
   const tx=db.transaction(STORE,"readwrite");tx.oncomplete=tx.onerror=tx.onabort=()=>resolve();
   tx.objectStore(STORE).put({timestamp:Date.now(),cards:catalog.cards,sets:catalog.sets},key);
  });
 }catch{/* Cache denial or eviction must never prevent network loading. */}
}
root.PublicCatalogCache={read,write};
})(globalThis);
