// Generate clean 1280x800 Chrome Web Store screenshots from the real 0.4.3 UI
// using the fictional sample library in an isolated temporary browser profile.
import puppeteer from "puppeteer-core";
import {readFile, writeFile, mkdtemp, mkdir, rm} from "node:fs/promises";
import {resolve} from "node:path";
import {tmpdir} from "node:os";

const root = resolve(import.meta.dirname, "..");
const control = resolve(root, "../shiye-control");
const out = resolve(root, "artifacts/store-043");
await mkdir(out, {recursive: true});

const escape = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const locales = {
  en: {
    searchQuery: "feedback loop",
    footer: "Fictional sample library · No personal browsing data",
    slides: [
      {
        id: "01-timeline",
        title: "Close unread tabs. Keep the trail.",
        subtitle: "Save unread links locally, and search saved page text when you need it.",
      },
      {
        id: "02-search",
        title: "Remember a website, date, or phrase?",
        subtitle: "Find pages by date range or words inside saved text — all on your device.",
      },
      {
        id: "03-local-privacy",
        title: "100% local. Your data stays yours.",
        subtitle: "No account required · Pause or exclude sites anytime · Export as JSON.",
      },
    ],
  },
  "zh-CN": {
    searchQuery: "feedback loop",
    footer: "虚构示例知识库 · 不含任何个人浏览记录",
    slides: [
      {
        id: "01-timeline",
        title: "关掉未读标签，也能轻松找回",
        subtitle: "本机留存未读链接，按需开启正文全文搜索，无需先一键清屏。",
      },
      {
        id: "02-search",
        title: "只记得网站、日期或一个短词？",
        subtitle: "按时间范围与正文关键词在本机快速找回，不必苦翻历史记录。",
      },
      {
        id: "03-local-privacy",
        title: "数据只留本机，随时导出带走",
        subtitle: "无需注册账号 · 随时暂停或排除网站 · 支持 JSON 完整导出。",
      },
    ],
  },
};

async function composeFrame(page, lang, slide, rawPngBase64, footer) {
  await page.setViewport({width: 1280, height: 800, deviceScaleFactor: 1});
  await page.setContent(`<!doctype html><html lang="${lang}"><meta charset="utf-8"><style>
    *{box-sizing:border-box}
    body{margin:0;width:1280px;height:800px;background:linear-gradient(180deg,#f5f0fb 0%,#efe8f8 100%);color:#2c203d;font:16px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Noto Sans SC",sans-serif;overflow:hidden;position:relative}
    header{padding:26px 44px 16px}
    .kicker{font-size:12px;font-weight:700;letter-spacing:.12em;color:#6d5efc;text-transform:uppercase}
    h1{font-size:32px;line-height:1.15;margin:6px 0 6px;letter-spacing:-.02em;font-weight:750}
    p{font-size:16px;line-height:1.35;margin:0;color:#5f4f73}
    figure{margin:0 44px;width:1192px;height:622px;border-radius:16px;border:1px solid #d9cce7;overflow:hidden;box-shadow:0 12px 32px rgba(44,32,61,.12);background:#fff}
    img{display:block;width:1192px;height:622px;object-fit:cover;object-position:top center}
    footer{position:absolute;left:44px;bottom:10px;font-size:11px;color:#827296}
  </style>
  <header><div class="kicker">SHIYE · PAGE MEMORY</div><h1>${escape(slide.title)}</h1><p>${escape(slide.subtitle)}</p></header>
  <figure><img src="data:image/png;base64,${rawPngBase64}"></figure>
  <footer>${escape(footer)}</footer></html>`);
  await page.evaluate(() => document.fonts.ready);
  return page.screenshot({type: "png"});
}

const scratch = await mkdtemp(resolve(tmpdir(), "shiye-shots-043-"));
const samplePath = resolve(control, "store-screenshots-v2/fictional-library.json");
let browser;
try {
  console.log("Launching Chrome...");
  browser = await puppeteer.launch({
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    userDataDir: resolve(scratch, "profile"),
    args: ["--no-first-run", "--no-default-browser-check"],
    defaultViewport: {width: 1192, height: 622, deviceScaleFactor: 2},
  });
  console.log("Installing extension...");
  const id = await browser.installExtension(resolve(root, "extension"));
  console.log("Installed:", id);
  const base = `chrome-extension://${id}`;
  const app = await browser.newPage();
  app.on("pageerror", (e) => console.error("PAGEERROR:", e.message));
  const composer = await browser.newPage();
  await app.goto(`${base}/app.html`, {waitUntil: "domcontentloaded"});
  await app.waitForSelector("#settings-btn", {timeout: 15000});

  console.log("Importing sample library...");
  const sampleJson = JSON.parse(await readFile(samplePath, "utf8"));
  await app.evaluate(async (pages) => {
    const {importPages} = await import("./db.js");
    const {mergeCapture} = await import("./core.js");
    const {normalizeTabMemory} = await import("./tab-memory.js");
    const normalized = pages.map((p) => {
      const merged = mergeCapture(undefined, {
        url: p.url, title: p.title, text: p.text, siteName: p.siteName, navigationId: p.url,
      }, p.lastVisited);
      return {
        ...merged,
        firstVisited: p.firstVisited,
        lastVisited: p.lastVisited,
        visits: p.visits,
        starred: Boolean(p.starred),
        archived: Boolean(p.archived),
        tags: Array.isArray(p.tags) ? p.tags : [],
        tabMemory: normalizeTabMemory(p.tabMemory),
      };
    });
    await importPages(normalized);
  }, sampleJson.pages);
  console.log("Imported", sampleJson.pages.length, "records.");

  // Enable tabMemoryEnabled in settings so onboarding stays collapsed naturally
  await app.evaluate(async () => {
    const {settings = {}} = await chrome.storage.local.get("settings");
    await chrome.storage.local.set({settings: {...settings, tabMemoryEnabled: true, paused: false}});
  });

  const manifest = [];
  for (const [lang, cfg] of Object.entries(locales)) {
    console.log("Rendering locale:", lang);
    await app.evaluate(async (l) => chrome.storage.local.set({"shiye-ui-language": l}), lang);
    await app.setViewport({width: 1192, height: 622, deviceScaleFactor: 2});
    await app.reload({waitUntil: "domcontentloaded"});
    await app.waitForFunction((l) => document.documentElement.lang === l, {timeout: 15000}, lang);
    await app.waitForSelector(".card", {timeout: 15000});
    // Dismiss welcome banner for crisp framing and ensure scroll is at top
    await app.evaluate(() => {
      document.getElementById("dismiss-welcome")?.click();
      document.querySelector("main")?.scrollTo(0, 0);
      window.scrollTo(0, 0);
    });
    // Hide top-right language switcher floating over header so screenshot looks clean
    await app.addStyleTag({content: ".language-setting{display:none!important}"});
    await new Promise((r) => setTimeout(r, 250));

    // Verify 0 missing translations
    const missing = await app.evaluate(async () => [...(await import("./i18n.js")).missingTranslations]);
    if (missing.length) throw new Error(`${lang} missing translations: ${missing.join(", ")}`);

    // Slide 1: Timeline / Cards view
    console.log(lang, "capturing slide 1");
    const raw1 = (await app.screenshot({encoding: "base64"}));
    const png1 = await composeFrame(composer, lang, cfg.slides[0], raw1, cfg.footer);
    const file1 = `${lang}-${cfg.slides[0].id}.png`;
    await writeFile(resolve(out, file1), png1);
    manifest.push({locale: lang, file: file1, width: 1280, height: 800});

    // Slide 2: Full-text search + Date filter (list view shows highlight + tags + clean footer)
    console.log(lang, "capturing slide 2");
    await app.evaluate((q) => {
      document.getElementById("list-btn").click();
      document.getElementById("filter-btn").click();
      document.getElementById("from-date").value = "2026-11-16";
      document.getElementById("to-date").value = "2026-11-20";
      document.getElementById("from-date").dispatchEvent(new Event("change", {bubbles: true}));
      const input = document.getElementById("search");
      input.value = q;
      input.dispatchEvent(new Event("input", {bubbles: true}));
      input.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true}));
    }, cfg.searchQuery);
    await app.waitForFunction(() => document.querySelectorAll(".card mark").length > 0, {timeout: 15000});
    await new Promise((r) => setTimeout(r, 250));
    const raw2 = (await app.screenshot({encoding: "base64"}));
    const png2 = await composeFrame(composer, lang, cfg.slides[1], raw2, cfg.footer);
    const file2 = `${lang}-${cfg.slides[1].id}.png`;
    await writeFile(resolve(out, file2), png2);
    manifest.push({locale: lang, file: file2, width: 1280, height: 800});

    // Slide 3: Local privacy & JSON export (Settings dialog scrolled to data export)
    console.log(lang, "capturing slide 3");
    await app.evaluate(() => {
      document.getElementById("clear-filter").click();
      const input = document.getElementById("search");
      input.value = "";
      input.dispatchEvent(new Event("input", {bubbles: true}));
      document.getElementById("settings-btn").click();
    });
    await app.waitForSelector("#settings[open]", {timeout: 15000});
    await app.evaluate(() => {
      const dlg = document.getElementById("settings");
      const target = dlg?.querySelector(".data-actions");
      if (target) target.scrollIntoView({block: "center"});
    });
    await new Promise((r) => setTimeout(r, 250));
    const raw3 = (await app.screenshot({encoding: "base64"}));
    const png3 = await composeFrame(composer, lang, cfg.slides[2], raw3, cfg.footer);
    const file3 = `${lang}-${cfg.slides[2].id}.png`;
    await writeFile(resolve(out, file3), png3);
    manifest.push({locale: lang, file: file3, width: 1280, height: 800});
    await app.evaluate(() => document.getElementById("settings-close").click());
  }
  await writeFile(resolve(out, "manifest.json"), JSON.stringify({at: new Date().toISOString(), items: manifest}, null, 2) + "\n");
  console.log("Generated", manifest.length, "screenshots in", out);
} finally {
  if (browser) await browser.close();
  await rm(scratch, {recursive: true, force: true});
}
