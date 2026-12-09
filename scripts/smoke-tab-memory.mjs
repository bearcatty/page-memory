import puppeteer from "puppeteer-core";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile, writeFile, cp, mkdtemp, mkdir, readdir, rm} from "node:fs/promises";
import {resolve, dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import {tmpdir} from "node:os";
const root=resolve(dirname(fileURLToPath(import.meta.url)),"..");
if(process.env.HEADLESS && process.env.HEADLESS!=="1") throw new Error("Headless only");
const scratch=await mkdtemp(resolve(tmpdir(),"shiye-tabs-")), extensionPath=resolve(scratch,"extension"), profile=resolve(scratch,"profile");
await cp(resolve(root,"extension"),extensionPath,{recursive:true});
const requests=[];
const server=createServer(async(req,res)=>{
  requests.push(req.url);
  if(req.url.startsWith("/redirect")){res.writeHead(302,{Location:"/destination"});res.end();return;}
  const body=await readFile(resolve(root,"tests/fixtures/article.html"),"utf8");
  res.writeHead(200,{"Content-Type":"text/html","Cache-Control":"no-store"});res.end(body);
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const origin=`http://127.0.0.1:${server.address().port}`;
let browser, app, extensionId;
const report={version:JSON.parse(await readFile(resolve(root,"extension/manifest.json"),"utf8")).version,headless:true,filter:process.env.TAB_SMOKE_ONLY||"all",checks:[],status:"running",limitation:"Native toolbar/permission gestures not exercised. Body permission seeded only in disposable extension. Isolated profile, no visible Chrome. Version-upgrade case verifies persisted data/settings only; experimental loader retained an old background registration, so native reload/new-worker activation after upgrade remains unverified."};
const errors=[];
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,timeout=12000){const end=Date.now()+timeout;while(Date.now()<end){const value=await fn();if(value)return value;await wait(100);}throw new Error(label);}
async function launch(userProfile=profile){
 browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",headless:true,ignoreDefaultArgs:["--disable-extensions"],args:["--no-first-run","--no-default-browser-check"],userDataDir:userProfile,defaultViewport:{width:1440,height:1000}});
 extensionId=await browser.installExtension(extensionPath);
 await openApp();
}
async function openApp(){
 app=await browser.newPage();app.on("pageerror",e=>errors.push(e.message));app.on("console",m=>{if(m.type()==="error")console.error("APP:",m.text());});
 await app.goto(`chrome-extension://${extensionId}/app.html#tabs`,{waitUntil:"domcontentloaded"});
 await app.bringToFront();
 try { await app.waitForFunction(()=>document.querySelector("#result-count").textContent.includes("条"),{timeout:10000,polling:100}); }
 catch(error){ console.error("INIT:",await app.evaluate(()=>({count:document.querySelector("#result-count").textContent,toast:document.querySelector("#toast").textContent})));throw error;}
}
const message=(value)=>app.evaluate(m=>chrome.runtime.sendMessage(m),value);
const records=()=>app.evaluate(async()=> (await import("./db.js")).allPages());
const find=async url=>(await records()).find(r=>r.url===url);
const create=(path,extra={})=>app.evaluate(({url,extra})=>chrome.tabs.create({url,active:false,...extra}),{url:`${origin}${path}`,extra});
const update=(id,patch)=>app.evaluate(({id,patch})=>chrome.tabs.update(id,patch),{id,patch});
const close=id=>app.evaluate(id=>chrome.tabs.remove(id),id);
async function settings(patch){await app.evaluate(async patch=>{const {settings={}}=await chrome.storage.local.get("settings");await chrome.storage.local.set({settings:{...settings,...patch}});},patch);}
async function check(name,fn){if(process.env.TAB_SMOKE_ONLY==="upgrade"&&!name.startsWith("生产0.3.2"))return;process.stdout.write(`• ${name} … `);try{const detail=await fn();report.checks.push({name,passed:true,detail});console.log("通过");}catch(e){report.checks.push({name,passed:false,error:e.message});throw e;}}
try{
 await launch();report.browser=await browser.version();
 let parent, child, duplicate;
 await check("默认关闭；后台标签不会自动入库或取得正文权限",async()=>{
   parent=await create("/parent");child=await create("/unread?utm_source=x",{openerTabId:parent.id});
   await wait(700);assert.equal((await records()).filter(r=>r.url.startsWith(origin)).length,0);
   assert.equal(await app.evaluate(()=>chrome.permissions.contains({origins:["http://*/*","https://*/*"]})),false);
 });
 await check("主动开启收下未激活标签，不激活、不重复加载、不注入正文",async()=>{
   await until(()=>app.evaluate(id=>chrome.tabs.get(id).then(t=>t.status==="complete"),child.id),"load fixture");
   const initialRequests=requests.length;
   const activeBefore=await app.evaluate(async()=> (await chrome.tabs.query({active:true,currentWindow:true}))[0].id);
   await app.locator("#enable-tab-memory").click();
   const r=await until(()=>find(`${origin}/unread`),"unread not collected");
   assert.equal(r.text,"");assert.equal(r.tabMemory.pending,true);assert.deepEqual(r.visits,[]);
   assert.equal(r.tabMemory.opens[0].source.url,`${origin}/parent`);
   assert.equal(await app.evaluate(async()=> (await chrome.tabs.query({active:true,currentWindow:true}))[0].id),activeBefore);
   assert.equal(await app.evaluate(id=>chrome.tabs.get(id).then(t=>t.active),child.id),false);
   assert.equal(requests.length,initialRequests);
   return {background:true,bodyEmpty:true,noExtraRequests:true,source:r.tabMemory.opens[0].source.url};
 });
 await check("同URL多窗口/跟踪参数去重，标题晚到不增加打开次数",async()=>{
   duplicate=await create("/unread?utm_source=other");
   await until(async()=> (await find(`${origin}/unread`))?.tabMemory.openCount>=2,"duplicate not merged");
   const win=await app.evaluate(url=>chrome.windows.create({url,focused:false}),`${origin}/unread`);
   await until(async()=> (await find(`${origin}/unread`))?.tabMemory.openCount>=3,"multiwindow missing");
   const count=(await find(`${origin}/unread`)).tabMemory.openCount;
   const target=await until(async()=> (await browser.pages()).find(page=>page.url().startsWith(`${origin}/unread`)),"background target unavailable");
   await target.evaluate(()=>{document.title="Late background title";});
   await until(async()=> (await find(`${origin}/unread`))?.title==="Late background title","late title not updated");
   await message({type:"COLLECT_OPEN_TABS"});
   assert.equal((await find(`${origin}/unread`)).tabMemory.openCount,count);
   assert.equal((await records()).filter(r=>r.url===`${origin}/unread`).length,1);
   await app.evaluate(id=>chrome.windows.remove(id),win.id);
 });
 await check("关闭后按域名/日期/状态召回，重新打开不标为已处理",async()=>{
   await close(child.id);await close(duplicate.id);
   await app.reload({waitUntil:"domcontentloaded"});
   await app.waitForFunction(()=>document.querySelectorAll(".card").length>=2);
   await app.type("#search","unread");
   await app.waitForFunction(()=>document.querySelectorAll(".card").length===1);
   await app.locator('[data-action="reopen"]').click();
   await until(()=>app.evaluate(url=>chrome.tabs.query({}).then(t=>t.some(x=>x.url===url)),`${origin}/unread`),"reopen missing");
   assert.equal((await find(`${origin}/unread`)).tabMemory.pending,true);
   await app.bringToFront(); // virtual tab only in this headless instance
   await app.locator('[data-action="process"]').click();
   await until(async()=> (await find(`${origin}/unread`))?.tabMemory.pending===false,"process not persisted");
   await app.select("#tab-status","pending");
   await app.waitForFunction(()=>document.querySelectorAll(".card").length===0);
   await app.select("#tab-status","done");
   await app.waitForFunction(()=>document.querySelectorAll(".card").length===1);
   await app.$eval("#search",n=>{n.value="";n.dispatchEvent(new Event("input",{bubbles:true}));});
   await app.select("#tab-status","all");
 });
 await check("导航重定向不留孤立临时卡片，hash路由保持独立",async()=>{
   const redirected=await create("/redirect");
   await until(()=>find(`${origin}/destination`),"destination missing");await wait(200);
   assert.equal(await find(`${origin}/redirect`),undefined);
   await update(redirected.id,{url:`${origin}/hash#/one`});
   await until(()=>find(`${origin}/hash#/one`),"route one missing");
   await update(redirected.id,{url:`${origin}/hash#/two`});
   await until(()=>find(`${origin}/hash#/two`),"route two missing");
   assert.ok(await find(`${origin}/hash#/one`));
 });
 await check("暂停/排除/关闭模式不收录；清空和删除不会被在开标签回填",async()=>{
   await settings({paused:true});const paused=await create("/paused");await wait(400);assert.equal(await find(`${origin}/paused`),undefined);
   await settings({paused:false,excludedDomains:["127.0.0.1"]});const excluded=await create("/excluded");await wait(400);assert.equal(await find(`${origin}/excluded`),undefined);
   await settings({excludedDomains:[]});await message({type:"SET_TAB_MEMORY",enabled:false});const off=await create("/off");await wait(400);assert.equal(await find(`${origin}/off`),undefined);
   await close(paused.id);await close(excluded.id);await close(off.id);
   await message({type:"SET_TAB_MEMORY",enabled:true});
   const deleted=await create("/deleted");await until(()=>find(`${origin}/deleted`),"delete fixture missing");
   await app.evaluate(async url=>(await import("./db.js")).mutatePage(url,()=>null),`${origin}/deleted`);
   await message({type:"COLLECT_OPEN_TABS"});assert.equal(await find(`${origin}/deleted`),undefined);
   await message({type:"COLLECT_OPEN_TABS",restoreDeleted:true});assert.ok(await find(`${origin}/deleted`));
   await settings({paused:true});
   const never=await create("/never-collected-before-clear");
   await wait(300);assert.equal(await find(`${origin}/never-collected-before-clear`),undefined);
   await message({type:"CLEAR_LIBRARY"});assert.equal((await records()).length,0);
   const stops=await app.evaluate(async url=>{
     const {openDatabase}=await import("./db.js");const {tabStopKey}=await import("./tab-memory.js");
     const key=await tabStopKey(url);const db=await openDatabase();
     return new Promise(resolve=>{const req=db.transaction("deleted").objectStore("deleted").getAllKeys();req.onsuccess=()=>resolve({hashPresent:req.result.includes(key),rawPresent:req.result.includes(url)});});
   },`${origin}/never-collected-before-clear`);
   assert.equal(stops.hashPresent,true);assert.equal(stops.rawPresent,false);
   await settings({paused:false});await message({type:"COLLECT_OPEN_TABS"});assert.equal((await records()).length,0);
   await close(never.id);await create("/never-collected-before-clear");await wait(300);assert.equal(await find(`${origin}/never-collected-before-clear`),undefined);
   await message({type:"COLLECT_OPEN_TABS",restoreDeleted:true});assert.ok((await records()).length>0);
 });
 await check("正常浏览器重开后元数据/已处理状态持久，模式仍由设置控制",async()=>{
   const r=await find(`${origin}/unread`);assert.ok(r);
   await app.evaluate(async url=>(await import("./db.js")).mutatePage(url,r=>({...r,tabMemory:{...r.tabMemory,pending:false}})),`${origin}/unread`);
   await browser.close();await launch();
   assert.equal((await find(`${origin}/unread`)).tabMemory.pending,false);
   assert.equal(await app.evaluate(async()=> (await chrome.storage.local.get("settings")).settings.tabMemoryEnabled),true);
 });
 await check("合法正文权限下补齐同一历史标签，已有状态/来源/标签/归档无损",async()=>{
   const manifest=JSON.parse(await readFile(resolve(extensionPath,"manifest.json"),"utf8"));
   await writeFile(resolve(extensionPath,"manifest.json"),JSON.stringify({...manifest,host_permissions:["http://*/*","https://*/*"]}));
   assert.equal(await browser.installExtension(extensionPath),extensionId);
   await writeFile(resolve(extensionPath,"manifest.json"),JSON.stringify(manifest));
   assert.equal(await browser.installExtension(extensionPath),extensionId);
   await openApp();
   await settings({captureDelay:1,reminder:false});
   await app.evaluate(async url=>(await import("./db.js")).mutatePage(url,r=>({...r,tags:["keep"],archived:true,starred:true})),`${origin}/unread`);
   const original=await find(`${origin}/unread`);
   const bodyTab=await create("/unread");
   await app.evaluate(id=>chrome.tabs.update(id,{active:true}),bodyTab.id);
   const saved=await until(async()=>{const r=await find(`${origin}/unread`);return r?.captureStatus==="article"&&r;},"body not captured");
   assert.ok(saved.text.includes("cyanmagnolia"));assert.equal(saved.tabMemory.pending,false);
   assert.deepEqual(saved.tags,["keep"]);assert.equal(saved.archived,true);assert.equal(saved.starred,true);
   assert.equal(saved.tabMemory.firstOpened,original.tabMemory.firstOpened);
   assert.equal((await records()).filter(r=>r.url===saved.url).length,1);
   await app.bringToFront();
   return {bodyCharacters:saved.text.length,uniqueRecord:true,organizationPreserved:true,nativePermissionGesture:false};
 });
 await check("隐身与受限页面不入库",async()=>{
   const context=await browser.createBrowserContext();const privatePage=await context.newPage();
   await privatePage.goto(`${origin}/incognito-only`);await wait(350);
   assert.equal(await find(`${origin}/incognito-only`),undefined);await context.close();
   const restricted=await app.evaluate(()=>chrome.tabs.create({url:"chrome://version",active:false}));
   await message({type:"COLLECT_OPEN_TABS"});
   assert.ok((await records()).every(r=>/^https?:/.test(r.url)));
   await close(restricted.id);
   return {incognitoContextChecked:true};
 });
 await check("实际导出v2到新配置导入恢复；旧备份不覆盖新记录，不迁移设置权限",async()=>{
   await app.bringToFront();
   const downloads=resolve(scratch,"downloads");await mkdir(downloads);
   const cdp=await browser.target().createCDPSession();
   await cdp.send("Browser.setDownloadBehavior",{behavior:"allow",downloadPath:downloads});
   await app.locator("#settings-btn").click();await app.locator("#export-btn").click();
   const file=await until(async()=> (await readdir(downloads)).find(name=>name.endsWith(".json")),"export download missing");
   const backup=JSON.parse(await readFile(resolve(downloads,file),"utf8"));assert.equal(backup.version,2);
   const expected=backup.pages.find(r=>r.url===`${origin}/unread`);
   await browser.close();await launch(resolve(scratch,"fresh-profile"));
   await app.locator("#settings-btn").click();
   await (await app.$("#import-file")).uploadFile(resolve(downloads,file));
   await until(()=>find(expected.url),"import missing");
   const imported=await find(expected.url);
   assert.deepEqual(imported.tabMemory,expected.tabMemory);assert.equal(imported.text,expected.text);
   assert.deepEqual(imported.tags,expected.tags);assert.equal(imported.archived,true);
   assert.equal(await app.evaluate(async()=> (await chrome.storage.local.get("settings")).settings.tabMemoryEnabled),false);
   assert.equal(await app.evaluate(()=>chrome.permissions.contains({origins:["http://*/*","https://*/*"]})),false);
   const {tabMemory,...legacy}=expected;
   const legacyPath=resolve(scratch,"legacy.json");
   await writeFile(legacyPath,JSON.stringify({version:1,pages:[{...legacy,title:"OLD OVERWRITE"},{...legacy,url:`${origin}/legacy-only`,title:"Legacy article"}]}));
   await (await app.$("#import-file")).uploadFile(legacyPath);
   await until(()=>find(`${origin}/legacy-only`),"legacy import missing");
   assert.equal((await find(expected.url)).title,expected.title);
   assert.equal((await find(`${origin}/legacy-only`)).tabMemory,undefined);
   return {v2Restored:true,v1Compatible:true,settingsAndPermissionsNotMigrated:true};
 });
 await check("生产0.3.2同路径数据保留，新模式默认关闭（原生重载未验）",async()=>{
   await browser.close();
   const candidate=resolve(scratch,"candidate");await cp(extensionPath,candidate,{recursive:true});
   const baseline=resolve(scratch,"baseline");await mkdir(baseline);
   const tar=resolve(scratch,"baseline.tar");
   execFileSync("git",["archive","--format=tar","--output",tar,"6658f3320a540ee8850139e15426a9b9c2060fb1","extension"],{cwd:root});
   execFileSync("tar",["-xf",tar,"-C",baseline]);
   await rm(extensionPath,{recursive:true});await cp(resolve(baseline,"extension"),extensionPath,{recursive:true});
   const upgradeProfile=resolve(scratch,"upgrade-profile");await launch(upgradeProfile);
   const oldId=extensionId;
   const oldManifest=JSON.parse(await readFile(resolve(extensionPath,"manifest.json"),"utf8"));assert.equal(oldManifest.version,"0.3.2");
   await writeFile(resolve(extensionPath,"manifest.json"),JSON.stringify({...oldManifest,host_permissions:["http://*/*","https://*/*"]}));
   await browser.installExtension(extensionPath);await writeFile(resolve(extensionPath,"manifest.json"),JSON.stringify(oldManifest));await browser.installExtension(extensionPath);await openApp();
   await settings({captureDelay:1,reminder:false,excludedDomains:["private.invalid"],paused:false});
   const tab=await create("/upgrade-real-article");await app.evaluate(id=>chrome.tabs.update(id,{active:true}),tab.id);
   const body=await until(async()=>{const r=await find(`${origin}/upgrade-real-article`);return r?.captureStatus==="article"&&r;},"baseline real capture missing");
   await app.evaluate(async url=>(await import("./db.js")).mutatePage(url,r=>({...r,tags:["upgrade-keep"],archived:true,starred:true})),body.url);
   await settings({paused:true});
   const before=await find(body.url),beforeSettings=await app.evaluate(async()=> (await chrome.storage.local.get("settings")).settings);
   await browser.close();
   await rm(extensionPath,{recursive:true});await cp(candidate,extensionPath,{recursive:true});
   await launch(upgradeProfile);assert.equal(extensionId,oldId);
   assert.equal(await app.evaluate(()=>chrome.runtime.getManifest().version),report.version);
   assert.deepEqual(await find(body.url),before);
   assert.deepEqual(await app.evaluate(async()=> (await chrome.storage.local.get("settings")).settings),beforeSettings);
   assert.equal((await find(body.url)).tabMemory,undefined);
   return {from:"0.3.2",to:"0.4.0",samePathAndProfile:true,realBodyCharacters:before.text.length,recordAndSettingsExact:true,upgradeDefaultOff:beforeSettings.tabMemoryEnabled!==true,nativeReloadAndNewWorkerActivationNotVerified:true};
 });
 report.status="passed";assert.deepEqual(errors,[]);
}catch(e){report.status="failed";report.error=e.stack;process.exitCode=1;console.error(e);}
finally{
 report.errors=errors;await mkdir(resolve(root,"artifacts"),{recursive:true});await writeFile(resolve(root,"artifacts/tab-memory-smoke-report.json"),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
 if(browser)await browser.close().catch(()=>{});await new Promise(r=>server.close(r));console.log(scratch);
}
