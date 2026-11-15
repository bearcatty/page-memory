import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import {cp,mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {resolve} from 'node:path';import {tmpdir} from 'node:os';
if(process.env.HEADLESS && process.env.HEADLESS!=='1')throw new Error('Headless only');
const scratch=await mkdtemp(resolve(tmpdir(),'shiye-locale-layout-')),ext=resolve(scratch,'extension'),out=resolve('artifacts/validation/i18n');await mkdir(out,{recursive:true});let browser;
const report={headless:true,checks:[],status:'running',limitation:'Isolated English UI layout only; no capture/service/native gesture coverage.'};
try{
 await cp('extension',ext,{recursive:true});browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,protocolTimeout:15000,ignoreDefaultArgs:['--disable-extensions'],userDataDir:resolve(scratch,'profile'),args:['--no-first-run','--no-default-browser-check'],defaultViewport:{width:390,height:844}});
 const id=await browser.installExtension(ext),page=await browser.newPage();await page.goto(`chrome-extension://${id}/app.html`);await page.bringToFront();await page.evaluate(async()=>chrome.storage.local.set({'shiye-ui-language':'en'}));await page.reload();
 async function width(label){assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),label);report.checks.push(label);}
 for(const view of ['all','tabs']){await page.goto(`chrome-extension://${id}/app.html#${view}`);await page.bringToFront();await page.waitForFunction(()=>document.documentElement.lang==='en');await width(`390px ${view}`);await page.screenshot({path:resolve(out,`en-${view}-mobile.png`),fullPage:true});}
 await page.click('#settings-btn');await page.waitForSelector('#settings[open]');assert.ok(await page.$eval('#settings',n=>n.scrollWidth<=n.clientWidth),'settings horizontal overflow');report.checks.push('390px settings dialog');await page.click('#settings-close');
 await page.click('#feedback-btn');await page.waitForSelector('#beta-dialog[open]');assert.ok(await page.$eval('#beta-dialog',n=>n.scrollWidth<=n.clientWidth),'feedback horizontal overflow');report.checks.push('390px feedback dialog');
 const popup=await browser.newPage();await popup.setViewport({width:350,height:950});await popup.goto(`chrome-extension://${id}/popup.html`);await popup.bringToFront();await popup.waitForFunction(()=>document.documentElement.lang==='en');assert.ok(await popup.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'350px popup');report.checks.push('350px popup');report.status='passed';
}catch(error){report.status='failed';report.error=error.stack;process.exitCode=1;}finally{if(browser)await browser.close();await writeFile(resolve(out,'layout-report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));await rm(scratch,{recursive:true,force:true});}
