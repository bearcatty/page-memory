import puppeteer from "puppeteer-core";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile,writeFile,cp,mkdtemp,mkdir} from "node:fs/promises";
import {resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {spawn, execFileSync} from "node:child_process";
import {tmpdir} from "node:os";
const root=resolve(dirname(fileURLToPath(import.meta.url)),"..");
if(process.env.HEADLESS&&process.env.HEADLESS!=="1")throw new Error("Headless only");
const scratch=await mkdtemp(resolve(tmpdir(),"shiye-beta-")),ext=resolve(scratch,"extension");
await cp(resolve(root,"extension"),ext,{recursive:true});
const received=[],receipts=new Map();let allowedOrigin="",holdEvents=false,feedbackOffline=false,dropNextFeedbackReceipt=false,upstream="",service;
const server=createServer(async(req,res)=>{
 if(req.method==="GET"){res.writeHead(200,{"Content-Type":"text/html"});res.end('<title>PRIVATE_TAB_TITLE</title><p>public fixture</p>');return;}
 const headers={"Content-Type":"application/json","Access-Control-Allow-Origin":allowedOrigin,"Access-Control-Allow-Headers":"Content-Type","Access-Control-Allow-Methods":"POST, OPTIONS"};
 if(req.headers.origin&&req.headers.origin!==allowedOrigin){res.writeHead(403);res.end();return;}
 if(req.method==="OPTIONS"){res.writeHead(204,headers);res.end();return;}
 let text="";for await(const chunk of req)text+=chunk;
 const body=JSON.parse(text);received.push({path:req.url,body});
 if(upstream && !(holdEvents&&req.url.endsWith("/events")) && !(feedbackOffline&&req.url.endsWith("/feedback"))){
   const response=await fetch(`${upstream}${req.url}`,{method:"POST",headers:{"Content-Type":"application/json","Origin":allowedOrigin},body:text});
   const reply=await response.text();
   if(dropNextFeedbackReceipt&&req.url.endsWith("/feedback")){dropNextFeedbackReceipt=false;return; /* Persist upstream, withhold reply until client timeout. */}
   res.writeHead(response.status,headers);res.end(reply);return;
 }
 if(req.url==="/api/v1/events"){
  if(holdEvents)return;
  res.writeHead(200,headers);res.end(JSON.stringify({ok:true,accepted:body.events.length,duplicates:0}));return;
 }
 if(req.url==="/api/v1/feedback"){
  if(feedbackOffline){res.writeHead(503,headers);res.end(JSON.stringify({ok:false,error:{code:"unavailable",retryable:true}}));return;}
  const existed=receipts.has(body.request_id);if(!existed)receipts.set(body.request_id,`F-${crypto.randomUUID()}`);
  res.writeHead(existed?200:201,headers);res.end(JSON.stringify({ok:true,feedback_id:receipts.get(body.request_id),duplicate:existed}));return;
 }
 res.writeHead(404,headers);res.end('{}');
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));const origin=`http://127.0.0.1:${server.address().port}`;
await writeFile(resolve(ext,"beta-config.js"),`export const BETA_API_BASE=${JSON.stringify(origin)};\n`);
const manifest=JSON.parse(await readFile(resolve(ext,"manifest.json"),"utf8"));
await writeFile(resolve(ext,"manifest.json"),JSON.stringify({...manifest,host_permissions:[`${origin}/*`]}));
let browser,app;
const report={headless:true,backend:process.env.BETA_SERVICE_REF||"local-fixture",checks:[],status:"running",limitation:"Local protocol fixture only, not OP persistence/admin validation. Exact API-origin permission is seeded in disposable manifest; native permission prompts remain unverified. No visible Chrome."};
const errors=[];const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,timeout=10000){const end=Date.now()+timeout;while(Date.now()<end){const value=await fn();if(value)return value;await wait(100);}throw new Error(label);}
async function check(name,fn){process.stdout.write(`• ${name} … `);try{const detail=await fn();report.checks.push({name,passed:true,detail});console.log("通过");}catch(e){report.checks.push({name,passed:false,error:e.message});throw e;}}
const message=m=>app.evaluate(m=>chrome.runtime.sendMessage(m),m);
const events=()=>received.filter(x=>x.path.endsWith("/events"));
const feedback=()=>received.filter(x=>x.path.endsWith("/feedback"));
try{
 browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",headless:true,ignoreDefaultArgs:["--disable-extensions"],args:["--no-first-run","--no-default-browser-check"],userDataDir:resolve(scratch,"profile"),defaultViewport:{width:1440,height:1000}});
 const id=await browser.installExtension(ext);allowedOrigin=`chrome-extension://${id}`;
 if(process.env.BETA_SERVICE_ROOT){
  const snapshot=resolve(scratch,"server-source");await mkdir(snapshot);
  const archive=resolve(scratch,"server.tar");
  execFileSync("git",["archive","--format=tar","--output",archive,process.env.BETA_SERVICE_REF||"HEAD","beta_service"],{cwd:process.env.BETA_SERVICE_ROOT});
  execFileSync("tar",["-xf",archive,"-C",snapshot]);
  service=spawn("python3",["-m","beta_service.server","--data-dir",resolve(scratch,"server-data"),"--port","0","--origin",allowedOrigin],{cwd:snapshot,stdio:["ignore","pipe","pipe"]});
  upstream=await new Promise((resolvePort,reject)=>{let output="";const timer=setTimeout(()=>reject(new Error("service startup timeout")),10000);service.stdout.on("data",chunk=>{output+=chunk;const match=output.match(/127\.0\.0\.1:(\d+)/);if(match){clearTimeout(timer);resolvePort(`http://127.0.0.1:${match[1]}`);}});service.once("exit",code=>reject(new Error(`service exited ${code}`)));});
  report.limitation="Real OP service snapshot via loopback proxy + headless extension. Exact API-origin permission seeded only in test manifest. Admin/session/CSRF remain QA scope; native prompts unverified.";
 }
 app=await browser.newPage();app.on("pageerror",e=>errors.push(e.message));await app.goto(`${allowedOrigin}/app.html#tabs`);await app.bringToFront();
 await app.waitForFunction(()=>document.querySelector("#result-count").textContent.includes("条"),{polling:100});
 await check("默认未同意：标签收录/反馈面板不生成ID、不发送统计",async()=>{
  await app.locator("#enable-tab-memory").click();
  await app.evaluate(url=>chrome.tabs.create({url,active:false}),`${origin}/private-tab?private=SECRET_QUERY`);
  await until(()=>app.evaluate(async()=> (await import("./db.js")).allPages().then(r=>r.length>0)),"metadata missing");
  await app.locator("#feedback-btn").click();
  assert.equal((await message({type:"BETA_STATUS"})).consent,false);assert.equal(received.length,0);
  const state=await app.evaluate(()=>chrome.storage.local.get("betaState"));assert.equal(state.betaState,undefined);
 });
 await check("独立同意只发送新白名单事件，不回补已经开启的模式；重复开启去重",async()=>{
  await app.locator("#beta-enable").click();await until(()=>events().length===1,"consent not sent");
  assert.deepEqual(events()[0].body.events.map(e=>e.name),["consent_enabled"]);
  await app.locator("#beta-close").click();
  await message({type:"SET_TAB_MEMORY",enabled:false});await message({type:"SET_TAB_MEMORY",enabled:true});
  await until(()=>events().some(r=>r.body.events.some(e=>e.name==="history_mode_enabled")),"mode event not sent");
  const count=events().length;await message({type:"SET_TAB_MEMORY",enabled:false});await message({type:"SET_TAB_MEMORY",enabled:true});
  await wait(250);assert.equal(events().length,count);
 });
 await check("撤回中止待发/在途，服务无响应也不阻塞本机保存",async()=>{
  await app.locator("#feedback-btn").click();await app.locator("#beta-disable").click();
  await until(async()=>!(await message({type:"BETA_STATUS"})).consent,"withdraw not committed");
  holdEvents=true;const count=events().length;
  await app.locator("#beta-enable").click();await until(()=>events().length>count,"pending event missing");
  await app.locator("#beta-disable").click();
  await until(async()=>!(await message({type:"BETA_STATUS"})).consent,"pending withdrawal not committed");
  const state=await app.evaluate(async()=> (await chrome.storage.local.get("betaState")).betaState);
  assert.equal(state.instanceId,null);assert.equal(state.consent,false);assert.deepEqual(state.queue,[]);
  const started=Date.now();await app.evaluate(url=>chrome.tabs.create({url,active:false}),`${origin}/offline-core`);
  await until(()=>app.evaluate(async url=>(await import("./db.js")).allPages().then(r=>r.some(x=>x.url===url)),`${origin}/offline-core`),"core blocked by network");
  assert.ok(Date.now()-started<2000);
  const after=events().length;await app.evaluate(()=>chrome.alarms.create("beta-events",{when:Date.now()+500}));await wait(900);assert.equal(events().length,after);holdEvents=false;
 });
 await check("匿名反馈真实编号；失败草稿重试同ID、联系和关联仅显式选择",async()=>{
  await app.type("#feedback-message","Anonymous useful report");await app.locator("#feedback-submit").click();
  await until(()=>app.$eval("#feedback-result",n=>n.textContent.startsWith("已收到反馈")),"receipt missing");
  assert.equal(feedback()[0].body.email,undefined);assert.equal(feedback()[0].body.instance_id,undefined);
  if(upstream) dropNextFeedbackReceipt=true; else feedbackOffline=true;
  await app.type("#feedback-message","Voluntary retry report");await app.type("#feedback-email","volunteer@example.test");await app.locator("#feedback-link").click();
  await app.locator("#feedback-submit").click();await until(()=>app.$eval("#feedback-result",n=>n.textContent.startsWith("尚未确认成功")),"failure not shown");
  const pending=feedback().at(-1).body;assert.ok(pending.instance_id);assert.equal(pending.email,"volunteer@example.test");
  feedbackOffline=false;await app.locator("#feedback-submit").click();await until(()=>app.$eval("#feedback-result",n=>n.textContent.startsWith("已收到反馈")),"retry receipt missing");
  assert.equal(feedback().at(-1).body.request_id,pending.request_id);
  assert.equal((await message({type:"BETA_STATUS"})).consent,false);
  return {anonymousReceipt:true,retrySameRequestId:true,linkageIndependentOfTelemetry:true};
 });
 await check("线上白名单检查：不上传浏览URL/标题/搜索词/正文/累计条数",async()=>{
  const raw=JSON.stringify(received);assert.ok(!raw.includes("SECRET_QUERY"));assert.ok(!raw.includes("PRIVATE_TAB_TITLE"));
  for(const r of events()){
   assert.deepEqual(Object.keys(r.body).sort(),["events","instance_id","schema_version"]);
   for(const e of r.body.events)assert.deepEqual(Object.keys(e).sort(),["event_id","name","platform","version"]);
  }
  assert.deepEqual(errors,[]);
 });
 if(upstream){
  const counts=execFileSync("python3",["-c","import sqlite3,json,sys;from pathlib import Path;p=Path(sys.argv[1]);print(json.dumps({\"feedback_rows\":sqlite3.connect(p/\"feedback.sqlite3\").execute(\"select count(*) from feedback\").fetchone()[0],\"event_rows\":sqlite3.connect(p/\"metrics.sqlite3\").execute(\"select count(*) from events\").fetchone()[0]}))",resolve(scratch,"server-data")],{encoding:"utf8"});
  report.persistence=JSON.parse(counts);assert.equal(report.persistence.feedback_rows,2);assert.equal(report.persistence.event_rows,2);
 }
 report.status="passed";
}catch(e){report.status="failed";report.error=e.stack;process.exitCode=1;console.error(e);}
finally{report.errors=errors;await mkdir(resolve(root,"artifacts"),{recursive:true});await writeFile(resolve(root,"artifacts/beta-client-smoke-report.json"),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));if(browser)await browser.close().catch(()=>{});if(service)service.kill("SIGTERM");server.closeAllConnections();await new Promise(r=>server.close(r));console.log(scratch);}
