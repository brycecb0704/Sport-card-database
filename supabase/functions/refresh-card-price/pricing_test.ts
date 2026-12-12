// Test restored pricing helpers without starting its HTTP server.
Deno.test("legacy pricing searches and comparable guardrails",async()=>{
 const source=await Deno.readTextFile(new URL("./index.ts",import.meta.url));
 const boundary=source.indexOf("Deno.serve(");
 const path=await Deno.makeTempFile({suffix:".ts"});
 try{
  await Deno.writeTextFile(path,source.slice(0,boundary)+"\nexport {evaluateListing,resolveLegacyPricingIdentity,buildSearchQueries};");
  const {evaluateListing,resolveLegacyPricingIdentity,buildSearchQueries}=await import("file://"+path);
  const assert=(v:unknown,m:string)=>{if(!v)throw Error(m);};
  const card={name:"Aaron Civale",year_made:2020,card_brand:"Topps",card_series:"Series 1",card_number:"223",parallel:null,variant_type:"Base",source:"Cardboard Checklist",verified:false};
  const set="2020 Topps Baseball";
  const matches=(title:string,c:Record<string,any>=card)=>evaluateListing(title,c,c.name,set).matched;
  assert(matches("2020 Topps Aaron Civale RC #223 Series 1"),"Exact base match");
  assert(!matches("2020 Topps Aaron Civale #223 Series 2"),"Wrong series");
  assert(!matches("2020 Topps Chrome Aaron Civale #223"),"Wrong product");
  assert(!matches("2020 Topps Aaron Civale #223 autograph"),"Autograph cannot price base");
  assert(!matches("2020 Topps Aaron Civale #223 patch relic"),"Relic cannot price base");
  assert(!matches("2020 Topps Aaron Civale #223 Gold /2020"),"Parallel cannot price base");
  assert(!matches("2020 Topps Aaron Civale #223 PSA 10"),"Graded cannot price base");
  assert(!matches("2020 Topps Aaron Civale #223 lot of 5"),"Lot cannot price base");
  const fixed=resolveLegacyPricingIdentity({...card,parallel:"Insert",insert_card:true},set);
  assert(fixed.corrected,"Legacy Civale label corrected");
  assert(evaluateListing("2020 Topps Aaron Civale #223 RC Series 1",fixed.card,card.name,fixed.setName).matched,"Corrected Civale pricing");
  assert(!resolveLegacyPricingIdentity({...card,parallel:"Gold",insert_card:true},set).corrected,"Preserve distinct parallel");
  assert(buildSearchQueries({...card,name:"Pete Alonso",year_made:2026,card_number:null,parallel:"Insert"},"Pete Alonso","2026 Topps Baseball").length>0,"Missing card number still produces provider queries");
  assert(!source.includes("if(discoveryOnly"),"No pre-search identity gate");
 }finally{await Deno.remove(path);}
});
