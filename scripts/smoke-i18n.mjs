import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {cp,readFile,writeFile,mkdir,mkdtemp,rm,readdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {tmpdir} from 'node:os';
if(process.env.HEADLESS && process.env.HEADLESS!=='1')throw new Error('Headless only');
const scratch=await mkdtemp(resolve(tmpdir(),'shiye-i18n-')),ext=resolve(scratch,'extension'),out=resolve('artifacts/validation/i18n');await mkdir(out,{recursive:true});
const report={headless:true,checks:[],limitations:'Isolated profiles and synthetic import data only. Browser language emulated through navigator for deterministic macOS testing; native Chrome UI language/toolbar/grant/date picker remain unverified. Virtual tab activation stays inside headless Chrome. No production requests.'};
let browser,server;
const downloads=resolve(scratch,'downloads');await mkdir(downloads);
const screenshot=async(page,name)=>page.screenshot({path:resolve(out,name+'.png'),fullPage:true});
const check=async(name,fn)=>{console.log(name);await fn();report.checks.push(name);};
try{
 server=createServer(async(req,res)=>{
  let path=new URL(req.url,'http://fixture').pathname;if(path.endsWith('/'))path+='index.html';const file=resolve('dist',`.${path}`);
  if(!file.startsWith(resolve('dist')+'/')){res.writeHead(404);res.end();return;}
  try{const raw=await readFile(file);const policy=(await readFile('dist/_headers','utf8')).match(/Content-Security-Policy: (.+)/)?.[1];res.writeHead(200,{...(policy?{'Content-Security-Policy':policy}:{}),'Content-Type':{'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json'}[extname(file)]||'application/octet-stream'});res.end(raw);}catch{res.writeHead(404);res.end();}
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;
 await cp('extension',ext,{recursive:true});
 browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,protocolTimeout:15000,ignoreDefaultArgs:['--disable-extensions'],userDataDir:resolve(scratch,'profile'),args:['--no-first-run','--no-default-browser-check','--lang=en-US'],defaultViewport:{width:1440,height:1000}});
 const id=await browser.installExtension(ext),base=`chrome-extension://${id}`;
 const app=await browser.newPage();await app.evaluateOnNewDocument(()=>Object.defineProperty(navigator,'language',{get:()=> 'fr-FR'}));await app.emulateTimezone('America/Los_Angeles');await app.goto(base+'/app.html');await app.bringToFront();
 await check('Browser fallback to English; no permission or consent change',async()=>{
  await app.waitForFunction(()=>document.documentElement.lang==='en' && document.querySelector('#page-title')?.textContent.includes('Every read'));
  const state=await app.evaluate(async()=>({permissions:await chrome.permissions.getAll(),settings:(await chrome.storage.local.get('settings')).settings,beta:(await chrome.runtime.sendMessage({type:'BETA_STATUS'}))}));
  assert.equal(state.permissions.origins?.length||0,0);assert.notEqual(state.settings?.tabMemoryEnabled,true);assert.equal(state.beta.consent,false);await screenshot(app,'en-library');
 });
 await check('Manual Chinese override persists across reopen; English restore',async()=>{
  await Promise.all([app.waitForNavigation(),app.select('[data-language-select]','zh-CN')]);await app.waitForFunction(()=>document.documentElement.lang==='zh-CN');await app.click('#settings-btn');await app.waitForSelector('#settings[open]');assert.match(await app.$eval('#settings-title',n=>n.textContent),/设置与数据/);await app.click('#settings-close');assert.match(await app.$eval('#page-title',n=>n.textContent),/每一次阅读/);
  const reopen=await browser.newPage();await reopen.evaluateOnNewDocument(()=>Object.defineProperty(navigator,'language',{get:()=> 'de-DE'}));await reopen.goto(base+'/app.html');assert.equal(await reopen.evaluate(()=>document.documentElement.lang),'zh-CN');await reopen.close();await app.bringToFront();
  await Promise.all([app.waitForNavigation(),app.select('[data-language-select]','en')]);await app.waitForFunction(()=>document.documentElement.lang==='en');
 });
 await check('English popup, settings, history onboarding and feedback',async()=>{
  await app.click('#feedback-btn');await app.waitForSelector('#beta-dialog[open]');await app.type('#feedback-message','UNSENT_LANGUAGE_DRAFT');
  const popup=await browser.newPage();await popup.evaluateOnNewDocument(()=>{const original=chrome.runtime.sendMessage.bind(chrome.runtime);chrome.runtime.sendMessage=(message,...rest)=>{if(message.type==='CAPTURE_ACTIVE_TAB')sessionStorage.setItem('locale-capture-calls',String(Number(sessionStorage.getItem('locale-capture-calls')||0)+1));return original(message,...rest);};});await popup.setViewport({width:420,height:1000});await popup.goto(base+'/popup.html');await popup.bringToFront();await popup.waitForFunction(()=>document.documentElement.lang==='en' && document.querySelector('#save').textContent==='Save this page');await popup.waitForFunction(()=>!document.querySelector('#save').disabled);assert.equal(await popup.evaluate(()=>Number(sessionStorage.getItem('locale-capture-calls'))),1);await popup.select('[data-language-select]','zh-CN');await popup.waitForFunction(()=>document.documentElement.lang==='zh-CN' && document.querySelector('#save').textContent==='保存当前页');assert.equal(await popup.evaluate(()=>Number(sessionStorage.getItem('locale-capture-calls'))),1);await popup.click('#save');await popup.waitForFunction(()=>!document.querySelector('#save').disabled);assert.equal(await popup.evaluate(()=>Number(sessionStorage.getItem('locale-capture-calls'))),2);await popup.select('[data-language-select]','en');await popup.waitForFunction(()=>document.querySelector('#save').textContent==='Save this page');assert.equal(await popup.evaluate(()=>Number(sessionStorage.getItem('locale-capture-calls'))),2);await screenshot(popup,'en-popup');assert.ok(await popup.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await popup.close();await app.bringToFront();assert.equal(await app.$eval('#feedback-message',n=>n.value),'UNSENT_LANGUAGE_DRAFT');assert.equal(await app.evaluate(()=>document.documentElement.lang),'en');await app.click('#beta-close');
  await app.click('#settings-btn');await app.waitForSelector('#settings[open]');await screenshot(app,'en-settings');await app.click('#settings-close');
  await app.goto(base+'/app.html#tabs');await app.bringToFront();await app.waitForFunction(()=>document.querySelector('#page-title').textContent.includes('Close the tab'));await screenshot(app,'en-tab-memory');
  await app.click('#feedback-btn');await app.waitForSelector('#beta-dialog[open]');assert.match(await app.$eval('#beta-title',n=>n.textContent),/Feedback/);await app.click('#feedback-message',{clickCount:3});await app.keyboard.press('Backspace');await screenshot(app,'en-feedback');await app.click('#beta-close');
  const misses=await app.evaluate(async()=>[...(await import('./i18n.js')).missingTranslations]);assert.deepEqual(misses,[]);
 });
 await check('Import preserves original title/body/numeric timestamps and local-zone date filters',async()=>{
  const stamps=['2026-11-15T00:30:00Z','2026-11-15T08:30:00Z','2026-11-14T12:30:00Z'].map(Date.parse);
  const pages=stamps.map((t,i)=>({url:`https://example.invalid/i18n-${i}`,title:`PRIVATE_ORIGINAL_${i}_保存当前页`,text:('PRIVATE_BODY_原文不翻译 '+i+' ').repeat(30),firstVisited:t,lastVisited:t,visits:[t],tags:i===0?["开发"]:[]}));const file=resolve(scratch,'backup.json');await writeFile(file,JSON.stringify({version:2,pages}));
  await app.goto(base+'/app.html');await app.bringToFront();await app.click('#settings-btn');await app.waitForSelector('#settings[open]');await (await app.$('#import-file')).uploadFile(file);await app.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Imported 3'));await app.click('#settings-close');
  const actual=await app.evaluate(async()=> (await (await import('./db.js')).allPages()).map(p=>({title:p.title,text:p.text,lastVisited:p.lastVisited})));assert.deepEqual(actual.map(p=>p.title).sort(),pages.map(p=>p.title).sort());for(const p of actual){assert.equal(typeof p.lastVisited,'number');assert.ok(p.text.includes('原文不翻译'));}assert.ok((await app.$$eval('.card .tag',nodes=>nodes.map(n=>n.textContent))).includes('开发'),'Custom tag must stay original');
  await app.type('#search','PRIVATE_BODY');await app.waitForFunction(()=>document.querySelectorAll('#cards .card').length===3);await app.click('.card-open');await app.waitForSelector('#reader[open]');assert.match(await app.$eval('#reader-title',n=>n.textContent),/保存当前页/);assert.match(await app.$eval('#reader-text',n=>n.textContent),/原文不翻译/);await app.click('#reader-close');await app.click('#search',{clickCount:3});await app.keyboard.press('Backspace');
  await app.click('#filter-btn');await app.waitForSelector('#date-filters:not([hidden])');
  async function filter(date){for(const selector of ['#from-date','#to-date'])await app.$eval(selector,(node,value)=>{node.value=value;node.dispatchEvent(new Event('change',{bubbles:true}));},date);await app.waitForFunction(()=>!document.querySelector('#result-count').textContent.includes('…')).catch(()=>{});}
  await filter('2026-11-14');await app.waitForFunction(()=>document.querySelectorAll('#cards .card').length===2);assert.match(await app.$eval('.card[data-id="https://example.invalid/i18n-0"] .card-footer',n=>n.textContent),/Nov 14/);
  await app.emulateTimezone('Pacific/Kiritimati');await app.reload();await app.bringToFront();await app.click('#filter-btn');await filter('2026-11-15');await app.waitForFunction(()=>document.querySelectorAll('#cards .card').length===3);assert.match(await app.$eval('.card[data-id="https://example.invalid/i18n-0"] .card-footer',n=>n.textContent),/Nov 15/);
  const cdp=await browser.target().createCDPSession();await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  await app.click('#settings-btn');await app.waitForSelector('#settings[open]');await app.click('#export-btn');
  let files=[];for(let attempt=0;attempt<50;attempt++){files=(await readdir(downloads)).filter(n=>n.endsWith('.json'));if(files.length)break;await new Promise(r=>setTimeout(r,50));}
  assert.equal(files.length,1);assert.equal(files[0],`Shiye-${await app.evaluate(async()=> (await import('./core.js')).localDateKey())}.json`);const backup=JSON.parse(await readFile(resolve(downloads,files[0])));assert.equal(backup.version,2);assert.match(backup.exportedAt,/Z$/);assert.deepEqual(backup.pages.map(p=>p.lastVisited).sort(),stamps.sort());await app.click('#settings-close');
  await app.setViewport({width:390,height:844});assert.ok(await app.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await app.setViewport({width:1440,height:1000});
  await Promise.all([app.waitForNavigation(),app.select('[data-language-select]','zh-CN')]);await app.waitForFunction(()=>document.querySelectorAll('#cards .card').length===3);assert.match(await app.$eval('.card[data-id="https://example.invalid/i18n-0"] .card-footer',n=>n.textContent),/11月15/);await Promise.all([app.waitForNavigation(),app.select('[data-language-select]','en')]);
 });
 await check('English website pages, persistent language entry, privacy facts and mobile width',async()=>{
  const site=await browser.newPage();await site.evaluateOnNewDocument(()=>Object.defineProperty(navigator,'language',{get:()=> 'en-GB'}));const errors=[];site.on('pageerror',e=>errors.push(e.message));site.on('console',m=>{if(m.type()==='error' && /Content Security Policy|Refused to/.test(m.text()))errors.push(m.text());});await site.goto(origin+'/');await site.bringToFront();await site.waitForSelector('[data-language="en"][data-recommended]');assert.equal(new URL(site.url()).pathname,'/');await site.click('[data-language="en"]');await site.waitForFunction(()=>location.pathname==='/en/');
  for(const route of ['','download/','help/','privacy/','feedback/']){await site.goto(origin+'/en/'+route);assert.equal(await site.evaluate(()=>document.documentElement.lang),'en');assert.equal(await site.locator('[data-language="zh-CN"]').map(n=>n.getAttribute('href')).wait(),route?'/'+route:'/');}
  assert.match(await site.$eval('#beta-feedback-status',n=>n.textContent),/not enabled|not configured|not open/i);
  await site.click('[data-language="zh-CN"]');await site.waitForFunction(()=>document.documentElement.lang==='zh-CN');await site.goto(origin+'/help/');assert.equal(await site.evaluate(()=>location.pathname),'/help/');
  await site.click('[data-language="en"]');await site.waitForFunction(()=>document.documentElement.lang==='en');await site.setViewport({width:390,height:844});await screenshot(site,'en-help-mobile');assert.ok(await site.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await site.goto(origin+'/en/privacy/');await screenshot(site,'en-privacy');assert.match(await site.$eval('main',n=>n.textContent),/90 days|90days/);assert.match(await site.$eval('main',n=>n.textContent),/withdrawal|Withdrawal/);assert.deepEqual(errors,[]);await site.close();
 });
 await check('Persisted language and records survive isolated browser restart',async()=>{
  await browser.close();browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,protocolTimeout:15000,ignoreDefaultArgs:['--disable-extensions'],userDataDir:resolve(scratch,'profile'),args:['--no-first-run','--no-default-browser-check']});
  assert.equal(await browser.installExtension(ext),id);const again=await browser.newPage();await again.goto(base+'/app.html');await again.bringToFront();await again.waitForFunction(()=>document.documentElement.lang==='en');assert.equal(await again.evaluate(async()=> (await (await import('./db.js')).allPages()).length),3);
 });
 report.status='passed';
}catch(error){report.status='failed';report.error=error.stack;process.exitCode=1;}
finally{if(browser)await browser.close();if(server)await new Promise(r=>server.close(r));await writeFile(resolve(out,'report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));await rm(scratch,{recursive:true,force:true});}
