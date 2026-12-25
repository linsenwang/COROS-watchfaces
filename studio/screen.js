// Remap colours before rasterising text. Flattening the entire dial would bake
// the current time and would also destroy the alpha edges of the digit masks.
window.PaceBlack=(()=>{
  const defaults={blackMode:true,blackThreshold:32};
  function settings(saved){
    const n=saved.blackThreshold;
    return {blackMode:saved.blackMode!==false,
      blackThreshold:Number.isInteger(n)&&n>=5&&n<=60?n:defaults.blackThreshold};
  }
  const level=s=>s.blackMode?Math.round(255*s.blackThreshold/100):0;
  function color(hex,cut){
    if(!cut||!hex)return hex;
    if(/^#[\da-f]{3}$/i.test(hex))hex="#"+hex.slice(1).split("").map(c=>c+c).join("");
    if(!/^#[\da-f]{6}$/i.test(hex))return hex;
    const n=parseInt(hex.slice(1),16);
    return Math.max(n>>16,(n>>8)&255,n&255)<=cut?"#000000":hex;
  }
  function styles(scene,raw,cut){
    if(!cut)return raw;
    let result=raw;
    for(const el of scene.elements){
      const src=raw[el.id]?.color||el.style?.color;
      if(!src||src==="#000000"||el.kind==="dateSeparator"||el.kind==="progressArc")continue;
      const mapped=color(src,cut);
      if(mapped===src)continue;
      if(result===raw)result={...raw};
      result[el.id]={...raw[el.id],color:mapped};
    }
    return result;
  }
  // Work at the resolution of each physical background. Max RGB, rather
  // than luminance, preserves saturated reds and blues on a limited palette.
  function flatten(ctx,cut,x=0,y=0,width=ctx.canvas.width,height=ctx.canvas.height,gradient=false){
    if(!cut)return false;
    const frame=ctx.getImageData(x,y,width,height),p=frame.data;
    // Canvas gradients contain a one-level dither. At the threshold it
    // becomes alternating solid black and bright pixels. Recover the local
    // gradient only near the cutoff and never sample across a hard edge.
    if(gradient){
      const original=p.slice(),stride=width*4;
      for(let i=stride+4;i<p.length-stride-4;i+=4){
        if(i%stride===0||i%stride===stride-4||Math.abs(Math.max(p[i],p[i+1],p[i+2])-cut)>4)continue;
        let r=0,g=0,b=0,n=0;
        for(let dy=-stride;dy<=stride;dy+=stride)for(let j=i+dy-4;j<=i+dy+4;j+=4){
          if(Math.abs(original[j]-p[i])>7||Math.abs(original[j+1]-p[i+1])>7||Math.abs(original[j+2]-p[i+2])>7)continue;
          r+=original[j];g+=original[j+1];b+=original[j+2];n++;
        }
        p[i]=r/n;p[i+1]=g/n;p[i+2]=b/n;
      }
    }
    let changed=false;
    for(let i=0;i<p.length;i+=4){
      if(!p[i+3]||p[i]>cut||p[i+1]>cut||p[i+2]>cut||!(p[i]|p[i+1]|p[i+2]))continue;
      p[i]=p[i+1]=p[i+2]=0;
      changed=true;
    }
    if(changed||gradient)ctx.putImageData(frame,x,y);
    return changed;
  }
  function surface(w,h){
    const cv=document.createElement("canvas");
    cv.width=w;cv.height=h;
    return cv.getContext("2d",{willReadFrequently:true});
  }
  const originals=new WeakMap();
  function original(image,cut){
    if(!cut)return image;
    const cached=originals.get(image);
    if(cached?.cut===cut)return cached.output;
    const ctx=surface(image.width,image.height);
    ctx.drawImage(image,0,0);
    const output=flatten(ctx,cut)?ctx.canvas:image;
    originals.set(image,{cut,output});
    return output;
  }
  const cache=new Map();
  function draw(ctx,w,h,bg,image,cut,paint){
    if(!cut)return paint(ctx,w,h,bg);
    if(bg.mode==="color")return paint(ctx,w,h,{...bg,color:color(bg.color,cut)});
    const key=[w,h,cut,bg.mode,bg.pattern,bg.tones,bg.ink,bg.accent,bg.from,bg.to,bg.angle].join("/");
    if(!cache.has(key)||cache.get(key).image!==image){
      const copy=surface(w,h);
      if(!paint(copy,w,h,bg))return false;
      flatten(copy,cut,0,0,w,h,bg.mode==="gradient"||bg.mode==="pattern"&&["facets","eclipse"].includes(bg.pattern));
      if(cache.size>=12)cache.delete(cache.keys().next().value);
      cache.set(key,{image,canvas:copy.canvas});
    }
    ctx.drawImage(cache.get(key).canvas,0,0,w,h);
    return true;
  }
  return {defaults,settings,level,color,styles,original,draw,flatten};
})();
