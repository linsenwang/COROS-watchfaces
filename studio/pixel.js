// Rounded geometric dials. The same ten skeletons are used for the full
// display and data cells, with extra weight at small sizes.
window.PixelFaces=(()=>{
  const paths=[
    "M400 42C169 42 41 231 41 500S169 958 400 958 759 769 759 500 631 42 400 42Z",
    "M127 156 423 63V938M82 938H732",
    "M68 310C85 137 222 42 396 42 602 42 722 150 722 305 722 433 659 505 487 631L75 937H752",
    "M90 247C137 101 259 42 391 42 574 42 698 139 698 277 698 402 582 484 426 484H318M426 484C617 484 748 575 748 715 748 857 605 958 394 958 213 958 84 872 49 726",
    "M571 61 36 675H764M571 61V944",
    "M678 62H164L90 504C168 420 268 383 395 383 613 383 737 505 737 667 737 839 596 958 392 958 218 958 100 884 56 750",
    "M591 39 149 448Q58 540 58 661C58 831 199 958 400 958 597 958 740 831 740 661 740 495 597 365 400 365Q230 365 149 448",
    "M48 63H739L245 955",
    "M400 474C572 474 695 389 695 259S572 42 400 42 105 129 105 259 228 474 400 474ZM400 474C596 474 744 568 744 717S596 958 400 958 56 866 56 717 204 474 400 474Z",
    "M209 961 651 552Q742 460 742 339C742 169 601 42 400 42 203 42 60 169 60 339 60 505 203 635 400 635Q570 635 651 552"
  ];
  const shapes=paths.map(path=>new Path2D(path));
  function geometric(ctx,n,w,h,style,small){
    const size=small?157:44+(Number(style.fontWeight||400)-300)*.22;
    const W=w*(small?.87:.865),H=h*(small?.64:.585);
    const skew=style.fontStyle==="italic"?.092*w:0;
    ctx.save();
    ctx.translate(w/2,h/2);
    ctx.transform((W-skew)/(720+size),0,-skew/1000,H/(918+size),0,0);
    ctx.translate(-400,-500);
    ctx.strokeStyle=style.color||"#FFFFFF";
    ctx.lineWidth=size;ctx.lineJoin="round";ctx.lineCap="round";
    ctx.stroke(shapes[n]);
    ctx.restore();
  }
  const fonts={"工坊几何":{paint:geometric,filled:true}};
  const black="#000000",lime="#E7FF78",mint="#A1FECB",peach="#FFC3BA",white="#FFFFFF";
  const base={font:"工坊几何",weight:500,smallFont:"工坊几何",smallWeight:600,
    smallScale:1.17,metricGap:1.72,calendarGap:1.26,dayGap:.15,top:.104,date:.896};
  const bg=(pattern,ink,accent)=>({mode:"pattern",pattern,ink,accent,tones:2});
  const dials=[
    {...base,id:"pixelLine",name:"纤细几何",weight:300,scale:3.14,
      digits:[[.342,.335],[.658,.335],[.342,.665],[.658,.665]],
      centers:{battery:[.39,.104],slot:[.643,.104]},
      symbols:{battery:[283,104,56,"small"],slot:[508,104,56,"small"]},
      bg:{mode:"color",color:black},hour:lime,minute:lime,small:lime,dateColor:white},
    {...base,id:"pixelList",name:"粉橘侧栏",weight:570,scale:2.17,
      digits:[[.205,.37],[.409,.37],[.205,.63],[.409,.63]],
      centers:{weekday:[.729,.295],month:[.673,.387],day:[.789,.387],
        battery:[.729,.528],slot:[.729,.675]},
      symbols:{battery:[556,528,61,"ink"],slot:[556,675,61,"ink"],calendar:[556,341,57,"ink"]},
      smallScale:1.27,bg:bg("pixelList",peach,white),hour:peach,minute:peach,small:white,dateColor:white},
    {...base,id:"pixelRow",name:"薄荷横排",weight:540,scale:2.2,
      digits:[[.166,.48],[.373,.48],[.627,.48],[.834,.48]],
      top:.758,date:.228,dateX:.546,smallScale:1.42,
      centers:{battery:[.313,.755],slot:[.68,.755]},
      symbols:{battery:[313,660,59,"ink"],slot:[680,660,59,"ink"],calendar:[262,228,56,"accent"]},
      bg:bg("pixelRow",mint,white),hour:mint,minute:mint,small:white,dateColor:white}
  ];
  function point(c,x,y,r,fill){
    c.fillStyle=fill;c.beginPath();c.arc(x,y,r,0,2*Math.PI);c.fill();
  }
  const patterns={
    pixelList(c,{ink}){
      c.fillStyle=black;c.fillRect(0,0,1000,1000);
    },
    pixelRow(c,{ink,accent}){
      c.fillStyle=black;c.fillRect(0,0,1000,1000);
      point(c,500,427,16,ink);point(c,500,534,16,ink);
    }
  };
  function scheme(pattern,a,b){
    if(!Object.hasOwn(patterns,pattern))return null;
    return {ink:b,accent:a,hour:b,minute:b,small:a,dateColor:a};
  }
  return {fonts,patterns,dials,scheme};
})();
