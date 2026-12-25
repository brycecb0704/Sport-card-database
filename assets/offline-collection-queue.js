/* Device-local ownership writes that could not reach the database. */
(function(root){
 "use strict";
 const KEY="sports-card-offline-collection-v1";
 function read(){
  try{const value=JSON.parse(localStorage.getItem(KEY)||"[]");return Array.isArray(value)?value:[];}catch{return [];}
 }
 function write(rows){try{localStorage.setItem(KEY,JSON.stringify(rows));return true;}catch{return false;}}
 function add(row){
  if(!row?.owner||!row?.cardId||!row?.data)return Promise.reject(Error("Offline collection entry is incomplete."));
  const rows=read(),existing=rows.findIndex(x=>x.id===row.id);
  if(existing<0)rows.push({...row,queuedAt:Date.now()});else rows[existing]={...rows[existing],...row};
  if(!write(rows))return Promise.reject(Error("This device could not save the offline collection change."));
  return Promise.resolve(true);
 }
 function list(owner){return read().filter(row=>!owner||String(row.owner)===String(owner));}
 function remove(id){return Promise.resolve(write(read().filter(row=>row.id!==id)));}
 root.OfflineCollectionQueue={add,list,remove};
})(globalThis);
