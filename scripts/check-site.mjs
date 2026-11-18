import {buildProfile} from "./build-profile.mjs";
import assert from "node:assert/strict";
import {readFile,stat,readdir} from "node:fs/promises";
import {dirname,resolve,join,extname} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
const root=resolve(dirname(fileURLToPath(import.meta.url)),`../${buildProfile().output}`);
async function files(dir) {
  const result=[];
  for(const entry of await readdir(dir,{withFileTypes:true})){const path=join(dir,entry.name);result.push(...(entry.isDirectory()?await files(path):[path]));}
  return result;
}
const all=await files(root),htmlFiles=all.filter(p=>p.endsWith(".html"));
const homepage=await readFile(resolve(root,"index.html"),"utf8");
const base=homepage.match(/href="([^" ]*)assets\/site\.css"/)?.[1] || "/";
for(const file of all.filter(path=>path.endsWith(".js"))) execFileSync(process.execPath,["--check",file]);
for (const file of all.filter(path=>[".html", ".js", ".json", ".xml", ".txt"].includes(extname(path)))) {
  const content=await readFile(file,"utf8");
  // The explicitly requested feedback mailbox is public; repository identity remains forbidden.
  const publicContent = content;
  assert.doesNotMatch(publicContent,/bearcatty|github\.com|github\.io|cdn\.jsdelivr\.net\/gh\//i, `${file}: public repository information exposed`);
  assert.doesNotMatch(content,/href=["'][^"']*(?:changelog|issues)/i, `${file}: removed public navigation exposed`);
}
assert.ok(!all.some(path=>path.startsWith(resolve(root,"changelog")+"/")),"Removed changelog is still published");
assert.ok(!all.some(path=>/\.(?:sqlite3?(?:-wal|-shm)?|db|py|pem|key)$/.test(path)), 'Private service/database/credential file leaked into static output');
let links=0;
for(const file of htmlFiles) {
  const html=await readFile(file,"utf8");
  if(file===resolve(root,'google47967a21b8b751c2.html')){assert.equal(html.trim(),'google-site-verification: google47967a21b8b751c2.html');continue;}
  assert.match(html,/<!doctype html>/i,`${file}: missing HTML document`);
  assert.match(html,/<title>[^<]+<\/title>/,`${file}: missing title`);
  for(const [,url] of html.matchAll(/\b(?:href|src)="([^"#]+)"/g)) {
    if(/^(https?:|mailto:|data:)/.test(url)) continue;
    let target=decodeURIComponent(url.split(/[?#]/)[0]);
    if(base!=="/" && target.startsWith(base)) target=target.slice(base.length-1);
    if(!target) continue;
    const path=target.startsWith("/")?resolve(root,`.${target}`):resolve(dirname(file),target);
    const stats=await stat(path).catch(()=>null);
    assert.ok(stats,`${file}: broken link ${url}`);
    if(stats.isDirectory()) await stat(resolve(path,"index.html"));
    links++;
  }
}
for(const forbidden of ["package.json","node_modules",".git","background.js","capture.js","fixtures","beta_service","ops","operators.json","progress.json","instance.key",".local"]) {
  assert.ok(!all.some(path=>path.slice(root.length+1).split("/").includes(forbidden)),`Private/development file leaked: ${forbidden}`);
}
const manifest=JSON.parse(await readFile(resolve(root,"../extension/manifest.json"),"utf8"));
const archive=`page-memory-${manifest.version}${buildProfile().suffix}.zip`;
const hash=createHash("sha256").update(await readFile(resolve(root,"downloads",archive))).digest("hex");
assert.match(await readFile(resolve(root,"downloads",`${archive}.sha256`),"utf8"),new RegExp(`^${hash}`));
assert.match(await readFile(resolve(root,"index.html"),"utf8"),/没读完的标签/);
assert.doesNotMatch(await readFile(resolve(root,"index.html"),"utf8"),/http-equiv="refresh"/);
assert.match(await readFile(resolve(root,"app/index.html"),"utf8"),/点击浏览器右上角/);
assert.match(homepage, /href="mailto:hello@shiye\.app\?subject=/, "Missing feedback email entry");
const help = await readFile(resolve(root,"help/index.html"),"utf8");
assert.match(help, /id="feedback"/);
assert.match(help, /确认内容后发送/);
const analyticsEnabled=homepage.includes('data-hostname="shiye.app"');
const policyHeaders=await readFile(resolve(root,"_headers"),"utf8");
const htaccess=await readFile(resolve(root,".htaccess"),"utf8");
for(const source of [policyHeaders,htaccess]) {
  assert.equal(source.includes("https://static.cloudflareinsights.com"),analyticsEnabled);
  assert.equal(source.includes("https://cloudflareinsights.com"),analyticsEnabled);
}
for(const route of ["download/index.html","help/index.html","privacy/index.html"]) {
  assert.equal((await readFile(resolve(root,route),"utf8")).includes('data-token="'),analyticsEnabled);
}
for(const route of ["app/index.html","demo/index.html","demo/workspace/app.html","404.html"]) {
  assert.doesNotMatch(await readFile(resolve(root,route),"utf8"),/assets\/analytics\.js|data-cf-beacon|data-token=/);
}
console.log(`✓ ${htmlFiles.length} HTML documents, ${links} local links/assets, download checksum and public output boundary verified.`);

// Verify the downloaded ZIP itself, not just the page's configured link.
const descriptor=JSON.parse(await readFile(resolve(root,'downloads',`${archive}.json`),'utf8'));
const downloaded=resolve(root,'downloads',archive);
assert.equal(descriptor.sha256,createHash('sha256').update(await readFile(downloaded)).digest('hex'));
const zipManifest=JSON.parse(execFileSync('unzip',['-p',downloaded,'manifest.json'],{encoding:'utf8'}));
const zipConfig=execFileSync('unzip',['-p',downloaded,'beta-config.js'],{encoding:'utf8'});
assert.ok(!zipManifest.host_permissions?.length && !zipManifest.content_scripts?.length);
assert.equal(descriptor.statisticsDefault,false);
assert.equal(descriptor.profile,buildProfile().name);
if(buildProfile().enabled){
 const downloadPage=await readFile(resolve(root,'download/index.html'),'utf8');
 const helpPage=await readFile(resolve(root,'help/index.html'),'utf8');
 assert.doesNotMatch(downloadPage,/<h3>已经安装？<\/h3>/,'Public new-identity migration must not inherit generic in-place update');
 const migration=downloadPage.split('id="migrate-old-install"')[1]?.split('id="update-public-install"')[0];
 assert.ok(migration && migration.indexOf('导出 JSON')<migration.indexOf('独立的新文件夹') && migration.indexOf('独立的新文件夹')<migration.indexOf('导入备份') && migration.indexOf('导入备份')<migration.indexOf('确认导入完整后再停用'));
 assert.match(migration,/保留原插件和原文件夹/);
 assert.ok(downloadPage.split('id="update-public-install"')[1].includes(buildProfile().extensionId));
 assert.match(helpPage,/href="\/download\/#migrate-old-install"/);
 assert.equal(zipManifest.key,buildProfile().key);
 assert.equal(descriptor.extensionId,buildProfile().extensionId);
 assert.equal(descriptor.extensionApiBase,'https://shiye.app');
 assert.equal(descriptor.websiteApiBase,'/api/v1');
 assert.match(zipConfig,/BETA_API_BASE = "https:\/\/shiye\.app"/);
 assert.match(await readFile(resolve(root,'feedback/index.html'),'utf8'),/data-api-base="\/api\/v1"/);
}else{
 const downloadPage=await readFile(resolve(root,'download/index.html'),'utf8');
 assert.doesNotMatch(downloadPage,/id="migrate-old-install"|id="update-public-install"/);
 assert.match(downloadPage,/保留原先加载的扩展文件夹路径/);
 assert.equal(descriptor.extensionApiBase,'');
 assert.match(zipConfig,/BETA_API_BASE = ""/);
}
console.log(`✓ ${descriptor.profile} downloaded package identity/config matches descriptor`);
