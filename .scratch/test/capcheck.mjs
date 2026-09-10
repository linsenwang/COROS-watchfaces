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
await (await p.$("#fileInput")).uploadFile(path.join(ROOT,"LOWER DOWN-1e23bb3a.zip"));
await p.waitForFunction(()=>!!window.CorosFaceStudio.state.scene,{timeout:90000});
for (const id of ["dateSeparator","autoTime","background","timeDigit:seconds.high","complicationIcon"]){
  const r = await p.evaluate((id)=>{
    const S=window.CorosFaceStudio; S.select([id]);
    const w=document.getElementById("propsWrap");
    const nums=Array.from(w.querySelectorAll('input[type=number]')).map(n=>({v:n.value,dis:n.disabled}));
    const ranges=Array.from(w.querySelectorAll('input[type=range]')).map(n=>n.disabled);
    const txt=w.textContent.replace(/\s+/g," ");
    return {id, nums:nums.slice(0,4), sliders:ranges.length, hints:(txt.match(/(该元素.*?)(缩放|旋转|字体|提示|颜色)/)||[])[0]||"", hasColor:!!w.querySelector('input[type=color]:not([disabled])'), hasFont:!!w.querySelector('select')};
  }, id);
  console.log(JSON.stringify(r));
}
await b.close();
