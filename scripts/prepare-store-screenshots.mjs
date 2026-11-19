import puppeteer from 'puppeteer-core';import {readFile,writeFile,mkdir} from 'node:fs/promises';import {resolve} from 'node:path';
const root=resolve(import.meta.dirname,'..'),control=resolve(root,'../shiye-control'),out=resolve(root,'artifacts/store-042');await mkdir(out,{recursive:true});
const langMap={'en':'en','zh-CN':'zh_CN','zh-TW':'zh_TW','de':'de','es':'es','fr':'fr','ja':'ja','pt-BR':'pt_BR'};
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const browser=await puppeteer.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',defaultViewport:{width:1280,height:800},args:['--no-first-run','--no-default-browser-check']});
try{const p=await browser.newPage();const items=[];
 for(const [lang,code] of Object.entries(langMap)){
  const copy=JSON.parse(await readFile(resolve(control,`store-copy-${code}-20261119.json`),'utf8'));
  const image=(await readFile(resolve(root,'artifacts/validation/locales-042',lang+'-library.png'))).toString('base64');
  await p.setContent(`<!doctype html><html lang="${lang}"><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#f4effa;color:#352747;font:16px system-ui,sans-serif}header{height:168px;padding:24px 44px}b{font-size:13px;color:#72538d}h1{font-size:30px;line-height:1.15;margin:10px 0 8px;letter-spacing:-.5px}p{font-size:15px;line-height:1.35;margin:0;color:#695676}figure{margin:0 44px;width:1192px;height:608px;border-radius:16px;border:1px solid #d9cce7;overflow:hidden;box-shadow:0 8px 24px #34204a18;background:white}img{display:block;width:1192px;height:auto}</style><header><b>SHIYE</b><h1>${escape(copy.screenshot_heading)}</h1><p>${escape(copy.screenshot_note)}</p></header><figure><img src="data:image/png;base64,${image}"></figure></html>`);
  await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:resolve(out,code+'-find-unread-tabs.png')});items.push({locale:lang,file:code+'-find-unread-tabs.png',width:1280,height:800,screenshotSource:'actual isolated app UI with synthetic loopback article; no private library',status:'draft_only_not_uploaded'});
 }
 await writeFile(resolve(out,'screenshots.json'),JSON.stringify({at:new Date().toISOString(),items,translation:'机器翻译加回译核对，未经母语者审读',published:false},null,2)+'\n');console.log(items);
}finally{await browser.close();}
