const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('index.html','utf8');
const code=source.slice(source.indexOf('async function saveIdentifiedOwnership('),source.indexOf('function selectedScanPhotos('));
async function test(conflict,correctable){
  let row={user_id:'user',card_id:'old',quantity:3,grade:'10',possession:'Collection',notes:'keep'};
  let changes=[];
  const old={name:'Player',card_brand:'Topps',card_number:'T92-30',year_made:2021};
  const target={id:'new',card_id:'catalog-new',name:'Player',card_brand:'Topps',card_number:'T92-30',year_made:2022};
  const ctx={currentUser:{id:'user'},catalogRepair:{userId:'user',oldUuid:'old',oldCatalogId:'catalog-old',allowYearChange:true},
    clean:v=>String(v??'').trim(),getCard:()=>old,isCorrectableScanCard:()=>correctable,
    allOwnership:[row],ownershipByUserCard:new Map(),ownershipsByCard:new Map(),cacheSavedOwnership:()=>{},
    supabaseClient:{from:()=>({
      select:()=>({eq(){return this},async maybeSingle(){return {data:conflict?{card_id:'new'}:null}}}),
      update:patch=>{changes.push(patch);return {eq(){return this},select(){return this},async maybeSingle(){row={...row,...patch};return {data:row}}}}
    })}};
  vm.createContext(ctx);vm.runInContext(code,ctx);
  if(conflict||!correctable){await assert.rejects(ctx.saveIdentifiedOwnership(target,'user'));assert.equal(changes.length,0);return;}
  const saved=await ctx.saveIdentifiedOwnership(target,'user');
  assert.deepEqual(JSON.parse(JSON.stringify(changes)),[{card_id:'new'}]);
  assert.equal(saved.quantity,3);assert.equal(saved.grade,'10');assert.equal(saved.notes,'keep');assert.equal(saved.possession,'Collection');
}
(async()=>{await test(false,true);await test(true,true);await test(false,false);console.log('Scan correction tests passed');})().catch(e=>{console.error(e);process.exitCode=1});
