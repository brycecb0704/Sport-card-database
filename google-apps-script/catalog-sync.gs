// Paste into the existing Baseball Catalog spreadsheet's Apps Script project.
// Set CATALOG_SYNC_TOKEN and CATALOG_EXPORT_URL under Script Properties first.
function syncNewCatalogCards() {
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return;
  let added=0,cursor="",reportStatus="failed";
  const props=PropertiesService.getScriptProperties();
  const token=props.getProperty("CATALOG_SYNC_TOKEN"),url=props.getProperty("CATALOG_EXPORT_URL");
  try {
    /* Existing export logic */
    if(!token||!url)throw new Error("Configure CATALOG_SYNC_TOKEN and CATALOG_EXPORT_URL.");
    const ss=SpreadsheetApp.openById("11AXYyiJEzQDKZjIvtz0UppIR_By5aF6vv5-KNqvy4zI");
    const sheet=ss.getSheetByName("Cards");
    if(!sheet||sheet.getLastRow()<1)throw new Error("Cards sheet or header missing.");
    const cols=sheet.getLastColumn();
    const headers=sheet.getRange(1,1,1,cols).getDisplayValues()[0].map(v=>v.trim().toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,""));
    const idCols=headers.map((v,i)=>["card_id","id"].includes(v)?i:-1).filter(i=>i>=0);
    if(!idCols.length||!headers.includes("source")||!headers.includes("card_number"))throw new Error("Required card ID, source or card number header missing.");
    const ids=new Set();
    if(sheet.getLastRow()>1)for(const i of idCols)for(const row of sheet.getRange(2,i+1,sheet.getLastRow()-1,1).getDisplayValues())if(row[0].trim())ids.add(row[0].trim());
    cursor=props.getProperty("CATALOG_SYNC_CURSOR")||"";
    // Bounded work per execution; resume safely on the next scheduled run.
    for(let page=0;page<10;page++){
      const response=UrlFetchApp.fetch(url,{method:"post",contentType:"application/json",headers:{"x-catalog-sync-token":token},payload:JSON.stringify({cursor}),muteHttpExceptions:true});
      if(response.getResponseCode()!==200)throw new Error("Catalog export returned HTTP "+response.getResponseCode());
      const data=JSON.parse(response.getContentText()),rows=[];
      for(const c of data.cards||[]){
        const id=String(c.card_id||"").trim();
        if(!id||ids.has(id))continue;
        const row=headers.map(h=>{
          const value=h==="id"?id:c[h];
          if(value===null||value===undefined)return "";
          if(typeof value!=="string")return value;
          // Preserve card identifiers and prevent imported formulas.
          return /^[=+@-]/.test(value)?"'"+value:value;
        });
        rows.push(row);ids.add(id);
      }
      if(rows.length){
        const first=sheet.getLastRow()+1,last=first+rows.length-1;
        if(last>sheet.getMaxRows())sheet.insertRowsAfter(sheet.getMaxRows(),last-sheet.getMaxRows());
        for(const i of [...idCols,headers.indexOf("card_number")])sheet.getRange(first,i+1,rows.length,1).setNumberFormat("@");
        sheet.getRange(first,1,rows.length,cols).setValues(rows);
        added+=rows.length;
      }
      cursor=data.next_cursor||"";
      props.setProperty("CATALOG_SYNC_CURSOR",cursor);
      if(!cursor)break;
    }
    reportStatus=cursor?"partial":"complete";
    console.log("New catalog rows appended: "+added);
  } finally {
    try{
      if(token&&url){
        const report=UrlFetchApp.fetch(url,{method:"post",contentType:"application/json",headers:{"x-catalog-sync-token":token},payload:JSON.stringify({mode:"report-sync",status:reportStatus,rows_added:added}),muteHttpExceptions:true});
        if(report.getResponseCode()!==200)console.log("Sync status report unavailable: "+report.getResponseCode());
      }
    }catch(e){console.log("Sync status report unavailable.");}
    lock.releaseLock();
  }
}
function installCatalogSyncTrigger(){
  for(const t of ScriptApp.getProjectTriggers())if(t.getHandlerFunction()==="syncNewCatalogCards")ScriptApp.deleteTrigger(t);
  ScriptApp.newTrigger("syncNewCatalogCards").timeBased().everyMinutes(15).create();
}
