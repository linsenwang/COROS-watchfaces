import puppeteer from 'puppeteer-core';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const b=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
try{
 const p=await b.newPage();
 await p.goto(pathToFileURL(process.argv[2]||'coros-face-studio.html').href);
 p.on("pageerror",e=>console.error(e.message));
 const paths=process.argv.slice(3);
 const result=await p.evaluate(async files=>{
  const a=CorosFaceStudio,CW=CorosWatchface;await a.ready;
  const check=(ok,msg)=>{if(!ok)throw Error(msg)};
  await a.loadPreset('activity');
  for(const id of ['kcalProgressArc','exerciseProgressArc','metric:battery']){
   a.selectLayers([id]);
   const el=a.state.scene.element(id),key=el.previewKey||'battery';
   const r=document.querySelector(key==='battery'?'#batteryRingPanel input[type=range]':'input[aria-label="'+a.labelCN(el)+'预览"]');
   check(r,id+' slider');
   r.value=key==='exerciseProgress'?65:35;r.dispatchEvent(new Event('input'));
   check(+a.state.values[key]===+r.value,id+' update');
  }
  check(a.state.values.calorieProgress===35,'independent sliders');
  const cv=document.createElement("canvas"),ctx=cv.getContext("2d");
  cv.width=1056;cv.height=392;ctx.fillStyle="#101116";ctx.fillRect(0,0,cv.width,cv.height);
  let count=0,arcs=0,frames=0;
  for(const encoded of files){
   const pkg=await CW.openZip(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer);
   for(const r of pkg.resolutions){
    count++;
    const sc=await CW.buildScene(pkg,r.dir,{complication:'calories'}),icon=sc.element('batteryIcon');
    const test=document.createElement('canvas');test.width=test.height=r.width;const c=test.getContext('2d',{willReadFrequently:true});
    const clear=()=>c.clearRect(0,0,r.width,r.width);
    const box=icon.bounds,images=new Set();
    for(let i=0;i<12;i++){
      clear();icon.draw(c,{values:{batteryCharging:i===0,battery:String((i-1)*10)}});
      const url=test.toDataURL();images.add(url);
      clear();c.drawImage(await pkg.image(icon.stateFolder.files[i].path),box.x,box.y);
      check(test.toDataURL()===url,'battery frame '+i+' at '+r.width);
      frames++;
    }
    check(images.size===12,'distinct frames');
    if(!sc.element('kcalProgressArc'))continue;
    for(const id of ['kcalProgressArc','exerciseProgressArc']){
      const el=sc.element(id),s=el.spec;
      check(s.cx+s.rx+s.thickness/2<r.width,'no clipping');
      for(const pct of [0,25,100]){
        clear();el.draw(c,{values:{calorieProgress:100-pct,exerciseProgress:100-pct,[el.previewKey]:pct}});
        const pixels=c.getImageData(0,0,r.width,r.width).data;
        let area=0;for(let i=3;i<pixels.length;i+=4)area+=pixels[i]/255;
        check(Math.abs(area/(2*Math.PI*s.rx*s.thickness)-pct/100)<.018,'arc '+id+' '+pct);
      }
      arcs++;
    }
    if(r.width!==800)continue;
    for(const [i,[hour,minute,calorieProgress,exerciseProgress,battery]] of [[8,10,12,0,94],[14,32,63,80,72],[20,15,100,100,60]].entries()){
      const t=a.renderTreeToCanvas(sc,{backdrop:null,time:{hour,minute,day:25,month:12,weekdayIndex:4},values:{battery:String(battery),calories:String(Math.round(calorieProgress*7.5)),calorieProgress,exerciseProgress}});
      ctx.save();ctx.translate(i*340+38,24);ctx.imageSmoothingQuality='high';
      ctx.font="500 20px 'PingFang SC'";ctx.fillStyle="#E1E3EA";ctx.textAlign='center';ctx.fillText('消耗 '+calorieProgress+'%   ·   锻炼 '+exerciseProgress+'%',150,340);
      ctx.beginPath();ctx.arc(150,150,150,0,Math.PI*2);ctx.clip();ctx.drawImage(t,0,0,300,300);ctx.restore();
    }
   }
  }
  return {count,arcs,frames,url:cv.toDataURL().split(',')[1]};
 },paths.map(d=>readFileSync(d,'base64')));
 const {url,...stats}=result;console.log(stats);
 if(paths.length&&(!stats.arcs||stats.count!==4*paths.length))throw Error('incomplete ZIP test');
 if(stats.arcs)mkdirSync(new URL('out/',import.meta.url),{recursive:true});
 if(stats.arcs)writeFileSync(new URL('out/activities.png',import.meta.url),Buffer.from(url,'base64'));
}finally{await b.close()}
