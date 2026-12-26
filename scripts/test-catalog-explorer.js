const assert=require("node:assert/strict");
const ex=require("../assets/catalog-explorer.js");
const sets=[
 {card_set_id:"sheet-26",name:"Series 1",sport:"Baseball",year_made:2026,card_brand:"Topps",card_series:"Series 1",card_count:350},
 {card_set_id:"db-26",name:"Series 1",sport:"Baseball",year:2026,brand:"Topps",series:"Series 1",total_cards:350},
 {card_set_id:"sheet-25",name:"Series 1",sport:"Baseball",year_made:2025,card_brand:"Topps",card_series:"Series 1",card_count:350},
 {card_set_id:"subset-26",name:"Series 1",sport:"Baseball",year_made:2026,card_brand:"Topps",card_series:"1986 Insert"},
 {card_set_id:"unknown",name:"Series 1",year:2026,brand:"Topps"}
];
const c=(card_id,card_set_id,name,card_number,extras={})=>({card_id,card_set_id,name,player_name:name,sport:"Baseball",year_made:2026,card_brand:"Topps",set_name:"Series 1",card_series:"Series 1",card_number,...extras});
const cards=[
 c("a","sheet-26","José García","2"),c("b","db-26","José García","2",{parallel:"Gold",numbered:true,print_run:99}),
 c("c","sheet-26","Other Player","10",{rookie:true}),
 c("d","sheet-25","José García","5",{year_made:2025}),
 c("e","subset-26","José García","A-2",{card_series:"1986 Insert",insert_card:true}),
 c("f","football","José García","2",{sport:"Football",card_brand:"Panini",set_name:"Prizm",card_series:"Prizm"}),
 c("g","sheet-26","Checklist","CL",{player_name:"",insert_card:true}),
 c("a","sheet-26","José García","2"), // repeat of the same catalog ID
 c("h","sheet-26","Other Player","20",{parallel:"Unknown"}),
 c("i","unmapped","Another Player","4",{card_series:"Series 1"})
];
const ix=ex.buildIndex(cards,sets);
assert.equal(ix.aliases.get("sheet-26"),ix.aliases.get("db-26"));
assert.notEqual(ix.aliases.get("sheet-26"),ix.aliases.get("sheet-25"));
assert.notEqual(ix.aliases.get("sheet-26"),ix.aliases.get("subset-26"));
assert.notEqual(ix.aliases.get("sheet-26"),ix.aliases.get("unknown"));
const group=ix.groups.get(ix.aliases.get("sheet-26"));
assert.equal(group.cards.length,6);
assert.deepEqual([...group.declared],[350]);
assert.equal(ix.cardSets.get("i"),group.key);
const p=ix.players.get(ex.playerIdentity(cards[0]));
assert.equal(p.cards.length,4);
assert.equal(p.sets.size,3);
assert.notEqual(ex.playerIdentity(cards[0]),ex.playerIdentity(cards[5]));
assert.equal(ex.playerIdentity(cards[6]),"");
assert.equal(ex.type(cards[1]),"Numbered");
assert.equal(ex.type(cards[2]),"Base / standard");
assert.equal(ex.type(cards[4]),"Insert");
assert.equal(ex.type(cards[8]),"Unclassified");
assert.equal(ex.type({autographed:true,print_run:1}),"Autograph");
assert.deepEqual(ex.cardTypes({autographed:true,print_run:1,parallel:"Gold",rookie:true}).sort(),["Autograph","Numbered","Parallel","Rookie"].sort());
assert.equal(ex.filterCards([{card_id:"rare-auto",autographed:true,print_run:10}],new Map(),{kind:"Numbered"}).length,1);
assert.equal(ex.type({variant:"Image Variation"}),"Other variant");
const owned=ex.ownershipIndex([
 {user_id:"u",card_id:"uuid-a",quantity:2,possession:"Collection"},
 {user_id:"u",card_id:"a",quantity:4,possession:"Collection"},
 {user_id:"u",card_id:"b",quantity:3,possession:"For Sale"},
 {user_id:"u",card_id:"c",quantity:8,possession:"Sold"},
 {user_id:"u",card_id:"g",quantity:6,possession:"Traded"},
 {user_id:"u",card_id:"h",quantity:0,possession:"Collection"},
 {user_id:"other",card_id:"i",quantity:10,possession:"Collection"},
],"u",id=>id==="uuid-a"?"a":id);
assert.equal(owned.size,2);assert.equal(owned.get("a").quantity,4);
const stats=ex.stats(group.cards,owned,c=>c.card_id==="a"?2:c.card_id==="b"?12:0);
assert.equal(stats.total,6);assert.equal(stats.unique,2);assert.equal(stats.missing,4);
assert.equal(stats.copies,7);assert.equal(stats.value,44);assert.equal(stats.priced,2);
assert.equal(stats.base,3);assert.equal(stats.baseOwned,1);
assert.ok(Math.abs(stats.percent-100/3)<1e-6);
assert.deepEqual(ex.filterCards(group.cards,owned,{search:"garcia gold",owned:"owned",sort:"number"}).map(c=>c.card_id),["b"]);
assert.deepEqual(ex.filterCards(group.cards,owned,{owned:"missing",sort:"number"}).map(c=>c.card_id),["i","c","h","g"]);
assert.deepEqual(ex.filterCards(p.cards,owned,{set:ix.aliases.get("sheet-25"),sort:"year"},c=>ix.cardSets.get(c.card_id)).map(c=>c.card_id),["d"]);
assert.equal(ex.stats([],owned).percent,0);
console.log("Catalog explorer: set aliases, exact year/series separation, player grouping, ownership deduplication, progress, rarity, search and sorting passed.");

const official={name:"2026 Topps Series 1",sport:"Baseball",year:"2026",brand:"Topps",series:"Series One",cards:[{card_id:"gold",parallel:"Gold",numbered:true,print_run:2026},{card_id:"base",parallel:"Base"},{card_id:"auto",autographed:true,parallel:"Gold",print_run:50}]};
const ownedTypes=new Map([["gold",{quantity:2}],["auto",{quantity:1}]]);
const detail=ex.breakdown(official,ownedTypes);
assert.equal(ex.knownBaseTotal(official),350);
assert.equal(ex.knownBaseTotal({...official,name:"2026 Topps Chrome"}),null);
assert.equal(ex.knownBaseTotal({...official,series:"1986 Insert"}),null);
assert.equal(detail[0].expected,350);
assert.equal(detail[0].unique,0);
assert.equal(detail.reduce((sum,row)=>sum+row.total,0),3);
assert.equal(detail.reduce((sum,row)=>sum+row.unique,0),2);
assert.deepEqual(ex.filterCards(official.cards,ownedTypes,{variation:ex.variationGroup(official.cards[0])}).map(c=>c.card_id),["gold"]);
assert.equal(ex.breakdown({...official,cards:[]},new Map())[0].expected,350);
console.log("Official base denominator and nonoverlapping variant progress passed.");

assert.equal(ex.knownBaseTotal({...official,year:"2025",name:"Series 2",series:"Series 2"}),350);
assert.equal(ex.knownBaseTotal({...official,year:"2025",name:"Chrome Series 2",series:"Series 2"}),null);
assert.equal(ex.knownBaseTotal({...official,brand:"Panini"}),null);
assert.equal(ex.baseReference({...official,year:"2026",name:"Series 2",series:"Series 2"}).total,350);

const numbered={...official,cards:[{card_id:"n1",card_number:"001",parallel:"Base"},{card_id:"n2",card_number:"2",parallel:"Gold"}]};
assert.equal(ex.baseNumbers(numbered,new Map([["n1",{}],["n2",{}]])).owned,1);
assert.equal(ex.baseNumbers(numbered,new Map()).missing.length,350);

assert.equal(ex.canonicalTeam("Angels","Baseball"),"Los Angeles Angels");
assert.equal(ex.canonicalTeam("St Louis Cardinals","Baseball"),"St. Louis Cardinals");
assert.equal(ex.canonicalTeam("Hanshin Tigers","Baseball"),"Hanshin Tigers");
assert.equal(ex.canonicalTeam("LSU","Baseball"),"LSU Tigers");
for(const [raw,canonical] of [
 ["#123 GBroakeldyn Dodgers","Los Angeles Dodgers"],
 ["#158 GrNaedwed York Mets","New York Mets"],
 ["#220 GSrta. dLeoduis Browns","St. Louis Browns"],
 ["#260Oakland Athletics","Oakland Athletics"],
 ["#287 GrNaedwe dYork Yankees","New York Yankees"],
 ["#401 OGarakdlaendd Athletics","Oakland Athletics"],
 ["#482 GSRaadne Ddieggo Padres","San Diego Padres"],
 ["#408a2k IGarnadde Athletics","Oakland Athletics"]
])assert.equal(ex.canonicalTeam(raw,"Baseball"),canonical,raw);
for(const bad of ["AL","NL","Border Collie","Afghan Hound","ACT PASSED","Japan","KellyNew York Giants","New York Yankees / Boston Red Sox"])
 assert.equal(ex.canonicalTeam(bad,"Baseball"),"",bad);
assert.equal(ex.canonicalTeam("New York Yankees","Football"),"");
const dirty=ex.buildIndex([
 c("combo","sheet-26","Cole/Flexen/Matz","270",{team:"AL"}),
 c("dog","sheet-26","Louis","",{team:"Afghan Hound"}),
 c("valid","sheet-26","Shohei Ohtani","1",{team:"Los Angeles Dodgers"}),
 c("college","sheet-26","Test Player","2",{team:"LSU"}),
 c("japan","sheet-26","Another Player","3",{team:"Hanshin Tigers"}),
 c("garbage","sheet-26","Bad Subject","4",{team:"Border Collie"})
],sets);
assert.equal(dirty.cardSets.size,6);
assert.equal(dirty.cardPlayers.has("combo"),false);
assert.equal(dirty.cardPlayers.has("dog"),false);
assert.equal(dirty.cardPlayers.has("garbage"),false);
assert.deepEqual([...dirty.players.get(ex.playerIdentity({player_name:"Test Player",sport:"Baseball"})).teams],["LSU Tigers"]);
assert.deepEqual([...dirty.players.get(ex.playerIdentity({player_name:"Another Player",sport:"Baseball"})).teams],["Hanshin Tigers"]);
console.log("Player team normalization and non-sport isolation passed.");
