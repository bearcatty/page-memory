import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {resolveLanguage,translateAuthored,uiHtml,setLanguage} from '../extension/i18n.js';
test('Browser fallback and explicit language choices',()=>{
 for(const value of ['zh','zh-CN','zh_SG'])assert.equal(resolveLanguage('auto',value),'zh-CN');
 for(const value of ['en-US','pl-PL','ko-KR',''])assert.equal(resolveLanguage('auto',value),'en');
 assert.equal(resolveLanguage('auto','zh-TW'),'zh-TW');assert.equal(resolveLanguage('auto','zh-HK'),'zh-TW');for(const [browser,ui] of [['fr-FR','fr'],['de-AT','de'],['ja-JP','ja'],['es-419','es'],['pt_BR','pt-BR']])assert.equal(resolveLanguage('auto',browser),ui);
 assert.equal(resolveLanguage('en','zh-TW'),'en');assert.equal(resolveLanguage('zh-CN','fr'),'zh-CN');
});
test('Only authored fragments are translated; private interpolation is untouched',async()=>{
 await setLanguage('en');const privateTitle='私人「标题」 保存当前页';
 assert.equal(uiHtml`搜索「${privateTitle}」`,'Search “'+privateTitle+'”');
 assert.equal(translateAuthored('保存当前页','zh-CN'),'保存当前页');
 assert.equal(translateAuthored('保存当前页','en'),'Save this page');
});
test('Calendar day/filter/display agree at UTC boundaries and DST in local zones',()=>{
 for(const [zone,instant,expected] of [
 ['America/Los_Angeles','2026-11-15T00:30:00Z','2026-11-14'],
 ['Pacific/Kiritimati','2026-11-14T12:30:00Z','2026-11-15'],
 ['America/New_York','2026-03-08T06:59:00Z','2026-03-08'],
 ['America/New_York','2026-03-08T07:01:00Z','2026-03-08'],
 ]){
 const code=`import assert from 'node:assert/strict';import {localDateKey,filterRecords} from './extension/core.js';import {setLanguage,formatLocalDate} from './extension/i18n.js';const stamp=Date.parse(${JSON.stringify(instant)});assert.equal(localDateKey(stamp),${JSON.stringify(expected)});const r={id:'a',title:'原题',url:'https://example.invalid/a',text:'原文',visits:[stamp],firstVisited:stamp,lastVisited:stamp,archived:false};assert.equal(filterRecords([r],{from:${JSON.stringify(expected)},to:${JSON.stringify(expected)}}).length,1);for(const lang of ['zh-CN','en']){await setLanguage(lang);const parts=new Intl.DateTimeFormat(lang,{year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(stamp);assert.equal(parts.find(p=>p.type==='day').value,${JSON.stringify(expected.slice(-2))});assert.ok(formatLocalDate(stamp,true));}assert.equal(r.visits[0],stamp);`;
 const run=spawnSync(process.execPath,['--input-type=module','-e',code],{env:{...process.env,TZ:zone},encoding:'utf8'});assert.equal(run.status,0,run.stderr);
 }
});

test('Stored product errors follow a changed UI language without changing private input',async()=>{
 const {localizeMessage}=await import('../extension/i18n.js');await setLanguage('en');const english=localizeMessage('保存已暂停');assert.equal(english,'Saving is paused');await setLanguage('zh-CN');assert.equal(localizeMessage(english),'保存已暂停');assert.equal(localizeMessage('PRIVATE_BODY_原文不翻译'),'PRIVATE_BODY_原文不翻译');
});

// Languages are stored as a UI preference only; private content never enters catalogs.
test('Every shipped language preserves private interpolations and product errors',async()=>{
 const {SUPPORTED_LANGUAGES,localizeMessage}=await import('../extension/i18n.js');
 for(const lang of SUPPORTED_LANGUAGES){
  await setLanguage(lang);const privateTitle='PRIVATE_原文「保存当前页」';
  assert.ok(uiHtml`搜索「${privateTitle}」`.includes(privateTitle));
  assert.equal(localizeMessage(privateTitle),privateTitle);
  const paused=localizeMessage('Saving is paused');
  assert.ok(paused && (lang==='en' || paused!=='Saving is paused'),lang);
 }
 await setLanguage('en');
});

test('All built-in product topics are translated in every non-zh-CN locale',async()=>{
 const {UI_CATALOGS,SUPPORTED_LANGUAGES}=await import('../extension/i18n.js');
 const topics=['人工智能','开发','产品设计','商业','阅读生活','其他阅读'];
 for(const lang of SUPPORTED_LANGUAGES.filter(l=>l!=='zh-CN')){
  for(const topic of topics) assert.ok(UI_CATALOGS[lang][topic],`${lang} missing topic ${topic}`);
 }
});
