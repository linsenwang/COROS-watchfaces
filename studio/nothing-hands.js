// The background holds only the hour indices. Both hands rotate around
// the same live firmware pivot and stay clear of the data at any time.
window.NothingHands=(()=>{
  const black="#000000",white="#FFFFFF",red="#FF3C24";
  const background=(pattern,ink,accent)=>({mode:"pattern",pattern,ink,accent,tones:2});

  function disc(ctx,x,y,r,color){
    ctx.fillStyle=color;
    ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.fill();
  }
  function needle(ctx,from,to,width,color){
    ctx.strokeStyle=color;ctx.lineWidth=width;
    ctx.beginPath();ctx.moveTo(0,-from);ctx.lineTo(0,-to);ctx.stroke();
  }
  function dotHands(ctx,{part,reach,width,diameter}){
    if(part==="pivot"){
      disc(ctx,0,0,reach,white);
      disc(ctx,0,0,reach*.73,red);
      disc(ctx,0,0,reach*.33,black);
      return;
    }
    const h=part==="hour",thickness=h?width:width*.62;
    const rim=Math.max(1.2,diameter*.0048),tip=reach-thickness/2;
    needle(ctx,0,tip,thickness+rim*2,black);
    needle(ctx,0,tip,thickness,white);
  }
  function sideHands(ctx,{part,reach,width}){
    if(part==="pivot"){
      disc(ctx,0,0,reach,black);
      disc(ctx,0,0,reach*.44,red);
    }else if(part==="hour"){
      needle(ctx,0,reach-width/2,width,red);
    }else{
      needle(ctx,-reach*.132,reach-width*.21,width*.42,black);
    }
  }
  function blockHands(ctx,{part,reach,width,diameter}){
    if(part==="pivot"){
      disc(ctx,0,0,reach,white);
      disc(ctx,0,0,reach*.43,black);
      return;
    }
    const h=part==="hour",thickness=h?width:width*.45;
    ctx.lineCap="butt";
    needle(ctx,-diameter*.061,reach,thickness+diameter*.009,black);
    needle(ctx,-diameter*.056,reach,thickness,white);
  }
  const shared={
    smallFont:"工坊柔圆",smallWeight:700,smallScale:1.19,
    top:.114,date:.893,centers:{battery:[.399,.114],slot:[.649,.114]},calendarGap:.95,dayGap:.22,
    symbols:{battery:[287,114,61,"accent"],slot:[514,114,61,"accent"]},
    small:white,dateColor:white
  };
  const dials=[
    {...shared,id:"nothingDotsAnalog",name:"点阵指针",
      hands:{style:"matrix",paint:dotHands,hour:.227,minute:.33,width:.037,pivot:.022},
      bg:background("nothingDotsAnalog",white,red),small:red},
    {...shared,id:"nothingOffset",name:"偏心白盘",light:true,
      hands:{style:"ceramic",paint:sideHands,center:[.312,.5],hour:.126,minute:.18,width:.025,pivot:.02},
      bg:background("nothingOffset","#AAAAAA",white),small:black,dateColor:black,
      centers:{battery:[.745,.264],slot:[.748,.736],weekday:[.806,.448],month:[.706,.55],day:[.824,.55]},
      symbols:{battery:[614,264,69,black],slot:[596,736,69,black],calendar:[664,448,65,black]},
      smallScale:1.33},
    {...shared,id:"nothingSignal",name:"信号红",
      hands:{style:"baton",paint:blockHands,hour:.201,minute:.338,width:.036,pivot:.02},
      bg:background("nothingSignal",red,white)}
  ];
  function matrixIndex(ctx,digit,x,y,ink){
    ctx.save();ctx.translate(x-95,y-119);
    window.NothingFaces.fonts["工坊点阵"].paint(ctx,digit,190,238,{fontWeight:700,color:ink},false);
    ctx.restore();
  }
  function dialBase(ctx,color){
    ctx.fillStyle=color;ctx.fillRect(0,0,1000,1000);
  }
  const patterns={
    nothingDotsAnalog(ctx,{ink}){
      dialBase(ctx,black);
      matrixIndex(ctx,1,405,274,ink);
      matrixIndex(ctx,2,554,274,ink);
      matrixIndex(ctx,3,785,500,ink);
      matrixIndex(ctx,6,500,726,ink);
      matrixIndex(ctx,9,215,500,ink);
    },
    nothingOffset(ctx,{ink,accent}){
      dialBase(ctx,ink);
      disc(ctx,312,500,265,accent);
      ctx.fillStyle=black;
      ctx.font='600 48px "Helvetica Neue",Arial,sans-serif';
      ctx.textAlign="center";
      ctx.textBaseline="middle";
      for(let i=1;i<=12;i++){
        const theta=i*Math.PI/6;
        ctx.fillText(String(i),312+Math.sin(theta)*215,502-Math.cos(theta)*215);
      }
    },
    nothingSignal(ctx,{ink}){
      dialBase(ctx,black);
      ctx.save();ctx.translate(500,500);
      ctx.fillStyle=ink;
      for(let i=0;i<12;i++){
        ctx.fillRect(-18,-338,36,112);
        ctx.rotate(Math.PI/6);
      }
      ctx.restore();
    }
  };
  function scheme(pattern,a,b){
    if(pattern==="nothingDotsAnalog")return {ink:a,accent:b,small:b,dateColor:a};
    if(pattern==="nothingOffset")return {ink:b,accent:white,small:black,dateColor:black};
    if(pattern==="nothingSignal")return {ink:b,accent:a,small:a,dateColor:a};
    return null;
  }
  return {dials,patterns,fonts:{},scheme};
})();
