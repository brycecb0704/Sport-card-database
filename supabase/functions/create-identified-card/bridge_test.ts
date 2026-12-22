// Integration test of the shipped HTTP handler with mocked external services.
Deno.test("collection bridge remains usable when spreadsheet lookup fails",async()=>{
 const source=await Deno.readTextFile(new URL("./index.ts",import.meta.url));
 const entry="Deno.serve(async request=>{";
 if(!source.includes(entry))throw Error("HTTP handler not found");
 const code=source.replaceAll('"./pending-batch.ts"',JSON.stringify(new URL("./pending-batch.ts",import.meta.url).href)).replace(entry,"export const handler=async (request:Request)=>{").replace(/\}\);\s*$/,"};").replaceAll("Deno.env.get(","envGet(").replaceAll("await fetch(","await mockFetch(");
 const injected='let mockFetch:typeof fetch; export function setFetch(f:typeof fetch){mockFetch=f;} const envGet=(key:string)=>({SUPABASE_URL:"https://test.invalid",SUPABASE_SERVICE_ROLE_KEY:"mock-service"} as Record<string,string>)[key];\n';
 const path=await Deno.makeTempFile({suffix:".ts"});
 try{
  await Deno.writeTextFile(path,injected+code);
  const mod=await import("file://"+path);
  const assert=(v:unknown,msg:string)=>{if(!v)throw Error(msg);};
  const response=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:{"Content-Type":"application/json"}});
  const card={card_id:"sheet-2026-123",name:"Shohei Ohtani",year_made:2026,card_number:"123",card_brand:"Topps",card_series:"Series 1",set_name:"2026 Topps Baseball",sport:"Baseball",parallel:""};
  const existing={...card,id:"db-card",card_number:null,source:"Google Sheets bridge"};
  let googleCalls=0,inserts=0,hasExisting=true,inserted:Record<string,unknown>|null=null;
  mod.setFetch(async(input:RequestInfo|URL,init?:RequestInit)=>{
   const url=new URL(String(input));
   if(url.hostname==="docs.google.com"){googleCalls++;throw Error("Spreadsheet temporarily unavailable");}
   if(url.pathname==="/auth/v1/user")return response({id:"collector"});
   if(url.pathname==="/rest/v1/cards"&&init?.method==="POST"){inserts++;inserted=JSON.parse(String(init.body));return response([{...inserted,id:"new-card"}],201);}
   if(url.pathname==="/rest/v1/cards")return response(hasExisting?[existing]:[]);
   if(url.pathname==="/rest/v1/sports")return response([{id:"baseball",name:"Baseball"}]);
   if(url.pathname==="/rest/v1/card_sets")return response([{id:"set"}]);
   throw Error("Unexpected URL "+url.pathname);
  });
  const request=(mode:string)=>new Request("https://edge.invalid",{method:"POST",headers:{Authorization:"Bearer collector","Content-Type":"application/json"},body:JSON.stringify({mode,card})});
  let r=await mod.handler(request("bridge")),data=await r.json();
  assert(r.ok&&data.card.id==="db-card","Existing card with a blank number must still be addable");
  assert(googleCalls===0&&inserts===0,"Existing bridge must not call Sheets or insert duplicates");
  hasExisting=false;
  r=await mod.handler(request("bridge"));data=await r.json();
  assert(r.ok&&data.card.id==="new-card","Google failure must not prevent new catalog link");
  assert(googleCalls===1&&inserts===1,"Add should try only the bounded lookup; never full CSV");
  assert(data.card.card_number==="123"&&data.card.verified===false&&!data.card.game_catalog_trusted,"Fallback preserves supplied number without awarding trust");
  const pendingStore:{row:Record<string,unknown>|null}={row:null};let pendingInserts=0;
  mod.setFetch(async(input:RequestInfo|URL,init?:RequestInit)=>{
   const url=new URL(String(input));
   if(url.pathname==="/auth/v1/user")return response({id:"collector"});
   if(url.pathname==="/rest/v1/cards"&&init?.method==="POST"){
    pendingInserts++;pendingStore.row=JSON.parse(String(init.body));return response([{...pendingStore.row,id:"pending-card"}],201);
   }
   if(url.pathname==="/rest/v1/cards")return response(pendingStore.row?[{...pendingStore.row,id:"pending-card"}]:[]);
   throw Error("Unexpected pending URL "+url.pathname);
  });
  const pendingRequest=()=>new Request("https://edge.invalid",{method:"POST",headers:{Authorization:"Bearer collector","Content-Type":"application/json"},body:JSON.stringify({mode:"batch-pending",request_id:"123e4567-e89b-12d3-a456-426614174000",card:{name:"Harrison Bader",parallel:"Base"}})});
  r=await mod.handler(pendingRequest());data=await r.json();
  assert(r.ok&&data.card.card_number===null&&data.card.year_made===null&&data.card.parallel==="Unknown","Incomplete card must be saved without invented facts");
  r=await mod.handler(pendingRequest());data=await r.json();
  assert(r.ok&&!data.created&&pendingInserts===1,"Retry must reuse the same pending card");
  r=await mod.handler(new Request("https://edge.invalid",{method:"POST",body:"{}"}));
  assert(r.status===401,"Authentication must remain required");
 }finally{await Deno.remove(path);}
});
