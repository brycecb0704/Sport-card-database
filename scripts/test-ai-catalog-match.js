// Executable regression tests for the exact-match reconciliation in index.html.
// Extract the pure matcher from the shipped page rather than testing a copy.
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const html = fs.readFileSync("index.html", "utf8");
const begin = html.indexOf("function findAIInCatalog(data) {");
const end = html.indexOf("\nfunction showAutomaticCatalogMatch(", begin);
assert(begin > 0 && end > begin, "AI matcher missing from page");
const source = html.slice(begin, end);
const cards = [
  {card_id:"base",name:"Aaron Civale",year_made:2020,card_number:"223",card_brand:"Topps",sport:"Baseball",card_series:"Topps Series 1",parallel:""},
  {card_id:"gold",name:"Aaron Civale",year_made:2020,card_number:"223",card_brand:"Topps",sport:"Baseball",card_series:"Topps Series 1",parallel:"Gold"},
  {card_id:"other-set",name:"Aaron Civale",year_made:2020,card_number:"223",card_brand:"Topps",sport:"Baseball",card_series:"Topps Chrome",parallel:""}
];
const context = {
  clean: v => String(v ?? "").trim(),
  firstCardValue: (data,...keys) => keys.map(k=>data[k]).find(v=>v!==undefined && v!==null && String(v).trim()!=="") ?? "",
  getSetName: card => card.card_series,
  getAddCardLibraryCards: () => cards,
};
vm.createContext(context);
vm.runInContext(source,context);
const base = {name:"Aaron Civale",year_made:"2020",card_number:"223",card_brand:"Topps",sport:"Baseball",set_name:"2020 Topps Series 1",parallel:""};
const match = data => context.findAIInCatalog(data);
assert.equal(match(base).exact.length,1);
assert.equal(match(base).exact[0].card_id,"base");
assert.equal(match({...base,parallel:"Gold"}).exact[0].card_id,"gold");
assert.equal(match({...base,set_name:"2020 Topps Chrome"}).exact[0].card_id,"other-set");
assert.equal(match({...base,card_number:"224"}).exact.length,0);
assert.equal(match({...base,card_brand:"Panini"}).exact.length,0);
assert.equal(match({...base,card_brand:""}).exact.length,0);
assert.equal(match({...base,parallel:"Silver"}).exact.length,0);
assert.equal(match({...base,parallel:"Silver"}).possible.length,3);
assert.equal(match({...base,year_made:"2021"}).exact.length,0);
assert.equal(match({...base,parallel:"Base"}).exact[0].card_id,"base");
assert.equal(match({...base,parallel:"Unknown"}).exact.length,0);
assert.equal(match({...base,parallel:"Unknown"}).complete,false);
assert.equal(match({...base,card_number:"#223"}).exact[0].card_id,"base");
assert.equal(match({...base,set_name:"2020 Topps Series 1 Update"}).exact.length,0);
assert.equal(match({...base,set_name:"2020 Topps Series 1 Baseball"}).exact[0].card_id,"base");
assert.equal(match({...base,parallel:"Silver"}).blocking.length,0);
assert.equal(match({...base,parallel:"Unknown"}).complete,false);
assert.equal(match({...base,confidence:"low"}).complete,false);
cards.push({...cards[1],card_id:"gold99",print_run:99},{...cards[1],card_id:"gold25",print_run:25});
assert.equal(match({...base,parallel:"Gold",print_run:99}).exact[0].card_id,"gold99");
assert.equal(match({...base,parallel:"Gold",print_run:25}).exact[0].card_id,"gold25");
assert.equal(match({...base,parallel:"Gold",print_run:50}).exact.length,0);
console.log("AI catalog reconciliation tests passed");

const helperStart=html.indexOf("function reconcileUnnumberedIssue(");
const helperEnd=html.indexOf("async function identifyCardFromImage(",helperStart);
assert(helperStart>0 && helperEnd>helperStart);
vm.runInContext(html.slice(helperStart,helperEnd),context);
const promo={name:"Albert Pujols",sport:"Baseball",year_made:"2006",team:"St. Louis Cardinals",
  card_brand:"Christian Family Day",set_name:"2006 Christian Family Day Albert Pujols",
  card_number:"",parallel:"Base",confidence:"medium"};
const resolved=context.reconcileUnnumberedIssue(promo);
assert.equal(resolved.card_number,"NNO");
assert.equal(resolved.set_name,"St. Louis Cardinals Christian Family Day");
assert.equal(context.getAddCardScanPlan(resolved).create,true);
cards.push({...resolved,card_id:"promo"});
assert.equal(context.getAddCardScanPlan(resolved).match.card_id,"promo");
for(const changes of [{year_made:2005},{name:"Other"},{team:"Angels"},{confidence:"low"},
 {variant_uncertain:true},{notes:"Spanish back"},{set_name:"Other promo"},{card_number:"25"}]){
  const input={...promo,...changes};
  assert.equal(context.reconcileUnnumberedIssue(input),input);
}
assert.equal(context.reconcileUnnumberedIssue({...base,card_number:""}).card_number,"");
context.IDENTIFY_FUNCTION_NAME="identify-card";
context.supabaseClient={functions:{invoke:async()=>({data:{card:promo,recognition:{fallback:true}}})}};
context.invokeCardIdentifier({}).then(response=>{
  assert.equal(response.data.card.card_number,"NNO");
  assert.equal(response.data.recognition.fallback,true);
  console.log("Unnumbered promo scan tests passed");
}).catch(error=>{console.error(error);process.exitCode=1;});

const older={...promo,year_made:2005,set_name:"2005 Christian Family Day Albert Pujols"};
const olderResult=context.reconcileUnnumberedIssue(older);
assert.equal(olderResult.card_number,"NNO");
assert.equal(context.getAddCardScanPlan(olderResult).create,true,"2006 cannot match 2005");
const otherPromo={...promo,card_brand:"Team",set_name:"Team Day",notes:"This is an unnumbered promotional insert card."};
assert.equal(context.reconcileUnnumberedIssue(otherPromo,true).card_number,"NNO");
assert.equal(context.reconcileUnnumberedIssue(otherPromo,false).card_number,"");
for(const notes of ["Card number unreadable","This is an unnumbered promotional card, possibly.","No serial number"]){
 assert.equal(context.reconcileUnnumberedIssue({...otherPromo,notes},true).card_number,"");
}
const batch=fs.readFileSync("assets/batch-scanner.js","utf8");
const row={id:"draft-one",blob:{},backBlob:{},data:older,quantity:2};
const topps={...base,name:"Albert Pujols",year_made:2010,card_number:"100",set_name:"2010 Topps Series 1",parallel:"Base",confidence:"high"};
Object.assign(context,{dialog:{},session:"test",sameUser:()=>true,urlFor:()=>"preview",
 BatchDrafts:{get:async()=>({meta:{},rows:[row,{...row,id:"draft-two",data:topps}]})},
 renderReview:()=>{},pump:()=>{},showToast:message=>{throw Error(message)}});
vm.runInContext(batch.slice(batch.indexOf("async function resumeDraft("),batch.indexOf("function renderCapture("))+
 batch.slice(batch.indexOf("function matchItem("),batch.indexOf("function refresh(")),context);
context.resumeDraft("saved").then(()=>{
 const [first,second]=context.items;
 assert.equal(first.state,"review");assert.equal(first.newCard,true);
 assert.equal(first.data.card_number,"NNO");assert.equal(first.quantity,2);
 assert.equal(first.blob,row.blob);assert.equal(first.backBlob,row.backBlob);
 assert.equal(second.data.card_number,"100");assert.equal(second.newCard,true);
 console.log("Pending promo and numbered scan recovery passed");
}).catch(error=>{console.error(error);process.exitCode=1;});
