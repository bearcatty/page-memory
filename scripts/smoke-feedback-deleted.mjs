import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {cp,readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {tmpdir} from 'node:os';
if(process.env.HEADLESS && process.env.HEADLESS!=='1')throw new Error('Headless only');
const scratch=await mkdtemp(resolve(tmpdir(),'shiye-deleted-')), ext=resolve(scratch,'extension');
let browser,server,deleted=true,allowedExtension='';const calls=[];
const report={headless:true,checks:[],limitation:'Isolated HTTP410 fixture, real production UI handlers; exact host permission seeded only in temporary manifest. No native grant/toolbar or production traffic; persistence/deletion already independently verified by QA.'};
try{
 server=createServer(async(req,res)=>{
  if(req.method==='GET'){
   let path=new URL(req.url,'http://fixture').pathname;if(path.endsWith('/'))path+='index.html';
   const file=resolve('dist-pb1',`.${path}`);
   if(!file.startsWith(resolve('dist-pb1')+'/')){res.writeHead(404);res.end();return;}
   try{const raw=await readFile(file);res.writeHead(200,{'Content-Type':{'.html':'text/html','.js':'text/javascript','.css':'text/css'}[extname(file)]||'application/octet-stream'});res.end(raw);}catch{res.writeHead(404);res.end();}return;
  }
  const origin=req.headers.origin;
  if(origin && ![allowedExtension,base].includes(origin)){res.writeHead(403);res.end();return;}
  const headers={'Content-Type':'application/json',...(origin?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'POST, OPTIONS'}:{})};
  if(req.method==='OPTIONS'){res.writeHead(200,headers);res.end('{}');return;}
  let raw='';for await(const chunk of req)raw+=chunk;
  calls.push(JSON.parse(raw));res.writeHead(deleted?410:201,headers);
  res.end(JSON.stringify(deleted?{ok:false,error:{code:'feedback_deleted',retryable:false}}:{ok:true,feedback_id:'F-00000000-0000-4000-8000-000000000001'}));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 var base=`http://127.0.0.1:${server.address().port}`;
 await cp('extension',ext,{recursive:true});const manifest=JSON.parse(await readFile(resolve(ext,'manifest.json')));
 await writeFile(resolve(ext,'manifest.json'),JSON.stringify({...manifest,host_permissions:[`${base}/*`]}));
 await writeFile(resolve(ext,'beta-config.js'),`export const BETA_API_BASE=${JSON.stringify(base)};\n`);
 browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,protocolTimeout:15000,ignoreDefaultArgs:['--disable-extensions'],userDataDir:resolve(scratch,'profile'),args:['--no-first-run','--no-default-browser-check'],defaultViewport:{width:1440,height:1200}});
 const id=await browser.installExtension(ext);allowedExtension=`chrome-extension://${id}`;
 const app=await browser.newPage();await app.goto(`${allowedExtension}/app.html`);await app.bringToFront();await app.waitForSelector('#feedback-btn');await app.click('#feedback-btn');await app.waitForSelector('#beta-dialog[open]');
 await app.type('#feedback-message','Synthetic deleted extension feedback');await app.click('#feedback-submit');
 await app.waitForFunction(()=>document.querySelector('#feedback-result').textContent.includes('已被删除'));
 const message=await app.$eval('#feedback-result',n=>n.textContent);assert.match(message,/清除本机草稿/);assert.doesNotMatch(message,/稍后重试|反馈已收到/);assert.equal(calls.length,1);const oldId=calls[0].request_id;
 await app.reload();await app.waitForSelector('#feedback-btn');await app.click('#feedback-btn');await app.waitForSelector('#beta-dialog[open]');
 assert.equal(await app.$eval('#feedback-message',n=>n.value),'Synthetic deleted extension feedback');assert.equal(calls.length,1);
 await app.click('#feedback-clear');await app.waitForFunction(()=>document.querySelector('#feedback-message').value==='');deleted=false;
 await app.type('#feedback-message','Synthetic explicitly new extension feedback');await app.click('#feedback-submit');await app.waitForFunction(()=>document.querySelector('#feedback-result').textContent.includes('已收到反馈'));
 assert.equal(calls.length,2);assert.notEqual(calls[1].request_id,oldId);report.checks.push({client:'extension',deletedMessage:message,retainedDraft:true,noAutomaticRetry:true,newIdOnlyAfterClear:true});
 const page=await browser.newPage();await page.goto(`${base}/feedback/`);await page.bringToFront();deleted=true;const start=calls.length;
 await page.type('textarea[name="message"]','Synthetic deleted website feedback');await page.click('#beta-feedback button[type="submit"]');await page.waitForFunction(()=>document.querySelector('#beta-feedback-status').textContent.includes('已被删除'));
 const websiteMessage=await page.$eval('#beta-feedback-status',n=>n.textContent);assert.match(websiteMessage,/开始新反馈/);assert.doesNotMatch(websiteMessage,/可以重试|反馈已收到/);assert.equal(calls.length,start+1);const websiteOld=calls.at(-1).request_id;
 await page.reload();assert.equal(calls.length,start+1);assert.equal(await page.$eval('textarea[name="message"]',n=>n.value),'Synthetic deleted website feedback');
 await page.click('#beta-feedback-new');deleted=false;await page.type('textarea[name="message"]','Synthetic explicitly new website feedback');await page.click('#beta-feedback button[type="submit"]');await page.waitForFunction(()=>document.querySelector('#beta-feedback-status').textContent.includes('反馈已收到'));
 assert.equal(calls.length,start+2);assert.notEqual(calls.at(-1).request_id,websiteOld);report.checks.push({client:'website',deletedMessage:websiteMessage,retainedDraft:true,noAutomaticRetry:true,newIdOnlyAfterExplicitNew:true});
 report.status='passed';
}catch(error){report.status='failed';report.error=error.stack;process.exitCode=1;}
finally{if(browser)await browser.close();if(server)await new Promise(r=>server.close(r));await mkdir('artifacts/validation',{recursive:true});await writeFile('artifacts/validation/feedback-deleted.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));await rm(scratch,{recursive:true,force:true});}
