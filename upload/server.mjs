import {createServer} from "node:http";
import {createHash,randomBytes} from "node:crypto";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {spawn} from "node:child_process";
import {inspect,limit,publish,share,WorkshopError} from "./coros.mjs";

const random=()=>randomBytes(24).toString("base64url");
const ttl=10*60*1000;
const defaultPort=17890;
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

export async function start({html,send=fetch,port=defaultPort,reuse=false}={}){
  if(!JSON.rawJSON)throw Error("请安装 Node.js 22.15 或更新版本。");
  ensure(Number.isInteger(port)&&port>=0&&port<=65535,"端口无效。");
  const token=random();
  const source=readFileSync(html||new URL("../coros-face-studio.html",import.meta.url),"utf8");
  const assets=new Map();
  if(!html){
    for(const path of ["coros-watchface-renderer.js","coros-face-exporter.js","COROS_Wearables_Logo.png",
      ...Array.from(source.matchAll(/<script src="(studio\/[a-z0-9-]+\.js)">/g),m=>m[1]),
      "studio/editor.css","upload/client.js"]){
      assets.set("/"+path,readFileSync(new URL("../"+path,import.meta.url)));
    }
  }
  // Identify the same build when the launcher is opened twice. Never send
  // the editor token, an archive or credentials in the availability probe.
  const hash=createHash("sha256").update(source);
  for(const [path,bytes] of assets)hash.update(path).update(bytes);
  for(const path of ["server.mjs","coros.mjs","qrcode.mjs"])hash.update(readFileSync(new URL(path,import.meta.url)));
  const build=hash.digest("hex");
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
    if(req.method==="HEAD"&&req.url==="/workshop"){
      res.setHeader("X-Coros-Workshop",build);
      return reply(204);
    }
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
       !["prepare","publish","share","release","progress"].some(path=>req.url==="/upload/"+path))return reply(403,"{}");
    const zip=req.url==="/upload/prepare";
    const data=await body(req,zip);
    if(req.url==="/upload/progress"){
      ensure(active&&active.ticket===data.ticket);
      return json({phase:busy?active.phase:null});
    }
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
  try{
    await new Promise((ok,reject)=>server.once("error",reject).listen(port,"127.0.0.1",ok));
  }catch(e){
    if(e.code!=="EADDRINUSE"||!reuse)throw e;
    origin="http://127.0.0.1:"+port;
    const probe=await fetch(origin+"/workshop",{method:"HEAD",redirect:"error",signal:AbortSignal.timeout(1500)}).catch(()=>null);
    if(probe?.status===204&&probe.headers.get("x-coros-workshop")===build)return {origin,reused:true};
    throw new WorkshopError("端口 "+port+" 已被其他程序或旧版工坊占用。请关闭旧服务，或用 --port=17891 指定其他端口。");
  }
  origin="http://127.0.0.1:"+server.address().port;
  return {origin,server};
}

async function launch(args){
  const opt=args.find(a=>a.startsWith("--port="));
  const port=opt?Number(opt.slice(7)):defaultPort;
  ensure(Number.isInteger(port)&&port>=1&&port<=65535,"请用 --port=17890 指定 1 至 65535 的端口。");
  const {origin,reused}=await start({html:args.find(a=>!a.startsWith("--")),port,reuse:true});
  console.log((reused?"工坊已在运行，沿用原来的本机地址。":"COROS 表盘工坊已启动。请保留此终端窗口，退出时按 Ctrl+C。")+"\n"+origin);
  if(!args.includes("--no-open")&&process.platform==="darwin"){
    spawn("/usr/bin/open",[origin],{stdio:"ignore"}).on("error",()=>console.log("请手动打开上面的本机地址。"));
  }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  launch(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
}
