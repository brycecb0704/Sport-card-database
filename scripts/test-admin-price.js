const assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm");
const html=fs.readFileSync("index.html","utf8");
const start=html.indexOf("  function getPrice(cardId)");
const end=html.indexOf("\n  function ",start+10);
assert.ok(start>=0&&end>start);
const now=new Date().toISOString();
const context={allPrices:[
 {card_id:"uuid",source:"ebay_active_asking",estimated_value:12,fetched_at:now,price_note:"Catalog identity needs review:"},
 {card_id:"uuid",source:"admin_manual",estimated_value:55,fetched_at:"2020-01-01T00:00:00Z"}
],resolveSupabaseCardId:()=> "uuid"};
const get=vm.runInNewContext("let indexedPriceRows=null,indexedPriceLength=-1,priceRowsByCard=new Map();\n"+html.slice(start,end)+";getPrice",context);
assert.equal(get("catalog").estimated_value,55);
context.allPrices=context.allPrices.filter(p=>p.source!=="admin_manual");
assert.equal(get("catalog").source,"ebay_active_asking");
context.allPrices.push({card_id:"uuid",source:"admin_manual",estimated_value:70,fetched_at:now});
assert.equal(get("catalog").estimated_value,70);
console.log("Shared manual price precedence and clearing passed.");
