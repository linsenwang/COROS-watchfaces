// Adapted from CorosLink (MIT, AtoZ) corosWatchfaceService.ts,
// corosCredentialStore.ts and watchfaceTargets.ts. See LICENSE-CorosLink.
import {createCipheriv, createHash, randomBytes} from "node:crypto";
import {inflateRawSync, crc32} from "node:zlib";
import qrcode from "./qrcode.mjs";

const MiB=1024*1024;
export const limit=10*MiB;
const hosts={cn:"apicn",us:"api",eu:"apieu",sg:"apisg"};
const targets=[
  ["PACE 2","B18",240],["PACE 3","W331",240],["PACE 4","W336",390],
  ["PACE 4 Pro","W337",466],["PACE Pro","W332",416],["APEX Pro","B17",240],
  ["APEX 2","B21",240],["APEX 2 Pro","B20",260],["APEX 4","W541",260],
  ["VERTIX","B16",240],["VERTIX 2","B19",280],["VERTIX 2S","B19S",280],
  ["VERTIX 4","W706",466],["NOMAD","W942",260]
].map(([label,id,size])=>({label,id,size}));
export class WorkshopError extends Error {}
function check(condition,message="表盘压缩包不完整或格式不受支持。"){
  if(!condition)throw new WorkshopError(message);
}
const validId=value=>/^[1-9]\d{0,19}$/.test(String(value));
// Node 22 exposes the original numeric token. COROS IDs can exceed 2^53.
const readJSON=raw=>JSON.parse(raw,(k,v,context)=>
  typeof v==="number"&&["o_template_id","userId","watchFaceTemplateId"].includes(k)?context.source:v);

// Read in memory, never write ZIP entries to disk. Match Link's inventory
// bounds and verify both the local header and data CRC before any network I/O.
function inventory(bytes){
  check(bytes.length>=22&&bytes.length<=limit,"表盘文件为空或超过 COROS 的 10 MB 上传上限。");
  const end=bytes.lastIndexOf(Buffer.from([80,75,5,6]));
  const u16=i=>bytes.readUInt16LE(i),u32=i=>bytes.readUInt32LE(i);
  check(end>=0&&end+22<=bytes.length&&end+22+u16(end+20)===bytes.length&&u32(end+4)===0);
  const count=u16(end+10);
  let pos=u32(end+16),total=0,manifest;
  check(count>0&&count<=15000&&u16(end+8)===count&&pos+u32(end+12)===end);
  const files=new Set();
  for(let i=0;i<count;i++){
    check(pos+46<=end&&u32(pos)===0x02014b50&&!(u16(pos+8)&1));
    const clen=u32(pos+20),len=u32(pos+24),method=u16(pos+10),local=u32(pos+42);
    const name=bytes.subarray(pos+46,pos+46+u16(pos+28));
    const path=name.toString().normalize("NFC"),parts=path.replace(/\/$/,"").split("/");
    check(!files.has(path)&&path.length<=900&&!/[\\:\x00-\x1f\x7f]/.test(path)&&
      parts.length<=7&&parts.every(p=>p&&p!=="."&&p!==".."),"表盘包含重复或异常的文件路径。");
    files.add(path);
    total+=len;
    check(total<=200*MiB&&len<=5*MiB&&[0,8].includes(method));
    check(local+30<=pos&&u32(local)===0x04034b50&&method===u16(local+8));
    check(name.equals(bytes.subarray(local+30,local+30+u16(local+26))));
    const start=local+30+u16(local+26)+u16(local+28);
    check(start+clen<=pos);
    const source=bytes.subarray(start,start+clen);
    const data=method===8?inflateRawSync(source,{maxOutputLength:Math.max(len,1)}):source;
    check(data.length===len&&crc32(data)===u32(pos+16));
    if(path==="info.json"&&len<=MiB)manifest=readJSON(data.toString());
    pos+=46+u16(pos+28)+u16(pos+30)+u16(pos+32);
  }
  check(pos===end&&manifest&&files.has("watchface_customize.png"),"缺少表盘信息或预览图。请重新导出。");
  return {files,manifest};
}
export function inspect(bytes){
  let zip;
  try{zip=inventory(bytes);}catch(error){
    if(error instanceof WorkshopError)throw error;
    throw new WorkshopError("表盘文件损坏，无法读取压缩包。");
  }
  const {manifest:m,files}=zip;
  const sourceId=String(m.o_template_id), version=Number(m.o_wf_ver??0),diy=Number(m.o_diy_version??1);
  check(validId(sourceId)&&!m.coroslinkRecovery?.partial,"该文件缺少有效的 COROS 云端模板编号，请改用官方模板。");
  check(Number.isSafeInteger(version)&&version>=0&&version<=999&&Number.isSafeInteger(diy)&&diy>=1,"表盘版本无效。");
  const has=size=>files.has(`watchface_${size}x${size}/config.txt`);
  const models=targets.filter(t=>has(t.size)&&has(800)&&(t.id!=="W541"||has(240)));
  check(models.length,"未找到匹配机型的配置，请检查表盘的分辨率。");
  return {sourceId,version,models};
}

// COROS mobile login compatibility. Keep all tokens and account fields
// inside this process, out of URLs sent to the browser, logs and disk.
const appKey="3475792298363620";
function field(value){
  const key=Buffer.from(appKey),input=Buffer.from(value);
  for(let i=0;i<input.length;i++)input[i]^=key[i%key.length];
  const cipher=createCipheriv("aes-128-cbc",key,Buffer.from("weloop3_2015_03#"));
  return Buffer.concat([cipher.update(input),cipher.final()]).toString("base64");
}
function regionHint(){
  const {locale,timeZone}=Intl.DateTimeFormat().resolvedOptions();
  const {language,region:country="US"}=new Intl.Locale(locale).maximize();
  const mcc={AU:505,CA:302,CN:460,DE:262,ES:214,FR:208,GB:234,IT:222,JP:440,KR:450,NZ:530,US:310}[country]||310;
  return `DomainRegion(simMcc=${mcc},countryCode=${country},timeZoneId=${timeZone},language=${language},countryIso=${country.toLowerCase()})`;
}
function headers({installId,token,userId}){
  const YFHeader=JSON.stringify({appVersion:1125929972137984,clientType:1,language:"en-US",mobileName:installId,
    releaseType:1,systemDisplayId:"c"+createHash("sha256").update(installId).digest("hex"),systemVersion:"16",
    timezone:-Math.round(new Date().getTimezoneOffset()/15),userId:JSON.rawJSON(validId(userId)?userId:"0"),
    userSettingScope:"CAEQARgBIAEoATABOAFAAQ==",versionCode:"407081000"});
  return {Accept:"application/json, text/plain, */*",YFHeader,"app-state":"foreground","request-time":String(Date.now()),
    ...(token?{accesstoken:token}:{})};
}
async function request(session,path,body,allowConflict=false){
  const {token,host,send}=session;
  const query=token?"?accessToken="+encodeURIComponent(token):"";
  const form=body instanceof FormData;
  let response,payload;
  try{
    response=await send(`https://${host}.coros.com/coros${path}${query}`,{
      method:"POST",redirect:"error",signal:AbortSignal.timeout(45000),
      headers:{...headers(session),...(!form?{"Content-Type":"application/json"}:{})},
      body:form?body:JSON.stringify(body)
    });
    if(response.ok)payload=readJSON(await response.text());
  }catch{
    throw new WorkshopError(form?"未收到上传结果，请先在 COROS 中确认是否已保存，避免重复上传。":"未收到 COROS 的有效响应，请检查网络和账号地区。");
  }
  check(response.ok,`COROS 请求失败（HTTP ${response.status}）。`);
  const code=String(payload?.result??payload?.apiCode??"");
  if(allowConflict&&code==="1115")return null;
  check(code==="0000",code==="1019"?"登录已过期，请重新登录。":
    code==="9021"?"表盘文件过大，请精简背景。":
    `COROS 拒绝了${path==="/user/login"?"登录，请检查账号、密码和地区":"请求"}（${/^\d+$/.test(code)?code:"未知代码"}）。`);
  return payload.data||{};
}

export async function publish(job,input,send=fetch){
  const {name,model,region,account,password,backgroundImageId=13,language="en-US"}=input;
  const target=job.meta.models.find(t=>t.id===model);
  check(target&&typeof region==="string"&&Object.hasOwn(hosts,region),"请选择匹配的手表型号和账号地区。");
  check(typeof name==="string"&&name.trim()&&name.length<=64&&!/[\x00-\x1f\x7f]/.test(name),"请输入 1 到 64 个字符的表盘名。");
  check(Number.isSafeInteger(backgroundImageId)&&backgroundImageId>=0&&/^[a-z]{2,3}-[A-Z]{2}$/.test(language),"语言或背景编号无效。");
  check(typeof account==="string"&&account.trim()&&typeof password==="string"&&password,"请输入账号和密码。");
  const session={send,host:hosts[region],installId:job.installId??=randomBytes(16).toString("hex")};
  const digest=createHash("md5").update(password,"utf8").digest("hex");
  const replace=job.conflict===true&&input.replaceSession===true;
  job.phase="login";
  const login=await request(session,"/user/login",{account:field(account.trim()),accountType:2,appKey,
    checkStatus:replace?0:1,clientType:1,hasHrCalibrated:0,kbValidity:0,pwd:field(digest),region:regionHint(),skipValidation:false},!replace);
  if(!login){job.conflict=true;return {conflict:true};}
  job.conflict=false;
  session.token=login.accessToken?.trim();
  session.userId=login.userId;
  check(session.token,"COROS 未返回可用的登录会话。");
  const info={backgroundImageId,firmwareType:"COROS "+target.id,
    srcWatchFaceTemplateId:JSON.rawJSON(job.meta.sourceId),watchFaceTemplateName:name.trim()};
  const form=new FormData();
  form.append("jsonParameter",JSON.stringify({accessToken:session.token,...info,language,
    maxWatchFaceVersion:job.meta.version,releaseType:1,saveOrUpdate:1,version:2}));
  form.append("saveOrUpdate","1");
  form.append("watchFaceTemplateUserCustomZipFile",new Blob([job.bytes],{type:"application/zip"}),"watchFaceTemplateUserCustomZipFile.dat");
  job.phase="upload";
  const saved=await request(session,"/watchFaceTemplateUserCustom/saveOrUpdateV2",form);
  job.bytes=null; // Server acknowledged save. Never resubmit the archive to retry a link.
  const id=saved.watchFaceTemplateId??saved.watchFaceTemplateUserCustom?.watchFaceTemplateId;
  check(validId(id),"表盘已上传，COROS 未返回编号。请在 COROS 中查看。");
  job.saved={session,info:{...info,watchFaceTemplateId:JSON.rawJSON(String(id))}};
  return share(job);
}
export async function share(job){
  const {session,info}=job.saved;
  job.phase="share";
  const data=await request(session,"/watchface/share/createLink",{type:2,watchFaceTemplateUserCustom:info});
  const url=URL.parse(data.url);
  check(url?.origin==="https://faq.coros.com"&&!url.username&&!url.password,"未收到有效的 COROS 官方分享链接。");
  let qrDataUrl;
  try{
    const qr=qrcode(0,"M");
    qr.addData(url.href);
    qr.make();
    qrDataUrl=qr.createDataURL(6,24);
  }catch{/* The official link is still available if QR rendering fails. */}
  const expiresAt=Number(data.expireTimestamp);
  return {url:url.href,qrDataUrl,expiresAt:Number.isFinite(expiresAt)&&expiresAt>0?expiresAt:undefined};
}
