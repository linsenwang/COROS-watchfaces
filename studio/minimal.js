// Digit centres are fractions of the dial diameter after group scaling.
window.ExtraDials = [
  {
    id:"offset", name:"错位",
    bg:{mode:"color",color:"#040507"},
    digits:[[.234,.334],[.471,.334],[.529,.666],[.766,.666]],
    font:"Helvetica Neue", weight:700, scale:2.68,
    hour:"#FFF7E7", minute:"#FFAB42", small:"#CAC5BD",
    top:.334, topX:.771, date:.666, dateX:.229, smallScale:.96
  },
  {
    id:"volt", name:"青锋",
    bg:{mode:"gradient",from:"#E4FC66",to:"#97EF51",angle:150},
    digits:[[.204,.437],[.39,.437],[.61,.563],[.796,.563]],
    font:"DIN Condensed", weight:700, scale:2.86,
    hour:"#102F25", minute:"#102F25", small:"#173C29",
    top:.169, date:.831, smallScale:1.26
  },
  {
    id:"lunar", name:"星轨",
    bg:{mode:"pattern",pattern:"orbit",tones:2,ink:"#3851AD",accent:"#368985"},
    digits:[[.21,.49],[.386,.49],[.614,.49],[.79,.49]],
    font:"Avenir Next", weight:500, scale:1.85,
    hour:"#F7FAFF", minute:"#89F5E2", small:"#CCDDEA",
    top:.252, date:.728, smallScale:1.07
  }
];

// Static compositions. Only the native time, date and metric layers carry data.
window.InspiredDials = [
  {
    id:"duo", name:"双行霓彩", bg:{mode:"color",color:"#000000"},
    digits:[[.338,.323],[.662,.323],[.338,.677],[.662,.677]],
    font:"工坊方圆",weight:800,scale:3.2,
    hour:"#BFBDFF",minute:"#817BFF"
  },
  {
    id:"ember",name:"霓虹勾线",bg:{mode:"color",color:"#000000"},
    digits:[[.338,.323],[.662,.323],[.338,.677],[.662,.677]],
    font:"工坊轮廓",weight:800,scale:3.2,
    hour:"#FF9B40",minute:"#FF4266"
  },
  {
    id:"dash",name:"电光冲刺",bg:{mode:"color",color:"#000000"},
    digits:[[.39,.322],[.634,.322],[.344,.678],[.588,.678]],
    font:"工坊飞驰",weight:700,scale:3.11,italic:true,
    hour:"#DAFF00",minute:"#DAFF00"
  },
  {
    id:"serif",name:"墨蓝鎏金",bg:{mode:"color",color:"#0B3447"},
    digits:[[.346,.327],[.654,.327],[.346,.673],[.654,.673]],
    font:"工坊墨韵",weight:700,scale:3.16,
    hour:"#F9E4BE",minute:"#F9E4BE"
  },
  {
    id:"press",name:"双色套印",
    bg:{mode:"pattern",pattern:"press",tones:2,ink:"#FF7540",accent:"#FCB7CF"},
    digits:[[.327,.332],[.602,.332],[.398,.668],[.673,.668]],
    font:"工坊铅印",weight:700,scale:2.98,
    hour:"#070305",minute:"#070305"
  },
  {
    id:"chisel",name:"极地切角",bg:{mode:"color",color:"#001716"},
    digits:[[.375,.328],[.642,.328],[.338,.672],[.605,.672]],
    font:"工坊棱角",weight:600,scale:3.1,italic:true,
    hour:"#E3FFFA",minute:"#39F9CC"
  },
  {
    id:"mist",name:"雾紫",bg:{mode:"color",color:"#120D20"},
    digits:[[.372,.322],[.642,.322],[.358,.678],[.628,.678]],
    font:"工坊柔圆",weight:400,scale:3.13,
    hour:"#E9DCFF",minute:"#B59AEA"
  },
  {
    id:"candy",name:"莓果胶囊",bg:{mode:"color",color:"#FBD5E3"},
    digits:[[.356,.323],[.644,.323],[.356,.677],[.644,.677]],
    font:"工坊胶囊",weight:800,scale:3.07,
    hour:"#6B0E39",minute:"#D00A58"
  },
  {
    id:"mosaic",name:"琉璃拼片",bg:{mode:"color",color:"#050303"},
    digits:[[.347,.325],[.653,.325],[.347,.675],[.653,.675]],
    font:"工坊拼片",weight:800,scale:3.1,
    hour:"#FFBF31",minute:"#38EC99"
  }
].map(d=>({
  ...d, top:.094,date:.906,smallFont:d.font,smallWeight:d.weight,
  smallScale:1.16,metricGap:1.45,calendarGap:.95,dayGap:.2,
  small:d.bg.ink||d.hour,dateColor:d.bg.accent||d.minute
}));
