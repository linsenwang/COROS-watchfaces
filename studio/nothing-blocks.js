// Static fields give hours, minutes, date and metrics their own places.
// All numbers are separate COROS layers, including the two inverted pairs.
window.NothingBlocks=(()=>{
  const white="#FFFFFF",black="#000000",red="#FF4029";
  const base={font:"工坊几何",weight:680,smallFont:"工坊几何",smallWeight:700,
    smallScale:1.22,metricGap:1.2,calendarGap:.96,dayGap:.14,top:.25,date:.75};
  const bg=pattern=>({mode:"pattern",pattern,ink:red,accent:white,tones:2});
  const dials=[
    {...base,id:"nothingSlats",name:"红色切片",bg:bg("nothingSlats"),scale:1.95,
      digits:[[.232,.390],[.413,.390],[.232,.613],[.413,.613]],
      hour:white,minute:white,small:white,dateColor:white,
      centers:{battery:[.742,.379],slot:[.742,.62],
        weekday:[.322,.198],month:[.268,.802],day:[.376,.802]},
      symbols:{battery:[742,294,64,"accent"],slot:[742,535,64,"accent"]}},
    {...base,id:"nothingForms",name:"四格印章",bg:bg("nothingForms"),scale:1.75,
      digits:[[.224,.31],[.388,.31],[.612,.31],[.776,.31]],
      hour:black,minute:black,small:white,dateColor:black,weight:720,smallScale:1.33,
      centers:{battery:[.361,.617],slot:[.361,.761],weekday:[.694,.634],
        month:[.636,.742],day:[.752,.742]},
      symbols:{battery:[185,618,72,"accent"],slot:[185,761,72,"ink"]}}
  ];
  function dot(c,x,y,r,color){
    c.fillStyle=color;
    c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();
  }
  function mix(hex,factor){
    const parts=hex.slice(1).match(/../g).map(v=>Math.round(factor*parseInt(v,16)));
    return "rgb("+parts.join(",")+")";
  }
  const patterns={
    nothingSlats(c,{ink}){
      c.fillStyle=black;c.fillRect(0,0,1000,1000);
      // Quantised, full-height panels with intentional hard edges.
      const edges=[556,583,625,862,1000];
      const shades=[.345,.435,.545,.81];
      for(let i=0;i<4;i++){
        c.fillStyle=mix(ink,shades[i]);
        c.fillRect(edges[i],0,edges[i+1]-edges[i]-3,1000);
      }
      c.lineWidth=9;c.lineJoin="round";c.lineCap="square";
      c.strokeStyle=ink;
      c.stroke(new Path2D("M76 371V409M104 371V409M76 390H104 M72 632V594L90 615L108 594V632"));
    },
    nothingForms(c,{ink,accent}){
      c.fillStyle=black;c.fillRect(0,0,1000,1000);
      dot(c,306,310,189,accent);
      dot(c,694,310,189,ink);
      dot(c,694,690,189,accent);
    }
  };
  function scheme(pattern,a,b){
    if(pattern==="nothingSlats")return {ink:b,accent:white,hour:a,minute:a,small:white,dateColor:a};
    if(pattern==="nothingForms")return {ink:b,accent:a,hour:black,minute:black,small:a,dateColor:black};
    return null;
  }
  return {dials,patterns,scheme};
})();
