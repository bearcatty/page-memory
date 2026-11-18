import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const languages=[['zh-CN',''],['en','en/'],['de','de/'],['ja','ja/']];
const routes=['de/','ja/','en/guides/save-unread-tabs/','en/guides/find-closed-tabs/'];
const titles=new Set(),descriptions=new Set();
for(const path of routes){
 const html=await readFile('dist/'+path+'index.html','utf8'),lang=path.startsWith('en/')?'en':path.split('/')[0];
 assert.ok(html.includes(`<html lang="${lang}">`));assert.equal([...html.matchAll(/<h1[ >]/g)].length,1);
 const title=html.match(/<title>([^<]+)/)[1],desc=html.match(/name="description" content="([^"]+)/)[1];assert.ok(!titles.has(title)&&!descriptions.has(desc));titles.add(title);descriptions.add(desc);
 assert.ok(html.includes(`rel="canonical" href="https://shiye.app/${path}"`));assert.doesNotMatch(html,/noindex|data-token=|location\.(?:replace|assign)|<script/);
 const body=html.match(/<article[^>]*>([\s\S]*?)<\/article>/)[1].replace(/<[^>]+>/g,' ');
 assert.ok(lang==='ja'?body.length>1000:body.split(/\s+/).length>300,`${path}: sufficient useful body`);
 if(!path.startsWith('en/'))assert.match(html,/href="https:\/\/chromewebstore.google.com\/detail\/bmabganpnohciobojdkcgalmhnejcime"/);
 else assert.ok(html.includes('href="/en/download/"'));
}
for(const [,path]of languages){
 const html=await readFile('dist/'+path+'index.html','utf8');
 for(const [lang,alternate]of languages)assert.equal([...html.matchAll(new RegExp(`hreflang="${lang}" href="https://shiye.app/${alternate}"`,'g'))].length,1,`${path}: reciprocal ${lang}`);
 assert.equal([...html.matchAll(/hreflang="x-default" href="https:\/\/shiye.app\/en\/"/g)].length,1);
}
const sitemap=await readFile('dist/sitemap.xml','utf8');assert.equal([...sitemap.matchAll(/<loc>/g)].length,12);
for(const path of routes)assert.ok(sitemap.includes(`https://shiye.app/${path}`));
for(const path of ['dist/download/index.html','dist/en/download/index.html'])assert.match(await readFile(path,'utf8'),/https:\/\/chromewebstore.google.com\/detail\/bmabganpnohciobojdkcgalmhnejcime/);
assert.equal(createHash('sha256').update(await readFile('dist/downloads/page-memory-0.4.0.zip')).digest('hex'),'d93f4353259a9ba4c0ab874467459249ad2d6f13e67cb24f11971f41f7ffd25a');
console.log('PASS: de/ja pages and 2 en guides, reciprocal 4-language home alternates, 12 sitemap URLs, unique metadata, static meaningful content, existing store CTA and exact original ZIP');
