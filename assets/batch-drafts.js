/* Private, device-local batch drafts. Photos are never collection entries. */
(function(root){
"use strict";
const NAME="sports-card-batch-drafts",VERSION=1;
function createStore(factory){
 let opening=null,queue=Promise.resolve();
 function open(){
  if(!factory)return Promise.reject(Error("Browser draft storage is unavailable."));
  if(!opening)opening=new Promise((resolve,reject)=>{
   const req=factory.open(NAME,VERSION);
   req.onupgradeneeded=()=>{
    const db=req.result,meta=db.createObjectStore("meta",{keyPath:["owner","id"]});
    meta.createIndex("owner","owner");
    db.createObjectStore("items",{keyPath:["owner","draftId","id"]});
   };
   req.onsuccess=()=>{const db=req.result;db.onversionchange=()=>{db.close();opening=null;};resolve(db);};
   req.onerror=()=>{opening=null;reject(req.error||Error("Cannot open draft storage."));};
   req.onblocked=()=>{opening=null;reject(Error("Draft storage is blocked."));};
  });
  return opening;
 }
 function transaction(db,mode,work){
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(["meta","items"],mode);let result;
   tx.oncomplete=()=>resolve(result);
   tx.onerror=tx.onabort=()=>reject(tx.error||Error("Draft storage failed."));
   try{work(tx,v=>{result=v;});}catch(e){tx.abort();reject(e);}
  });
 }
 function write(work){
  const task=queue.catch(()=>{}).then(async()=>transaction(await open(),"readwrite",work));
  queue=task;return task;
 }
 function list(owner){
  return queue.catch(()=>{}).then(async()=>transaction(await open(),"readonly",(tx,set)=>{
   const r=tx.objectStore("meta").index("owner").getAll(owner);
   r.onsuccess=()=>set(r.result.sort((a,b)=>b.updatedAt-a.updatedAt));
  }));
 }
 function get(owner,id){
  return queue.catch(()=>{}).then(async()=>transaction(await open(),"readonly",(tx,set)=>{
   const r=tx.objectStore("meta").get([owner,id]);
   r.onsuccess=()=>{
    const meta=r.result;if(!meta){set(null);return;}
    const rows=new Array(meta.itemIds.length);set({meta,rows});
    meta.itemIds.forEach((key,i)=>{
     const item=tx.objectStore("items").get([owner,id,key]);
     item.onsuccess=()=>{rows[i]=item.result||null;};
    });
   };
  }));
 }
 // changed contains only rows whose photo or metadata changed. Other photos are not rewritten.
 function save(owner,id,rows,changed,options={}){
  if(!owner||!id)return Promise.resolve();
  const itemIds=rows.map(r=>r.id),updates=changed.map(r=>({...r,owner,draftId:id}));
  return write((tx)=>{
   const meta=tx.objectStore("meta"),items=tx.objectStore("items"),old=meta.get([owner,id]);
   old.onsuccess=()=>{
    for(const key of old.result?.itemIds||[])if(!itemIds.includes(key))items.delete([owner,id,key]);
    for(const row of updates)items.put(row);
    meta.put({owner,id,itemIds,count:itemIds.length,updatedAt:Date.now(),autoSync:!!options.autoSync||!!old.result?.autoSync});
   };
  });
 }
 function remove(owner,id){
  return write((tx)=>{
   const meta=tx.objectStore("meta"),items=tx.objectStore("items"),r=meta.get([owner,id]);
   r.onsuccess=()=>{for(const key of r.result?.itemIds||[])items.delete([owner,id,key]);meta.delete([owner,id]);};
  });
 }
 return {list,get,save,remove};
}
if(typeof module!=="undefined"&&module.exports)module.exports={createStore};
else root.BatchDrafts=createStore(root.indexedDB);
})(globalThis);
