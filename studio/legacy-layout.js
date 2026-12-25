// Reserve the whole 100 / 9999 row. The empty margin beside a shorter value
// prevents the icons from moving as the selected metric or charge level changes.
// Centres in this table are thousandths of the dial diameter.
window.legacyFaceLayout=d=>{
  const row=(batteryIcon,battery,slotIcon,slot,size,y=Math.round(d.top*1000))=>({
    ...d,
    top:y/1000,
    centers:{battery:[battery/1000,y/1000],slot:[slot/1000,y/1000]},
    symbols:{battery:[batteryIcon,y,size,"small"],slot:[slotIcon,y,size,"small"]}
  });
  switch(d.id){
    case "stripe":case "red":
      return row(234,359,511,678,70);
    case "paper":case "lunar":
      return row(303,400,527,651,58);
    case "solar":
      return row(312,404,532,650,56);
    case "volt":
      return row(282,389,522,662,64);
    case "offset":
      // Stack the two readings in the open quadrant opposite the hour.
      return {...d,smallScale:1.23,
        centers:{
          battery:[.759,.273],slot:[.779,.395],
          weekday:[.284,.605],month:[.194,.727],day:[.297,.727]
        },
        symbols:{
          battery:[635,273,64,"small"],slot:[635,395,64,"small"],
          calendar:[157,605,64,"dateColor"]
        }
      };
    case "press":
      // Keep the orange row clear of the edge of the orange panel.
      return {...row(297,397,510,638,52,92),smallScale:1.12};
    case "duo":case "ember":case "dash":case "serif":case "chisel":
    case "mist":case "candy":case "mosaic":
      return row(298,400,516,646,58,102);
    default:
      return d;
  }
};
