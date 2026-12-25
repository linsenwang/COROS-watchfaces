// Compact native icons drawn on a 24-unit grid. Every path is local and
// independent of the UI font, emoji library and operating system.
window.DialSymbols=(()=>{
  const fields={battery:"metric:battery",slot:"complication:0",calendar:"weekday"};
  const cache=new Map();
  const names={auto:"随表盘",sport:"竞速",round:"圆润",matrix:"点阵",plain:"简约",off:"关闭"};
  const defaultTheme=d=>!d?.symbols||d.textRows?"off":"auto";
  function choice(d,theme=defaultTheme(d)){
    if(!d?.symbols||theme==="off")return "off";
    return styleFor(d.id,theme);
  }
  function styleFor(id,theme){
    if(theme&&theme!=="auto")return theme;
    if(id?.startsWith("nike")||["dash","chisel","volt"].includes(id))return "sport";
    if(id?.startsWith("nothing")||["mosaic","press"].includes(id))return "matrix";
    if(id?.startsWith("pixel")||["candy","duo","mist","lunar"].includes(id))return "round";
    return "plain";
  }
  function artwork(ctx,kind,index,style,color){
    const angular=style==="matrix",race=style==="sport",round=style==="round";
    const line=style==="plain";
    ctx.strokeStyle=ctx.fillStyle=color;
    ctx.lineWidth=2.35;ctx.lineCap=ctx.lineJoin="round";
    const shape=(d,outline=false)=>outline?ctx.stroke(new Path2D(d)):ctx.fill(new Path2D(d),"evenodd");
    const box=(x,y,w,h,r=0,outline=false)=>{
      ctx.beginPath();ctx.roundRect(x,y,w,h,r);
      if(outline)ctx.stroke();else ctx.fill();
    };
    const circle=(x,y,r)=>{ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();};
    if(kind==="battery"){
      if(index===0){
        if(angular)shape("M11 1H20V4H17V8H14V10H20V13H17V16H14V19H11V22H7V17H9V14H4V11H6V8H8V5H11Z");
        else if(round)shape("M13 1Q15 -1 15 2L14 9H20Q22 9 21 11L11 23Q9 25 9 22L10 15H4Q2 15 3 13Z");
        else if(race)shape("M11 1H20L14 9H22L6 24 10 14H2Z");
        else shape("M13.1 1.1C14.1 -.1 15.1 .4 14.9 2L13.3 9.7H20Q21.5 9.7 20.5 11.2L10.3 23C9.4 24 8.3 23.7 8.6 22.2L10.5 14.2H4Q2.5 14.2 3.5 12.9Z");
        return;
      }
      const n=Math.min(10,Math.max(0,index-1));
      if(race)ctx.transform(.91,0,-.15,1,3,0);
      const rad=angular?0:round?4.6:2.4;
      // An open frame and a separate cap keep both empty and full legible.
      box(1.6,5.1,18.5,13.8,rad,true);
      box(21.8,9,2.2,6,angular?0:1.1);
      if(n){
        if(angular){
          for(let i=0;i<Math.ceil(n/2);i++)box(4+i*2.9,7.6,i*2+1===n?1.05:2.28,8.8);
        }else box(4,7.55,Math.max(1.85,n*1.37),8.9,round?2:1);
      }
      return;
    }
    if(kind==="calendar"){
      box(2.6,4.8,18.8,16.4,angular?0:3.5,true);
      shape("M3 10H21M7.3 2V7.1M16.7 2V7.1",true);
      if(round)circle(8,15.6,2.05);
      else box(6.2,13.4,4.1,4.1,angular?0:.7);
      return;
    }
    if(race)ctx.transform(.94,0,-.13,1,2.3,0);
    if(kind==="heartRate"){
      if(angular){
        const rows=["0110110","1111111","1111111","0111110","0011100","0001000"];
        rows.forEach((row,y)=>[...row].forEach((on,x)=>{if(on==="1")box(1.15+x*3.15,3+y*3.15,2.88,2.9,.5);}));
      }else if(line)shape("M12 21 4.2 13.3C-2.5 6.7 6 0 12 6.4 18 0 26.5 6.7 19.8 13.3Z",true);
      else shape("M12 22C10.6 20.7 1 14.7 1 8.6 1 2.1 8.6 .7 12 5.6 15.4 .7 23 2.1 23 8.6 23 14.7 13.4 20.7 12 22Z");
    }else if(kind==="calories"){
      if(angular){
        shape("M9 1H13V4H16V10H18V7H20V11H22V18H19V21H16V23H8V21H5V18H2V11H5V8H8V5H9ZM11 12V15H9V19H15V15H13V12Z");
      }else{
        shape("M9 1Q8 .1 10 1C15 2.9 17.4 6.4 16.6 10.3Q19 9.6 19 6.8C24.7 14.1 21.7 22.8 12 23 5.7 23 1.7 18.6 2.8 13.2 3.7 9 11 6.3 9 1ZM12.3 10.6C12.3 14.2 8.4 14.6 8.4 18 8.4 22 15.8 22 15.8 17.8 15.8 14.7 14.6 12.8 12.3 10.6Z");
      }
    }else if(kind==="steps"){
      ctx.rotate(-.12);box(2.7,2.7,7.1,11.9,3.5);box(3.3,16,6,4.2,2);
      box(12.1,7.6,7.1,11.9,3.5);box(12.6,20.8,6,4.2,2);
    }else if(kind==="floors"){
      shape("M2 21V16H8V10H14V4H21V21Z");
    }else if(kind==="elevation"){
      shape("M1 20 10 3 15 12 18 8 24 20ZM8 11 10 10 12 11 10 7Z");
    }else if(kind==="temperature"){
      shape("M8 14V5A3 3 0 0 1 14 5V14A5 5 0 1 1 8 14ZM18 5H21M18 10H20",true);
      circle(11,17.7,2);
    }
  }
  function sprite(kind,size,style,color,index){
    const key=[kind,size,style,color,index].join("|");
    if(cache.has(key))return cache.get(key);
    const tile=document.createElement("canvas"),cv=document.createElement("canvas");
    tile.width=tile.height=size*4;cv.width=cv.height=size;
    const pen=tile.getContext("2d");
    pen.scale(tile.width/24,tile.height/24);
    artwork(pen,kind,index,style,color);
    const c=cv.getContext("2d",{willReadFrequently:true});
    c.imageSmoothingQuality="high";c.drawImage(tile,0,0,size,size);
    if(cache.size>=384)cache.delete(cache.keys().next().value);
    cache.set(key,cv);
    return cv;
  }
  function plan(d,scene,theme,bg,overrides,visibility,cut){
    const style=choice(d,theme),w=scene.width;
    if(style==="off"||!scene.lowerDown)return null;
    const icons={};
    for(const [key,id] of Object.entries(fields)){
      const spec=d.symbols[key],el=scene.element(id);
      if(!spec||!el||visibility[id]===false)continue;
      if(key==="battery"&&overrides[id]?.batteryRing)continue;
      if(key==="calendar"&&(!bg.mode||bg.mode==="none"))continue;
      const [x,y,extent,token]=spec;
      const st=overrides[id]||{};
      const hex=token==="small"||token==="dateColor"||!token?st.color||el.style.color||"#FFFFFF":
        token[0]==="#"?token:bg[token]||d.bg[token]||"#FFFFFF";
      const size=Math.max(10,Math.round(extent*w/1000));
      const anchor=d.anchors?.[key];
      const delta=(pos,axis)=>anchor?Math.round(pos-w*anchor[axis]):0;
      const dx=delta(el.bounds.x+el.bounds.w/2,0),dy=delta(el.bounds.y+el.bounds.h/2,1);
      icons[key]={style,color:PaceBlack.color(hex,cut),size,x:Math.round(x*w/1000-size/2)+dx,y:Math.round(y*w/1000-size/2)+dy};
      if(key==="calendar")icons[key].cut=cut;
    }
    // The fixed battery and an optional second battery read one shared
    // native folder. Centre the same artwork inside the slot in both paths.
    if(icons.slot){
      const {slot,battery=slot}=icons,delta=Math.round((slot.size-battery.size)/2);
      icons.slotBattery={...battery,x:slot.x+delta,y:slot.y+delta};
    }
    return icons;
  }
  function draw(c,item,kind,values){
    if(!item)return;
    const index=kind==="battery"?CorosWatchface.batteryPreviewStateIndex(12,values):undefined;
    // At high editor zoom, redraw the same paths at display density. All
    // native previews and files keep the exact dimensions of the sprite.
    const matrix=c.getTransform();
    const pixels=Math.max(item.size,Math.ceil(item.size*Math.min(matrix.a,5)));
    c.drawImage(sprite(kind,pixels,item.style,item.color,index),item.x,item.y,item.size,item.size);
    // Calendar is the only static sprite composited onto the background.
    // Its anti-aliased edge must obey the same threshold as that background.
    if(item.cut&&matrix.isIdentity)PaceBlack.flatten(c,item.cut,item.x,item.y,item.size,item.size);
  }
  // Map each candidate onto an independent, native control sprite. Choose
  // only files already present in the source. Temperature has a config key
  // but needs the otherwise unused exercise cell in the LOWER DOWN archive.
  const files={heartRate:"hr",calories:"kcal",steps:"step",elevation:"elevation",floors:"floor",temperature:"exercise"};
  function prepare(input,dir,scene,byName,write){
    const icons=input.symbols?.[dir],jobs=[];
    if(!icons)return jobs;
    const location=(symbol,origin={x:0,y:0})=>"{"+(symbol.x-origin.x)+","+(symbol.y-origin.y)+"}";
    const origin=CorosWatchface.parseConfigPos(scene.config.get("rect_control1_pos"))||{x:0,y:0};
    function emit(path,symbol,id,index){
      const name=dir+"/"+path;
      if(!byName.has(name))throw Error("自绘图标缺少源贴图 "+name);
      jobs.push({name,symbol,id,index});
    }
    const battery=icons.battery||(input.symbolSlots.some(s=>s.id==="battery")&&icons.slotBattery);
    if(icons.battery){
      write("battery_icon_dir","battery");
      write("battery_icon_pos",location(icons.battery));
    }
    if(battery)for(let i=0;i<12;i++)emit("battery/"+String(i).padStart(2,"0")+".png",battery,"battery",i);
    if(icons.slot)for(const slot of input.symbolSlots){
      const key=slot.prefix+"icon";
      if(slot.id==="battery"){
        write("control_battery_icon_dir","battery");write("control_battery_icon_pos",location(icons.slotBattery,origin));
        continue;
      }
      if(!files[slot.id]||!scene.config.has(key)||!scene.config.has(key+"_pos"))continue;
      const path="icon/"+files[slot.id]+".png";
      write(key,path.replace("/","\\"));
      write(key+"_pos",location(icons.slot,origin));
      emit(path,icons.slot,slot.id);
    }
    return jobs;
  }
  return {names,plan,draw,sprite,styleFor,defaultTheme,choice,prepare};
})();
