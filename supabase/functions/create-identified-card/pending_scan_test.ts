// Exercise the pending-review HTTP handler with an isolated mock database.
Deno.test("An uncertain scan can be saved for review without merging a similar card", async () => {
 const base=new URL("./index.ts",import.meta.url);
 const source=await Deno.readTextFile(base);
 const helper=(await Deno.readTextFile(new URL("./set-identity.ts",base))).replace("export function","function");
 const code=source.replace(/import \{ unresolvedSetCandidate \} from "\.\/set-identity\.ts";\s*/,"")
  .replace("Deno.serve(async request=>{","export const handler=async (request:Request)=>{")
  .replace(/\}\);\s*$/,"};").replaceAll("Deno.env.get(","envGet(").replaceAll("await fetch(","await mockFetch(");
 const injected='let mockFetch:typeof fetch; export function setFetch(f:typeof fetch){mockFetch=f;} const envGet=(k:string)=>({SUPABASE_URL:"https://test.invalid",SUPABASE_SERVICE_ROLE_KEY:"service"} as Record<string,string>)[k];\n';
 const path=await Deno.makeTempFile({suffix:".ts"});
 try {
  await Deno.writeTextFile(path,injected+helper+"\n"+code);
  const mod=await import("file://"+path);
  const response=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json"}});
  let inserted:Record<string,unknown>|null=null;
  mod.setFetch(async(input:RequestInfo|URL,init?:RequestInit)=>{
   const url=new URL(String(input));
   if(url.pathname==="/auth/v1/user")return response({id:"collector"});
   if(url.pathname==="/rest/v1/sports")return response([{id:"baseball",name:"Baseball"}]);
   if(url.pathname==="/rest/v1/card_sets")return response([{id:"set",name:"2021 Topps Heritage",brand:"Topps",series:"Flashbacks",sport_id:"baseball"}]);
   if(url.pathname==="/rest/v1/cards"&&init?.method==="POST"){inserted=JSON.parse(String(init.body));return response([{...inserted,id:"pending-card"}],201);}
   if(url.pathname==="/rest/v1/cards")return response([]);
   throw Error("Unexpected "+url.pathname);
  });
  const request=new Request("https://edge.invalid",{method:"POST",headers:{Authorization:"Bearer collector","Content-Type":"application/json"},
   body:JSON.stringify({provisional_id:"12345678-1234-1234-1234-123456789abc",card:{name:"Test Player",year_made:2021,card_number:"T92-30",card_brand:"Topps",set_name:"2021 Topps Heritage",card_series:"Flashbacks",sport:"Baseball",parallel:"Base",autographed:true}})});
  const result=await mod.handler(request);const data=await result.json();
  if(!result.ok||!data.pending_review||!inserted||(inserted as Record<string,unknown>).parallel!=="Unknown"||(inserted as Record<string,unknown>).autographed!==false)throw Error("Pending review was not saved safely");
 } finally { await Deno.remove(path); }
});
