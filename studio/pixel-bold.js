// A compact geometric family. Each of the four native time atlases keeps its
// own edge profile so changing a digit never needs to redraw a neighbouring one.
window.PixelBold=(()=>{
  const black="#000000",white="#FFFFFF",lemon="#D5EF70",pear="#A3B250",cream="#CAD88C";
  const heavy=[
    "M500 0C791 0 978 211 978 500S791 1000 500 1000 22 789 22 500 209 0 500 0ZM500 317C419 317 395 395 395 500S419 683 500 683 605 605 605 500 581 317 500 317Z",
    "M137 273L548 12H806V988H439V389L280 488Z",
    "M40 310Q102 0 504 0C807 0 955 144 955 354C955 491 865 596 723 671L645 714H946V988H62V756L444 433C531 362 555 340 555 303C555 260 528 242 487 242Q401 242 389 370Z",
    "M51 254C131 78 287 0 514 0C754 0 922 101 922 278Q922 417 765 472C890 505 958 585 958 709C958 893 786 1000 498 1000Q137 1000 37 745L376 643Q408 742 505 742C564 742 594 717 594 673C594 625 557 602 484 602H382V377H481C536 377 565 352 565 313C565 274 539 254 489 254Q409 254 373 338Z",
    "M27 565L506 12H872V582H978V821H872V988H532V821H27ZM283 582H532V298Z",
    "M99 12H903V281H406L396 361Q456 340 558 340C814 340 954 452 954 658C954 887 782 1000 475 1000Q239 1000 39 882L177 674Q327 742 461 742C539 726 585 702 585 655C585 600 525 579 406 579Q264 579 50 623Z",
    "M568 0L795 182L588 371C837 368 963 499 963 653C963 857 784 1000 496 1000C216 1000 37 871 37 661C37 536 91 442 219 319ZM500 544C419 544 365 586 365 655C365 725 419 767 500 767S635 725 635 655C635 586 581 544 500 544Z",
    "M51 12H951V233L528 988H105L547 308H51Z",
    "M500 0C764 0 928 103 928 275Q928 398 775 467Q966 539 966 705C966 891 786 1000 500 1000S34 891 34 705Q34 539 225 467Q72 398 72 275C72 103 236 0 500 0ZM500 214C444 214 404 245 404 299C404 350 444 383 500 383S596 350 596 299C596 245 556 214 500 214ZM500 588C431 588 385 625 385 685C385 743 431 782 500 782S615 743 615 685C615 625 569 588 500 588Z",
    "M432 1000L205 818L412 629C163 632 37 501 37 347C37 143 216 0 504 0C784 0 963 129 963 339C963 464 909 558 781 681ZM500 456C581 456 635 414 635 345C635 275 581 233 500 233S365 275 365 345C365 414 419 456 500 456Z"
  ].map(p=>new Path2D(p));
  // Keep counters open in the calendar and four-digit data on 240px screens.
  const compact=[
    "M400 100C208 100 125 270 125 500S208 900 400 900 675 730 675 500 592 100 400 100Z",
    "M145 300L430 114H506V902",
    "M151 302Q199 100 395 100C548 100 650 183 650 324C650 432 616 487 491 610L182 886H675",
    "M161 251Q236 100 399 100C548 100 629 178 629 294Q629 484 388 484H313H388C573 484 674 552 674 682C674 819 562 900 399 900Q202 900 126 739",
    "M529 900V109H475L88 659H701",
    "M625 116H205L169 462Q264 398 389 398C563 398 659 491 659 643C659 801 557 900 386 900Q190 900 122 757",
    "M502 100L186 490Q117 556 128 652C128 796 231 900 398 900S672 796 672 652 565 403 398 403Q244 403 186 490",
    "M118 116H660L240 900",
    "M400 473C263 473 172 404 172 288C172 168 263 100 400 100S628 168 628 288 537 473 400 473C226 473 126 553 126 685S226 900 400 900 674 817 674 685 574 473 400 473Z",
    "M298 900L614 510Q683 444 672 348C672 204 569 100 402 100S128 204 128 348 235 597 402 597Q556 597 614 510"
  ].map(p=>new Path2D(p));
  const boundary=new Path2D("M0 465C0 154 124 0 460 0H594Q808 0 1000 74V1000H0Z");
  function stamp(ctx,d,w,h,style,small,position){
    ctx.save();
    const weight=style.fontWeight||700;
    ctx.translate(w/2,h/2);
    ctx.fillStyle=ctx.strokeStyle=style.color||white;
    if(small){
      ctx.transform(w*.89/800,0,0,h*.655/1000,0,0);
      ctx.translate(-400,-500);
      ctx.lineWidth=185+(weight-600)*.33;
      ctx.lineJoin="round";ctx.lineCap="round";
      ctx.stroke(compact[d]);
      ctx.restore();return;
    }
    const slant=style.fontStyle==="italic" ? .1 : 0;
    ctx.transform((.90-slant)*w/1000,0,-slant*w/1000,.616*h/1000,0,0);
    ctx.translate(-500,-500);
    if(position>0)ctx.clip(boundary);
    ctx.save();
    if(position===0||position===2){
      // A little negative kerning at the flag of 1 makes room for the
      // following bowl. Preserve the whole curve on the other round forms.
      if(d===1)ctx.translate(52,0);
      else ctx.transform([0,3,5,8].includes(d) ? .84 : .872,0,0,1,5,0);
    }
    if(position<2&&![0,1,7].includes(d))ctx.scale(1,.925);
    ctx.fill(heavy[d],"evenodd");
    if(weight!==800){
      ctx.save();ctx.lineWidth=Math.abs(weight-800)*.31;ctx.lineJoin="round";
      if(weight<800)ctx.globalCompositeOperation="destination-out";
      ctx.stroke(heavy[d]);ctx.restore();
    }
    ctx.restore();
    if(position!=null){
      ctx.fillStyle=ctx.strokeStyle=black;
      ctx.globalCompositeOperation="destination-out";
      ctx.lineWidth=104;
      const cut=(x,y)=>{ctx.save();ctx.translate(x,y);ctx.fill(boundary);ctx.stroke(boundary);ctx.restore();};
      if(!(position%2))cut(880,0);
      if(position<2)cut(0,872);
    }
    ctx.restore();
  }
  const font="工坊果冻",fonts={[font]:{filled:true,paint:stamp}};
  const digitFonts=["时十","时个","分十","分个"].map(s=>font+" · "+s);
  digitFonts.forEach((name,i)=>fonts[name]={filled:true,internal:true,paint:(...args)=>stamp(...args,i)});
  const digitFolders=["28x47","28x48","28x49","28x50"];
  const colors=[cream,lemon,white,pear];
  const common={font,weight:800,smallFont:font,smallWeight:600,smallScale:1.19,metricGap:1.6,calendarGap:1.0,dayGap:.14,
    hour:lemon,minute:white,small:lemon,dateColor:white};
  function cluster(cx,cy,scale){
    const dx=81/800*scale*.90*.88/2,dy=135/800*scale*.616*.872/2;
    return {scale,digitFonts,digitFolders,digitColors:colors,digits:[[cx-dx,cy-dy],[cx+dx,cy-dy],[cx-dx,cy+dy],[cx+dx,cy+dy]]};
  }
  const bg=(pattern,ink,accent)=>({mode:"pattern",pattern,tones:2,ink,accent});
  const dials=[
    {...common,id:"pixelStack",name:"青柠叠字",...cluster(.5,.50,3.51),top:.114,date:.890,dateX:.535,smallScale:1.17,
      centers:{battery:[.389,.114],slot:[.649,.114]},bg:bg("pixelStack",white,lemon),
      symbols:{battery:[278,114,60,"ink"],slot:[497,114,60,"ink"],calendar:[280,890,60,"accent"]}},
    {...common,id:"pixelColumn",name:"果冻侧栏",...cluster(.348,.5,2.705),smallScale:1.265,top:.26,date:.49,
      centers:{battery:[.697,.244],slot:[.697,.8],weekday:[.793,.565],month:[.738,.477],day:[.848,.477]},
      bg:bg("pixelColumn",white,lemon),
      symbols:{battery:[697,153,65,"ink"],slot:[697,707,67,"ink"],calendar:[793,387,63,"accent"]}},
    {...common,id:"pixelPoster",name:"蜜桃错位",scale:2.84,top:.355,date:.645,smallScale:1.295,
      digits:[[.265,.338],[.53,.338],[.47,.662],[.735,.662]],
      hour:"#FFC3CA",minute:"#FF8898",small:"#FFEEEE",dateColor:"#FFEEEE",
      digitColors:["#FFB9BD","#FFD1B9",white,"#E299AF"],
      centers:{battery:[.8,.26],slot:[.8,.420],weekday:[.221,.607],month:[.139,.692],day:[.252,.692]},
      bg:bg("pixelPoster","#FFC3CA","#FF8898"),
      symbols:{battery:[802,181,61,"ink"],slot:[802,340,61,"accent"],calendar:[98,607,61,"ink"]}}
  ];
  function base(ctx){ctx.fillStyle=black;ctx.fillRect(0,0,1000,1000);}
  const patterns={
    pixelStack:base,
    pixelPoster:base,
    pixelColumn(ctx,{accent}){
      base(ctx);
      // These dark circular fields disappear into the ground in black mode.
      // Only the independently positioned symbols and live values remain.
      ctx.fillStyle=shade(accent,.17);
      for(const [x,y] of [[697,195],[793,484],[697,749]]){
        ctx.beginPath();ctx.arc(x,y,128,0,Math.PI*2);ctx.fill();
      }
    }
  };
  function shade(hex,f){
    return "#"+hex.slice(1).match(/../g).map(c=>Math.round(parseInt(c,16)*f).toString(16).padStart(2,"0")).join("").toUpperCase();
  }
  function scheme(pattern,a,b){
    if(!Object.hasOwn(patterns,pattern))return null;
    return {hour:a,minute:b,small:b,dateColor:white,ink:white,accent:b,digitColors:[a,b,white,shade(b,.76)]};
  }
  return {dials,fonts,patterns,scheme};
})();
