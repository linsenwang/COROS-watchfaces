// The athletic figures use a built-in 9 degree lean. A single 800 × 1000
// cell keeps the same baseline, counter weight and slant on every display.
window.NikeNumerals=(()=>{
  const paths=[
    "M479 0C698 0 785 180 734 500C683 820 540 1000 321 1000C102 1000 15 820 66 500C117 180 260 0 479 0ZM445 218C379 218 342 319 313 500C284 681 289 782 355 782C421 782 458 681 487 500C516 319 511 218 445 218Z",
    "M239 15L605 15L451 985L190 985L309 235L204 235Z",
    "M101 370C145 122 286 0 487 0C681 0 783 113 756 286C729 458 624 573 412 769L684 769L650 985L22 985L329 575C432 437 487 354 498 287C505 238 489 215 454 215C406 215 379 264 361 370Z",
    "M128 290C172 93 297 0 493 0C674 0 774 92 750 249C730 373 644 441 573 464C661 490 719 568 699 697C668 891 509 1000 319 1000C102 1000 15 892 46 697L307 697C295 769 318 789 359 789C401 789 435 749 444 692C456 612 418 583 342 583L309 583L338 397L370 397C429 397 480 363 491 289C500 235 488 211 448 211C416 211 390 235 378 290Z",
    "M54 577L414 15L732 15L643 575L716 575L683 784L610 784L578 985L341 985L373 784L21 784ZM249 575L416 575L465 266Z",
    "M222 15L761 15L727 225L390 225L365 345C390 339 408 337 440 337C616 337 732 449 698 665C663 885 488 1000 281 1000C172 1000 81 979 29 946L79 700C146 744 202 765 271 765C364 765 422 725 432 662C444 591 391 555 291 555C217 555 154 568 84 592Z",
    "M468 15L748 15L488 370C535 349 557 346 590 350C711 367 736 495 713 637C682 838 542 1000 322 1000C113 1000 11 864 43 662C66 521 132 407 249 261ZM395 529C340 529 309 578 294 668C280 759 301 792 354 792C407 792 438 755 452 663C466 576 444 529 395 529Z",
    "M147 15L772 15L317 985L25 985L410 235L112 235Z",
    "M479 0C661 0 768 99 742 264C726 367 674 429 602 466C679 507 717 579 698 697C668 887 519 1000 321 1000C123 1000 10 887 40 697C59 579 119 507 208 466C148 429 116 367 132 264C158 99 297 0 479 0ZM449 189C406 189 380 229 370 291C360 353 375 389 418 389C461 389 486 353 496 291C506 229 492 189 449 189ZM388 575C337 575 305 621 294 690C283 760 301 802 352 802C403 802 435 760 446 690C457 621 439 575 388 575Z",
    "M332 985L52 985L312 630C265 651 243 654 210 650C89 633 64 505 87 363C118 162 258 0 478 0C687 0 789 136 757 338C734 479 668 593 551 739ZM405 471C460 471 491 422 506 332C520 241 499 208 446 208C393 208 362 245 348 337C334 424 356 471 405 471Z"
  ];
  const face={paths,x:.84,y:.63,filled:true,italicWeek:true};
  const fonts={
    "工坊疾速":face,
    "工坊疾速线":{...face,outline:34}
  };
  // Map each figure onto one of four curved panels. They share a seam, but
  // the watch can still replace any digit independently from its own atlas.
  const flexNames=["工坊弹跳 · 时十","工坊弹跳 · 时个","工坊弹跳 · 分十","工坊弹跳 · 分个"];
  const flexCenters=[[.35,.382],[.645,.365],[.33,.67],[.626,.67]];
  const flexScale=3.75;
  // Nominal 81 × 135 px atlas cell in the 800 px drawing, expressed per mille.
  const cellWidth=81/800*1000*flexScale,cellHeight=135/800*1000*flexScale;
  function flexPoint(index,x,y){
    const [cx,cy]=flexCenters[index],minute=index>1;
    // Undo the straight face's lean before imposing the new common axis.
    const u=(index%2 ? .5 : -.5)+(x-400+.158*(y-500))/710;
    const v=y/1000;
    const top=166+65*u*u-34*u;
    const seam=576-63*u*u-30*u;
    const bottom=835-71*u*u+6*u;
    const t=minute ? .045+v*.955 : v*.973;
    const rise=minute?seam+(bottom-seam)*t:top+(seam-top)*t;
    const axis=minute?469+33*t:542-73*t;
    const width=minute?277-29*t+52*t*(1-t):275+2*t+91*t*(1-t);
    const outer=axis+u*width;
    return [400+(outer-cx*1000)*800/cellWidth,500+(rise-cy*1000)*1000/cellHeight];
  }
  // Curved em-boxes make straight stems bend too. Split every original
  // segment in two, then fit a cubic through four points on each half.
  function flexPath(path,index){
    let result="",last,first;
    const pair=([x,y])=>Math.round(x)+" "+Math.round(y);
    const project=([x,y])=>flexPoint(index,x,y);
    const control=(a,b,c,d)=>a.map((v,i)=>(-5*v+18*b[i]-9*c[i]+2*d[i])/6);
    for(const [,op,coords] of path.matchAll(/([MLCZ])([\d ]*)/g)){
      const pts=coords.split(" ").map(Number);
      if(op==="M"){
        first=last=pts;
        result+="M"+pair(project(last));
        continue;
      }
      const end=op==="Z"?first:pts.slice(-2);
      if(op==="Z"&&last.every((v,i)=>v===first[i])){result+="Z";continue;}
      const point=t=>project(last.map((p,i)=>{
        if(op!=="C")return p+(end[i]-p)*t;
        const q=1-t;
        return p*q*q*q+3*pts[i]*q*q*t+3*pts[i+2]*q*t*t+end[i]*t*t*t;
      }));
      for(const start of [0,.5]){
        const [a,b,c,d]=[0,1,2,3].map(k=>point(start+k/6));
        result+="C"+pair(control(a,b,c,d))+" "+pair(control(d,c,b,a))+" "+pair(d);
      }
      if(op==="Z")result+="Z";
      last=end;
    }
    return result;
  }
  flexNames.forEach((name,i)=>{
    fonts[name]={...face,x:1,y:1,internal:true,paths:paths.map(path=>flexPath(path,i))};
  });
  const voltage="#DEFF00",black="#000000";
  const base={
    font:"工坊疾速",weight:700,smallFont:"工坊疾速",smallWeight:700,
    metricGap:1.3,calendarGap:1.1,dayGap:.18
  };
  // Leave enough space for a full battery and up to five digits in the
  // switchable field. Both Bounce layouts keep the same baseline.
  const bounce={
    ...base,family:"Bounce",smallScale:1.15,
    top:.104,topX:.5,date:.89,dateX:.5,calendarGap:3.47,
    centers:{battery:[.383,.104],slot:[.64,.104]},
    symbols:{battery:[280,104,57,"small"],slot:[491,104,55,"small"]}
  };
  // Keep the two live fields and the date at the edge of the round display.
  // The samples shown in the gallery are never baked into the background.
  const digital={
    ...base,family:"Digital",scale:2.95,smallScale:1.29,
    digits:[[.476,.32],[.712,.32],[.418,.658],[.654,.658]],
    top:.437,topX:.189,date:.87,dateX:.506,
    centers:{battery:[.189,.437],slot:[.175,.64]},
    symbols:{battery:[189,359,66,"small"],slot:[175,554,64,"small"]}
  };
  const dials=[
    {
      ...bounce,id:"nikeBounce",name:"弹跳",light:true,
      bg:{mode:"pattern",pattern:"nikeBounce",tones:2,ink:"#CBD1D3",accent:"#FF5832"},
      scale:3.14,
      digits:[[.407,.317],[.656,.317],[.344,.669],[.593,.669]],
      hour:black,minute:black,small:black,dateColor:black
    },
    {
      ...bounce,id:"nikeBounceFlex",name:"弹跳弧面",
      bg:{mode:"pattern",pattern:"nikeBounceFlex",tones:2,ink:black,accent:"#2FFFD9"},
      scale:flexScale,digits:flexCenters,
      digitFonts:flexNames,digitFolders:["28x47","28x48","28x49","28x50"],
      hour:"#AAFF99",minute:"#2FFFD9",small:"#AAFF99",dateColor:"#2FFFD9"
    },
    {
      ...digital,id:"nikeDigital",name:"疾速数字",
      bg:{mode:"pattern",pattern:"nikeDigital",tones:2,ink:black,accent:voltage},
      hour:voltage,minute:voltage,small:voltage,dateColor:voltage
    },
    {
      ...digital,id:"nikeDigitalSplit",name:"疾速双调",
      bg:{mode:"pattern",pattern:"nikeDigital",tones:2,ink:black,accent:"#FF443D"},
      digitFonts:["工坊疾速","工坊疾速","工坊疾速线","工坊疾速线"],
      digitFolders:["28x47","28x47","28x48","28x48"],
      hour:"#FF443D",minute:"#FF443D",small:"#FF6555",dateColor:"#FF6555"
    },
    {
      ...digital,id:"nikeDigitalOutline",name:"疾速轮廓",font:"工坊疾速线",
      bg:{mode:"pattern",pattern:"nikeDigital",tones:2,ink:black,accent:"#55D4FF"},
      hour:"#55D4FF",minute:"#55D4FF",small:"#55D4FF",dateColor:"#55D4FF"
    }
  ];
  const patterns={
    nikeBounce(ctx,{ink,accent}){
      ctx.fillStyle=ink;ctx.fillRect(0,0,1000,1000);
      window.DialPatterns.drawMark(ctx,474,888,125,accent);
    },
    nikeBounceFlex(ctx,opts){patterns.nikeBounce(ctx,opts);},
    nikeDigital(ctx,{ink,accent}){
      ctx.fillStyle=ink;ctx.fillRect(0,0,1000,1000);
      window.DialPatterns.drawMark(ctx,242,246,148,accent);
    }
  };
  function scheme(pattern,a,b){
    if(pattern==="nikeBounce")return {ink:a,accent:black,hour:black,minute:black,small:black,dateColor:black};
    if(pattern==="nikeDigital"||pattern==="nikeBounceFlex")return {ink:black,accent:b,hour:a,minute:b,small:a,dateColor:b};
    return null;
  }
  return {dials,fonts,patterns,scheme};
})();
