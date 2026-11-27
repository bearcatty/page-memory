import {createServer} from "node:http";
import {readFile,stat} from "node:fs/promises";
import {dirname,resolve,extname,sep} from "node:path";
import {fileURLToPath} from "node:url";
const root=resolve(dirname(fileURLToPath(import.meta.url)),"../dist");
const mime={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".svg":"image/svg+xml",".png":"image/png",".zip":"application/zip",".xml":"application/xml",".txt":"text/plain; charset=utf-8"};
const headers=await readFile(resolve(root,"_headers"),"utf8");
const csp=headers.match(/Content-Security-Policy: (.+)/)[1];
const server=createServer(async(req,res)=>{
  try {
    const path=decodeURIComponent(new URL(req.url,"http://localhost").pathname);
    let file=resolve(root,`.${path}`);
    if(file!==root&&!file.startsWith(root+sep)){res.writeHead(403);res.end();return;}
    if((await stat(file)).isDirectory()) {
      if(!path.endsWith("/")){res.writeHead(301,{Location:`${path}/`});res.end();return;}
      file=resolve(file,"index.html");
    }
    res.writeHead(200,{"Content-Type":mime[extname(file)]||"application/octet-stream","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":csp});res.end(await readFile(file));
  }catch {res.writeHead(404,{"Content-Type":"text/html; charset=utf-8"});res.end(await readFile(resolve(root,"404.html")));}
});
const port=Number(process.env.PORT || 4174);
server.listen(port,"127.0.0.1",()=>console.log(`拾页官网预览：http://127.0.0.1:${port}`));
