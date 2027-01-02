const assert=require("node:assert/strict"),fs=require("node:fs"),http=require("node:http"),path=require("node:path");
const {chromium}=require("playwright");
const server=http.createServer((req,res)=>{res.setHeader("Content-Type","text/html");res.end("<!doctype html><body></body>");});
async function install(page){
 await page.evaluate(()=>{
  window.currentUser={id:"test-user"};window.showToast=()=>{};window.collectionWrites=0;
  window.fileToBase64=async()=>({base64:"test",mimeType:"image/jpeg"});
  window.invokeCardIdentifier=async()=>({data:{card:{name:"Fixture",confidence:"low"}},error:null});
  window.getAddCardScanPlan=()=>({match:null,create:false,result:{exact:[],possible:[]}});
  window.supabaseClient={rpc:()=>{window.collectionWrites++;throw Error("Unexpected collection write");}};
 });
 await page.addScriptTag({path:path.resolve("assets/batch-drafts.js")});
 await page.addScriptTag({path:path.resolve("assets/batch-scanner.js")});
}
(async()=>{
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{})});
 try{
  const page=await browser.newPage();await page.goto("http://127.0.0.1:"+server.address().port);await install(page);
  // Hold a steady card through several framing samples. No shutter press yet.
  await page.evaluate(()=>{
   const canvas=document.createElement("canvas");canvas.width=600;canvas.height=800;
   const ctx=canvas.getContext("2d");ctx.fillStyle="black";ctx.fillRect(0,0,600,800);
   const paint=()=>{ctx.save();ctx.translate(300,400);ctx.rotate(Math.PI/18);ctx.fillStyle="white";ctx.fillRect(-200,-280,400,560);ctx.restore();};
   paint();
   navigator.mediaDevices.getUserMedia=async()=>{
    const stream=canvas.captureStream(10);
    paint();
    return stream;
   };
  });
  await page.addStyleTag({content:".batch-view{width:300px;height:400px;position:relative}.batch-view video{width:100%;height:100%}[data-manual-guide]:not([hidden]){width:100px;height:140px}"});
  await page.evaluate(()=>BatchScanner.open());
  await page.locator("dialog [data-auto-frame]").filter({hasText:"Framed"}).waitFor({timeout:5000});
  assert(await page.locator("dialog [data-auto-outline].locked").isVisible());
  assert.equal(await page.locator("dialog [data-shutter]").getAttribute("aria-label"),"Capture front");
  assert.equal(await page.evaluate(async()=>(await BatchDrafts.list("test-user")).length),0);
  await page.locator("dialog [data-auto-frame]").click();
  assert(await page.locator("dialog [data-auto-outline]").isHidden());
  await page.locator("dialog [data-rotate-guide]").click();
  assert(await page.locator("dialog [data-manual-guide].wide").isVisible());
  const png=await page.evaluate(()=>{const c=document.createElement("canvas");c.width=50;c.height=70;c.getContext("2d").fillRect(0,0,50,70);return c.toDataURL("image/png").split(",")[1];});
  await page.locator("dialog [data-files]").setInputFiles({name:"front.png",mimeType:"image/png",buffer:Buffer.from(png,"base64")});
  await page.locator('dialog [data-shutter][aria-label="Capture back"]').waitFor();
  await page.waitForFunction(async()=>((await BatchDrafts.list("test-user"))[0]?.count||0)===1);
  await page.locator("dialog [data-close]").click();
  assert.equal(await page.evaluate(()=>collectionWrites),0);
  await page.reload();await install(page);
  await page.evaluate(()=>BatchScanner.openPending());
  await page.locator("dialog [data-resume]").click();
  await page.locator("dialog [data-list] img").waitFor();
  const saved=await page.evaluate(async()=>{
   const list=await BatchDrafts.list("test-user"),draft=await BatchDrafts.get("test-user",list[0].id);
   return {count:draft.rows.length,bytes:draft.rows[0].blob.size,other:(await BatchDrafts.list("other-user")).length,writes:collectionWrites};
  });
  assert.equal(saved.count,1);assert(saved.bytes>0);assert.equal(saved.other,0);assert.equal(saved.writes,0);
  await page.locator("dialog [data-close]").click();
  await page.evaluate(async()=>{const [d]=await BatchDrafts.list("test-user");await BatchDrafts.remove("test-user",d.id);});
  assert.equal(await page.evaluate(async()=>(await BatchDrafts.list("test-user")).length),0);
  console.log("Batch draft recovery checks passed.");
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
