import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { installWatchdog } from "./watchdog.mjs";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const u=(p)=>"file://"+p.split("/").map(encodeURIComponent).join("/");
const b=await puppeteer.launch({executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",headless:true,args:["--allow-file-access-from-files","--disable-web-security","--no-sandbox"]});
const p=await b.newPage();
await p.goto(u(path.join(ROOT,"coros-face-studio.html")),{waitUntil:"load"});
for (const [name,zip] of [["LOWER","LOWER DOWN-1e23bb3a.zip"],["LARGE","LARGE-5d53f245.zip"]]){
  await (await p.$("#fileInput")).uploadFile(path.join(ROOT,zip));
  await p.waitForFunction((z)=>{ const S=window.CorosFaceStudio.state;
    return !!S.scene && S.zipName===z; }, {timeout:90000}, path.basename(zip));
  await new Promise(r=>setTimeout(r,300));
  const rows = await p.evaluate(()=>{
    const S = window.CorosFaceStudio;
    return S.getScene().elements.map((el)=>{
      const id=el.id;
      const row={id, kind:el.kind,
        move: el.movable===false?"no":"yes",
        size: (el.rectKeys||[]).length? "write": (el.posKeys||[]).length? "preview":"no",
        posKeys:(el.posKeys||[]).join("+"), rectKeys:(el.rectKeys||[]).join("+"),
        font: el.font?"yes":"-", colorKeys:(el.colorKeys||[]).length, defVis: el.defaultVisible===false?"hidden":"shown"};
      return row;
    });
  });
  console.log("\n### "+name+"   tree="+(await p.evaluate(()=>window.CorosFaceStudio.state.tree)));
  for(const r of rows) console.log([r.id.padEnd(30), r.kind.padEnd(13), ("move:"+r.move).padEnd(10), ("size:"+r.size).padEnd(14), ("font:"+r.font).padEnd(8), ("colors:"+r.colorKeys).padEnd(9), r.defVis.padEnd(7), r.rectKeys||r.posKeys].join(" "));
}
await b.close();
