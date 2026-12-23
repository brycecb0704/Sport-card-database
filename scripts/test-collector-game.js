const assert=require("node:assert/strict");
const game=require("../assets/collector-game.js");
const xp=(values={})=>game.rarityXP({verified:true,...values});
for(let level=1;level<=250;level++){
  const n=level-1,threshold=100*n+25*n*(n-1)/2;
  assert.equal(game.levelInfo(threshold).level,level);
  assert.equal(game.levelInfo(threshold).percent,0);
  if(level>1)assert.equal(game.levelInfo(threshold-1).level,level-1);
  assert.ok(game.levelInfo(threshold).remaining>=100);
}
for(const [facts,expected] of [
  [{},10],[{rookie:true},15],[{insert_card:true},15],
  [{parallel:"Base"},10],[{parallel:"Unknown"},10],[{parallel:"Silver"},20],
  [{patch:true},30],[{relic:true},30],[{short_print:true},35],[{autographed:true},40],
  [{print_run:1000},20],[{print_run:999},25],[{print_run:200},25],
  [{print_run:199},35],[{print_run:100},35],[{print_run:99},50],[{print_run:26},50],
  [{print_run:25},70],[{print_run:11},70],[{print_run:10},90],[{print_run:2},90],
  [{print_run:1},120],[{print_run:1,autographed:true,rookie:true,patch:true},120],
  [{verified:false,print_run:1},0]
])assert.equal(xp(facts),expected,JSON.stringify(facts));
for(const [n,bonus] of [[0,0],[1,25],[9,25],[10,75],[49,75],[50,225],[100,525],[250,1275],[500,2775],[1000,5775],[10000,5775]])assert.equal(game.milestoneXP(n),bonus);
const complete={name:"Player A",year_made:2026,card_number:"1",card_brand:"Topps",card_series:"Series 1",sport_id:"sport",card_set_id:"set"};
assert.equal(game.rarityXP(complete),10);
assert.equal(game.rarityXP({...complete,print_run:1,autographed:true}),120);
assert.equal(game.rarityXP({...complete,insert_card:true,numbered:true,print_run:50}),50);
assert.equal(game.rarityXP({...complete,insert_card:true,numbered:true,print_run:500}),25);
assert.equal(game.rarityXP({...complete,parallel:"Unknown"}),0);
assert.equal(game.rarityXP({...complete,card_set_id:null}),0);
assert.equal(game.rarityXP({...complete,numbered:true}),0);
assert.equal(game.rarityXP({...complete,game_catalog_blocked:true}),0);
assert.equal(game.rarityXP({...complete,verified:true,print_run:1}),120);
assert.equal(game.rarityXP({game_catalog_trusted:true,print_run:25}),70);
assert.equal(game.rarityXP({verified:true,game_catalog_blocked:true,print_run:1}),0);
assert.equal(game.rarityXP({game_catalog_trusted:true,game_catalog_blocked:true,print_run:1}),0);
assert.equal(game.levelInfo(0).title,"Rookie");
assert.equal(game.levelInfo(131175).title,"GOAT");
console.log("Collector progression: 250 level boundaries, 24 rarity cases, milestone rewards and titles passed.");

for(const [kind,now,end] of [
 ["day","2026-12-23T12:30:00Z","2026-12-24T00:00:00Z"],
 ["week","2026-12-23T12:30:00Z","2026-12-28T00:00:00Z"],
 ["week","2026-12-28T00:00:00Z","2027-01-04T00:00:00Z"],
 ["month","2026-12-23T12:30:00Z","2027-01-01T00:00:00Z"]
])assert.equal(game.nextUtcReset(kind,Date.parse(now)),Date.parse(end));
assert.equal(game.nextUtcReset("lifetime",Date.now()),null);
assert.equal(game.formatCountdown(90061000),"1d 01:01:01");
assert.equal(game.formatCountdown(-1000),"00:00:00");
assert.equal(game.formatActiveTime(3661),"1h 1m 1s");
console.log("UTC leaderboard clocks and active time formatting passed.");
