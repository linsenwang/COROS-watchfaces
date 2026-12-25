// Native hour and minute hands use a centred sprite and a quadrant of
// six-degree frames, as in the local LARGE template. The dial owns only the
// stationary indices. No preview time, date or sensor value is artwork.
window.NikeHands=(()=>{
  const black="#000000",white="#FFFFFF",volt="#DEFF00",orange="#FF572B";
  const face="工坊疾速";
  const bg=(pattern,ink,accent)=>({mode:"pattern",pattern,tones:2,ink,accent});
  const base={
    family:"Analog",hands:true,smallFont:face,smallWeight:700,smallScale:1.24,
    top:.096,date:.917,calendarGap:.92,dayGap:.18,
    centers:{battery:[.377,.096],slot:[.624,.096]},
    symbols:{battery:[274,96,53,"ink"],slot:[488,96,54,"ink"]},
    small:white,dateColor:white
  };
  const compactHands={center:[.618,.5],hour:.231,minute:.334};
  const compact={
    ...base,family:"Compact",smallScale:1.09,
    centers:{weekday:[.153,.273],month:[.095,.346],day:[.189,.346],
      battery:[.139,.522],slot:[.155,.698]},
    symbols:{battery:[139,444,68,"accent"],slot:[155,620,68,"accent"]}
  };
  const dials=[
    {...base,id:"nikeAnalog",name:"劲速指针",bg:bg("nikeAnalog",volt,white)},
    {...base,id:"nikeAnalogDots",name:"点刻指针",bg:bg("nikeAnalogDots","#D1D6D8",volt),
      small:volt,dateColor:volt},
    {...base,id:"nikeAnalogQuarter",name:"四点指针",bg:bg("nikeAnalogQuarter","#FF4466",white)},
    {...base,id:"nikeAnalogEven",name:"偶数指针",bg:bg("nikeAnalogEven","#67DEFF",white)},
    {...compact,id:"nikeCompact",name:"紧凑数字 · 大字",shortName:"紧凑 · 大字",hands:false,bg:bg("nikeCompact","#D4DADC",orange),
      font:face,weight:700,scale:3.12,hour:black,minute:black,
      digits:[[.46,.322],[.714,.322],[.46,.678],[.714,.678]]},
    {...base,id:"nikeCompactSmall",name:"紧凑数字 · 小字",shortName:"紧凑 · 小字",family:"Compact",hands:false,
      bg:bg("nikeCompactSmall","#D4DADC",orange),smallScale:1.34,top:.816,
      centers:{weekday:[.184,.322],month:[.114,.414],day:[.228,.414],
        battery:[.374,.816],slot:[.649,.816]},
      symbols:{battery:[250,816,62,"accent"],slot:[496,816,62,"accent"]},
      font:face,weight:700,scale:1.79,hour:black,minute:black,
      digits:[[.511,.312],[.662,.312],[.586,.512],[.737,.512]]},
    {...compact,id:"nikeCompactAnalog",name:"紧凑指针",hands:compactHands,
      bg:bg("nikeCompactAnalog",volt,white),small:volt},
    {...compact,id:"nikeCompactWind",name:"紧凑风衣",hands:compactHands,
      bg:bg("nikeCompactWind","#FFA600","#FFE095"),small:"#FFA600"},
    {...base,id:"nikeHybridAnalog",name:"混合指针",family:"Hybrid",
      bg:bg("nikeHybridAnalog","#FF683D",white),small:black,dateColor:black,top:.103,date:.894,
      smallScale:1.18,calendarGap:.82,
      centers:{battery:[.383,.103],slot:[.64,.103]},
      symbols:{battery:[280,103,57,"small"],slot:[491,103,55,"small"]}}
  ];

  function scheme(pattern,a,b){
    if(!Object.hasOwn(patterns,pattern))return null;
    if(pattern==="nikeHybridAnalog")return {ink:b,accent:white,small:black,dateColor:black};
    return {ink:b,accent:a,hour:black,minute:black,small:a,dateColor:b};
  }

  function disc(ctx,x,y,r,color){
    ctx.beginPath();
    ctx.arc(x,y,r,0,Math.PI*2);
    ctx.fillStyle=color;
    ctx.fill();
  }
  function clear(ctx){
    ctx.fillStyle=black;
    ctx.fillRect(0,0,1000,1000);
  }
  function mark(ctx,x,y,width,color){
    window.DialPatterns.drawMark(ctx,x,y,width,color);
  }
  // Use the same slanted paths as the actual digits in the digital family.
  // A fixed 12 or 10 can be kerned more tightly than two editable cells.
  function index(ctx,n,x,y,height,color){
    const paths=window.NikeNumerals.fonts[face].paths;
    ctx.save();
    ctx.translate(x,y);
    ctx.scale(height/1000,height/1000);
    ctx.translate(-400,-500);
    ctx.fillStyle=color;
    if(n>=10){
      ctx.translate(-352,0);
      ctx.fill(new Path2D(paths[1]),"evenodd");
      ctx.translate(565,0);
    }
    ctx.fill(new Path2D(paths[n%10]),"evenodd");
    ctx.restore();
  }
  function oversized(ctx,ink,accent){
    index(ctx,12,506,278,273,ink);
    index(ctx,9,326,561,273,ink);
    index(ctx,3,679,561,273,ink);
    index(ctx,6,458,721,269,ink);
    mark(ctx,671,769,175,accent);
  }
  function classic(ctx,{ink,accent},step){
    clear(ctx);
    for(let i=0;i<12;i++){
      const t=i*Math.PI/6;
      const numeral=step&&i%step===0;
      const radius=numeral?282:351;
      const x=500+Math.sin(t)*radius,y=500-Math.cos(t)*radius;
      if(numeral)index(ctx,i||12,x,y,step===2?143:158,ink);
      else disc(ctx,x,y,step?10:14,ink);
    }
    mark(ctx,500,step?374:319,step?160:219,accent);
  }
  function ticks(ctx,x,y,r,color,majorLength=19,minorLength=11){
    ctx.save();
    ctx.translate(x,y);ctx.fillStyle=color;
    for(let i=0;i<60;i++){
      const major=i%5===0;
      const width=major?9:5;
      ctx.fillRect(-width/2,-r,width,major?majorLength:minorLength);
      ctx.rotate(Math.PI/30);
    }
    ctx.restore();
  }
  const patterns={
    nikeAnalog(ctx,{ink,accent}){
      clear(ctx);oversized(ctx,ink,accent);
    },
    nikeAnalogDots:(ctx,colors)=>classic(ctx,colors,0),
    nikeAnalogQuarter:(ctx,colors)=>classic(ctx,colors,3),
    nikeAnalogEven:(ctx,colors)=>classic(ctx,colors,2),
    nikeCompact(ctx,{ink,accent}){
      clear(ctx);
      disc(ctx,1015,500,779,ink);
      mark(ctx,583,89,176,accent);
    },
    nikeCompactSmall(ctx,{ink,accent}){
      clear(ctx);
      disc(ctx,618,411,303,ink);
      ticks(ctx,618,411,291,black,30,17);
      mark(ctx,437,461,113,accent);
    },
    nikeCompactAnalog(ctx,{ink,accent}){
      clear(ctx);
      disc(ctx,618,500,374,ink);
      ctx.save();ctx.translate(618,500);ctx.scale(.96,.96);ctx.translate(-500,-500);
      oversized(ctx,black,accent);
      ctx.restore();
    },
    nikeCompactWind(ctx,{ink,accent}){
      clear(ctx);
      disc(ctx,618,500,374,ink);
      ctx.save();ctx.clip();
      ctx.fillStyle=accent;
      ctx.fill(new Path2D("M225 206L618 500 1011 206V0H225Z"));
      ctx.restore();
      mark(ctx,618,274,182,black);
    },
    nikeHybridAnalog(ctx,{ink,accent}){
      clear(ctx);
      disc(ctx,500,500,490,ink);
      ticks(ctx,500,500,481,black);
      oversized(ctx,black,accent);
    }
  };

  // Each bitmap is symmetric about the pivot, including the transparent
  // underside. Size the rotated frames to their own bounds, retaining an
  // even number of pixels on both axes so the origin never drifts by ½px.
  const defaults={center:[.5,.5],hour:.234,minute:.342};
  function handFrame(w,spec,part,angle){
    const t=angle*Math.PI/180;
    const factor=spec.minute/defaults.minute;
    const reach=w*spec[part],body=w*(spec.width??.030*factor),neck=body*.36;
    const border=Math.max(1.2,w*.0052*factor);
    const half=body/2+border+1;
    const cv=document.createElement("canvas");
    cv.width=2*Math.ceil(reach*Math.sin(t)+half);
    cv.height=2*Math.ceil(reach*Math.cos(t)+half);
    const ctx=cv.getContext("2d",{willReadFrequently:true});
    ctx.translate(cv.width/2,cv.height/2);
    ctx.rotate(t);ctx.lineCap="round";
    if(spec.paint){
      spec.paint(ctx,{part,reach,width:body,diameter:w});
      return cv;
    }
    function stroke(from,to,width){
      ctx.beginPath();ctx.moveTo(0,-from);ctx.lineTo(0,-to);
      ctx.lineWidth=width;ctx.stroke();
    }
    for(const extra of [border,0]){
      ctx.strokeStyle=extra?black:white;
      stroke(0,body*1.9,neck+2*extra);
      stroke(body*1.85,reach-body/2,body+2*extra);
    }
    return cv;
  }
  function pivot(w,spec){
    const factor=spec.minute/defaults.minute;
    const r=w*(spec.pivot??.022*factor),cv=document.createElement("canvas");
    const mid=Math.ceil(r+1);
    cv.width=cv.height=mid*2;
    const ctx=cv.getContext("2d");
    if(spec.paint){
      ctx.translate(mid,mid);
      spec.paint(ctx,{part:"pivot",reach:r,width:w*(spec.width??.030*factor),diameter:w});
      return cv;
    }
    disc(ctx,mid,mid,r,black);
    disc(ctx,mid,mid,r*.8,white);
    disc(ctx,mid,mid,r*.5,orange);
    return cv;
  }
  function configure(d,r,patch,geometry,styles){
    const spec={...defaults,...d.hands};
    const [x,y]=spec.center.map(v=>Math.round(v*r.width));
    Object.assign(patch,{
      watchface_time_format:"0",time_center_pos:"{"+x+","+y+"}",
      time_hour_icon:"polygon\\h\\h.png",time_minute_icon:"polygon\\m\\m.png",
      time_second_icon:"",time_center_polygon_icon2:"polygon\\cen.png"
    });
    if(d.digits?.length)return;
    for(const part of ["hour","minute"]){
      for(const place of ["high","low"]){
        const key="time_"+part+"_"+place;
        patch[key+"_pos"]=patch[key+"_font"]="";
        const id="timeDigit:"+part+"s."+place;
        delete geometry[id];delete styles[id];
      }
    }
  }

  // Derive the augmented source from the untouched template. This keeps the
  // ordinary exporter, saved projects and reopened ZIPs on the exact same
  // asset path. Other presets retain the original source byte-for-byte.
  async function extendPackage(base,original,spec){
    const CW=window.CorosWatchface,CX=window.CorosFaceExporter;
    const {entries}=await CW.readZipIndex(original);
    const files=new Map(entries.map(e=>[e.name,{...e,payload:e.rawPayload}]));
    const nameBytes=new TextEncoder();
    for(const tree of base.resolutions){
      // Distinct silhouettes need separate sets of 10 glyphs. The ZIP
      // entries can share the original payload until the exporter bakes it.
      for(const folder of spec.folders){
        if(!/^\d+x\d+$/.test(folder))throw Error("数字文件夹名称无效");
        const from=tree.dir+"/28x47/",to=tree.dir+"/"+folder+"/";
        if(files.has(to))throw Error("数字文件夹已存在 "+to);
        for(const filename of ["",...Array.from({length:10},(_,i)=>"0"+i+".png")]){
          const src=files.get(from+filename);
          if(!src)throw Error("缺少原始字形 "+from+filename);
          const name=to+filename,rawName=nameBytes.encode(name);
          files.set(name,{...src,name,rawName,rawNameCentral:rawName});
        }
      }
      if(!spec.hour)continue;
      const prefix=tree.dir+"/polygon/";
      const stamp=files.get(tree.dir+"/config.txt");
      const add=(path,canvas)=>{
        const name=prefix+path;
        const payload=canvas?Uint8Array.from(atob(canvas.toDataURL().split(",")[1]),c=>c.charCodeAt(0)):new Uint8Array();
        files.set(name,{rawName:nameBytes.encode(name),flags:0,method:0,time:stamp.time,date:stamp.date,
          crc32:CX.crc32(payload),payload,uncompressedSize:payload.length,isDirectory:!canvas});
      };
      for(const [key,part] of [["h","hour"],["m","minute"]]){
        add(key+"/");
        for(let angle=0;angle<90;angle+=6){
          add(key+"/"+key+(angle?String(angle).padStart(2,"0"):"")+".png",
            handFrame(tree.width,spec,part,angle));
        }
      }
      add("cen.png",pivot(tree.width,spec));
    }
    const bytes=await CX.writeZip([...files.values()]);
    return {pkg:await CW.openZip(bytes.buffer),bytes:bytes.buffer};
  }
  const packages=new WeakMap();
  function source(d,base,original){
    if(!packages.has(base)){
      const bytes=original||Uint8Array.from(atob(window.studioDemo.zip),c=>c.charCodeAt(0)).buffer;
      packages.set(base,new Map([["base",{pkg:base,bytes}]]));
    }
    const variants=packages.get(base);
    const folders=[...new Set(d?.digitFolders)].filter(name=>name&&name!=="28x47").sort();
    if(!d?.hands&&!folders.length)return variants.get("base");
    const spec=d.hands?{...defaults,...d.hands,folders}:{folders};
    const key=JSON.stringify([spec.hour,spec.minute,spec.width,spec.pivot,
      spec.paint?(spec.style||d.id):null,folders]);
    if(!variants.has(key)){
      variants.set(key,extendPackage(base,variants.get("base").bytes,spec).catch(e=>{
        variants.delete(key);
        throw e;
      }));
    }
    return variants.get(key);
  }
  async function preview(d,base){
    return (await source(d,base)).pkg;
  }
  async function select(state,d,base){
    const next=await source(d,base,state.pkg===base?state.originalZip:null);
    state.pkg=next.pkg;
    state.originalZip=next.bytes;
  }
  return {dials,patterns,scheme,configure,preview,select};
})();
