// Four columns of round pixels on five baselines. Offset rows avoid
// square corners in the shoulders, bowls and the spine of the two.
window.NothingFaces=(()=>{
  const cap=[1,2,3],bar=[.5,1.5,2.5,3.5],sides=[.5,3.5];
  const glyphs=[
    [cap,sides,sides,sides,cap],
    [[2.36],[1.48,2.36],[2.36],[2.36],[2.36]],
    [cap,sides,[2.02,2.92],[1.25],bar],
    [[.81,1.86,2.91],[3.5],[1.83,2.88],[3.5],[.81,1.86,2.91]],
    [sides,sides,bar,[3.5],[3.5]],
    [bar,[.5],[.6,1.7,2.8],[3.5],[.8,1.85,2.9]],
    [[1.09,2.14,3.19],[.5],[.5,1.63,2.76],sides,cap],
    [bar,[3.1],[2.65],[2.2],[1.75]],
    [cap,sides,cap,sides,cap],
    [cap,sides,[1.24,2.37,3.5],[3.5],[.81,1.86,2.91]]
  ];
  function paint(ctx,digit,w,h,style){
    const pitch=Math.min(w*.23,h*.183);
    const radius=pitch*(.424+(style.fontWeight||700)*.000151);
    ctx.save();
    ctx.fillStyle=style.color||"#FFFFFF";
    ctx.translate(w/2,h/2);
    if(style.fontStyle==="italic")ctx.transform(.91,0,-.09,1,0,0);
    ctx.beginPath();
    glyphs[digit].forEach((row,j)=>{
      for(const pos of row){
        const x=(pos-2)*pitch,y=(j-2)*pitch;
        ctx.moveTo(x+radius,y);
        ctx.arc(x,y,radius,0,2*Math.PI);
      }
    });
    ctx.fill();
    ctx.restore();
  }
  const font="工坊点阵",minuteFont="工坊点阵 · 短分";
  const fonts={
    [font]:{paint,filled:true},
    [minuteFont]:{internal:true,filled:true,paint(ctx,digit,w,h,style){
      ctx.save();
      ctx.translate(w/2,h/2);
      ctx.scale(.42,.42);
      ctx.translate(-w/2,-h/2);
      paint(ctx,digit,w,h,style);
      ctx.restore();
    }}
  };
  const black="#000000",white="#FFFFFF",red="#FF3C24";
  const plain={mode:"color",color:black};
  const paper=(pattern,ink,accent)=>({mode:"pattern",pattern,tones:2,ink,accent});
  const base={
    font,weight:700,smallFont:"工坊柔圆",smallWeight:700,smallScale:1.20,
    calendarGap:1,dayGap:.24,
    hour:red,minute:white,small:red,dateColor:white
  };
  const dials=[
    {
      ...base,id:"nothingPulse",name:"圆点双行",bg:plain,
      scale:2.58,digits:[[.36,.328],[.64,.328],[.36,.672],[.64,.672]],
      date:.903,centers:{battery:[.37,.124],slot:[.658,.124]},
      symbols:{battery:[250,124,56,"small"],slot:[495,124,56,"small"]}
    },
    {
      ...base,id:"nothingMatrix",name:"双舱点阵",bg:paper("nothingMatrix",white,red),
      scale:2.12,digits:[[.228,.339],[.457,.339],[.228,.625],[.457,.625]],
      small:black,smallScale:1.24,date:.869,centers:{battery:[.738,.354],slot:[.738,.656]},
      symbols:{battery:[738,268,60,"small"],slot:[738,575,60,"small"]}
    },
    {
      ...base,id:"nothingStrip",name:"横排点阵",bg:paper("nothingStrip",white,red),
      scale:1.94,digits:[[.17,.447],[.374,.447],[.626,.447],[.83,.447]],
      small:white,smallScale:1.43,date:.20,dateX:.542,centers:{battery:[.344,.706],slot:[.715,.706]},
      symbols:{battery:[207,706,60,"accent"],slot:[520,706,60,"accent"],calendar:[245,200,60,"accent"]}
    },
    {
      ...base,id:"nothingHour",name:"时刻放大",bg:paper("nothingHour",black,red),
      scale:3.33,digits:[[.327,.389],[.673,.389],[.447,.715],[.606,.715]],
      digitFonts:[font,font,minuteFont,minuteFont],
      digitFolders:["28x47","28x47","28x48","28x48"],
      date:.889,dateX:.541,hour:white,minute:red,small:white,
      centers:{battery:[.37,.124],slot:[.658,.124]},
      symbols:{battery:[250,124,56,"accent"],slot:[495,124,56,"accent"],calendar:[290,889,56,"accent"]}
    }
  ];
  function circle(ctx,x,y,r,color){
    ctx.fillStyle=color;
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
  }
  function field(ctx,color=black){
    ctx.fillStyle=color;ctx.fillRect(0,0,1000,1000);
  }
  const patterns={
    nothingMatrix(ctx,{ink,accent}){
      field(ctx);
      circle(ctx,738,325,146,ink);
      circle(ctx,738,635,146,accent);
    },
    nothingStrip(ctx,{ink}){
      field(ctx);
      circle(ctx,500,404,16,ink);
      circle(ctx,500,490,16,ink);
    },
    nothingHour(ctx,{ink,accent}){
      field(ctx,ink);
      circle(ctx,338,688,12,accent);
      circle(ctx,338,742,12,accent);
    }
  };
  function scheme(pattern,a,b){
    if(pattern==="nothingMatrix")return {ink:a,accent:b,hour:b,minute:a,small:black,dateColor:a};
    if(pattern==="nothingStrip")return {ink:a,accent:b,hour:b,minute:a,small:a,dateColor:a};
    if(pattern==="nothingHour")return {ink:black,accent:b,hour:a,minute:b,small:a,dateColor:a};
    return null;
  }
  return {fonts,dials,patterns,scheme};
})();
