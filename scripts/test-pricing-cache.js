// Test the cache decision code extracted from the deployed Edge Function source.
// This does not require paid APIs, Supabase secrets, or network access.
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const source = fs.readFileSync("supabase/functions/refresh-card-price/index.ts", "utf8");
const start = source.indexOf("const freshRows = cacheRows.filter(");
const end = source.indexOf("\n      // Prefer stronger evidence", start);
assert(start !== -1 && end > start, "Pricing cache filter not found");
const extracted = source.slice(start, end)
  .replace("const freshRows =", "globalThis.freshRows =")
  .replace(/\(row: Record<string, any>\)/g, "(row)");
const now = Date.now();
const recent = new Date(now - 60_000).toISOString();
const stale = new Date(now - 48 * 3600_000).toISOString();
const rows = [
  {source:"ebay_active_asking",estimated_value:null,fetched_at:recent},
  {source:"ebay_active_asking",estimated_value:0,fetched_at:recent},
  {source:"ebay_active_asking",estimated_value:"not a number",fetched_at:recent},
  {source:"ebay_active_asking",estimated_value:1.42,fetched_at:stale},
  {source:"unknown",estimated_value:1.42,fetched_at:recent},
  {source:"ebay_active_asking",estimated_value:1.42,fetched_at:recent},
  {source:"cardpricer_reference",estimated_value:2.50,fetched_at:recent}
];
const context = {cacheRows:rows,freshCutoff:now - 24 * 3600_000,correction:{corrected:false}};
vm.createContext(context);
vm.runInContext(extracted,context);
assert.equal(context.freshRows.length,2,"Only recent, supported, positive valuations may be cached");
assert.equal(context.freshRows[0].estimated_value,1.42);
assert.equal(context.freshRows[1].source,"cardpricer_reference");
console.log("Pricing cache regression tests passed");

const html=fs.readFileSync("index.html","utf8");
const fn=html.slice(html.indexOf("function needsCardPriceRefresh("),html.indexOf("// Deliberately capped",html.indexOf("function needsCardPriceRefresh(")));
const browser={getPrice:()=>null,allPrices:[{card_id:"uuid",source:"ebay_active_asking",estimated_value:null,fetched_at:recent}],automaticPricingFailures:new Map([["slug",now]]),resolveSupabaseCardId:()=> "uuid",getCard:()=>({card_id:"slug"})};
vm.createContext(browser);vm.runInContext(fn,browser);
assert.equal(browser.needsCardPriceRefresh("slug",true),true,"Newly saved cards retry failed valuations");
assert.equal(browser.needsCardPriceRefresh("slug"),false,"Opening details respects failure cooldown");
browser.allPrices[0].estimated_value=1.42;
assert.equal(browser.needsCardPriceRefresh("slug",true),false,"Newly saved cards reuse positive cache");
console.log("Automatic pricing trigger regression tests passed");

browser.getPrice=()=>({source:"admin_manual",estimated_value:55});
assert.equal(browser.needsCardPriceRefresh("slug"),false,"Manual overrides suppress automatic refresh");

const missingSource=html.slice(html.indexOf("function getUnpricedCollectionCardIds("),html.indexOf("async function priceMissingCollectionCards("));
const missingCtx={
  getCard:id=>({card_id:id==="uuid-a"?"a":id}),
  getDisplayValue:card=>({a:12,b:0,c:0}[card.card_id]||0)
};
vm.createContext(missingCtx);vm.runInContext(missingSource,missingCtx);
assert.deepEqual(Array.from(missingCtx.getUnpricedCollectionCardIds([{card_id:"uuid-a"},{card_id:"b"},{card_id:"b"},{card_id:"c"}])),["b","c"],"Only unique unpriced cards should be selected");
assert.equal(missingCtx.getUnpricedCollectionCardIds([{card_id:"a"}]).length,0);
assert.equal(missingCtx.getUnpricedCollectionCardIds([]).length,0);
assert(html.includes('id="studioPriceMissing" class="btn hidden" hidden'),"Missing price action starts hidden");
assert(html.includes('missingButton.classList.toggle("hidden",!missingPriceIds.length)'),"Missing price action follows coverage");
console.log("Missing-price selection checks passed");
