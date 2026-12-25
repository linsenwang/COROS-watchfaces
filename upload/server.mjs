import {createServer} from "node:http";
import {randomBytes} from "node:crypto";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {spawn} from "node:child_process";
import {inspect,limit,publish,share,WorkshopError} from "./coros.mjs";

const random=()=>randomBytes(24).toString("base64url");
const ttl=10*60*1000;
function ensure(value,message="请关闭上传窗口后重新打开。"){
  if(!value)throw new WorkshopError(message);
}
function describe(e){return e instanceof WorkshopError?e.message:"请求失败，请检查表盘及账号信息。";}
async function body(req,zip){
  const size=Number(req.headers["content-length"]);
  ensure(Number.isInteger(size)&&size>0&&size<=(zip?limit:16384),zip?"表盘文件须小于或等于 10 MB。":"请求大小无效。");
  ensure(req.headers["content-type"]===(zip?"application/zip":"application/json"));
  const chunks=[];
  for await(const chunk of req)chunks.push(chunk);
  const data=Buffer.concat(chunks);
  return zip?data:JSON.parse(data.toString());
}

export async function start({html,send=fetch}={}){
  if(!JSON.rawJSON)throw Error("请安装 Node.js 22.15 或更新版本。");
  const token=random();
  const source=readFileSync(html||new URL("../coros-face-studio.html",import.meta.url),"utf8");
  const assets=new Map();
  if(!html){
    for(const path of ["coros-watchface-renderer.js","coros-face-exporter.js","COROS_Wearables_Logo.png",
      "studio/controls.js","studio/minimal.js","studio/patterns.js","studio/demo.js","studio/editor.css","upload/client.js"]){
      assets.set("/"+path,readFileSync(new URL("../"+path,import.meta.url)));
    }
  }
  let active=null,busy=false,origin;
  function clear(){
    if(active)clearTimeout(active.timer);
    active=null;
  }
  function prepare(bytes){
    const meta=inspect(bytes);
    clear();
    const ticket=random();
    active={bytes,meta,ticket,timer:setTimeout(clear,ttl).unref()};
    return {...meta,ticket};
  }
  async function handle(req,res){
    const reply=(code,data,type="application/json; charset=utf-8")=>{
      res.writeHead(code,{"Content-Type":type});
      res.end(data);
    };
    const json=data=>reply(200,JSON.stringify(data));
    res.setHeader("Cache-Control","no-store");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("X-Frame-Options","DENY");
    res.setHeader("Cross-Origin-Resource-Policy","same-origin");
    res.setHeader("X-Content-Type-Options","nosniff");
    const nonce=random();
    res.setHeader("Content-Security-Policy",`default-src 'none'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob:; font-src 'self' data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
    if("http://"+req.headers.host!==origin)return reply(403,"{}");
    if(req.method==="GET"){
      if(req.url==="/"){
        const page=source.replace("<head>",`<head><meta name="workshop-session" content="${token}">`)
          .replace(/<script(?=[ >])/g,`<script nonce="${nonce}"`);
        return reply(200,page,"text/html; charset=utf-8");
      }
      if(assets.has(req.url)){
        const type=req.url.endsWith(".js")?"text/javascript; charset=utf-8":req.url.endsWith(".png")?"image/png":"text/css";
        return reply(200,assets.get(req.url),type);
      }
      return reply(404,"{}");
    }
    if(req.method!=="POST"||req.headers.origin!==origin||req.headers["x-workshop-session"]!==token||
       !["prepare","publish","share","release"].some(path=>req.url==="/upload/"+path))return reply(403,"{}");
    const zip=req.url==="/upload/prepare";
    const data=await body(req,zip);
    ensure(!busy,"已有上传正在进行，请等待完成。");
    if(zip)return json(prepare(data));
    ensure(active&&active.ticket===data.ticket,"本次上传已失效，请重新打开上传窗口。");
    if(req.url==="/upload/release"){clear();return json({});}
    const retry=req.url==="/upload/share",job=active;
    ensure(retry?job.saved:job.bytes&&!job.saved);
    busy=true;
    try{
      const result=await (retry?share(job):publish(job,data,send));
      if(!result.conflict)clear();
      json(result);
    }catch(e){
      if(job.saved)return json({saved:true,error:describe(e)});
      throw e;
    }finally{
      busy=false;
    }
  }
  const server=createServer({requestTimeout:30000,headersTimeout:10000},(req,res)=>{
    handle(req,res).catch(e=>{
      if(res.headersSent)return res.destroy();
      res.writeHead(400,{"Content-Type":"application/json; charset=utf-8"});
      res.end(JSON.stringify({error:describe(e)}));
    });
  });
  server.on("close",clear);
  await new Promise((ok,reject)=>server.once("error",reject).listen(0,"127.0.0.1",ok));
  origin="http://127.0.0.1:"+server.address().port;
  return {origin,server};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2);
  const {origin}=await start({html:args.find(a=>!a.startsWith("--"))});
  console.log("COROS 表盘工坊已启动。请保留此终端窗口，退出时按 Ctrl+C。\n"+origin);
  if(!args.includes("--no-open")&&process.platform==="darwin"){
    spawn("/usr/bin/open",[origin],{stdio:"ignore"}).on("error",()=>console.log("请手动打开上面的本机地址。"));
  }
}
