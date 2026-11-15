import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import {createServer} from 'node:https';
import {readFile, writeFile, mkdtemp, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {buildProfile} from './build-profile.mjs';
if (process.env.HEADLESS && process.env.HEADLESS !== '1') throw new Error('Headless only');
const profile=buildProfile('public-unpacked-pb1'), root=process.cwd();
const {version}=JSON.parse(await readFile('extension/manifest.json'));
const scratch=await mkdtemp(resolve(tmpdir(),'shiye-origin-'));
const requests=[], report={headless:true, profile:profile.name, expectedId:profile.extensionId, runs:[], limitation:'Isolated local TLS fixture mapped to shiye.app; no production traffic. Exact optional host grant seeded in disposable copy, then original optional-only manifest restored. Native prompt/toolbar and production proxy remain unverified.'};
let server;
try {
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',resolve(scratch,'key.pem'),'-out',resolve(scratch,'cert.pem'),'-days','1','-subj','/CN=shiye.app','-addext','subjectAltName=DNS:shiye.app'],{stdio:'ignore'});
 server=createServer({key:await readFile(resolve(scratch,'key.pem')),cert:await readFile(resolve(scratch,'cert.pem'))},async(req,res)=>{
  let body='';for await(const chunk of req) body+=chunk;
  requests.push({method:req.method,origin:req.headers.origin||null,host:req.headers.host,path:req.url});
  const origin=req.headers.origin;
  const allowed=origin===`chrome-extension://${profile.extensionId}`;
  const headers={'Content-Type':'application/json',...(allowed?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'POST, OPTIONS'}:{})};
  res.writeHead(allowed?200:403,headers);res.end(JSON.stringify({ok:allowed,feedback_id:'F-00000000-0000-4000-8000-000000000001'}));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 for (const pathName of ['one','other-location/nested']) {
  const start=requests.length, index=report.runs.length, ext=resolve(scratch,pathName);await mkdir(ext,{recursive:true});
  execFileSync('unzip',['-q',resolve(root,`artifacts/page-memory-${version}${profile.suffix}.zip`),'-d',ext]);
  const manifest=JSON.parse(await readFile(resolve(ext,'manifest.json')));
  assert.equal(manifest.key,profile.key);assert.ok(!manifest.host_permissions);assert.ok(!manifest.content_scripts);
  assert.equal(await readFile(resolve(ext,'beta-config.js'),'utf8'),`export const BETA_API_BASE = "https://shiye.app";\n`);
  const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,ignoreDefaultArgs:['--disable-extensions'],userDataDir:resolve(scratch,`profile-${index}`),args:['--no-first-run','--no-default-browser-check','--no-proxy-server','--ignore-certificate-errors',`--host-resolver-rules=MAP shiye.app 127.0.0.1:${server.address().port}`]});
  try {
   report.browserVersion=await browser.version();
   const id=await browser.installExtension(ext);assert.equal(id,profile.extensionId);
   let page=await browser.newPage();await page.goto(`chrome-extension://${id}/app.html`);
   const initial=await page.evaluate(async()=>({id:chrome.runtime.id,permission:await chrome.permissions.contains({origins:['https://shiye.app/*']}),storage:await chrome.storage.local.get(null)}));
   assert.equal(initial.permission,false);assert.notEqual(initial.storage.betaState?.consent,true);assert.equal(requests.length,start);
   // First exercise actual CORS preflight/POST without granting broader host access.
   const before=requests.length;
   const cors=await page.evaluate(async()=>{const res=await fetch('https://shiye.app/api/v1/feedback',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});return res.status;});
   assert.equal(cors,200);
   assert.deepEqual(requests.slice(before).map(r=>r.method),['OPTIONS','POST']);
   for(const req of requests.slice(before)){assert.equal(req.origin,`chrome-extension://${id}`);assert.equal(req.host,'shiye.app');}
   // Verify real Chrome optional-host grant retention, exact match and revocation.
   await writeFile(resolve(ext,'manifest.json'),JSON.stringify({...manifest,host_permissions:['https://shiye.app/*']}));
   assert.equal(await browser.installExtension(ext),id);
   await writeFile(resolve(ext,'manifest.json'),JSON.stringify(manifest));assert.equal(await browser.installExtension(ext),id);
   page=await browser.newPage();await page.goto(`chrome-extension://${id}/app.html`);
   const perms=await page.evaluate(async()=>({exact:await chrome.permissions.contains({origins:['https://shiye.app/*']}),other:await chrome.permissions.contains({origins:['https://other.invalid/*']})}));
   assert.deepEqual(perms,{exact:true,other:false});
   const grantedStart=requests.length;
   const receipt=await page.evaluate(async()=>{
    const {createBetaClient}=await import('./beta-client.js');const {BETA_API_BASE}=await import('./beta-config.js');
    const client=createBetaClient({storage:chrome.storage.local,fetcher:fetch,base:BETA_API_BASE,version:chrome.runtime.getManifest().version,permission:origin=>chrome.permissions.contains({origins:[`${origin}/*`]})});
    const status=await client.status();if(status.consent)throw new Error('Unexpected default consent');
    return client.submitFeedback({category:'problem',message:'Synthetic public ZIP origin fixture'});
   });
   assert.equal(receipt.feedback_id,'F-00000000-0000-4000-8000-000000000001');
   assert.equal(requests.at(-1).origin,`chrome-extension://${id}`);
   assert.equal(requests.at(-1).host,'shiye.app');
   assert.ok(requests.length>grantedStart);
   assert.equal(await page.evaluate(()=>chrome.permissions.remove({origins:['https://shiye.app/*']})),true);
   assert.equal(await page.evaluate(()=>chrome.permissions.contains({origins:['https://shiye.app/*']})),false);
   report.runs.push({path:pathName,id,defaultPermission:false,defaultRequests:0,actualRequests:requests.slice(before),exactGrantAndRevoke:true,manifestRestored:true});
  } finally {await browser.close();}
 }
 report.status='passed';
} catch(error){report.status='failed';report.error=error.stack;process.exitCode=1;}
finally {if(server)await new Promise(r=>server.close(r));await mkdir('artifacts/validation',{recursive:true});await writeFile('artifacts/validation/public-origin.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));await rm(scratch,{recursive:true,force:true});}
