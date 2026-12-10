const assert=require("node:assert/strict");
const {parse}=require("../assets/checklist-import.js");
const csv='name,card_number,parallel,print_run,rookie,autograph\r\n"Player, A",001,Base,,yes,false\r\n"Player ""B""",002,Gold,/99,false,true';
const rows=parse(csv);
assert.equal(rows.length,2);assert.equal(rows[0].name,"Player, A");assert.equal(rows[0].card_number,"001");
assert.equal(rows[0].parallel,"");assert.equal(rows[0].rookie,true);
assert.equal(rows[1].name,'Player "B"');assert.equal(rows[1].print_run,99);assert.equal(rows[1].numbered,true);assert.equal(rows[1].autographed,true);
assert.deepEqual(parse('[{"name":"Player C","card_number":"#3","parallel":""}]')[0].card_number,"3");
for(const [input,re] of [
 ['name,card_number\nPlayer A,1',/Missing parallel/],
 ['name,card_number,parallel\nPlayer A,1,Unknown',/Resolve/],
 ['name,card_number,parallel\nPlayer A,1,Base\nPlayer A,#1,',/Duplicate/],
 ['name,card_number,parallel,rookie\nPlayer A,1,Base,perhaps',/Invalid rookie/],
 ['name,card_number,parallel,print_run\nPlayer A,1,Gold,-1',/Invalid print run/],
 ['name,card_number,parallel\n"Player A,1,Base',/Unclosed/],
 ['name,card_number,parallel\nPlayer A,1',/wrong number/]
])assert.throws(()=>parse(input),re);
console.log("Checklist parsing and validation tests passed.");
