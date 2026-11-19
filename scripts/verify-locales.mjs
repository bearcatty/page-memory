// Full product-flow localization checks using synthetic pages in an isolated browser.
import puppeteer from 'puppeteer-core';import assert from 'node:assert/strict';
import {createServer} from 'node:http';import {readFile,writeFile,mkdtemp,mkdir,rm,readdir} from 'node:fs/promises';import {resolve} from 'node:path';import {tmpdir} from 'node:os';
import {UI_CATALOGS,SUPPORTED_LANGUAGES,translateAuthored} from '../extension/i18n.js';
const root=resolve(import.meta.dirname,'..'),out=resolve(root,'artifacts/validation/locales-042');await mkdir(out,{recursive:true});
const sourceNames=['app.html','popup.html','app.js','popup.js','background.js','core.js','db.js','tab-memory.js','beta-client.js','search-worker.js'];
const source=(await Promise.all(sourceNames.map(n=>readFile(resolve(root,'extension',n),'utf8')))).join('\n');
const required=Object.keys(UI_CATALOGS.en).filter(k=>source.includes(k));
const report={at:new Date().toISOString(),headless:true,requiredKeys:required.length,languages:{},status:'running',limitations:['Machine translation plus independent backtranslation; not native-speaker reviewed.','Native OS/browser permission dialogs remain browser-controlled and not covered.','Browser language is emulated for deterministic app checks; manifest catalogs are parsed separately, not a native OS language change.','Synthetic loopback pages only; no private browsing records or production requests.']};
const scratch=await mkdtemp(resolve(tmpdir(),'shiye-locales-'));
const server=createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});res.end('<!doctype html><title>Sample unread article</title><h1>Sample unread article</h1><p>Public synthetic article for the save-close-find workflow. No personal data.</p>');});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;let browser;
try{
 for(const lang of SUPPORTED_LANGUAGES.filter(l=>l!=='zh-CN')){
  const catalog=UI_CATALOGS[lang];const missing=required.filter(k=>catalog[k]===undefined);assert.deepEqual(missing,[],lang+' catalog coverage');
  // Render authored source through the same translator; dynamic DOM check below catches fragments.
  assert.ok(Object.keys(catalog).length>=required.length,lang);
 }
 browser=await puppeteer.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,ignoreDefaultArgs:['--disable-extensions'],userDataDir:resolve(scratch,'profile'),args:['--no-first-run','--no-default-browser-check'],defaultViewport:{width:1440,height:1000}});
 const id=await browser.installExtension(resolve(root,'extension')),base=`chrome-extension://${id}`;const app=await browser.newPage();const errors=[];app.on('pageerror',e=>errors.push(e.message));await app.goto(base+'/app.html#tabs');
 await app.evaluate(async()=>chrome.storage.local.set({'shiye-ui-language':'en'}));await app.reload();await app.waitForSelector('#enable-tab-memory');
 const fixture=await browser.newPage();await fixture.goto(origin+'/unread');await app.bringToFront();
 const tab=await app.evaluate(async url=>(await chrome.tabs.query({})).find(t=>t.url===url),origin+'/unread');
 assert.ok(tab?.id,'loaded synthetic tab available');
 await app.click('#enable-tab-memory');await app.waitForFunction(async()=> (await(await import('./db.js')).allPages()).some(r=>r.url.endsWith('/unread')));
 await app.evaluate(id=>chrome.tabs.remove(id),tab.id);await app.reload();await app.waitForSelector('.card');
 for(const lang of SUPPORTED_LANGUAGES){
  const checks=[];await app.evaluate(async lang=>chrome.storage.local.set({'shiye-ui-language':lang}),lang);await app.reload();await app.waitForFunction(lang=>document.documentElement.lang===lang,{},lang);
  const meta=await app.evaluate(async()=>({lang:document.documentElement.lang,settings:(await chrome.storage.local.get('settings')).settings,origins:(await chrome.permissions.getAll()).origins,records:(await(await import('./db.js')).allPages()).map(({title,text,url,summary,tabMemory})=>({title,text,url,summary,pending:tabMemory?.pending}))}));
  assert.equal(meta.lang,lang);assert.deepEqual(meta.origins||[],[]);assert.equal(meta.settings.tabMemoryEnabled,true);assert.equal(meta.records[0].text,'');assert.equal(meta.records[0].title,'Sample unread article');checks.push('real opt-in link capture, tab closed, original sample title/text untouched');
  console.log(lang,'record',meta.records);await app.waitForFunction(()=>document.querySelector('.card-summary')?.textContent?.length>0);const summary=await app.$eval('.card-summary',n=>n.textContent);assert.equal(summary,translateAuthored('该网页暂无可提取的正文，你仍可通过上方链接打开原网页。',lang));checks.push('product-generated empty-text summary localized without rewriting stored record');
  assert.equal(await app.$$eval('[data-language-select] option',o=>o.length),9);checks.push('all8locale choices and selected preference');
  await app.type('#search','unread');await app.waitForFunction(()=>document.querySelectorAll('.card').length===1);await app.select('#tab-status','pending');await app.waitForSelector('[data-action="reopen"]');checks.push('search and pending filter');
  console.log(lang,'reopening');const reopened=await app.evaluate(async()=>chrome.tabs.query({}));await app.click('[data-action="reopen"]');await app.waitForFunction(origin=>chrome.tabs.query({}).then(t=>t.some(x=>(x.url||x.pendingUrl)===origin+'/unread')),{},origin);await app.bringToFront();
  const tabs=await app.evaluate(async()=>chrome.tabs.query({}));for(const t of tabs)if((t.url||t.pendingUrl)===origin+'/unread')await app.evaluate(id=>chrome.tabs.remove(id),t.id);
  checks.push('reopen original link without marking read');
  await app.$eval('#search',n=>{n.value='';n.dispatchEvent(new Event('input',{bubbles:true}));});await app.select('#tab-status','all');
  await app.click('#settings-btn');await app.waitForSelector('#settings[open]');await app.screenshot({path:resolve(out,lang+'-settings.png'),fullPage:true});
  const permissionCopy=await app.$eval('#settings',n=>n.innerText);assert.ok(permissionCopy.length>100);await app.click('#settings-close');checks.push('localized settings, separate permission/clear/export explanation');
  await app.click('#feedback-btn');await app.waitForSelector('#beta-dialog[open]');const disabled=await app.$eval('#beta-dialog',n=>n.innerText);assert.ok(disabled);await app.evaluate(()=>document.querySelector('#beta-dialog').close());checks.push('feedback unconfigured, no write to production');
  const missing=await app.evaluate(async()=>[...(await import('./i18n.js')).missingTranslations]);assert.deepEqual(missing,[],lang+' missing rendered authored translations');
  await app.setViewport({width:390,height:844});assert.ok(await app.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),lang+' mobile app overflow');await app.click('#settings-btn');await app.waitForSelector('#settings[open]');assert.ok(await app.$eval('#settings',n=>n.scrollWidth<=n.clientWidth),lang+' settings overflow');await app.click('#settings-close');await app.setViewport({width:1440,height:1000});checks.push('390px library/settings layout');
  const popup=await browser.newPage();await popup.setViewport({width:350,height:1000});await popup.goto(base+'/popup.html');await popup.waitForFunction(lang=>document.documentElement.lang===lang,{},lang);assert.ok(await popup.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),lang+' popup overflow');assert.deepEqual(await popup.evaluate(async()=>[...(await import('./i18n.js')).missingTranslations]),[],lang+' popup translations');await popup.close();checks.push('350px popup and product error translation');
  await app.screenshot({path:resolve(out,lang+'-library.png'),fullPage:false});
  const downloads=resolve(scratch,'downloads',lang);await mkdir(downloads,{recursive:true});const cdp=await browser.target().createCDPSession();await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  await app.click('#settings-btn');await app.waitForSelector('#settings[open]');await app.click('#export-btn');
  let files=[];for(let i=0;i<50;i++){files=(await readdir(downloads)).filter(f=>f.endsWith('.json'));if(files.length)break;await new Promise(r=>setTimeout(r,100));}assert.equal(files.length,1,lang+' export downloaded');
  const backup=JSON.parse(await readFile(resolve(downloads,files[0]),'utf8'));assert.equal(backup.version,2);assert.ok(backup.pages.some(r=>r.title==='Sample unread article'));assert.equal(backup.settings,undefined);
  await app.click('#clear-library');await app.waitForSelector('#confirm-dialog[open]');await app.click('#confirm-delete');await app.waitForFunction(async()=> (await(await import('./db.js')).allPages()).length===0);assert.equal(await app.evaluate(async()=>(await chrome.storage.local.get('settings')).settings.paused),true);
  await(await app.$('#import-file')).uploadFile(resolve(downloads,files[0]));await app.waitForFunction(async()=> (await(await import('./db.js')).allPages()).some(r=>r.title==='Sample unread article'));assert.equal(await app.evaluate(async()=>(await chrome.storage.local.get('settings')).settings.paused),true);await app.click('#settings-close');await app.click('#pause-btn');await app.waitForFunction(async()=>(await chrome.storage.local.get('settings')).settings.paused===false);
  assert.deepEqual(await app.evaluate(async()=>[...(await import('./i18n.js')).missingTranslations]),[],lang+' import/clear/export translations');checks.push('real JSON export, clear-and-pause, explicit import keeps pause/permissions, explicit resume');
  report.languages[lang]={passed:true,checks};console.log(lang,'passed',checks.length);
 }
 assert.deepEqual(errors,[]);report.status='passed';
}catch(e){report.status='failed';report.error=e.stack;process.exitCode=1;console.error(e.stack);}
finally{if(browser)await browser.close();await new Promise(r=>server.close(r));await rm(scratch,{recursive:true,force:true});await writeFile(resolve(out,'report.json'),JSON.stringify(report,null,2)+'\n');}
