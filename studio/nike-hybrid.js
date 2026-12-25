// Static round-screen treatments. The firmware draws every changing
// number and both Windrunner hands. Only the dial artwork is painted here.
window.NikeHybrid=(()=>{
  // The globe's square counters, clipped corners and sweeping zero divider
  // use a single shear across the ten interchangeable 800 × 1000 outlines.
  const globeDigits=[
    "M335 0H465C664 0 795 153 795 354V646C795 847 664 1000 465 1000H335C136 1000 5 847 5 646V354C5 153 136 0 335 0ZM207 534Q245 472 314 440L482 372Q586 330 573 267 557 204 469 204H352Q207 204 207 376ZM593 466Q555 528 486 560L318 628Q214 670 227 733 243 796 331 796H448Q593 796 593 624Z",
    "M161 9H495Q565 9 565 74V703Q565 744 605 772L687 834Q711 851 711 884V932Q711 990 653 990H148Q90 990 90 932V884Q90 851 114 834L262 759Q322 731 322 660V215L118 126Q84 111 84 74V59Q84 9 161 9Z",
    "M15 253Q15 213 43 185L191 36Q226 2 279 2H560Q610 2 641 32L760 152Q794 186 794 233V359Q794 412 753 451L652 551Q617 584 561 591L301 635Q214 650 214 747Q214 788 258 788H723Q788 788 788 848V931Q788 990 728 990H75Q7 990 7 923V715Q7 679 33 651L191 487Q229 450 286 439L504 399Q589 383 589 302Q589 207 509 207H325Q268 207 229 261L183 329Q162 356 124 356H79Q15 356 15 297Z",
    "M10 203Q10 171 43 136L147 35Q177 4 229 4H571Q618 4 651 34L768 153Q793 182 793 229V296Q793 338 755 380L636 493 759 611Q793 644 793 699V771Q793 818 768 847L651 966Q618 996 571 996H229Q177 996 147 965L43 864Q10 829 10 797V771Q10 712 72 712H166Q199 712 226 739L260 772Q279 792 325 792H519Q581 792 581 732V664Q581 605 514 605H281Q222 605 222 547V454Q222 395 281 395H514Q581 395 581 336V268Q581 208 519 208H325Q279 208 260 228L226 261Q199 288 166 288H72Q10 288 10 229Z",
    "M27 455L359 50Q393 8 449 8H586Q647 8 647 73V517H739Q794 517 794 574V662Q794 722 737 722H647V932Q647 990 590 990H494Q431 990 431 932V722H72Q6 722 6 659V514Q6 480 27 455ZM429 516V279L235 516Z",
    "M76 8H698Q759 8 759 70V146Q759 207 698 207H223V379H558Q606 379 638 408L766 536Q793 562 793 610V780Q793 820 759 855L650 962Q617 994 570 994H211Q171 994 139 965L34 856Q5 827 5 788V750Q5 696 66 696H150Q188 696 215 721L264 770Q282 789 321 789H512Q582 789 582 727V647Q582 581 504 581H77Q10 581 10 518V72Q10 8 76 8Z",
    "M576 2Q626 2 663 38L762 138Q793 167 793 209V235Q793 288 737 288H650Q611 288 585 267L543 228Q522 205 483 205H310Q216 205 216 306V409Q269 374 327 374H574Q626 374 655 405L767 521Q794 550 794 595V783Q794 823 762 852L651 962Q618 997 568 997H223Q181 997 150 968L38 856Q5 822 5 776V295Q5 244 40 206L200 42Q240 2 293 2ZM216 655V732Q216 795 274 795H525Q584 795 584 735V648Q584 578 516 578H293Q216 578 216 655Z",
    "M71 9H733Q792 9 792 70V204Q792 256 759 305L490 693Q458 739 458 806V933Q458 990 401 990H292Q234 990 234 933V759Q234 700 271 649L560 220H260Q214 220 214 266V319Q214 375 155 375H71Q10 375 10 316V70Q10 9 71 9Z",
    "M238 3H562Q610 3 644 36L756 148Q788 183 788 230V325Q788 377 749 410L658 492 756 579Q793 612 793 662V774Q793 820 765 849L650 963Q619 996 565 996H235Q181 996 150 963L35 849Q7 820 7 774V662Q7 612 44 579L142 492 51 410Q12 377 12 325V230Q12 183 44 148L156 36Q190 3 238 3ZM222 272V336Q222 395 283 395H517Q578 395 578 336V272Q578 208 517 208H283Q222 208 222 272ZM215 656V740Q215 795 276 795H524Q585 795 585 740V656Q585 593 524 593H276Q215 593 215 656Z",
    "M224 998Q174 998 137 962L38 862Q7 833 7 791V765Q7 712 63 712H150Q189 712 215 733L257 772Q278 795 317 795H490Q584 795 584 694V591Q531 626 473 626H226Q174 626 145 595L33 479Q6 450 6 405V217Q6 177 38 148L149 38Q182 3 232 3H577Q619 3 650 32L762 144Q795 178 795 224V705Q795 756 760 794L600 958Q560 998 507 998ZM584 345V268Q584 205 526 205H275Q216 205 216 265V352Q216 422 284 422H507Q584 422 584 345Z"
  ].map(outline=>{
    const path=new Path2D();
    path.addPath(new Path2D(outline),new DOMMatrix([.775,0,-.18,1,180,0]));
    return path;
  });
  const globeFace={paths:globeDigits,x:.875,y:.63,filled:true,italicWeek:true};
  const fonts={
    "工坊经纬":globeFace,
    "工坊经纬 · 小字":{...globeFace,x:.98,internal:true}
  };

  const rad=Math.PI/180;
  // Orthographic projection with an open pole. Stop at the horizon so the
  // reverse grid does not turn into moiré on the 240-pixel memory LCD.
  function globeGrid(radius,meridians,parallels,pole){
    const grid=new Path2D(), tilt=62*rad, roll=24*rad;
    const st=Math.sin(tilt),ct=Math.cos(tilt),sr=Math.sin(roll),cr=Math.cos(roll);
    function circle(latitude,longitude,span,steps,parallel){
      let drawing=false;
      for(let i=0;i<=steps;i++){
        const t=span*i/steps;
        const lat=latitude+(parallel?0:t),lon=longitude+(parallel?t:0);
        const h=Math.sin(lat),r=Math.cos(lat),u=r*Math.cos(lon),v=r*Math.sin(lon);
        if(h*ct-v*st<.06){drawing=false;continue;}
        const y=h*st+v*ct;
        const x1=500+radius*(cr*u+sr*y), y1=500+radius*(sr*u-cr*y);
        if(drawing)grid.lineTo(x1,y1);else grid.moveTo(x1,y1);
        drawing=true;
      }
    }
    for(let i=0;i<meridians;i++)circle(-pole*rad,360/meridians*i*rad,2*pole*rad,2*pole,false);
    for(let i=1-parallels;i<parallels;i++)circle(i*(90/parallels)*rad,0,2*Math.PI,288,true);
    return grid;
  }
  let mesh,smallMesh;
  // Rasterise thin lines as solid one-colour pixels at watch resolutions.
  // Otherwise the black threshold can turn a faint stroke into a dotted line.
  function drawMesh(ctx,ink,grid){
    const {width,height}=ctx.canvas;
    const native=width<=280;
    ctx.strokeStyle=native?"#FFFFFF":ink;
    ctx.lineWidth=4.25;
    ctx.stroke(grid);
    if(!native)return;
    const frame=ctx.getImageData(0,0,width,height),p=frame.data;
    const rgb=parseInt(ink.slice(1),16);
    for(let i=0;i<p.length;i+=4){
      const n=p[i]>=113?rgb:0;
      p[i]=n>>16;p[i+1]=(n>>8)&255;p[i+2]=n&255;
    }
    ctx.putImageData(frame,0,0);
  }
  function base(ctx,color="#000000"){
    ctx.fillStyle=color;ctx.fillRect(0,0,1000,1000);
  }
  function disk(ctx,r,color){
    ctx.fillStyle=color;ctx.beginPath();ctx.arc(500,500,r,0,2*Math.PI);ctx.fill();
  }
  const patterns={
    nikeGlobe(ctx,{ink,accent}){
      base(ctx);
      drawMesh(ctx,ink,mesh??=globeGrid(360,30,8,84));
      window.DialPatterns.drawMark(ctx,476,895,118,accent);
    },
    nikeGlobeSmall(ctx,{ink,accent}){
      base(ctx);
      drawMesh(ctx,ink,smallMesh??=globeGrid(373,36,10,81));
      window.DialPatterns.drawMark(ctx,500,804,163,accent);
    },
    nikeHybrid(ctx,{ink,accent}){
      base(ctx,ink);
      window.DialPatterns.drawMark(ctx,146,500,155,accent);
    },
    nikeHybridCoral(ctx,{ink,accent}){
      base(ctx);
      disk(ctx,483,ink);
      window.DialPatterns.drawMark(ctx,146,500,155,accent);
    },
    nikeHybridCoralSmall(ctx,{ink,accent}){
      base(ctx);
      disk(ctx,375,ink);
      window.DialPatterns.drawMark(ctx,228,500,124,accent);
    },
    nikeWindrunner(ctx,{ink,accent}){
      base(ctx);
      ctx.fillStyle=ink;ctx.beginPath();
      ctx.arc(500,500,335,214*rad,326*rad);
      ctx.lineTo(500,500);ctx.closePath();ctx.fill();
      window.DialPatterns.drawMark(ctx,500,243,154,accent);
      ctx.save();ctx.translate(500,500);
      for(let i=0;i<60;i++){
        const major=i%5===0;
        ctx.fillStyle=major?ink:"#AAAAAA";
        ctx.fillRect(major?-5:-3,-378,major?10:6,major?35:19);
        ctx.rotate(6*rad);
      }
      ctx.restore();
    }
  };
  function scheme(pattern,a,b){
    const black="#000000",white="#FFFFFF";
    if(pattern==="nikeGlobe"||pattern==="nikeGlobeSmall"){
      // Keep the grid below the white time and use discrete channel steps
      // so recolouring does not reintroduce intermediate shades on the LCD.
      const line="#"+b.slice(1).match(/../g).map(c=>{
        const channel=parseInt(c,16);
        return channel>180?"AA":channel>65?"55":"00";
      }).join("");
      return {ink:line,accent:a,hour:white,minute:white,small:a,dateColor:a};
    }
    if(pattern==="nikeHybrid")return {ink:black,accent:b,hour:a,minute:a,small:b,dateColor:b};
    if(pattern==="nikeHybridCoral")return {ink:b,accent:white,hour:black,minute:black,small:black,dateColor:black};
    if(pattern==="nikeHybridCoralSmall")return {ink:b,accent:black,hour:black,minute:black,small:a,dateColor:a};
    if(pattern==="nikeWindrunner")return {ink:a,accent:black,hour:white,minute:white,small:b,dateColor:b};
    return null;
  }

  const data={
    family:"Hybrid",top:.089,topX:.5,date:.918,dateX:.5,smallScale:1.19,smallFont:"工坊疾速",
    smallWeight:700,calendarGap:1,dayGap:.18,
    // Both icons lead their numbers. Leave room for 100 and a four-digit
    // value even on firmware that aligns the slot icon to the first digit.
    centers:{battery:[.382,.088],slot:[.625,.09]},
    symbols:{battery:[278,103,54,"small"],slot:[498,85,54,"small"]}
  };
  const stack=[[.383,.322],[.637,.322],[.383,.678],[.637,.678]];
  const fullSize={top:.104,date:.896,smallScale:1.22,
    centers:{battery:[.383,.104],slot:[.64,.104]},
    symbols:{battery:[280,104,57,"small"],slot:[491,104,55,"small"]}};
  const dials=[
    {
      ...data,...fullSize,id:"nikeGlobe",name:"经纬地球 · 大字",shortName:"地球 · 大字",family:"Globe",
      bg:{mode:"pattern",pattern:"nikeGlobe",tones:2,ink:"#005555",accent:"#FF5555"},
      digits:[[.394,.322],[.668,.322],[.332,.678],[.606,.678]],calendarGap:3.04,smallScale:1.18,
      font:"工坊经纬",weight:700,scale:3.12,hour:"#FFFFFF",minute:"#FFFFFF",
      smallFont:"工坊经纬",small:"#FF5555",dateColor:"#FF5555"
    },
    {
      ...data,id:"nikeGlobeSmall",name:"经纬地球 · 小字",shortName:"地球 · 小字",family:"Globe",
      bg:{mode:"pattern",pattern:"nikeGlobeSmall",tones:2,ink:"#55AAAA",accent:"#FF5555"},
      digits:[[.404,.362],[.633,.362],[.367,.626],[.596,.626]],
      font:"工坊经纬 · 小字",weight:700,scale:2.32,hour:"#FFFFFF",minute:"#FFFFFF",
      smallFont:"工坊经纬 · 小字",small:"#FF5555",dateColor:"#FF5555"
    },
    {
      ...data,id:"nikeHybrid",name:"混合数字",bg:{mode:"pattern",pattern:"nikeHybrid",tones:2,ink:"#060708",accent:"#FF5500"},
      digits:stack,font:"工坊疾速",weight:700,scale:3.12,hour:"#FFFFFF",minute:"#FFFFFF",
      small:"#FF5500",dateColor:"#FF5500"
    },
    {
      ...data,...fullSize,id:"nikeHybridCoral",name:"珊瑚圆面 · 大字",shortName:"珊瑚 · 大字",
      bg:{mode:"pattern",pattern:"nikeHybridCoral",tones:2,ink:"#FF55AA",accent:"#FFFFFF"},
      digits:stack,font:"工坊疾速",weight:700,scale:3.12,hour:"#550000",minute:"#550000",
      small:"#550000",dateColor:"#550000"
    },
    {
      ...data,id:"nikeHybridCoralSmall",name:"珊瑚圆面 · 小字",shortName:"珊瑚 · 小字",
      bg:{mode:"pattern",pattern:"nikeHybridCoralSmall",tones:2,ink:"#FF55AA",accent:"#FFFFFF"},
      digits:[[.405,.355],[.615,.355],[.405,.645],[.615,.645]],
      font:"工坊疾速",weight:700,scale:2.51,hour:"#550000",minute:"#550000",
      small:"#FF55AA",dateColor:"#FF55AA"
    },
    {
      ...data,id:"nikeWindrunner",name:"风行指针",bg:{mode:"pattern",pattern:"nikeWindrunner",tones:2,ink:"#FFFFFF",accent:"#FF5500"},
      hands:{hour:.218,minute:.332,center:[.5,.5]},
      small:"#FF5500",dateColor:"#FF5500"
    }
  ];
  return {dials,fonts,patterns,scheme};
})();
