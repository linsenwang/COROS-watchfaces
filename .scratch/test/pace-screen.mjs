// End-to-end checks through the same UI and native archive paths as an offline user.
import assert from "node:assert/strict";
import {mkdirSync} from "node:fs";
import {fileURLToPath,pathToFileURL} from "node:url";
import puppeteer from "puppeteer-core";
const out=fileURLToPath(new URL("out/pace-ui/",import.meta.url));
mkdirSync(out,{recursive:true});
const b=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"});
try{
 const p=await b.newPage(),errors=[];
 p.on("pageerror",e=>errors.push(e.message));
 await p.setViewport({width:1440,height:940});
 await p.goto(pathToFileURL(process.argv[2]||"coros-face-studio.html").href);
 await p.evaluate(()=>CorosFaceStudio.ready);
 const state=()=>p.evaluate(()=>{
   const a=CorosFaceStudio,s=a.state;
   return [s.scene.width,s.dialId,s.blackMode,s.blackThreshold,s.symbolTheme,document.getElementById("symbolTheme").value,document.getElementById("chargePreview").hidden];
 });
 assert.deepEqual(await state(),[240,"stripe",true,32,"off","off",true]);
 await p.waitForSelector("#nikeCards [data-preset]");
 const cards=await p.$$eval("#nikeCards [data-preset]",nodes=>nodes.filter(n=>n.offsetWidth).map(n=>n.dataset.preset));
 assert.equal(cards.length,20);assert.equal(new Set(cards).size,20);
 const sizes={nikeGlobe:60,nikeHybridCoral:64,nikeCompact:46};
 const pairs=Object.keys(sizes).flatMap(id=>[id,id+"Small"]);
 assert.deepEqual(cards.slice(0,6),pairs);
 await p.screenshot({path:out+"initial.png"});
 const saveRows=()=>p.evaluate(()=>JSON.stringify(CorosFaceStudio.state.configByTree));
 const original=await saveRows();
 await p.select("#symbolTheme","plain");
 await p.waitForFunction(()=>!document.getElementById("chargePreview").hidden);
 assert.notEqual(await saveRows(),original);
 const shot=()=>p.evaluate(()=>document.querySelector("#face").toDataURL());
 const unplugged=await shot();
 await p.click("#chargePreview");
 assert((await shot())!==unplugged);
 await p.select("#symbolTheme","off");
 await p.waitForFunction(()=>document.getElementById("chargePreview").hidden);
 assert.equal(await saveRows(),original);
 await p.click("#btnUndo");
 await p.waitForFunction(()=>CorosFaceStudio.state.symbolTheme==="plain"&&!document.querySelector("#chargePreview").hidden);
 await p.click("#btnRedo");
 await p.waitForFunction(()=>CorosFaceStudio.state.symbolTheme==="off"&&document.querySelector("#chargePreview").hidden);
 assert.equal(await saveRows(),original);
 console.log("PACE 3 and text-only default, on/off, charging, undo and redo passed.");
 const load=id=>p.evaluate(id=>CorosFaceStudio.loadPreset(id),id);
 for(const id of [...pairs,"nikeHybrid"]){
   const selector='#nikeCards [data-preset="'+id+'"]';
   await p.$eval(selector,el=>el.scrollIntoView({block:"center"}));
   await p.click(selector);
   await p.waitForFunction(id=>CorosFaceStudio.state.dialId===id&&!document.querySelector("#loader.on"),{},id);
   assert.deepEqual(await p.$$eval('#nikeCards [aria-pressed="true"]',els=>els.map(el=>el.dataset.preset)),[id]);
   const heights=await p.evaluate(()=>{
     const a=CorosFaceStudio,s=a.state;
     return s.scene.elements.filter(e=>e.kind==="timeDigit").map(el=>{
       const visibility=Object.fromEntries(s.scene.elements.map(e=>[e.id,e===el]));
       const cv=a.renderTreeToCanvas(s.scene,{time:{...s.time,hour:20,minute:8},visibility,styleOverrides:s.styleOverrides});
       const data=cv.getContext("2d").getImageData(0,0,240,240).data;
       let top=240,bottom=0;
       for(let i=0;i<240*240;i++)if(data[i*4+3]>=96){top=Math.min(top,i/240|0);bottom=Math.max(bottom,i/240|0);}
       return bottom-top+1;
     });
   });
   assert.equal(heights.length,4);
   const small=id.endsWith("Small");
   const target=small?sizes[id.slice(0,-5)]:80;
   assert(heights.every(h=>Math.abs(target-h)<=2),id+" "+heights);
   if(id!=="nikeHybrid"){
     const label=await p.$eval(selector,b=>b.getAttribute("aria-label"));
     assert(label.endsWith(small?"小字":"大字"));
     assert.equal(await p.$eval("#sampleTag",el=>el.textContent),label);
   }
   await p.screenshot({path:out+id+".png"});
 }
 await p.click("#browseDials");
 await p.waitForSelector("#gallery[open] #dialCards[data-group=nike]");
 assert.deepEqual(await p.$$eval('#dialCards [data-group="nike"]',els=>els.filter(e=>!e.hidden).map(e=>e.dataset.dial).sort()),[...cards].sort());
 await p.click('#dialCards [data-dial="nikeGlobeSmall"]');
 await p.waitForFunction(()=>CorosFaceStudio.state.dialId==="nikeGlobeSmall"&&!document.querySelector("#loader.on"));
 assert.equal(await p.$eval('#nikeCards [aria-pressed="true"]',b=>b.dataset.preset),"nikeGlobeSmall");
 console.log("All 20 Nike thumbnails are directly selectable. Large digits are 80 px and the small layouts retain 60, 64 and 46 px.");
 const corner=()=>p.evaluate(()=>{
   const a=CorosFaceStudio,s=a.state;
   const cv=a.renderTreeToCanvas(s.scene,{backdrop:true,visibility:s.visibility,styleOverrides:s.styleOverrides});
   return [...cv.getContext("2d").getImageData(5,5,1,1).data];
 });
 await load("serif");
 assert.deepEqual(await corner(),[0,0,0,255]);
 await p.click("#blackMode");
 assert.deepEqual(await corner(),[11,52,71,255]);
 await p.click("#blackMode");
 await p.evaluate(()=>{
   const r=document.querySelector("#blackThreshold");
   r.value=18;r.dispatchEvent(new Event("input"));r.dispatchEvent(new Event("change"));
 });
 assert.deepEqual(await corner(),[11,52,71,255]);
 assert.equal(await p.evaluate(()=>CorosFaceStudio.state.bg.color),"#0B3447");
 await p.click("#btnUndo");
 await p.waitForFunction(()=>CorosFaceStudio.state.blackThreshold===32);
 assert.deepEqual(await corner(),[0,0,0,255]);
 console.log("Black mode threshold, original colour and undo passed.");
 const counts=await p.evaluate(async()=>{
   const a=CorosFaceStudio,s=a.state,check=(ok,msg)=>{if(!ok)throw Error(msg);};
   const counts={text:0,icons:0,nike:0,pixel:0,nothing:0};
   for(const d of a.dials){
     if(d.id==="activity")continue;
     await a.loadPreset(d.id);
     check(!s.scene.elements.some(el=>el.kind==="progressArc"),d.id+" progress arc");
     check(s.scene.width===240&&s.blackMode,d.id+" settings");
     const form=document.querySelector("#symbolTheme");
     const off=s.symbolTheme==="off";
     check(form.value===s.symbolTheme&&document.getElementById("chargePreview").hidden===off,d.id+" controls");
     check(!s.scene.element("batteryIcon")&&!s.scene.element("complicationIcon"),d.id+" unexpected built-in sprite");
     const id=d.id.match(/^(nike|pixel|nothing)/)?.[1];
     if(id)counts[id]++;
     counts[off?"text":"icons"]++;
     if(!id&&d.id!=="offset")check(off,d.id+" should be text only");
     const rects=JSON.stringify(s.configByTree);
     const view=()=>a.renderTreeToCanvas(s.scene,{backdrop:true,values:s.values,time:s.time,styleOverrides:s.styleOverrides,visibility:s.visibility}).toDataURL();
     const preview=view();
     await a.setSymbolTheme(off?"auto":"off");
     check(preview!==view(),d.id+" toggle had no effect");
     await a.setSymbolTheme(off?"off":"auto");
     check(rects===JSON.stringify(s.configByTree)&&preview===view(),d.id+" layout drift");
   }
   return counts;
 });
 assert.deepEqual(counts,{text:38,icons:17,nike:20,pixel:10,nothing:9});
 console.log("No animated progress arcs. Each preset can switch icons and restore all four sizes.",counts);
 await load("pixelList");
 await p.waitForSelector("#pixelCards button",{visible:true});
 await p.screenshot({path:out+"side.png"});
 const result=await p.evaluate(async()=>{
   const a=CorosFaceStudio,s=a.state,CW=CorosWatchface;
   const check=(ok,msg)=>{if(!ok)throw Error(msg);};
   await a.loadPreset("stripe");
   a.selectLayers(["complication:0"]);a.moveBy(2,1);
   const rect=a.elementBounds("complication:0");
   await a.setSymbolTheme("round");await a.setSymbolTheme("off");
   check(JSON.stringify(rect)===JSON.stringify(a.elementBounds("complication:0")),"manual offset lost");
   await a.loadPreset("pixelList");
   await a.setSlotOptions(["heartRate","calories","steps","battery","floors","elevation","temperature"],"heartRate");
   await a.setSymbolTheme("matrix");
   const saved=new File([JSON.stringify(a.portableProject())],"symbols.faceproject.json");
   check(await a.loadProjectFile(saved),"load saved project");
   check(s.symbolTheme==="matrix"&&s.blackMode&&s.scene.width===240,"saved settings");
   await a.openExportDialog();await a.runExport(false);
   const {verify,input}=s.exportCtx;
   check(verify.ok&&input.plan.unexportable.length===0,"bad archive: "+verify.summary);
   let tested=0;
   for(const {dir} of s.pkg.resolutions)for(const id of a.availableSlots()){
     const scene=await CW.buildScene(verify.pkg,dir,{complication:id});
     const icon=scene.element("complicationIcon");
     const expected=input.symbols[dir][id==="battery"?"slotBattery":"slot"];
     check(icon?.valueSource.id===id,dir+" missing "+id);
     check(icon.bounds.x===expected.x&&icon.bounds.y===expected.y&&icon.bounds.w===expected.size,dir+" wrong placement "+id);
     check(scene.element("batteryIcon").stateFolder.files.length===12,"missing battery levels");
     tested++;
   }
   return tested;
 });
 assert.equal(result,28);
 // The selected type size is independent of the screen resolution. A later
 // switch to a larger watch must not replace the stored layout or its grid.
 await p.evaluate(async ids=>{
   const a=CorosFaceStudio,s=a.state;
   for(const id of ids){
     await a.loadPreset(id);
     await a.switchTree(s.pkg.resolutions.find(r=>r.width===280).dir);
     const view=()=>a.renderTreeToCanvas(s.scene,{backdrop:true,time:s.time,values:s.values,
       styleOverrides:s.styleOverrides,visibility:s.visibility}).toDataURL();
     const before=view();
     const project=new File([JSON.stringify(a.portableProject())],id+".faceproject.json");
     if(!await a.loadProjectFile(project)||s.dialId!==id||s.scene.width!==280||s.bg.pattern!==id||view()!==before)
       throw Error(id+" layout changed on 280 px project reload");
   }
 },pairs);
 console.log("Both sizes of Globe, Coral and Compact survive save and reload at 280 px.");
 assert.deepEqual(errors,[]);
 console.log("Saved project, custom theme and 7 linked icons in all four sizes passed.");
}finally{await b.close()}
