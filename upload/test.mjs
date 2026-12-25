// All upstream requests terminate at fakeCoros. No real accounts, login, or upload.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {start} from "./server.mjs";
import {inspect} from "./coros.mjs";
const bytes=readFileSync(new URL("../LOWER DOWN-1e23bb3a.zip",import.meta.url));
assert.equal(inspect(bytes).sourceId,"260515");
assert.throws(()=>inspect(bytes.subarray(0,500)));
const broken=Buffer.from(bytes); broken[163]^=255;
assert.throws(()=>inspect(broken));
const calls=[];
let uploadGate;
async function fakeCoros(address,options){
  const url=new URL(address);
  assert.equal(url.origin,"https://apicn.coros.com");
  assert.equal(options.redirect,"error");
  calls.push(url.pathname);
  const {headers,body}=options;
  if(url.pathname==="/coros/user/login"){
    assert(!body.includes("sample@example.org")&&!body.includes("TEST12345"));
    if(JSON.parse(body).checkStatus===1)return Response.json({result:"1115"});
    return new Response('{"result":"0000","data":{"accessToken":"mock-token","userId":478814257230741704}}');
  }
  assert.equal(url.searchParams.get("accessToken"),"mock-token");
  assert.match(headers.YFHeader,/"userId":478814257230741704/);
  if(url.pathname==="/coros/watchFaceTemplateUserCustom/saveOrUpdateV2"){
    if(uploadGate)await uploadGate.promise;
    assert(body instanceof FormData);
    const metadata=JSON.parse(body.get("jsonParameter"));
    assert.equal(metadata.srcWatchFaceTemplateId,260515);
    assert.equal(metadata.backgroundImageId,13);
    assert.equal(metadata.firmwareType,"COROS W331");
    assert.equal(metadata.watchFaceTemplateName,"测试表盘");
    assert.deepEqual(Buffer.from(await body.get("watchFaceTemplateUserCustomZipFile").arrayBuffer()),bytes);
    return new Response('{"result":"0000","data":{"watchFaceTemplateId":478947569257513340}}');
  }
  assert.equal(url.pathname,"/coros/watchface/share/createLink");
  assert.match(body,/"watchFaceTemplateId":478947569257513340/);
  const link=calls.filter(p=>p===url.pathname).length===1?"https://faq.coros.com.invalid":"https://faq.coros.com/mock-link";
  return Response.json({result:"0000",data:{url:link}});
}
const html=process.argv.slice(2).find(a=>!a.startsWith("--"));
const other=createServer((req,res)=>res.writeHead(204).end());
await new Promise(ok=>other.listen(0,"127.0.0.1",ok));
try{
  await assert.rejects(start({port:other.address().port,reuse:true,html}),/端口.*占用/);
}finally{other.close();}
const {origin,server}=await start({port:0,send:fakeCoros,html});
try{
  const port=server.address().port;
  assert.deepEqual(await start({port,reuse:true,html}),{origin,reused:true});
  await assert.rejects(start({port,html}),{code:"EADDRINUSE"});
  const page=await (await fetch(origin)).text();
  const token=page.match(/name="workshop-session" content="([^"]+)"/)[1];
  assert.equal((await fetch(origin+"/upload/server.mjs")).status,404);
  const headers={origin,"x-workshop-session":token,"content-type":"application/zip"};
  const prepare=h=>fetch(origin+"/upload/prepare",{method:"POST",headers:h,body:bytes});
  assert.equal((await prepare({...headers,origin:"https://untrusted.invalid"})).status,403);
  assert.equal((await prepare({...headers,"x-workshop-session":"no"})).status,403);
  const {ticket,models}=await (await prepare(headers)).json();
  assert(ticket&&models.some(m=>m.label==="PACE 3")&&!models.some(m=>m.label==="PACE 4"));
  const settings={ticket,name:"测试表盘",model:"W331",region:"cn",password:"TEST12345",account:"sample@example.org"};
  const post=async(path,settings)=>{
    const response=await fetch(origin+"/upload/"+path,{method:"POST",headers:{...headers,"content-type":"application/json"},body:JSON.stringify(settings)});
    const result=await response.text();
    assert(!result.includes("mock-token"));
    return JSON.parse(result);
  };
  assert((await post("publish",{...settings,region:"evil.invalid"})).error);
  assert((await post("progress",{ticket:"invalid"})).error);
  assert.deepEqual(await post("progress",{ticket}),{phase:null});
  assert((await post("publish",{...settings,model:"W336"})).error);
  assert.equal(calls.length,0);
  assert((await post("publish",settings)).conflict);
  assert.equal(calls.length,1);
  assert((await post("publish",{...settings,replaceSession:true})).saved);
  assert((await post("publish",settings)).error);
  const saved=await post("share",{ticket});
  assert.equal(saved.url,"https://faq.coros.com/mock-link");
  assert.match(saved.qrDataUrl,/^data:image\/gif;base64,/);
  assert.equal(calls.length,5);
  assert((await post("share",{ticket})).error);
  console.log("Passed ZIP validation, host/origin/session restrictions, model filtering, login conflict, multipart upload, 64-bit IDs, share retry, QR, one-shot ticket.");
  if(process.argv.includes("--ui")){
    calls.splice(0);
    const require=createRequire(new URL("../.scratch/package.json",import.meta.url));
    const {default:puppeteer}=await import(require.resolve("puppeteer-core"));
    const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",headless:true});
    try{
      const pg=await browser.newPage();
      const errors=[];
      pg.on("pageerror",e=>errors.push(e.message));
      pg.on("console",m=>{if(m.text().includes("Content Security Policy"))errors.push(m.text());});
      await pg.setViewport({width:1440,height:900});
      await pg.goto(origin);
      await pg.evaluate(()=>window.CorosFaceStudio.ready);
      assert(await pg.evaluate(()=>window.CorosUpload?.available()));
      const began=performance.now();
      await pg.click("#btnUpload");
      await pg.waitForSelector("#corosUpload form",{timeout:60000});
      console.log("Local ZIP preparation and verification:",Math.round(performance.now()-began),"ms",await pg.$eval("#upMeta",el=>el.textContent));
      assert.equal(calls.length,0);
      assert.equal(await pg.$eval("#corosUpload select[name=model]",el=>el.value),"W331");
      await pg.select("#corosUpload select[name=model]","B18");
      assert.equal(await pg.$eval("#corosUpload select[name=model]",el=>el.value),"B18");
      await pg.click("#corosUpload .tool");
      await pg.waitForSelector("#corosUpload",{hidden:true});
      await pg.evaluate(b64=>CorosUpload.show({name:"测试表盘",bytes:Uint8Array.from(atob(b64),c=>c.charCodeAt(0))}),bytes.toString("base64"));
      await pg.waitForSelector("#corosUpload form");
      assert.equal(calls.length,0);
      assert.equal(await pg.$eval("#corosUpload select[name=model]",el=>el.value),"W331");
      await pg.type("#corosUpload input[name=account]","sample@example.org");
      await pg.type("#corosUpload input[name=password]","TEST12345");
      const submit="#corosUpload .primary";
      await pg.click(submit);
      await pg.waitForFunction(()=>document.querySelector("#corosUpload .primary").textContent.includes("继续"));
      uploadGate=Promise.withResolvers();
      try{
        await pg.click(submit);
        await pg.waitForFunction(()=>document.querySelector("#corosUpload [role=status]").textContent.includes("等待 COROS 确认"),{timeout:6000});
        assert.equal(calls.length,3);
      }finally{uploadGate.resolve();}
      await pg.waitForFunction(()=>document.querySelector("#corosUpload .primary").textContent.includes("重试"));
      await pg.click(submit);
      await pg.waitForSelector("#corosUpload img");
      assert.equal(calls.length,5);
      assert.deepEqual(errors,[]);
      console.log("Passed isolated browser workflow including QR preview.");
    }finally{await browser.close();}
  }
}finally{server.close();server.closeAllConnections();}
