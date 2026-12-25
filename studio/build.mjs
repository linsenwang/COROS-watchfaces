// Regenerate the local, file:// compatible demo data after changing either asset.
import { readFileSync, writeFileSync } from "node:fs";
const encode = name => readFileSync(new URL(name, import.meta.url)).toString("base64");
const demo = {
  name:"LOWER DOWN-1e23bb3a.zip",
  zip:encode("../LOWER DOWN-1e23bb3a.zip"),
  image:"data:image/jpeg;base64,"+encode("summit.jpg")
};
writeFileSync(new URL("demo.js", import.meta.url), "window.studioDemo="+JSON.stringify(demo)+";\n");
// Optional single-file bundle for opening outside the source directory.
if(process.argv[2]){
  const read=name=>readFileSync(new URL("../"+name,import.meta.url),"utf8");
  const html=read("coros-face-studio.html")
    .replace('<link rel="stylesheet" href="studio/editor.css">',()=>"<style>"+read("studio/editor.css")+"</style>")
    .replace('src="COROS_Wearables_Logo.png"',()=> 'src="data:image/png;base64,'+encode("../COROS_Wearables_Logo.png")+'"')
    .replace(/<script src="([^"]+)">\s*<\/script>/g,(_,name)=>"<script>\n"+read(name).replace(/<\/script/gi,"<\\/script")+"\n</script>");
  writeFileSync(process.argv[2],html);
}
