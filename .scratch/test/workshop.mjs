import {strict as assert} from 'node:assert';
import puppeteer from 'puppeteer-core';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {mkdirSync,writeFileSync} from 'node:fs';
const root=new URL('../../',import.meta.url),out=fileURLToPath(new URL('out/workshop/',import.meta.url));
mkdirSync(out,{recursive:true});
const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",headless:true});
try{
 const page=await browser.newPage(),errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 await page.setViewport({width:1440,height:900});
 await page.goto(process.argv[2]?pathToFileURL(process.argv[2]).href:new URL('coros-face-studio.html',root).href);
 await page.evaluate(()=>CorosFaceStudio.ready);
 await page.waitForFunction(()=>CorosFaceStudio.state.zoom!==1);
 const data=await page.evaluate(async()=>{
   const a=CorosFaceStudio,s=a.state;
   const result={};
   for(const r of s.pkg.resolutions){
     await a.switchTree(r.dir);
     const groups={};
     const digits=s.scene.elements.filter(e=>e.kind==="timeDigit");
     const w=r.width;
     const draw=(ids,time={hour:10,minute:0,day:25,month:12,weekdayIndex:4})=>{
       const cv=a.renderTreeToCanvas(s.scene,{time,values:{battery:"82",calories:"534"},styleOverrides:s.styleOverrides,
         visibility:Object.fromEntries(s.scene.elements.map(el=>[el.id,ids.includes(el.id)]))});
       const frame=cv.getContext('2d').getImageData(0,0,w,w).data;
       let minY=w,maxY=0,minX=w,maxX=0,edge=0,count=0;
       for(let i=3;i<frame.length;i+=4){
         if(frame[i]<96)continue;
         const p=i>>2,x=p%w,y=Math.floor(p/w);
         minX=Math.min(x,minX);maxX=Math.max(maxX,x);minY=Math.min(y,minY);maxY=Math.max(maxY,y);
         edge=Math.max(edge,Math.hypot(x+.5-w/2,y+.5-w/2));
         count++;
       }
       return {height:maxY-minY+1,cy:(maxY+minY+1)/2,edge,count,x:minX,x1:maxX};
     };
     for(const id of ['weekday','dateDay','dateMonth','metric:battery','complication:0'])groups[id]=draw([id]);
     const times=[];
     for(const [hour,minute] of [[10,0],[12,22],[23,58],[22,22],[20,8],[11,11]]){
       const each=digits.map(el=>draw([el.id],{hour,minute}));
       const all=draw(digits.map(el=>el.id),{hour,minute});
       times.push({overlap:each.some((g,i)=>i&&g.x<=each[i-1].x1),margin:w/2-all.edge,height:all.height/w});
     }
     result[w]={groups,times,cssWidth:document.querySelector('#face').getBoundingClientRect().width};
   }
   return result;
 });
 assert.equal(new Set(Object.values(data).map(r=>r.cssWidth)).size,1);
 for(const [width,{times,groups}] of Object.entries(data)){
   const heights=Object.values(groups).map(g=>g.height);
   assert(Math.max(...heights)-Math.min(...heights)<=1,JSON.stringify(groups));
   assert(times.every(t=>!t.overlap&&t.margin>0&&Math.abs(t.height-.36)<.012),JSON.stringify(times));
   assert(Math.abs(groups.weekday.cy-groups.dateMonth.cy)<=.5);
   assert(Math.abs(groups.weekday.cy+groups['metric:battery'].cy-Number(width))<=1);
   console.log(width,'px, upper/lower ink heights',heights,'minimum circular margin',Math.min(...times.map(t=>t.margin)).toFixed(1));
 }
 writeFileSync(out+'metrics.json',JSON.stringify(data,null,2));
 await page.click('#btnDials');await page.waitForSelector('#gallery[open]');
 assert.equal(await page.$$eval('.dialTile:not([hidden])',els=>els.length),8);
 assert(await page.$('.dialTile[data-dial="activity"]:not([hidden])'));
 await (await page.$('#gallery')).screenshot({path:out+'gallery.png'});
 await page.click('#dialGroups [data-group="inspired"]');
 assert.deepEqual(await page.$$eval('.dialTile:not([hidden])',els=>els.map(b=>b.dataset.dial)),['duo','ember','dash','serif','press','chisel','mist','candy','mosaic']);
 await (await page.$('#gallery')).screenshot({path:out+'inspired.png'});
 const fonts=await page.evaluate(()=>CorosWatchface.dialFontNames.map(fontFamily=>{
   const glyphs=Array.from({length:10},(_,n)=>CorosWatchface.renderTextCell(String(n),72,120,
     {fontFamily,fontWeight:700,color:'#FFFFFF'},{fixedTime:true}));
   return [new Set(glyphs.map(cv=>cv.toDataURL())).size,glyphs.every(cv=>{
     const pixels=cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data;
     return pixels.some((v,i)=>i%4===3&&v>127);
   })];
 }));
 assert.equal(fonts.length,10+await page.evaluate(()=>Object.values(window.DialSeries?.fonts||{}).filter(f=>!f.internal).length));
 for(const result of fonts)assert.deepEqual(result,[10,true]);
 await page.click('#dialGroups [data-group="classic"]');
 await page.click('[data-dial="offset"]');await page.waitForFunction(()=>CorosFaceStudio.state.dialId==='offset'&&!document.querySelector('#loader.on'));
 await page.click('#btnUndo');await page.waitForFunction(()=>CorosFaceStudio.state.dialId==='stripe');
 assert.equal(await page.$eval('#patternPanel',p=>p.open),false);
 assert.equal(await page.$eval('#inspiration',p=>p.open),true);
 await page.click('#inspirationTabs [data-set="inspired"]');
 await page.waitForSelector('#inspiredCards button',{visible:true});
 assert.equal(await page.$$eval('#inspiredCards button',els=>els.length),9);
 const choose=async id=>{
   await page.click('#inspiredCards [data-preset="'+id+'"]');
   await page.waitForFunction(id=>CorosFaceStudio.state.dialId===id&&!document.querySelector('#loader.on'),{},id);
 };
 const colors=()=>page.evaluate(()=>{
   const {styleOverrides,bg}=CorosFaceStudio.state;
   return {bg,styles:Object.fromEntries(Object.entries(styleOverrides).map(([k,v])=>[k,v.color]))};
 });
 const stripe=await colors();
 const pairs=new Set();
 const swatches=await page.$$('#colorSets button');
 assert.equal(swatches.length,8);
 for(const button of swatches){
   await button.click();
   const {bg,styles}=await colors();
   assert.equal(bg.pattern,'facets');
   const hour=styles['timeDigit:hours.high'],minute=styles['timeDigit:minutes.high'];
   assert.notEqual(hour,minute);
   assert.equal(styles['metric:battery'],hour);
   assert.equal(styles.weekday,minute);
   pairs.add(hour+minute);
   assert.equal(await button.evaluate(b=>b.getAttribute('aria-pressed')),'true');
   assert.equal(await page.$$eval('#colorSets .chosen',els=>els.length),1);
 }
 assert.equal(pairs.size,swatches.length);
 await page.click('#resetColors');
 assert.deepEqual(await colors(),stripe);
 await choose('ember');
 const ember=await colors();
 await page.click('#colorSets [aria-label="薄荷"]');
 const mint=await colors();
 assert.equal(mint.bg.color,'#001716');
 for(const id of ['timeDigit:hours.low','timeDigit:hours.high','metric:battery','complication:0'])assert.equal(mint.styles[id],'#C3FFF3');
 for(const id of ['timeDigit:minutes.low','timeDigit:minutes.high','weekday','dateMonth','dateDay'])assert.equal(mint.styles[id],'#38F1BC');
 await page.screenshot({path:out+'sidebar.png'});
 await page.click('#dial-small input[type=text]',{count:3});
 await page.keyboard.type('FF8833');await page.keyboard.press('Enter');
 assert.equal((await colors()).styles['metric:battery'],'#FF8833');
 assert.equal((await colors()).styles['timeDigit:hours.low'],'#C3FFF3');
 await page.click('#btnUndo');await page.waitForFunction(()=>CorosFaceStudio.state.styleOverrides['metric:battery'].color==='#C3FFF3');
 assert.deepEqual(await colors(),mint);
 await page.click('#resetColors');
 assert.deepEqual(await colors(),ember);
 await choose('press');
 const press=await colors();
 await page.click('#colorSets [aria-label="冰川"]');
 const ice=await colors();
 assert.equal(ice.bg.pattern,'press');
 assert.equal(ice.bg.ink,'#D6F6FF');assert.equal(ice.bg.accent,'#54BFFF');
 assert.equal(ice.styles['timeDigit:hours.low'],'#070305');
 await page.click('#resetColors');
 assert.deepEqual(await colors(),press);
 await page.evaluate(()=>CorosFaceStudio.loadPreset('stripe'));
 await page.click('#patternPanel summary');
 await page.waitForFunction(()=>!!document.querySelector('#patterns button')?.style.backgroundImage);
 const patterns=['eclipse','ridge','wave','orbit','facets','contour','meteor','dunes','dots','aurora','globe','fan','neon','indices','bands','sprint','panels','cut','press'];
 assert.deepEqual(await page.$$eval('#patterns button',els=>els.map(b=>b.dataset.pattern)),patterns);
 const thumbnails=()=>page.$$eval('#patterns button',els=>els.map(b=>b.style.backgroundImage));
 const mono=await thumbnails();
 assert.equal(new Set(mono).size,patterns.length);
 for(const key of patterns){
   await page.click('[data-pattern="'+key+'"]');
   assert.equal(await page.evaluate(()=>CorosFaceStudio.state.bg.pattern),key);
   assert.equal(await page.$eval('#patterns [aria-pressed=true]',b=>b.dataset.pattern),key);
 }
 await page.click('[data-tones="2"]');await page.click('[data-ink="#1766DA"]');
 const duo=await thumbnails();
 assert.equal(new Set(duo).size,patterns.length);
 assert(duo.every((tile,i)=>tile!==mono[i]));
 const bg=await page.evaluate(()=>CorosFaceStudio.state.bg);
 assert.equal(bg.tones,2);assert.equal(bg.accent,'#32EAD9');
 await page.screenshot({path:out+'color.png'});
 await page.click('#btnUndo');await page.waitForFunction(()=>CorosFaceStudio.state.bg.ink!=='#1766DA');
 await page.click('#btnUpload');await page.waitForSelector('#corosUpload[open]');
 assert.equal(await page.$('#corosUpload form'),null);
 await page.evaluate(()=>document.querySelector('#corosUpload').close());
 await choose('press');
 await page.click('#colorSets [aria-label="冰川"]');
 const verified=await page.evaluate(async()=>{
   const a=CorosFaceStudio;
   const f=new File([JSON.stringify(a.portableProject())],'recolor.faceproject.json');
   if(!await a.loadProjectFile(f))throw Error('Reopen failed');
   await a.openExportDialog();
   await a.runExport(false);
   const {verify,input}=a.state.exportCtx;
   return {ok:verify.ok,limitations:input.plan.unexportable.length};
 });
 assert.deepEqual(await colors(),ice);
 assert.deepEqual(verified,{ok:true,limitations:0});
 assert.deepEqual(errors,[]);
 console.log('Gallery, preset undo, backgrounds, two tones, colour undo and offline upload guidance passed.');
}finally{await browser.close();}
