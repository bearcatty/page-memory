import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {dirname, resolve, extname, sep} from "node:path";
import {fileURLToPath} from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../extension");
const types = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".json": "application/json"};
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    const file = resolve(root, `.${pathname === "/" ? "/app.html" : pathname}`);
    if (!file.startsWith(root + sep)) { response.writeHead(403); response.end(); return; }
    response.writeHead(200, {"Content-Type": types[extname(file)] || "text/plain; charset=utf-8", "Cache-Control": "no-store"});
    response.end(await readFile(file));
  } catch { response.writeHead(404); response.end("Not found"); }
});
server.listen(4173, "127.0.0.1", () => console.log("拾页管理页预览：http://127.0.0.1:4173（演示数据）"));
