// Narrow generated-artifact SEO regression; no service/extension execution.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {buildProfile} from './build-profile.mjs';
const root=resolve(buildProfile().output), domain='https://shiye.app';
const read=path=>readFile(resolve(root,path),'utf8');
const indexRoutes=['','download/','help/','privacy/'];
const noindexRoutes=['app/','demo/','feedback/'];
const titles=new Set(),descriptions=new Set(),urls=[];
const policy=await read('_headers');
for(const prefix of ['', 'en/']) {
 for(const route of [...indexRoutes,...noindexRoutes]) {
  const path=prefix+route,html=await read(path+'index.html');
  assert.match(html,new RegExp(`<html lang="${prefix?'en':'zh-CN'}">`));
  const title=[...html.matchAll(/<title>(.*?)<\/title>/g)];assert.equal(title.length,1);assert.ok(!titles.has(title[0][1]));titles.add(title[0][1]);
  const desc=[...html.matchAll(/<meta name="description" content="([^"]+)"/g)];assert.equal(desc.length,1);assert.ok(!descriptions.has(desc[0][1]));descriptions.add(desc[0][1]);
  assert.equal([...html.matchAll(/rel="canonical" href="([^"]+)"/g)].length,1);
  assert.ok(html.includes(`rel="canonical" href="${domain}/${path}"`));
  const expected=[['zh-CN',domain+'/'+route],['en',domain+'/en/'+route],['x-default',domain+'/en/'+route]];
  for(const [lang,url] of expected){assert.equal([...html.matchAll(new RegExp(`rel="alternate" hreflang="${lang}"`, 'g'))].length,1);assert.ok(html.includes(`hreflang="${lang}" href="${url}"`));}
  assert.equal(html.includes('content="noindex,follow"'),noindexRoutes.includes(route));
  const main=html.match(/<main id="main">([\s\S]*?)<\/main>/)[1];assert.ok(main.replace(/<[^>]*>/g,'').trim().length>(indexRoutes.includes(route)?100:20),path);
  assert.equal([...main.matchAll(/<h1[ >]/g)].length,1);
  assert.doesNotMatch(main,/aggregateRating|ratingValue/);
  if(indexRoutes.includes(route))urls.push(domain+'/'+path);
  for(const [,json] of html.matchAll(/<script type="application\/ld\+json">([^<]+)<\/script>/g)){
   const data=JSON.parse(json);assert.equal(data.url,domain+'/'+path);assert.equal(data['@type'],'SoftwareApplication');assert.ok(!data.offers&&!data.aggregateRating&&!data.review);
   assert.ok(policy.includes(`'sha256-${createHash('sha256').update(json).digest('base64')}'`));
  }
 }
 for(const file of ['404.html','demo/workspace/app.html']){
  const html=await read(prefix+file);assert.match(html,/name="robots" content="noindex,/);
  if(file==='404.html')assert.doesNotMatch(html,/rel="canonical"|rel="alternate"/);
 }
}
urls.push(...['de/','ja/','en/guides/save-unread-tabs/','en/guides/find-closed-tabs/'].map(p=>domain+'/'+p));
const sitemap=await read('sitemap.xml');assert.deepEqual([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]).sort(),urls.sort());
const robots=await read('robots.txt');assert.match(robots,/Sitemap: https:\/\/shiye.app\/sitemap.xml/);assert.doesNotMatch(robots,/Disallow: \/(?:en\/)?(?:demo|app|feedback)\//);assert.match(robots,/Disallow: \/ops\//);
const siteJs=await read('assets/site.js');assert.doesNotMatch(siteJs,/location\.(?:replace|assign)\(/);
console.log('PASS: 14 bilingual routes, 12 sitemap URLs including international pages, noindex boundaries, unique metadata, reciprocal alternates, self canonical, static body, JSON-LD/CSP and stable language URLs');
