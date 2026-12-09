import {internationalPages, homeAlternates} from '../website/international.mjs';
import {localizeSite, metadata} from "../website/seo.mjs";
import {buildProfile} from "./build-profile.mjs";
import {readFile, writeFile, mkdir, cp, rm, access} from "node:fs/promises";
import {dirname, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {betaApiBase, feedbackPage, downloadConsent} from "../website/beta.mjs";
import {subpages} from "../website/pages.mjs";
import {analyticsSettings, analyticsAllowedRoute} from "../website/analytics.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const profile = buildProfile();
const output = resolve(root, profile.output);
if (profile.enabled && process.env.BETA_API_BASE && process.env.BETA_API_BASE !== profile.websiteApiBase) throw new Error("Public PB1 website requires /api/v1");
const config = JSON.parse(await readFile(resolve(root, "website/config.json"), "utf8"));
const analytics = analyticsSettings(config, process.env.CLOUDFLARE_WEB_ANALYTICS_TOKEN);
const {version} = JSON.parse(await readFile(resolve(root, "extension/manifest.json"), "utf8"));
const betaBase = betaApiBase(profile.enabled ? profile.websiteApiBase : process.env.BETA_API_BASE);
const base = process.env.SITE_BASE_PATH || "/";
if (!/^\/(?:[a-zA-Z0-9_-]+\/)*$/.test(base)) throw new Error("SITE_BASE_PATH must be / or /subpath/");
const domain = new URL(config.domain);
if (domain.protocol !== "https:") throw new Error("Production domain must use HTTPS");
if (config.chromeStoreUrl && !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com)\//.test(config.chromeStoreUrl)) throw new Error("Invalid Chrome Store URL");
const packageName = `page-memory-${version}${profile.suffix}.zip`;
const archive = resolve(root, "artifacts", packageName);
// Static-only releases may reuse an already reviewed ZIP pinned by its exact hash.
if (!process.env.SHIYE_REUSE_PACKAGE_SHA256) execFileSync(process.execPath, [resolve(root, "scripts/package.mjs")], {stdio:"inherit"});
const checksum = createHash("sha256").update(await readFile(archive)).digest("hex");
if (process.env.SHIYE_REUSE_PACKAGE_SHA256 && checksum !== process.env.SHIYE_REUSE_PACKAGE_SHA256) throw new Error("Existing extension ZIP hash does not match the release lock");
await rm(output, {force:true, recursive:true});
await mkdir(output, {recursive:true});
await cp(resolve(root, "website/assets"), resolve(output, "assets"), {recursive:true});
// Google-provided public ownership proof for this URL-prefix property only.
const verificationName='google47967a21b8b751c2.html';
const verificationBody=await readFile(resolve(root,'website/verification',verificationName),'utf8');
if(verificationBody.trim()!==`google-site-verification: ${verificationName}`)throw new Error('Unexpected Google verification body');
await writeFile(resolve(output,verificationName),verificationBody);

await cp(resolve(root, "extension/icons/icon48.png"), resolve(output, "assets/favicon.png"));
await mkdir(resolve(output,"downloads"), {recursive:true});
await cp(archive,resolve(output,"downloads",packageName));
await cp(`${archive}.json`,resolve(output,"downloads",`${packageName}.json`));
await writeFile(resolve(output,"downloads",`${packageName}.sha256`), `${checksum}  ${packageName}\n`);
const feedbackUrl = `mailto:hello@shiye.app?subject=${encodeURIComponent("拾页用户反馈")}`;
const escape = (s) => String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function header(route) {
  const items = [["", "产品介绍", "/"], ["demo","功能演示","/demo/"],["download","下载","/download/"],["help","帮助","/help/"],["feedback","用户反馈","/feedback/"]];
  return `<a class="skip-link" href="#main">跳到正文</a><header class="site-header"><div class="header-inner shell"><a class="brand" href="/" aria-label="拾页首页"><span class="brand-mark">拾</span><span class="brand-name">拾页<small>SHIYE · PAGE MEMORY</small></span></a><nav class="site-nav" aria-label="网站导航"><button class="menu-button" type="button" popovertarget="site-menu" popovertargetaction="toggle" aria-controls="site-menu" aria-expanded="false">菜单 ☰</button><ul id="site-menu" class="site-menu" popover="auto">${items.map(([id,label,path])=>`<li><a href="${path}"${id===route?' aria-current="page"':""}>${label}</a></li>`).join("")}</ul></nav><div class="site-languages"><a href="@@LANG_ZH@@" data-language="zh-CN" lang="zh-CN">简体中文</a><a href="@@LANG_EN@@" data-language="en" lang="en">English</a></div><div class="header-actions"><a href="/app/">我的知识库</a><a class="button primary" href="/download/">开始使用 ↗</a></div></div></header>`;
}
const footer = `<footer class="site-footer"><div class="shell"><div class="footer-main"><div><a class="brand" href="/"><span class="brand-mark">拾</span><span class="brand-name">拾页<small>SHIYE · PAGE MEMORY</small></span></a><p>拾起读过的每一页，让灵感有处可寻。</p></div><div class="footer-links"><div><strong>产品</strong><a href="/download/">下载与安装</a><a href="/demo/">功能演示</a><a href="/app/">我的知识库</a></div><div><strong>支持</strong><a href="/help/">使用帮助</a><a href="/feedback/">反馈表单 ↗</a><a href="${feedbackUrl}">邮件反馈 ↗</a></div><div><strong>关于</strong><a href="/privacy/">隐私政策</a></div></div></div><div class="footer-bottom"><span>© ${new Date().getFullYear()} 拾页 · SHIYE</span><span>本机记忆，由你掌控。</span></div></div></footer>`;
function render({route="",title,description,content,noindex=false,language="zh-CN"}) {
  [title, description] = metadata[route]?.[language] || [title, description];
  const canonical = `${config.domain}${language === "en" ? "/en" : ""}${route && route!=="404" ? `/${route}/` : "/"}`;
  const xDefault = route === "404" ? "" : `<link rel="alternate" hreflang="x-default" href="${config.domain}/en/${route ? route+"/" : ""}">`;
  const structured = !route ? `<script type="application/ld+json">${JSON.stringify({"@context":"https://schema.org","@type":"SoftwareApplication",name:language === "en" ? "Shiye · Page Memory" : "拾页 · 浏览记忆",url:canonical,applicationCategory:"ProductivityApplication",operatingSystem:"Chrome",description})}</script>` : "";
  const measurement = analytics.enabled && analyticsAllowedRoute(route)
    ? `<script src="/assets/analytics.js" defer data-token="${analytics.token}" data-hostname="${escape(analytics.hostname)}"></script>` : "";
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escape(title)} · 拾页 SHIYE</title><meta name="description" content="${escape(description)}">${route === "404" ? "" : `<link rel="canonical" href="${canonical}">`}${noindex?'<meta name="robots" content="noindex,follow">':""}<meta property="og:type" content="website"><meta property="og:locale" content="zh_CN"><meta property="og:site_name" content="拾页 SHIYE"><meta property="og:title" content="${escape(title)}"><meta property="og:description" content="${escape(description)}">${route === "404" ? "" : `<meta property="og:url" content="${canonical}">`}<meta property="og:image" content="${config.domain}/assets/social-card.svg"><link rel="icon" href="/assets/favicon.png"><link rel="stylesheet" href="/assets/site.css"><script type="module" src="/assets/site.js"></script>${structured}</head><body>${header(route)}<main id="main">${content}</main>${footer}${["feedback", "download"].includes(route) ? `<script type="module" src="/assets/beta-feedback.js" data-beta-api="${betaBase}" data-version="${version}"></script>` : ""}${measurement}</body></html>`;
  // Supports subpath staging (e.g. GitHub Pages) while the canonical production URL stays shiye.app.
  let localized = language === "en" ? localizeSite(html,"en").replace('<html lang="zh-CN">','<html lang="en">').replaceAll(encodeURIComponent("拾页用户反馈"),encodeURIComponent("Shiye feedback")).replace('content="zh_CN"', 'content="en_US"') : html;
  if (language === "en") localized = localized.replace(/\b(href|src)="\/(?!\/)([^"#]*)/g, (all,attr,path) => /^(?:assets|downloads|api)\//.test(path) ? all : `${attr}="/en/${path}`);
  localized = localized.replace('rel="canonical"', 'hreflang="'+language+'" rel="canonical"');
  if (!route) localized = localized.replace('</head>', '<meta name="soloweave-verification" content="6ed776d8eff3a246a274569df69132c4">'+homeAlternates(config.domain)+'</head>');
  else if (route !== '404') localized = localized.replace('</head>', `<link rel="alternate" hreflang="zh-CN" href="${config.domain}/${route && route!=="404" ? route+"/" : ""}"><link rel="alternate" hreflang="en" href="${config.domain}/en/${route && route!=="404" ? route+"/" : ""}">${xDefault}</head>`);
  localized = base === "/" ? localized : localized.replace(/\b(href|src)="\/(?!\/)/g, `$1="${base}`);
  return localized.replaceAll('@@LANG_ZH@@',`${base}${route && route!=="404" ? route+"/" : ""}`).replaceAll('@@LANG_EN@@',`${base}en/${route && route!=="404" ? route+"/" : ""}`);
}
const pages = [{route:"",title:metadata[""]["zh-CN"][0],description:metadata[""]["zh-CN"][1],content:await readFile(resolve(root,"index.html"),"utf8")},...subpages({version,packageName,checksum,storeUrl:config.chromeStoreUrl,feedbackUrl,publicUnpackedId:profile.enabled ? profile.extensionId : ""})];
pages.push(feedbackPage(betaBase));
pages.find(page => page.route === "download").content += downloadConsent;
let privacy = await readFile(resolve(root,"privacy.html"),"utf8");
const analyticsNotice = analytics.enabled
  ? `<h2>官网访问统计</h2><p>shiye.app 的产品首页、下载、帮助与隐私说明页使用 Cloudflare Web Analytics 了解页面访问与性能。访问这些页面时，浏览器会向 Cloudflare 发送相应统计数据。统计代码不添加到在线演示工作区、知识库入口或扩展页面，不读取扩展内保存的正文、搜索词或私人网页地址。网站访问统计与插件的本机存档是不同的数据处理流程。</p><p>可参阅 <a href="https://developers.cloudflare.com/web-analytics/about/" target="_blank" rel="noopener noreferrer">Cloudflare Web Analytics 说明</a>。浏览器拦截统计脚本时仍可正常浏览本站。</p>`
  : `<h2>官网访问统计</h2><p>当前构建未启用第三方访问统计。后续启用时会在此说明服务提供方、统计范围与数据用途。</p>`;
privacy=privacy.replace("  </main>", `${analyticsNotice}  </main>`);
pages.push({route:"privacy",title:"隐私政策",description:"了解拾页如何在本机保存网页，如何授权、暂停、删除与导出数据。",content:`<article class="shell document-page">${privacy.match(/<main[^>]*>([\s\S]*?)<\/main>/)[1]}</article>`});
for (const page of pages) {
  const path = page.route === "404" ? resolve(output,"404.html") : resolve(output,page.route,"index.html");
  await mkdir(dirname(path),{recursive:true});
  await writeFile(path,render(page));
  const enPath=page.route === "404" ? resolve(output,"en/404.html") : resolve(output,"en",page.route,"index.html");
  await mkdir(dirname(enPath),{recursive:true});
  await writeFile(enPath,render({...page,language:"en"}));
}
const international = internationalPages({domain:config.domain,storeUrl:config.chromeStoreUrl,base});
for (const page of international) {
  const path=resolve(output,page.route,'index.html');await mkdir(dirname(path),{recursive:true});await writeFile(path,page.html);
}
// Discoverable links from existing pages; language equivalents only exist for home.
for (const prefix of ['', 'en/']) {
  const path=resolve(output,prefix,'index.html');let html=await readFile(path,'utf8');
  const block=prefix ? '<section class="shell document-page"><h2>Keep your reading queue manageable</h2><p><a href="/en/guides/save-unread-tabs/">How to save unread Chrome tabs</a> · <a href="/en/guides/find-closed-tabs/">How to find a closed Chrome tab</a></p><p>Product guides: <a href="/de/" lang="de">Deutsch</a> · <a href="/ja/" lang="ja">日本語</a></p></section>' : '<section class="shell document-page"><h2>其他语言与使用指南</h2><p><a href="/de/" lang="de">Deutsch</a> · <a href="/ja/" lang="ja">日本語</a> · <a href="/en/guides/save-unread-tabs/">Save unread tabs（英文指南）</a> · <a href="/en/guides/find-closed-tabs/">Find closed tabs（英文指南）</a></p></section>';
  const links=base==='/'?block:block.replace(/href="\/(?!\/)/g,`href="${base}`);
  html=html.replace('</main>',links+'</main>');await writeFile(path,html);
}
// Include the 8-locale static uninstall feedback page.
await cp(resolve(root, "release-overlays/uninstall/feedback/uninstall"), resolve(output, "feedback/uninstall"), {recursive: true});

// Include the 6 approved English reading guides on shiye.app.
const GUIDE_SLUGS = [
  ["onetab-alternative", "Compare a saved tab list with a local reading library. Find collected unread links by website or date without restoring every tab."],
  ["session-buddy-alternative", "Choose between session restoration and finding unfinished reading. Understand what Shiye records locally and what it cannot restore."],
  ["find-closed-unread-tabs", "Find a closed unread tab that Shiye has already collected, using a website, a date or a remembered word."],
  ["local-tab-history-vs-session-restore", "Decide whether you need a collected reading link or an entire browser session, and understand local storage and backup limits."],
  ["search-chrome-history-by-page-content", "Chrome history only searches titles and URLs. Learn how to search inside saved page text locally without creating an account."],
  ["full-text-search-browser-history", "Run local full-text search across your saved Chrome reading history in IndexedDB without uploading browsing data to the cloud."],
];
const guideInline = (text) => escape(text)
  .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) => {
    const raw = url.replaceAll("&amp;", "&");
    const extra = raw.startsWith("https:") ? ' target="_blank" rel="noopener noreferrer"' : "";
    return `<a href="${escape(raw)}"${extra}>${label}</a>`;
  })
  .replace(/\*([^*]+)\*/g, "<em>$1</em>");
const guideMarkdown = (text) => {
  const lines = text.split(/\r?\n/).filter((l) => !l.startsWith("!["));
  const out = [];
  let i = 1;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { i++; continue; }
    if (line.startsWith("### ")) { out.push(`<h2>${guideInline(line.slice(4))}</h2>`); i++; continue; }
    if (line.startsWith("|")) {
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        const cells = lines[i].trim().replace(/^\||\|$/g, "").split("|").map((x) => x.trim());
        if (!cells.every((x) => /^:?-+:?$/.test(x))) rows.push(cells);
        i++;
      }
      out.push(`<div class="guide-table" role="region" aria-label="Comparison table" tabindex="0"><table><thead><tr>${rows[0].map((x) => `<th scope="col">${guideInline(x)}</th>`).join("")}</tr></thead><tbody>${rows.slice(1).map((r) => `<tr>${r.map((x) => `<td>${guideInline(x)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (/^\d+\. /.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\. /.test(lines[i].trim())) { items.push(lines[i].trim().replace(/^\d+\. /, "")); i++; }
      out.push(`<ol>${items.map((x) => `<li>${guideInline(x)}</li>`).join("")}</ol>`);
      continue;
    }
    const para = [line]; i++;
    while (i < lines.length && lines[i].trim() && !lines[i].startsWith("### ") && !lines[i].startsWith("|") && !/^\d+\. /.test(lines[i])) { para.push(lines[i].trim()); i++; }
    out.push(`<p>${guideInline(para.join(" "))}</p>`);
  }
  return out.join("");
};
const guideTpl = await readFile(resolve(output, "en/guides/save-unread-tabs/index.html"), "utf8");
const guideHeader = guideTpl.match(/<header\b[\s\S]*?<\/header>/)[0];
const guideFooter = guideTpl.match(/<footer\b[\s\S]*?<\/footer>/)[0];
const guideTitles = {};
for (const [slug, desc] of GUIDE_SLUGS) {
  const draft = await readFile(resolve(root, "ops/web-20261120/guides", `${slug}.md`), "utf8");
  const title = draft.split(/\r?\n/)[0].slice(2).trim();
  guideTitles[slug] = title;
  const url = `${config.domain}/en/guides/${slug}/`;
  const head = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} | Shiye</title><meta name="description" content="${escape(desc)}"><meta name="robots" content="index,follow"><link rel="canonical" href="${url}"><link rel="alternate" hreflang="en" href="${url}"><meta property="og:type" content="article"><meta property="og:locale" content="en_US"><meta property="og:title" content="${escape(title)}"><meta property="og:description" content="${escape(desc)}"><meta property="og:url" content="${url}"><meta name="twitter:card" content="summary"><link rel="icon" href="${base}assets/favicon.png"><link rel="stylesheet" href="${base}assets/site.css"><style>.guide-copy{max-width:78ch;margin-inline:auto;overflow-wrap:anywhere}.guide-copy h2{margin-top:2rem}.guide-table{max-width:100%;overflow-x:auto;margin-block:1.5rem}.guide-table table{width:100%;border-collapse:collapse}.guide-table th,.guide-table td{padding:.75rem;border:1px solid #d9d7e8;text-align:left;vertical-align:top}.guide-copy li{margin-block:.6rem}</style>`;
  const body = `<section class="page-hero shell"><p class="eyebrow">SHIYE GUIDES</p><h1>${escape(title)}</h1></section><article class="shell small-section guide-copy">${guideMarkdown(draft)}<p class="hint">Examples are fictional and do not describe your browsing history. No screenshot of an unreleased interface is used.</p></article>`;
  const pageHtml = `<!doctype html><html lang="en"><head>${head}</head><body class="international-page">${guideHeader}<main id="main">${body}</main>${guideFooter}</body></html>`;
  const target = resolve(output, "en/guides", slug, "index.html");
  await mkdir(dirname(target), {recursive: true});
  await writeFile(target, base === "/" ? pageHtml : pageHtml.replace(/href="\/(?!\/)/g, `href="${base}`));
}
{
  const enHomePath = resolve(output, "en/index.html");
  const enHome = await readFile(enHomePath, "utf8");
  const listBlock = `<section class="shell small-section" id="reading-guides"><h2>Guides</h2><ul>${GUIDE_SLUGS.map(([s]) => `<li><a href="${base}en/guides/${s}/">${escape(guideTitles[s])}</a></li>`).join("")}</ul></section>`;
  await writeFile(enHomePath, enHome.replace("</main>", `${listBlock}</main>`));
}
// Preserve previously published privacy links without exposing the source repository.
await cp(resolve(output,"privacy/index.html"),resolve(output,"privacy.html"));
await cp(resolve(output,"en/privacy/index.html"),resolve(output,"en/privacy.html"));
for (const file of ["i18n.js","i18n-en.js","i18n-de.js","i18n-es.js","i18n-fr.js","i18n-ja.js","i18n-pt-BR.js","i18n-zh-TW.js"]) await cp(resolve(root,"extension",file),resolve(output,"assets",file));
const demoRoot = resolve(output,"demo/workspace");
await mkdir(demoRoot,{recursive:true});
for (const file of ["app.html","app.css","app.js","core.js","db.js","demo.js","search-worker.js","tab-memory.js","beta-client.js","beta-config.js","i18n.js","i18n-en.js","i18n-de.js","i18n-es.js","i18n-fr.js","i18n-ja.js","i18n-pt-BR.js","i18n-zh-TW.js"]) {
  await access(resolve(root,"extension",file));
  let content=await readFile(resolve(root,"extension",file),"utf8");
  if (file==="app.html") content=content.replace('<head>','<head>\n<meta name="robots" content="noindex,nofollow">');
  await writeFile(resolve(demoRoot,file),content);
  const enDemo=resolve(output,"en/demo/workspace");await mkdir(enDemo,{recursive:true});
  await writeFile(resolve(enDemo,file),file==="app.html" ? content.replace('lang="zh-CN"','lang="en"') : content);
}
await writeFile(resolve(output,"robots.txt"),`User-agent: *\nAllow: /\n# Low-value HTML is crawlable so its noindex can be read.\nDisallow: /downloads/\nDisallow: /ops/\nDisallow: /en/ops/\nDisallow: /api/\nSitemap: ${config.domain}/sitemap.xml\n`);
const locations = pages.filter(p=>!p.noindex).flatMap(p=>[`${config.domain}${p.route ? `/${p.route}/` : "/"}`,`${config.domain}/en/${p.route ? `${p.route}/` : ""}`]);
locations.push(...international.map(p=>`${config.domain}/${p.route}/`));
locations.push(...GUIDE_SLUGS.map(([slug])=>`${config.domain}/en/guides/${slug}/`));
await writeFile(resolve(output,"sitemap.xml"),`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locations.map(url=>`<url><loc>${url}</loc></url>`).join("")}</urlset>`);
const structuredHashes = ['zh-CN', 'en'].map(language => {
  const canonical = `${config.domain}${language === 'en' ? '/en/' : '/'}`;
  return createHash('sha256').update(localizeSite(JSON.stringify({'@context':'https://schema.org','@type':'SoftwareApplication',name:language === 'en' ? 'Shiye · Page Memory' : '拾页 · 浏览记忆',url:canonical,applicationCategory:'ProductivityApplication',operatingSystem:'Chrome',description:metadata[''][language][1]}), language)).digest('base64');
});
const policyHeaders = `/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  Content-Security-Policy: default-src 'self'; script-src 'self' ${structuredHashes.map(hash=>`'sha256-${hash}'`).join(' ')}${analytics.enabled ? " https://static.cloudflareinsights.com" : ""}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src 'self'; worker-src 'self'; connect-src 'self'${analytics.enabled ? " https://cloudflareinsights.com" : ""}; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'\n`;
await writeFile(resolve(output,"_headers"),policyHeaders);
const policy = policyHeaders.match(/Content-Security-Policy: (.+)/)[1];
await writeFile(resolve(output,".htaccess"), `# ShiYe static site: Apache / LiteSpeed (Hostinger)\nDirectoryIndex index.html\nErrorDocument 404 ${base}404.html\n<IfModule mod_headers.c>\n  Header always set X-Content-Type-Options \"nosniff\"\n  Header always set Referrer-Policy \"strict-origin-when-cross-origin\"\n  Header always set Content-Security-Policy \"${policy}\"\n</IfModule>\n`);
console.log(`✓ ${pages.length} pages + sandbox-free sample demo + verified extension download built at ${output} (base ${base})`);
