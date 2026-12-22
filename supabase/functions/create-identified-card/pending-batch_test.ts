import { pendingBatchFacts, validBatchRequestId } from "./pending-batch.ts";
Deno.test("incomplete scans preserve unknown facts",()=>{
 const facts=pendingBatchFacts({name:"Harrison Bader",set_name:"2019 Topps Opening Day",year_made:"2019",parallel:"Unknown"},2026);
 if(facts.name!=="Harrison Bader"||facts.year!==2019||facts.number!==null||facts.parallel!==null)throw Error("Unexpected facts");
 const blank=pendingBatchFacts({},2026);
 if(blank.name!=="Unidentified card"||blank.year!==null||blank.number!==null)throw Error("Invented facts");
});
Deno.test("batch request IDs are validated",()=>{
 if(!validBatchRequestId("123e4567-e89b-12d3-a456-426614174000")||validBatchRequestId("../other"))throw Error("Invalid ID validation");
});
