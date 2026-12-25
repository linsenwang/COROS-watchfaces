// Pixel-inspired round analog dials. Stationary marks are drawn here, while
// the firmware owns both hands and the five independent live fields.
window.PixelHands=(()=>{
  const black="#000000",white="#FFFFFF",mint="#99FFDD",pink="#FFADBA",lemon="#F8FF98";
  const bg=(pattern,ink,accent)=>({mode:"pattern",pattern,tones:2,ink,accent});
  const disc=(ctx,x,y,r,color)=>{
    ctx.fillStyle=color;
    ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.fill();
  };
  function bar(ctx,x1,y1,x2,y2,width,color){
    ctx.strokeStyle=color;ctx.lineWidth=width;ctx.lineCap="round";
    ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
  }
  function base(ctx){
    ctx.fillStyle=black;ctx.fillRect(0,0,1000,1000);
  }
  function polygon(ctx,x,y,r,count,turn,color){
    ctx.beginPath();
    for(let j=0;j<count;j++){
      const t=turn+j*Math.PI*2/count;
      ctx.lineTo(x+r*Math.sin(t),y-r*Math.cos(t));
    }
    ctx.closePath();
    ctx.fillStyle=ctx.strokeStyle=color;ctx.lineJoin="round";ctx.lineWidth=5;
    ctx.fill();ctx.stroke();
  }
  // A compact hour capsule and a thinner white minute hand. Draw both
  // around the exact same axis, including the hidden half of every sprite.
  function pointer(hourColor,minuteWidth,tipOnly=false){
    return (ctx,{part,reach,width,diameter})=>{
      if(part==="pivot"){
        disc(ctx,0,0,reach,tipOnly?hourColor:white);
        return;
      }
      const hour=part==="hour";
      const weight=hour?width:diameter*minuteWidth;
      const start=!hour&&tipOnly?reach-.049*diameter:0;
      const end=reach-weight/2;
      if(!hour&&!tipOnly)bar(ctx,0,-start,0,-end,weight+.007*diameter,black);
      bar(ctx,0,-start,0,-end,weight,hour?hourColor:white);
    };
  }
  function shapes(ctx,{ink,accent}){
    base(ctx);
    for(let i=0;i<12;i++){
      const t=i*Math.PI/6,x=500+454*Math.sin(t),y=500-454*Math.cos(t);
      const color=i%2?accent:ink;
      switch(i){
        case 0:disc(ctx,x,y,27,color);break;
        case 1:case 7:{
          const dx=21*Math.sin(t),dy=21*Math.cos(t);
          bar(ctx,x-dx,y+dy,x+dx,y-dy,27,color);
          break;
        }
        case 2:case 8:disc(ctx,x,y,19,color);break;
        case 3:polygon(ctx,x,y,31,4,Math.PI/4,color);break;
        case 4:polygon(ctx,x,y,28,3,0,color);break;
        case 5:case 11:polygon(ctx,x,y,26,5,t,color);break;
        case 6:disc(ctx,x,y,22,color);break;
        case 9:polygon(ctx,x,y,31,4,0,color);break;
        case 10:polygon(ctx,x,y,29,3,Math.PI/2,color);break;
      }
    }
  }
  function mintDial(ctx,{ink,accent}){
    base(ctx);
    ctx.save();ctx.translate(500,500);
    for(let i=0;i<60;i++){
      const major=i%5===0;
      bar(ctx,0,-477,0,major?-408:-451,major?14:5,major?ink:accent);
      ctx.rotate(Math.PI/30);
    }
    ctx.restore();
    // Keep the broad 12 and 6 between the tip of the minute hand and the
    // hour marks so that they remain legible at noon and half past.
    ctx.lineCap=ctx.lineJoin="round";ctx.strokeStyle=ink;ctx.lineWidth=23;
    ctx.stroke(new Path2D("M413 132V257 M466 167C466 114 587 114 587 166C587 209 470 203 465 257H586"));
    ctx.stroke(new Path2D("M553 764C536 731 464 728 445 771Q434 792 441 835C444 888 560 887 560 831C560 776 443 780 441 828"));
  }
  function orbit(ctx,{ink}){
    base(ctx);
    disc(ctx,326,500,300,ink);
  }
  const patterns={pixelShapes:shapes,pixelMint:mintDial,pixelOrbit:orbit,pixelRose:base};
  const common={smallFont:"工坊几何",smallWeight:600,smallScale:1.22,
    calendarGap:1.05,dayGap:.16,metricGap:1.8,small:white,dateColor:white};
  const dials=[
    {...common,id:"pixelShapes",name:"几何时标",date:.832,
      centers:{battery:[.39,.18],slot:[.658,.18]},
      symbols:{battery:[270,180,59,"ink"],slot:[513,180,59,"ink"]},
      bg:bg("pixelShapes",lemon,"#E5D28C"),dateColor:lemon,
      hands:{style:"pixelShapes",hour:.218,minute:.276,width:.069,pivot:.009,paint:pointer(lemon,.018)}},
    {...common,id:"pixelMint",name:"薄荷刻度",smallScale:1.105,
      bg:bg("pixelMint",mint,"#68AD99"),dateColor:mint,
      centers:{battery:[.175,.422],slot:[.175,.599],weekday:[.82,.484],month:[.765,.57],day:[.866,.57]},
      symbols:{battery:[175,339,60,"ink"],slot:[175,515,60,"ink"],calendar:[820,396,60,"ink"]},
      hands:{style:"pixelMint",hour:.177,minute:.215,width:.066,pivot:.009,paint:pointer(mint,.017)}},
    {...common,id:"pixelOrbit",name:"星云偏心",smallScale:1.235,
      bg:bg("pixelOrbit","#5555AA","#BBC1FF"),
      centers:{battery:[.673,.258],slot:[.673,.803],weekday:[.79,.505],month:[.728,.591],day:[.841,.591]},
      symbols:{battery:[673,165,62,"accent"],slot:[673,707,62,"accent"],calendar:[790,411,62,"accent"]},
      hands:{style:"pixelOrbit",center:[.326,.5],hour:.167,minute:.255,width:.047,pivot:.008,paint:pointer("#B7BEFF",.014)}},
    {...common,id:"pixelRose",name:"樱粉短针",date:.784,smallScale:1.165,
      bg:bg("pixelRose",pink,"#FFDEC8"),dateColor:pink,
      centers:{battery:[.407,.22],slot:[.659,.22]},
      symbols:{battery:[290,220,58,"ink"],slot:[521,220,58,"accent"]},
      hands:{style:"pixelRose",hour:.224,minute:.473,width:.066,pivot:.01,paint:pointer(pink,.028,true)}}
  ];
  function scheme(pattern,a,b){
    if(!Object.hasOwn(patterns,pattern))return null;
    if(pattern==="pixelOrbit"){
      // Hold the subdial below the brightness of the two hand silhouettes.
      const ground="#"+b.slice(1).match(/../g).map(hex=>Math.round(parseInt(hex,16)*.41).toString(16).padStart(2,"0")).join("");
      return {ink:ground,accent:b,small:a,dateColor:a};
    }
    return {ink:b,accent:a,small:a,dateColor:b};
  }
  return {dials,patterns,fonts:{},scheme};
})();
