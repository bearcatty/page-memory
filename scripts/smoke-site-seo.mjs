import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
const port=process.env.PORT || '4189',origin=`http://127.0.0.1:${port}`,out=resolve('artifacts/validation/site-seo');
await mkdir(out,{recursive:true});
const server=spawn(process.execPath,['scripts/preview-site.mjs'],{env:{...process.env,PORT:port},stdio:['ignore','pipe','pipe']});
let browser;const report={headless:true,checks:[],production:false};
try {
 await new Promise((done,fail)=>{const timer=setTimeout(()=>fail(new Error('Preview did not start')),10000);server.once('error',fail);server.once('exit',code=>fail(new Error(`Preview exited ${code}`)));server.stdout.once('data',()=>{clearTimeout(timer);done();});});
 for(const prefix of ['', 'en/'])for(const route of ['', 'download/', 'help/', 'privacy/']){
  const response=await fetch(origin+'/'+prefix+route);assert.equal(response.status,200);report.checks.push(`200 /${prefix+route}`);
 }
 const redirect=await fetch(origin+'/en/help',{redirect:'manual'});assert.equal(redirect.status,301);assert.equal(redirect.headers.get('location'),'/en/help/');
 for(const path of ['/missing-seo-page/','/en/missing-seo-page/','/ops/']){const response=await fetch(origin+path);assert.equal(response.status,404);assert.match(await response.text(),/noindex/);}
 report.checks.push('single directory redirect; real 404 for unknown zh/en/ops paths');
 browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--no-first-run','--no-default-browser-check'],defaultViewport:{width:390,height:844}});
 const page=await browser.newPage();await page.setJavaScriptEnabled(false);
 for(const prefix of ['', 'en/'])for(const route of ['', 'download/', 'help/', 'privacy/']){
  await page.goto(origin+'/'+prefix+route);
  const body=await page.$eval('main',n=>n.innerText);assert.ok(body.trim().length>100);assert.equal(await page.evaluate(()=>document.documentElement.lang),prefix?'en':'zh-CN');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`JS off overflow ${prefix+route}`);
 }
 report.checks.push('8 public routes readable without JS, correct language and 390px width');
 for(const [path,lang] of [['de/','de'],['ja/','ja'],['en/guides/save-unread-tabs/','en'],['en/guides/find-closed-tabs/','en']]) {
  const response=await page.goto(origin+'/'+path);assert.equal(response.status(),200);
  assert.equal(await page.evaluate(()=>document.documentElement.lang),lang);
  assert.ok((await page.$eval('main',n=>n.innerText)).length>800);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),path);
 }
 report.checks.push('de/ja and 2 en guides are HTTP200, static without JS, correct language and 390px no overflow');

 await page.setJavaScriptEnabled(true);await page.evaluateOnNewDocument(()=>Object.defineProperty(navigator,'language',{get:()=> 'en-GB'}));
 const errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('console',m=>{if(m.type()==='error'&&/Content Security Policy|Refused to/.test(m.text()))errors.push(m.text());});
 await page.goto(origin+'/');await page.waitForSelector('[data-language="en"][data-recommended]');assert.equal(new URL(page.url()).pathname,'/');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'recommendation overflow');
 await page.click('[data-language="en"]');await page.waitForFunction(()=>location.pathname==='/en/');
 await page.screenshot({path:resolve(out,'en-home-mobile.png'),fullPage:true});
 for(const route of ['download/','help/','privacy/']){
  await page.goto(origin+'/en/'+route);await page.waitForSelector('main');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),route);
 }
 await page.goto(origin+'/help/');assert.equal(new URL(page.url()).pathname,'/help/');await page.waitForSelector('[data-language="en"][data-recommended]');
 assert.equal(await page.evaluate(()=>localStorage.getItem('shiye-ui-language')),'en');
 await page.click('[data-language="zh-CN"]');await page.reload();assert.equal(new URL(page.url()).pathname,'/help/');assert.equal(await page.evaluate(()=>localStorage.getItem('shiye-ui-language')),'zh-CN');
 await page.goto(origin+'/en/');await page.waitForSelector('[data-language="zh-CN"][data-recommended]');assert.equal(new URL(page.url()).pathname,'/en/');assert.deepEqual(errors,[]);
 report.checks.push('browser recommendation and manual preference persist without redirecting fixed routes; 390px English pages and CSP pass');
 report.status='passed';
} catch(error){report.status='failed';report.error=error.stack;throw error;}
finally{if(browser)await browser.close();server.kill();await writeFile(resolve(out,'report.json'),JSON.stringify(report,null,2));}
console.log(JSON.stringify(report,null,2));
