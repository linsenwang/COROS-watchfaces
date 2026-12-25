import {execFileSync} from "node:child_process";
import {copyFileSync,mkdirSync,chmodSync} from "node:fs";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("../",import.meta.url));
const target=resolve(process.argv[2]||join(root,"COROS 表盘工坊"));
mkdirSync(join(target,"upload"),{recursive:true});
execFileSync(process.execPath,["studio/build.mjs",join(target,"COROS 表盘工坊.html")],{cwd:root});
for(const file of ["server.mjs","coros.mjs","qrcode.mjs","LICENSE-qrcode","LICENSE-CorosLink"]){
  copyFileSync(join(root,"upload",file),join(target,"upload",file));
}
copyFileSync(join(root,"upload/README.md"),join(target,"使用说明.md"));
const script="启动表盘工坊.command";
copyFileSync(join(root,script),join(target,script));
chmodSync(join(target,script),0o755);
