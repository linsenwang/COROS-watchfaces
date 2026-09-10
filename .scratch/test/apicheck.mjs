import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { installWatchdog } from "./watchdog.mjs";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const u=(p)=>"file://"+p.split("/").map(encodeURIComponent).join("/");
const b=await puppeteer.launch({executablePath:CHROME,headless:true,args:["--allow-file-access-from-files","--disable-web-security","--no-sandbox"]});
const p=await b.newPage();
p.on("pageerror",e=>console.log("[err]",e.message));
await p.goto(u(path.join(__dirname,"page.html")),{waitUntil:"load"});
const out=await p.evaluate(async ({zips})=>{
  const CW=window.CorosWatchface, H=window.Harness;
  const res={api:Object.keys(CW).sort(), version:CW.VERSION};
  const pkg=await CW.openZip(await H.loadBinary(zips.lower));
  res.package={info:pkg.info, templateIdType:typeof pkg.info.o_template_id,
    hasCompiledBin:pkg.hasCompiledBin,
    resolutions:pkg.resolutions.map(r=>({dir:r.dir,w:r.width,h:r.height,hasAod:r.hasAod,
      configSize:r.config.size, configTextLen:r.configText.length,
      folders:r.spriteFolders.map(f=>f.folder+"("+f.kind+","+f.files.length+")").join(" "),
      icons:r.icons.length})),
    previewResolution:pkg.previewResolution().dir, deviceResolution:pkg.deviceResolution().dir,
    entries:pkg.entries.size, sampleEntryBytes:pkg.entry("info.json").bytes.length};
  const scene=await CW.buildScene(pkg,"watchface_800x800",{});
  res.scene={width:scene.width,height:scene.height,elements:scene.elements.map(e=>({id:e.id,kind:e.kind,movable:e.movable,resizable:e.resizable,valueSource:e.valueSource,posKeys:e.posKeys,rectKeys:e.rectKeys,fontKey:e.fontKey,colorKeys:e.colorKeys,defaultVisible:e.defaultVisible!==false}))};
  const el=scene.element("timeDigit:seconds.high");
  const before=scene.configText;
  const after=CW.setElementBounds(scene,"timeDigit:seconds.high",{x:600,y:600});
  res.patch={changed:before!==after, gotLine:after.split(/\r?\n/).find(l=>l.indexOf("time_second_high_pos")>=0),
             stillHasComments:(after.match(/^\/\//gm)||[]).length===(before.match(/^\/\//gm)||[]).length};
  res.setConfigValues=CW.setConfigValues(scene,{brand_new_key:"{1,2}"}).split(/\r?\n/).slice(-3);
  const bigPkg=await CW.openZip(await H.loadBinary(zips.large));
  res.large={hasCompiledBin:bigPkg.hasCompiledBin, trees:bigPkg.resolutions.map(r=>r.dir+":"+r.spriteFolders.length)};
  return res;
},{zips:{lower:u(path.join(ROOT,"LOWER DOWN-1e23bb3a.zip")), large:u(path.join(ROOT,"LARGE-5d53f245.zip"))}});
console.log(JSON.stringify(out,null,1));
await b.close();
