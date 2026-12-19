const assert=require("node:assert/strict");
const {summarize}=require("../assets/set-totals.js");
const records=new Map([["a",{loaded_count:12,official_total:100,source_url:"https://example.com/set"}],
 ["b",{loaded_count:3,official_total:100,source_url:"https://example.com/set"}]]);
assert.deepEqual(summarize(["a","a"],10,records),{known:12,total:100,conflict:false,source:"https://example.com/set"});
assert.equal(summarize(["a","b"],15,records).known,15);
assert.equal(summarize(["a"],120,records).conflict,true);
assert.equal(summarize(["missing"],5,records).total,null);
records.set("b",{loaded_count:3,official_total:90,source_url:"https://example.com/other"});
assert.equal(summarize(["a","b"],15,records).total,null);
console.log("Set totals tests passed.");
