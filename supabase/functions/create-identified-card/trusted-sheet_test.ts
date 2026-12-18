import {buildIdQuery,canonicalCard,exactCards,parseSheet,sheetRows,stableId,trustedRarity,csvRows,exactSheetNumber} from "./trusted-sheet.ts";
const assert=(ok:unknown,message:string)=>{if(!ok)throw Error(message);};
const eq=(actual:unknown,expected:unknown)=>assert(JSON.stringify(actual)===JSON.stringify(expected),JSON.stringify(actual)+" != "+JSON.stringify(expected));
const row={card_id:"base-123",year:2026,brand:"Topps",set_name:"Series 1",series:"Series 1",card_number:"123",player_name:"Player A",parallel:"Gold",print_run:25,rookie:"yes",autograph:"TRUE",patch:"false",numbered:"1"};
Deno.test("trusted source normalizes real catalog rarity, not client flags",()=>{
  const card=canonicalCard(row);
  assert(card,"Expected canonical card");
  eq(card?.print_run,25);eq(card?.rookie,true);eq(card?.autographed,true);eq(card?.patch,false);
  eq(card?.sport,"Baseball");eq(card?.parallel,"Gold");
  eq(trustedRarity(card!).print_run,25);
  eq(canonicalCard({...row,print_run:"unknown"})?.print_run,null);
  eq(canonicalCard({...row,year:"invalid"}),null);
});
Deno.test("unstable, duplicate and missing source IDs fail closed",()=>{
  eq(stableId("google-card-42"),false);
  eq(stableId("a' or 1=1"),false);
  eq(stableId("base-123"),true);
  eq(canonicalCard({...row,card_id:"google-card-42"}),null);
  eq(exactCards([row,row],["base-123"]).size,0);
  eq(exactCards([row],["not-in-sheet"]).size,0);
  eq(exactCards([row],["base-123"]).size,1);
});
Deno.test("queries accept only safe exact IDs and identified source columns",()=>{
  eq(buildIdQuery([{id:"A",label:"Card ID",type:"string"}],["base-123","google-card-42","bad' input"]),"select * where (A = 'base-123') limit 100");
  eq(buildIdQuery([{id:"B",label:"id",type:"number"}],["42","not-numeric"]),"select * where (B = 42) limit 100");
  eq(buildIdQuery([{id:"A",label:"Player Name",type:"string"}],["base-123"]),null);
  eq(buildIdQuery([{id:"A;bad",label:"card_id",type:"string"}],["base-123"]),null);
});
Deno.test("Google visualization response is parsed as JSON, never evaluated",()=>{
  const payload={status:"ok",table:{cols:[{id:"A",label:"Card ID",type:"string"},{id:"B",label:"Year",type:"number"}],rows:[{c:[{v:"base-123"},{v:2026}]}]}};
  const result=sheetRows(parseSheet("/*O_o*/\ngoogle.visualization.Query.setResponse("+JSON.stringify(payload)+");"));
  eq(result,[{card_id:"base-123",year:2026}]);
  let failed=false;try{parseSheet("alert('not JSON')");}catch{failed=true;}
  assert(failed,"Non-GViz payload must fail");
});

Deno.test("card numbers survive alternative headers, formatted cells and raw CSV",()=>{
 const display=sheetRows({cols:[{id:"A",label:"Card ID"},{id:"B",label:"Card #"}],rows:[{c:[{v:"base-123"},{v:7,f:"007"}]}]});
 eq(display[0].card,"007");
 const csv=csvRows('Card ID,Name,Year Made,Card Brand,Card #,Set Name\r\nbase-123,"Player, A",2026,Topps,T91-13,\r\nbase-124,Player B,2026,Topps,007,Series 1\r\n');
 eq(exactSheetNumber(csv,"base-123")?.card_number,"T91-13");
 eq(exactSheetNumber(csv,"base-124")?.card_number,"007");
 eq(exactSheetNumber([...csv,csv[0]],"base-123"),null);
 eq(exactSheetNumber(csv,"missing"),null);
 eq(exactSheetNumber([{...csv[0],source:"AI catalog export"}],"base-123"),null);
 eq(canonicalCard(csv[1])?.card_number,"007");
});

Deno.test("printed college and Japanese team names survive catalog lookup",()=>{
 eq(canonicalCard({...row,school:"LSU Tigers"})?.team,"LSU Tigers");
 eq(canonicalCard({...row,team_name:"千葉ロッテマリーンズ"})?.team,"千葉ロッテマリーンズ");
});
