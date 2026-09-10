/* 额外检查：较小的窗口（1280x800）下三栏是否仍然正常，以及帮助弹窗。 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { installWatchdog } from "./watchdog.mjs";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.join(__dirname, "out", "studio");
const u=(p)=>"file://"+p.split("/").map(encodeURIComponent).join("/");
const b=await puppeteer.launch({executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",headless:true,args:["--allow-file-access-from-files","--disable-web-security","--no-sandbox"]});
const p=await b.newPage();
const errs=[]; p.on("pageerror",e=>errs.push(e.message));
await p.setViewport({width:1280,height:800,deviceScaleFactor:1});
await p.goto(u(path.join(ROOT,"coros-face-studio.html")),{waitUntil:"load"});
await (await p.$("#fileInput")).uploadFile(path.join(ROOT,"LOWER DOWN-1e23bb3a.zip"));
await p.waitForFunction(()=>!!window.CorosFaceStudio.state.scene,{timeout:60000});
await new Promise(r=>setTimeout(r,600));
const geom = await p.evaluate(()=>{
  const r=(id)=>{const x=document.getElementById(id).getBoundingClientRect();return {x:Math.round(x.x),y:Math.round(x.y),w:Math.round(x.width),h:Math.round(x.height)};};
  return {left:r("left"),center:r("center"),right:r("right"),top:r("top"),
    viewport:{w:innerWidth,h:innerHeight}, overflowX:document.documentElement.scrollWidth>innerWidth,
    faceCss: (()=>{const f=document.getElementById("face").getBoundingClientRect();return {w:Math.round(f.width),h:Math.round(f.height)};})(),
    zoom: window.CorosFaceStudio.state.zoom};
});
console.log(JSON.stringify(geom,null,1));
await p.screenshot({path:path.join(OUT,"12-small-viewport.png")});
await p.click("#btnHelp"); await new Promise(r=>setTimeout(r,250));
await p.screenshot({path:path.join(OUT,"10-help.png")});
console.log("pageerrors:", errs.length ? errs : "none");
await b.close();
