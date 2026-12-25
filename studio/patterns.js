// Geometry stays in dial coordinates. Both colour modes work offline, including
// in the export painter, with no pre-rasterised thumbnails in the project.
window.DialPatterns = (() => {
  // The background contains only unfilled tracks. Both active sweeps
  // are separate WFArc records, rendered by the watch.
  function activityRings(width){
    return [["kcal",.460,"0xff3355"],["exercise",.402,"0xaaff00"]].map(([key,r,color])=>({
      key,color,radius:Math.round(width*r),stroke:Math.max(1,Math.round(width*.044))
    }));
  }
  const special=window.DialSeries?.patterns||{};
  function drawMark(ctx,cx,cy,width,color){
    ctx.save();
    ctx.translate(cx-width/2,cy-width*.18);
    ctx.scale(width/100,width/100);
    ctx.fillStyle=color;
    ctx.fill(new Path2D("M11 0C5 14 11 23 25 19L100 0 23 33C8 40 -1 34 0.5 22Q2 12 11 0Z"));
    ctx.restore();
  }
  const names = {
    eclipse:"日蚀", ridge:"叠山", wave:"潮汐", orbit:"轨道", facets:"斜切", contour:"等高线",
    meteor:"流星", dunes:"沙丘", dots:"点阵", aurora:"极光", globe:"经纬", fan:"折扇",
    neon:"边光", indices:"刻度", bands:"条纹", sprint:"疾驰", panels:"模块", cut:"拼色",press:"套印"
  };
  const valid = c => /^#[0-9a-f]{6}$/i.test(c);
  function options(bg) {
    return {
      pattern: bg.pattern==="activity"||Object.hasOwn(names,bg.pattern)||Object.hasOwn(special,bg.pattern) ? bg.pattern : "eclipse",
      tones: bg.tones===2 ? 2 : 1,
      ink: valid(bg.ink) ? bg.ink : "#E33128",
      accent: valid(bg.accent) ? bg.accent : "#FF932D"
    };
  }
  function paint(ctx, w, h, bg) {
    const {pattern,tones,ink,accent} = options(bg);
    const end = tones===2 ? accent : ink;
    ctx.save();
    if(pattern==="activity"){
      ctx.fillStyle="#000000";ctx.fillRect(0,0,w,h);
      for(const {key,radius,stroke} of activityRings(w)){
        ctx.strokeStyle=key==="kcal"?ink:end;ctx.lineWidth=stroke;
        ctx.beginPath();ctx.arc(w/2,h/2,radius,0,2*Math.PI);ctx.stroke();
      }
      ctx.restore();
      return true;
    }
    ctx.scale(w/1000,h/1000);
    if(Object.hasOwn(special,pattern)){
      special[pattern](ctx,{pattern,tones,ink,accent:end});
      ctx.restore();
      return true;
    }
    const gradient = (g, stops) => {
      stops.forEach(([p,c])=>g.addColorStop(p,c));
      return g;
    };
    const fill = color => {ctx.fillStyle=color;ctx.fillRect(0,0,1000,1000);};
    const shade = (a,b) => gradient(ctx.createLinearGradient(0,0,0,1000),[[0,ink+a],[1,end+b]]);
    const path = (d,color,stroke=0) => {
      const p = new Path2D(d);
      if(stroke){ctx.lineWidth=stroke;ctx.strokeStyle=color;ctx.stroke(p);}
      else {ctx.fillStyle=color;ctx.fill(p);}
    };
    fill("#020306");
    fill(shade("18","61"));
    if(pattern==="eclipse"){
      const halo = ctx.createRadialGradient(500,1200,430,500,1200,1000);
      fill(gradient(halo,[[0,ink+"19"],[.1,ink+"64"],[.26,end+"CB"],[.27,end+"FA"],[.28,ink+"99"],[.52,ink+"2b"],[1,"#00000080"]]));
    }else if(pattern==="ridge"){
      const sun=ctx.createRadialGradient(650,380,0,650,380,365);
      fill(gradient(sun,[[0,end+"82"],[1,end+"00"]]));
      ctx.fillStyle=end+"B5";ctx.beginPath();ctx.arc(650,348,105,0,Math.PI*2);ctx.fill();
      path("M0 430 185 314 222 339 340 262 590 424 762 335 821 349 1000 265V1000H0Z",shade("86","C6"));
      path("M0 315 211 438 294 421 510 549 701 405 758 431 1000 273V1000H0Z","#00000055");
      path("M0 562 175 482 318 593 360 587 575 694 830 498 1000 545V1000H0Z",shade("7A","B8"));
      path("M0 555 227 684 335 650 559 789 795 620 1000 704V1000H0Z","#00000086");
      path("M0 632 269 748 497 790 694 767 1000 587V1000H0Z","#0000004A");
    }else if(pattern==="wave"){
      fill(shade("03","58"));
      for(let i=0;i<26;i++){
        const line="M-60 "+(270+i*16)+" C300 "+(460+i*10)+" 560 "+(1000-i*8)+" 1060 "+(215+i*26);
        path(line,shade("5C","BA"),i%5===0?4.5:2.1);
      }
    }else if(pattern==="orbit"){
      ctx.translate(500,500);ctx.rotate(-.59);
      for(let i=0;i<7;i++){
        ctx.beginPath();ctx.ellipse(0,0,660,110+i*54,0,0,Math.PI*2);
        ctx.strokeStyle=gradient(ctx.createLinearGradient(0,-420,0,420),[[0,ink+"DE"],[.45,ink+"29"],[1,end+"BE"]]);
        ctx.lineWidth=i===3?9:3;ctx.stroke();
      }
      ctx.fillStyle=end;ctx.beginPath();ctx.arc(120,267.5,14,0,Math.PI*2);ctx.fill();
    }else if(pattern==="facets"){
      const g=ctx.createLinearGradient(50,900,950,100);
      fill(gradient(g,[[0,ink+"96"],[.3,ink+"2C"],[.7,end+"AF"],[1,end+"03"]]));
      for(let i=-4;i<6;i++){
        const x=i*172;
        const strip=ctx.createLinearGradient(x,900,x+114,990);
        path("M"+x+" 900l720 -960h172l-910 1213h-172Z",gradient(strip,[[0,"#00000000"],[1,"#00000088"]]));
      }
    }else if(pattern==="contour"){
      for(let i=0;i<24;i++){
        ctx.beginPath();
        for(let j=0;j<=180;j++){
          const t=j*Math.PI/90;
          const r=(100+i*28)*(1+.15*Math.sin(3*t+i*.05)+.057*Math.cos(5*t-i*.08));
          ctx.lineTo(355+r*Math.cos(t),650+r*.83*Math.sin(t));
        }
        ctx.closePath();ctx.strokeStyle=shade("C9","AC");ctx.lineWidth=i%4===0?5:2.4;ctx.stroke();
      }
    }else if(pattern==="meteor"){
      fill("#00000076");
      // Fixed positions keep the star field identical at every dial size.
      for(let i=1;i<=94;i++){
        const x=(i*.754877666%1)*1000, y=(i*.569840291%1)*1000;
        ctx.fillStyle=i%3?ink+"9C":end+"DA";
        ctx.beginPath();ctx.arc(x,y,1.6+i%4,0,Math.PI*2);ctx.fill();
      }
      for(const [x,y,len,r] of [[142,360,330,5],[467,274,420,8],[734,302,190,4],[256,610,280,4],[685,752,510,7],[432,890,280,4]]){
        const tail=ctx.createLinearGradient(x,y,x+len,y-len*.72);
        path(`M${x-r} ${y-r}l${len+r} ${-len*.72+r}L${x+r} ${y+r}Z`,
          gradient(tail,[[0,end+"F0"],[.42,ink+"85"],[1,ink+"00"]]));
        ctx.fillStyle=end;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
      }
    }else if(pattern==="dunes"){
      fill(gradient(ctx.createLinearGradient(0,0,820,400),[[0,ink+"1C"],[1,end+"74"]]));
      for(const [edge,x,y] of [
        ["M0 464C350 450 480 70 1000 362",570,205],
        ["M0 318C320 308 535 709 1000 438",252,350],
        ["M0 734C490 780 600 350 1000 392",733,434],
        ["M0 541C385 488 580 924 1000 686",255,577],
        ["M0 952C390 941 669 685 1000 638",820,676]
      ]){
        const slope=ctx.createRadialGradient(x,y,0,x,y,400);
        path(edge+"V1000H0Z","#080508");
        path(edge+"V1000H0Z",gradient(slope,[[0,end+"A6"],[.48,ink+"64"],[1,ink+"0A"]]));
        path(edge,end+"75",4);
      }
    }else if(pattern==="dots"){
      fill("#00000058");
      ctx.fillStyle=gradient(ctx.createLinearGradient(0,0,0,1000),[
        [0,ink+"D0"],[.17,ink+"6C"],[.5,ink+"98"],[.84,end+"54"],[1,end+"BD"]
      ]);
      ctx.beginPath();
      for(let y=0;y<=1000;y+=40){
        for(let x=y%80?20:0;x<=1000;x+=40){
          const phase=y*.011+1.55*Math.cos(x*.005+.6);
          const r=9+7*Math.cos(phase);
          ctx.moveTo(x+r,y);ctx.arc(x,y,r,0,Math.PI*2);
        }
      }
      ctx.fill();
    }else if(pattern==="aurora"){
      fill("#00000086");
      // Clip each glow to the area above the curve, fading towards the sky.
      for(const [curve,color] of [
        ["M-50 430C375 105 486 672 1050 245",ink],
        ["M-50 210C372 895 650 30 1050 395",end],
        ["M-50 858C310 940 685 308 1050 705",ink]
      ]){
        ctx.save();
        ctx.clip(new Path2D(curve+"V-1000H-50Z"));
        for(let i=1;i<=32;i++){
          path(curve,color+(i<5?"22":i<14?"0D":"04"),i*i*.72);
        }
        ctx.restore();
        path(curve,color+"AB",4);
      }
    }else if(pattern==="globe"){
      const grid=shade("DA","BA");
      ctx.translate(628,688);ctx.rotate(-.48);
      const radius=504;
      ctx.beginPath();ctx.arc(0,0,radius,0,Math.PI*2);
      ctx.strokeStyle=grid;ctx.lineWidth=7;ctx.stroke();ctx.clip();
      ctx.lineWidth=3.5;
      ctx.beginPath();
      for(let i=-8;i<=8;i++){
        const t=i*Math.PI/18;
        const d=radius*Math.sin(t), r=radius*Math.cos(t);
        ctx.moveTo(-r,d);ctx.quadraticCurveTo(0,d+150*Math.cos(t)**2,r,d);
        ctx.moveTo(0,-radius);
        ctx.ellipse(0,0,Math.abs(d),radius,0,-Math.PI/2,Math.PI/2,i<0);
      }
      ctx.stroke();
    }else if(pattern==="fan"){
      ctx.translate(390,600);
      const step=Math.PI/10;
      for(let i=0;i<20;i++){
        ctx.rotate(step);
        const fold=ctx.createLinearGradient(0,0,0,175);
        path("M0 0H1000L1000 326Z",gradient(fold,[[0,"#000000B0"],[.66,ink+"74"],[1,end+"BA"]]));
      }
      const shadow=ctx.createRadialGradient(0,0,0,0,0,495);
      ctx.fillStyle=gradient(shadow,[[0,"#000000CF"],[1,"#00000000"]]);
      ctx.fillRect(-500,-500,1000,1000);
    }else if(pattern==="neon"){
      fill("#000000");
      for(const [x,y,c] of [[60,180,ink],[940,820,end]]){
        fill(gradient(ctx.createRadialGradient(x,y,0,x,y,440),[[0,c+"8C"],[.42,c+"26"],[1,c+"00"]]));
      }
    }else if(pattern==="indices"){
      fill("#06080A");
      ctx.translate(500,500);
      for(let i=0;i<60;i++){
        const major=i%5===0;
        ctx.fillStyle=i%15===0?end:major?ink:ink+"91";
        ctx.fillRect(major?-7:-3,-481,major?14:6,major?51:23);
        ctx.rotate(Math.PI/30);
      }
      path("M-26 -407H26L0 -370Z",end);
      for(const y of [-49,49]){
        ctx.beginPath();ctx.arc(0,y,16,0,Math.PI*2);ctx.fillStyle=end;ctx.fill();
      }
      for(const y of [-170,170])path("M-256 "+y+"h512",ink+"52",4);
    }else if(pattern==="bands"){
      ctx.translate(500,500);ctx.rotate(-Math.PI/5);
      ctx.fillStyle="#FFFFFF";ctx.fillRect(-720,-720,1440,1440);
      for(const [y,h,c] of [
        [-720,390,ink],[-330,118,ink+"A8"],[-212,83,ink+"58"],[-129,258,ink+"1C"],
        [129,83,end+"58"],[212,118,end+"A8"],[330,390,end]
      ]){
        ctx.fillStyle=c;ctx.fillRect(-720,y,1440,h);
      }
    }else if(pattern==="sprint"){
      fill("#030603");
      for(let i=0;i<3;i++){
        const x=41+i*104;
        ctx.save();ctx.translate(x,500);
        const streak=gradient(ctx.createLinearGradient(-x,0,355-x,0),[[0,ink],[1,end]]);
        path("M-65 -115H12L90 0 12 115H-65L13 0Z",streak);
        ctx.restore();
      }
    }else if(pattern==="panels"){
      fill("#030508");
      for(const [x,y,w,h,r,c] of [
        [77,303,412,394,80,ink],[511,303,412,394,80,end],
        [273,131,454,135,68,ink],[243,734,514,135,68,end]
      ]){
        ctx.beginPath();ctx.roundRect(x,y,w,h,r);
        ctx.fillStyle=gradient(ctx.createLinearGradient(x,y,x+w,y+h),[[0,c+"60"],[1,c+"20"]]);
        ctx.fill();ctx.lineWidth=3;ctx.strokeStyle=c+"63";ctx.stroke();
      }
    }else if(pattern==="press"){
      fill("#050305");
      path("M74 120Q395 148 800 132L855 500 84 515Z",ink);
      const lower="M150 510Q540 495 934 493L896 872 197 855Z";
      path(lower,end);
      if(tones===1)path(lower,"#FFFFFF70");
    }else if(pattern==="cut"){
      fill(ink);
      if(tones===1)fill("#FFFFFF9C");
      path("M0 710C270 690 216 500 425 500H575C784 500 730 310 1000 290V1000H0Z",end);
    }
    ctx.restore();
    return true;
  }
  function thumbnail(bg, size=160, cut=0){
    const cv=document.createElement("canvas");
    cv.width=cv.height=size;
    const ctx=cv.getContext("2d",{willReadFrequently:true});
    paint(ctx,size,size,bg);
    if(cut)PaceBlack.flatten(ctx,cut);
    return cv.toDataURL();
  }
  // Native-size art is shared by preview and export. Canvas backends otherwise
  // rasterise fine strokes differently (notably on dense contour lines).
  const cache=new Map();
  function draw(ctx,w,h,bg){
    const key=JSON.stringify([w,h,options(bg)]);
    if(!cache.has(key)){
      const cv=document.createElement("canvas");
      cv.width=w;cv.height=h;
      paint(cv.getContext("2d",{willReadFrequently:true}),w,h,bg);
      if(cache.size>=6)cache.delete(cache.keys().next().value);
      cache.set(key,cv);
    }
    ctx.drawImage(cache.get(key),0,0,w,h);
    return true;
  }
  return {names,options,draw,thumbnail,drawMark,special,activityRings};
})();
