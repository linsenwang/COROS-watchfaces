// Local, non-interactive entry point. Uses the editor's renderer and exporter.
import {createRequire} from "node:module";
import {parseArgs} from "node:util";
import {existsSync,readFileSync,mkdirSync,writeFileSync} from "node:fs";
import {basename,join} from "node:path";
const {values:args}=parseArgs({options:{
  preset:{type:"string"},source:{type:"string"},project:{type:"string"},edit:{type:"string"},
  out:{type:"string"},export:{type:"boolean"},help:{type:"boolean"}
}});
if(args.help){
  console.log("node face.mjs [--preset red] [--source face.zip] [--project file.json] [--edit changes.json] [--out new-folder] [--export]");
  process.exit(0);
}
if(args.export&&!args.out)throw Error("Specify --out for ZIP export");
const require=createRequire(new URL(".scratch/package.json",import.meta.url));
const {default:puppeteer}=await import(require.resolve("puppeteer-core"));
const config=args.edit?JSON.parse(readFileSync(args.edit,"utf8")):{};
const files=[args.source,args.project].filter(Boolean).map(path=>({name:basename(path),data:readFileSync(path,"base64")}));
if(args.out&&existsSync(args.out))throw Error("Choose a new output directory to preserve previous versions");
const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"});
try{
  const page=await browser.newPage();
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.goto(new URL("coros-face-studio.html",import.meta.url).href);
  const result=await page.evaluate(async({config,files,args})=>{
    const a=window.CorosFaceStudio, s=a.state, CW=window.CorosWatchface;
    await a.ready;
    function check(v,msg){if(!v)throw Error(msg);}
    const messages=[];
    if(args.preset){
      check(!files.length,"Use --preset or an input file");
      await a.loadPreset(args.preset);
    }
    for(const {name,data} of files){
      const f=new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],name);
      if(/\.json$/i.test(name)){
        const d=JSON.parse(await f.text());
        if(d.format==="coros-face-studio-project"){
          check(d.sourceZip||args.source||String(d.face.templateId)==="260515","Missing matching source archive");
          check(await a.loadProjectFile(f),"Cannot open "+name);
        }else{
          check(d.format==="coroslink-watchface-project"&&args.source,"CorosLink JSON requires --source");
          await a.handleProjectFiles([f]);
        }
      }else check(await a.openFile(f),"Cannot load "+name);
      if(s.importCtx){
        check(String(s.importCtx.proj.sourceTemplateId)===String(s.info.o_template_id),"CorosLink template mismatch");
        s.importCtx.bgChoice="project";
        messages.push(await a.applyCorosLinkImport(s.importCtx.proj));
        s.importCtx=null;
      }
    }
    check(s.scene,"No watchface");
    const fields=(o,allowed)=>Object.keys(o).forEach(k=>check(allowed.includes(k),"Unknown setting "+k));
    const color=v=>check(/^#[0-9a-f]{6}$/i.test(v),"Invalid color "+v);
    fields(config,["width","slot","preview","background","time","values","layers","timeRow","blackMode","blackThreshold","symbolTheme"]);
    if(config.symbolTheme!=null){
      check(typeof config.symbolTheme==="string"&&Object.hasOwn(DialSymbols.names,config.symbolTheme),"Invalid symbolTheme");
      check(config.symbolTheme==="off"||a.dials.find(d=>d.id===s.dialId)?.symbols,"Use a built-in dial to change the icons");
      await a.setSymbolTheme(config.symbolTheme);
    }
    if(config.blackMode!=null){
      check(typeof config.blackMode==="boolean","blackMode must be a boolean");
      s.blackMode=config.blackMode;
    }
    if(config.blackThreshold!=null){
      check(Number.isInteger(config.blackThreshold)&&config.blackThreshold>=5&&config.blackThreshold<=60,"Specify blackThreshold from 5 to 60");
      s.blackThreshold=config.blackThreshold;
    }
    if(config.width){
      const r=s.pkg.resolutions.find(r=>r.width===config.width);
      check(r,"Unknown resolution");await a.switchTree(r.dir);
    }
    if(config.slot)await a.setSlotOptions(config.slot,config.preview||config.slot[0]);
    else if(config.preview)await a.previewSlot(config.preview);
    if(config.background){
      const b=config.background;
      fields(b,["mode","color","from","to","angle","pattern","tones","ink","accent"]);
      check(["none","color","gradient","pattern"].includes(b.mode),"Unsupported background");
      if(b.mode==="color")color(b.color);
      if(b.mode==="pattern"){
        check(b.pattern==="activity"||Object.hasOwn(DialPatterns.names,b.pattern)||Object.hasOwn(DialPatterns.special,b.pattern),"Invalid pattern");
        check([1,2].includes(b.tones),"Use 1 or 2 tones");
        color(b.ink);if(b.tones===2||b.accent!=null)color(b.accent);
      }
      if(b.mode==="gradient"){color(b.from);color(b.to);check(Number.isFinite(b.angle),"Specify gradient angle");}
      s.bg={...s.bg,...b};a.loadBgImage();
    }
    if(config.time){
      const limits={hour:[0,23],minute:[0,59],second:[0,59],month:[1,12],day:[1,31],weekdayIndex:[0,6]};
      fields(config.time,Object.keys(limits));
      for(const [k,v] of Object.entries(config.time))check(Number.isInteger(v)&&v>=limits[k][0]&&v<=limits[k][1],"Bad "+k);
      s.live=false;Object.assign(s.time,config.time);
    }
    Object.assign(s.values,config.values||{});
    for(const op of config.layers||[]){
      fields(op,["target","dx","dy","visible","style","center","spacing"]);
      const ids=op.target==="time"?s.scene.elements.filter(el=>el.kind==="autoTime"||["hours","minutes"].includes(el.partId)).map(el=>el.id):
        op.target==="date"?["weekday","dateMonth","dateDay"].filter(id=>s.scene.element(id)): [].concat(op.target);
      check(ids.length&&ids.every(id=>s.scene.element(id)),"Unknown target "+op.target);
      a.selectLayers(ids);
      if(op.spacing!=null){
        check(op.target==="time"&&Number.isInteger(op.spacing),"Use integer spacing on time");
        a.spaceTimeDigits(op.spacing);
      }
      if(op.style){
        fields(op.style,["fontFamily","fontWeight","fontStyle","scale","color","batteryRing"]);
        if("batteryRing" in op.style){
          check(op.target==="metric:battery","batteryRing requires the fixed battery layer");
          if(op.style.batteryRing!=null){
            color(op.style.batteryRing);
            check(CW.supportsBatteryRing(s.scene),"No independent 12-frame battery folder");
          }
        }
        if(op.style.color!=null)color(op.style.color);
        if(op.style.scale!=null)check(Number.isFinite(op.style.scale)&&op.style.scale>=.2&&op.style.scale<=4,"Invalid scale");
        for(const k of Object.keys(op.style))if(k!=="batteryRing")check(ids.every(id=>a.caps(s.scene.element(id))[k.startsWith("font")?"font":k].ok),"Unsupported "+k+" for "+op.target);
        a.styleAll(op.style);
      }
      if(op.dx!=null||op.dy!=null||op.center){
        check(ids.every(id=>a.caps(s.scene.element(id)).move.ok),"Cannot move "+op.target);
        if(op.center){
          check(["x","y","both"].includes(op.center),"Bad center");
          if(op.center!=="y")a.alignSelection("centerFace");
          if(op.center!=="x")a.alignSelection("middleFace");
        }
        const dx=op.dx??0,dy=op.dy??0;
        check(Number.isFinite(dx)&&Number.isFinite(dy),"Invalid coordinates");
        if(dx||dy)a.moveBy(dx,dy);
      }
      if(op.visible!=null){check(typeof op.visible==="boolean","Invalid visibility");a.visAll(op.visible);}
    }
    if(config.timeRow){
      const {x,y,pitch,extraGap=0}=config.timeRow;
      fields(config.timeRow,["x","y","pitch","extraGap"]);
      check([x,y,pitch].every(v=>Number.isFinite(v)&&v>=0&&v<=1)&&pitch>0,"Use proportional x, y and pitch");
      check(Number.isFinite(extraGap)&&pitch+extraGap>0&&3*pitch+extraGap<=1,"Invalid hour-minute gap");
      a.layoutTimeRow(x,y,pitch,extraGap);
    }
    if(s.bg.mode==="image"&&!s.bgImage){
      for(let i=0;i<100&&!s.bgImage;i++)await new Promise(resolve=>setTimeout(resolve,50));
      check(s.bgImage,"Background did not load");
    }
    if(s.syncAll&&s.edits.some(e=>e.sync&&s.pkg.resolutions.some(r=>r.dir!==e.tree&&!e.appliedTo.includes(r.dir))))await a.applyEditsToOtherTrees();
    a.render();
    const report={name:s.info.m_name,width:s.scene.width,...PaceBlack.settings(s),sizes:s.pkg.resolutions.map(r=>r.width),slot:a.availableSlots(),preview:a.activeSlot(),messages,
      layers:s.scene.elements.map(el=>({id:el.id,name:a.labelCN(el),visible:s.visibility[el.id]??el.defaultVisible!==false,rect:a.paintedRect(el.id),style:s.styleOverrides[el.id]}))};
    const {image:ignored,...bg}=s.bg;
    report.background=bg;report.preset=s.dialId||null;report.presets=a.dials.map(({id,name})=>({id,name}));
    report.symbolTheme=a.dials.find(d=>d.id===s.dialId)?.symbols?s.symbolTheme:"off";
    report.symbolStyle=DialSymbols.choice(a.dials.find(d=>d.id===s.dialId),report.symbolTheme);
    if(!args.out)return {report};
    function preview(sc,values=s.values){
      const cv=a.renderTreeToCanvas(sc,{backdrop:true,time:s.time,values,styleOverrides:s.styleOverrides,visibility:s.visibility});
      const ctx=cv.getContext("2d");ctx.globalCompositeOperation="destination-in";ctx.beginPath();
      ctx.arc(cv.width/2,cv.height/2,Math.min(cv.width,cv.height)/2,0,Math.PI*2);ctx.fill();
      return cv.toDataURL().split(",")[1];
    }
    const previews={"preview":preview(s.scene)};
    if(report.symbolStyle!=="off"&&s.visibility["metric:battery"]!==false)
      previews["preview-charging"]=preview(s.scene,{...s.values,batteryCharging:true});
    if(s.linkedSlot)for(const id of a.availableSlots()){
      const sc=await CW.buildScene(s.pkg,s.tree,{configText:s.configByTree[s.tree],complication:id});
      for(const el of sc.elements)if(s.geometry[s.tree]?.[el.id]&&el.kind==="timeDigit")el.bounds={...s.geometry[s.tree][el.id]};
      previews["preview-"+id]=preview(sc);
      if(id==="heartRate" && sc.lowerDown)previews["preview-missing"]=preview(sc,{...s.values,heartRate:"--"});
    }
    let zip;
    if(args.export){
      await a.openExportDialog();
      check(s.exportCtx,"Export preparation failed");
      await a.runExport(false);
      const {verify,result,input}=s.exportCtx;
      check(result&&verify,"Export failed");
      report.verification={ok:verify.ok,summary:verify.summary,limitations:input.plan.unexportable,slots:{}};
      if(s.linkedSlot && s.visibility["complication:0"]!==false){
        for(const r of s.pkg.resolutions){
          const slots=report.verification.slots[r.width]={};
          for(const id of report.slot){
            const sc=await CW.buildScene(verify.pkg,r.dir,{complication:id});
            const el=sc.element("complication:0");
            check(el?.valueSource.id===id&&el.font,"Missing "+id+" in "+r.dir);
            slots[id]=el.bounds;
          }
          check(new Set(Object.values(slots).map(v=>JSON.stringify(v))).size===1,"Slot misalignment in "+r.dir);
        }
      }
      const parts=[];
      for(let i=0;i<result.bytes.length;i+=32768)parts.push(String.fromCharCode(...result.bytes.subarray(i,i+32768)));
      zip=btoa(parts.join(""));
    }
    return {report,previews,project:a.portableProject(),zip};
  },{config,files,args});
  if(errors.length)throw Error(errors.join("\n"));
  if(args.out){
    mkdirSync(args.out,{recursive:true});
    const write=(name,body)=>writeFileSync(join(args.out,name),body,{flag:"wx"});
    write("design.faceproject.json",JSON.stringify(result.project,null,1));
    write("report.json",JSON.stringify(result.report,null,2));
    for(const [key,data] of Object.entries(result.previews))write(key+".png",Buffer.from(data,"base64"));
    if(result.zip)write("watchface.zip",Buffer.from(result.zip,"base64"));
  }
  console.log(JSON.stringify(result.report,null,2));
  if(result.report.verification?.ok===false)process.exitCode=2;
}finally{await browser.close();}
