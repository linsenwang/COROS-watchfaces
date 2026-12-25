// The bridge exists only in pages served by the local workshop launcher.
(() => {
  "use strict";
  const token=document.querySelector('meta[name="workshop-session"]')?.content;
  const available=()=>!!token&&location.origin.startsWith("http://127.0.0.1:");
  async function post(action,data,zip=false){
    let response;
    try{
      response=await fetch("/upload/"+action,{
        method:"POST",redirect:"error",credentials:"omit",cache:"no-store",
        headers:{"X-Workshop-Session":token,"Content-Type":zip?"application/zip":"application/json"},
        body:zip?data:JSON.stringify(data)
      });
    }catch{throw Error(action==="publish"?"连接中断，请在 COROS 确认表盘是否已保存。":"本地服务已断开，请用启动器重新打开工坊。");}
    const result=await response.json();
    if(response.status===403)throw Error("本机服务已重启或会话失效，请先保存工程，再刷新页面。");
    if(!response.ok)throw Error(result.error||"请求失败，请重新打开工坊。");
    return result;
  }

  function panel(){
    document.getElementById("corosUpload")?.close();
    const el=document.createElement("dialog");
    el.id="corosUpload";
    el.setAttribute("aria-labelledby","upTitle");
    el.innerHTML=`<style>
      #corosUpload{color:var(--fg);border:0;border-radius:18px;box-shadow:0 25px 80px #09152436;width:min(420px,94vw);padding:22px;max-height:90dvh;overflow:auto}
      #corosUpload::backdrop{background:#0e17254d;backdrop-filter:blur(3px)}
      #corosUpload h2{font-size:18px;flex:1;margin:0}
      #corosUpload p{margin:10px 0;line-height:1.65;color:var(--fg2)}
      #corosUpload .upRow{display:flex;gap:10px;align-items:center}
      #corosUpload label{display:flex;flex-direction:column;font-weight:500;gap:4px;flex:1;min-width:0}
      #corosUpload fieldset{border:0;margin:12px 0 8px;padding:0;display:grid;gap:11px;min-width:0}
      #corosUpload input,#corosUpload select{width:100%;height:36px;padding:0 9px;border:1px solid var(--line2);background:white;border-radius:8px;font-weight:400}
      #corosUpload .btn{margin-top:7px;width:100%;height:38px}
      #corosUpload summary{cursor:pointer;color:var(--fg2);font-size:12px;margin:5px 0}
      #corosUpload a{display:block;word-break:break-all;color:#1763ac}
      #corosUpload img{max-width:100%;width:224px;display:block;margin:auto;image-rendering:pixelated}
      #corosUpload .notice{background:#fff1ee;color:#a13520;border-radius:9px;padding:10px}
    </style>
    <div class="upRow"><h2 id="upTitle">上传到 COROS</h2><button class="tool" aria-label="关闭">关闭</button></div>
    <div class="upContent"></div><p aria-live="polite" role="status" hidden></p>`;
    const find=selector=>el.querySelector(selector),content=find(".upContent"),close=find(".tool");
    close.onclick=()=>el.close();
    el.onkeydown=e=>e.stopPropagation();
    el.oncancel=e=>{if(close.disabled)e.preventDefault();};
    el.addEventListener("close",()=>el.remove());
    document.body.appendChild(el);
    el.showModal();
    const status=(text,warn=false)=>{
      const p=find('[role="status"]');
      p.hidden=!text;p.textContent=text;p.classList.toggle("notice",warn);
    };
    return {el,content,find,close,status};
  }
  function instructions(){
    const {content}=panel();
    content.innerHTML=`<p>当前是离线版。请先保存工程，再双击同目录的 <b>启动表盘工坊.command</b>，在新窗口导入工程后上传。</p>
      <p>启动器会在这台 Mac 上打开本地工坊。只有你确认登录并上传时，才会连接 COROS。</p>`;
  }
  async function show({bytes,name}){
    if(!available())return instructions();
    const {el,content,find,close,status}=panel();
    status("正在本机检查表盘和机型…");
    let job;
    try{job=await post("prepare",bytes,true);}catch(e){status(e.message,true);return;}
    const release=()=>post("release",{ticket:job.ticket}).catch(()=>{});
    if(!el.open){release();return;}
    el.addEventListener("close",release,{once:true});
    status("");
    content.innerHTML=`<p id="upMeta"></p>
      <form autocomplete="off">
      <fieldset>
      <label>表盘名称<input name="faceName" required maxlength="64"></label>
      <div class="upRow">
        <label>手表型号<select name="model" required><option value="">选择型号</option></select></label>
        <label>账号地区<select name="region"><option value="cn">中国大陆</option><option value="sg">亚太</option><option value="eu">欧洲</option><option value="us">美国</option></select></label>
      </div>
      <label>COROS 账号<input name="account" required placeholder="邮箱或手机号" maxlength="256" spellcheck="false" autocapitalize="off"></label>
      <label>密码<input name="password" required type="password" maxlength="512" autocomplete="off"></label>
      <details><summary>高级选项</summary><div class="upRow">
        <label>背景编号<input name="backgroundImageId" type="number" min="0" required value="13"></label>
        <label>语言<select name="language"><option value="en-US">English</option><option value="zh-CN">简体中文</option></select></label>
      </div></details>
      </fieldset>
      <p class="hint">将表盘发送到所选地区的 COROS 服务器并创建分享链接。拿到链接的人可访问表盘。工坊不会保存密码，手表安装需在手机上完成。</p>
      <button type="button" class="btn primary">登录并上传</button>
      </form>`;
    find("#upMeta").textContent=`模板 ${job.sourceId} · ${(bytes.byteLength/1048576).toFixed(2)} MB · 已通过本地检查`;
    const form=find("form"),fields=find("fieldset"),submit=find(".primary");
    form.onsubmit=e=>e.preventDefault();
    const names=form.elements;
    names.faceName.value=(name||"我的表盘").slice(0,64);
    for(const {id,label,size} of job.models)names.model.add(new Option(label+" · "+size,id));
    if(job.models.some(m=>m.id==="W331"))names.model.value="W331";  // PACE 3
    else if(job.models.length===1)names.model.selectedIndex=1;
    let retryLink=false,conflict=false;
    form.oninput=()=>{
      if(!retryLink){conflict=false;submit.textContent="登录并上传";status("");}
    };
    submit.onclick=async()=>{
      if(!retryLink&&!form.reportValidity())return;
      let payload={ticket:job.ticket};
      if(!retryLink)Object.assign(payload,{
        name:names.faceName.value,model:names.model.value,region:names.region.value,account:names.account.value,
        password:names.password.value,replaceSession:conflict,language:names.language.value,backgroundImageId:names.backgroundImageId.valueAsNumber
      });
      fields.disabled=submit.disabled=close.disabled=true;
      const labels={login:"正在登录 COROS",upload:"正在上传 "+(bytes.byteLength/1048576).toFixed(2)+" MB，等待 COROS 确认",share:"表盘已保存，正在创建分享链接"};
      const began=performance.now();
      status(labels[retryLink?"share":"login"]+"…");
      // Poll the local ticket only. Never retry the cloud upload on a delay.
      let pending=false;
      let timer=setInterval(async()=>{
        if(pending)return;
        pending=true;
        try{
          const {phase}=await post("progress",{ticket:job.ticket});
          if(timer&&labels[phase])status(labels[phase]+"… 已等待 "+Math.floor((performance.now()-began)/1000)+" 秒");
        }catch{/* The original publish request reports the final outcome. */}
        finally{pending=false;}
      },1000);
      try{
        const result=await post(retryLink?"share":"publish",payload);
        if(result.conflict){
          conflict=true;
          submit.textContent="继续登录并上传";
          status("此账号已在其他设备登录。继续可能让其他设备退出登录。",true);
          return;
        }
        names.password.value="";
        if(result.saved){
          retryLink=true;fields.hidden=true;
          submit.textContent="仅重试生成链接";
          status("表盘已保存。"+result.error,true);
          return;
        }
        find("#upTitle").textContent="已上传到 COROS";
        content.innerHTML=`<p>用手机扫描二维码或打开链接，在 COROS App 中完成安装。</p>
          <a target="_blank" rel="noopener noreferrer"></a><button class="btn">复制链接</button><p class="hint"></p>`;
        const a=find("a");
        a.href=result.url;a.textContent=result.url;
        if(result.qrDataUrl){
          const img=new Image();img.src=result.qrDataUrl;img.alt="COROS 官方分享链接";a.before(img);
        }
        if(result.expiresAt)find(".hint").textContent="有效期至 "+new Date(result.expiresAt).toLocaleString();
        find(".btn").onclick=async()=>{
          try{await navigator.clipboard.writeText(result.url);status("已复制链接");}
          catch{status("请选中上方链接，手动复制。");}
        };
        status("");
      }catch(e){
        names.password.value="";
        conflict=false;
        if(!retryLink)submit.textContent="登录并上传";
        status(e.message,true);
      }finally{
        clearInterval(timer);timer=null;
        delete payload.password;
        fields.disabled=submit.disabled=close.disabled=false;
      }
    };
  }
  window.CorosUpload=Object.freeze({available,show,instructions});
})();
