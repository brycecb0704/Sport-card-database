// Test the actual single-file function helpers without starting its HTTP server.
Deno.test("pricing identity, safe master reconciliation and two-comparable evidence",async()=>{
 const source=await Deno.readTextFile(new URL("./index.ts",import.meta.url));
 const boundary=source.indexOf("Deno.serve(");
 if(boundary<0)throw Error("Function entry point missing");
 const path=await Deno.makeTempFile({suffix:".ts"});
 try{
  await Deno.writeTextFile(path,source.slice(0,boundary)+"\nexport {pricingIdentity,evaluateListing,enoughEvidence,compatibleMaster,canonicalCard,numberInTitle};");
  const {pricingIdentity,evaluateListing,enoughEvidence,compatibleMaster,canonicalCard,numberInTitle}=await import("file://"+path);
  const assert=(v:unknown,m:string)=>{if(!v)throw Error(m);};
  const card={card_id:"2020-topps-series-1-example",name:"Aaron Civale",year_made:2020,card_brand:"Topps",card_series:"Series 1",card_number:"223",parallel:null,variant_type:"Base",source:"Cardboard Checklist",verified:false,game_catalog_trusted:false,game_catalog_blocked:false};
  const set="2020 Topps Baseball";
  const matches=(title:string,c:Record<string,any>=card)=>evaluateListing(title,c,c.name,set).matched;
  assert(matches("2020 Topps Aaron Civale RC #223 Series 1"),"Exact base match");
  assert(!matches("2020 Topps Aaron Civale #223 Series 2"),"Wrong series");
  assert(!matches("2020 Topps Chrome Aaron Civale #223"),"Wrong product");
  assert(!matches("2020 Topps Aaron Civale #223 autograph"),"Autograph cannot price base");
  assert(!matches("2020 Topps Aaron Civale #223 patch relic"),"Relic cannot price base");
  assert(!matches("2020 Topps Aaron Civale #224 223"),"Explicit wrong number");
  assert(!matches("2020 Topps Aaron Civale #223 Gold /2020"),"Parallel cannot price base");
  assert(!matches("2020 Topps Aaron Civale #223 PSA 10"),"Graded cannot price base");
  assert(!matches("2020 Topps Aaron Civale #223 lot of 5"),"Lot cannot price base");
  assert(!numberInTitle("2020 Topps Aaron Civale 223/499","223"),"Serial numerator is not card number");
  assert(Boolean(pricingIdentity({...card,card_number:null},set).unresolved),"Missing card number");
  assert(Boolean(pricingIdentity({...card,parallel:"Insert"},set).unresolved),"Generic insert requires exact subset");
  assert(Boolean(pricingIdentity({...card,parallel:"Chrome"},set).unresolved),"Generic Chrome label is ambiguous");
  assert(!pricingIdentity({...card,parallel:"Chrome"},"2020 Topps Chrome Baseball").unresolved,"Explicit Chrome product can price");
  assert(!pricingIdentity({...card,parallel:"Gold",print_run:99,numbered:true},set).unresolved,"Named numbered parallel resolved");
  assert(matches("2020 Topps Aaron Civale #223 Gold 17/99",{...card,parallel:"Gold",print_run:99,numbered:true}),"Exact numbered Gold");
  assert(!matches("2020 Topps Aaron Civale #223 Gold Wave 17/99",{...card,parallel:"Gold",print_run:99,numbered:true}),"Different named parallel");
  assert(!matches("2020 Topps Aaron Civale #223 Gold 17/50",{...card,parallel:"Gold",print_run:99,numbered:true}),"Wrong print run");
  assert(enoughEvidence([2,2.5],.22),"Two consistent listings");
  assert(!enoughEvidence([2],0),"One listing insufficient");
  assert(!enoughEvidence([2,10],1.33),"Inconsistent pair insufficient");
  const master=canonicalCard({card_id:card.card_id,player_name:card.name,year:2020,brand:"Topps",series:"Series 1",set_name:set,card_number:"223",variant:"Base"});
  assert(master,"Exact canonical master record");
  assert(compatibleMaster({...card,card_number:null},master,null),"Safe missing number repair");
  assert(!compatibleMaster({...card,card_number:"224"},master,null),"Conflicting number must not be overwritten");
  assert(!compatibleMaster({...card,verified:true},master,null),"Verified card must not be overwritten");
  assert(!compatibleMaster({...card,game_catalog_blocked:true},master,null),"Blocked card must not be overwritten");
  assert(!compatibleMaster({...card,source:"User Added"},master,null),"User-created identity cannot be replaced");
  assert(!compatibleMaster(card,master,{name:"Wrong Set",year:2020,brand:"Topps",series:"Series 1"}),"Conflicting linked set must not be overwritten");
  assert(!canonicalCard({card_id:card.card_id,player_name:card.name,year:2020,brand:"Topps",series:"Series 1",set_name:set,card_number:""}),"Blank master number cannot be guessed");
 }finally{await Deno.remove(path);}
});
