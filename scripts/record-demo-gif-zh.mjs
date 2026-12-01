// Record a crisp ~12s Chinese-UI product demo GIF from the real Shiye extension
// using fictional Chinese sample articles (no private browsing data).
import puppeteer from "puppeteer-core";
import {mkdir, mkdtemp, rm, copyFile, writeFile} from "node:fs/promises";
import {resolve} from "node:path";
import {tmpdir} from "node:os";
import {execFileSync} from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const outDir = resolve(root, "artifacts/promo");
const docsAssets = resolve(root, "docs/assets");
const webAssets = resolve(root, "website/assets");
await mkdir(outDir, {recursive: true});
await mkdir(docsAssets, {recursive: true});

const now = Date.now();
const day = 86400000;
const zhSamples = [
  {
    url: "https://notes.example/design-clarity",
    title: "好的界面设计：用留白和层级降低阅读负担",
    siteName: "设计笔记",
    text: "一个好用的阅读工具不该在屏幕上堆满按钮。合理的留白与清晰的排版层级，能让重要信息自然浮现。与其花精力整理文件夹，不如把注意力留给真正值得思考的段落。\n\n在长文阅读中，保持稳定的行距与对比度，比花哨的视觉装饰更能提升回看意愿。",
    lastVisited: now - day,
    starred: true,
  },
  {
    url: "https://devlog.example/chrome-mv3-local-memory",
    title: "为什么用 IndexedDB + Web Worker 做本地网页全文检索",
    siteName: "前端工程周刊",
    text: "Chrome 历史记录只能搜索标题和网址，无法检索文章正文。借助 Mozilla Readability 提取干净正文后，将内容存进本地 IndexedDB，并把关键词匹配放到独立 Web Worker 中执行，可以在零云端上传的前提下实现毫秒级正文片段高亮。\n\n为了避免误录敏感信息，扩展默认不申请全站权限，用户可按需授权全站自动保存，并随时排除邮箱与内部系统域名。",
    lastVisited: now - 2 * day,
    starred: true,
  },
  {
    url: "https://reading.example/tab-overload-habits",
    title: "告别 50 个未读标签页：放心关掉，需要时按线索找回",
    siteName: "阅读与思考",
    text: "浏览器里常年开着几十个“待会再看”的标签页，既占内存又带来心理负担。与其一键清屏塞进难以检索的列表，不如在本地留下打开时间与域名线索，关掉之后按日期、网站或正文关键词随时找回。",
    lastVisited: now - 3 * day,
    starred: false,
  },
  {
    url: "https://product.example/local-first-backup",
    title: "Local-first 工具的底线：数据随时可导出带走",
    siteName: "产品手记",
    text: "用户敢不敢把长期阅读记录交给一个小工具，取决于数据是否透明可控。支持明文 JSON 导出与导入、无账号锁定、删除后防止自动回填，是本地优先软件赢得信任的基础。",
    lastVisited: now - 4 * day,
    starred: false,
  },
];

const scratch = await mkdtemp(resolve(tmpdir(), "shiye-gif-zh-"));
const framesDir = resolve(scratch, "frames");
await mkdir(framesDir, {recursive: true});

let frameIndex = 0;
async function snap(page, repeats = 1) {
  const buf = await page.screenshot({type: "png"});
  for (let i = 0; i < repeats; i++) {
    await writeFile(resolve(framesDir, `frame-${String(frameIndex++).padStart(4, "0")}.png`), buf);
  }
}

let browser;
try {
  browser = await puppeteer.launch({
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    userDataDir: resolve(scratch, "profile"),
    args: ["--no-first-run", "--no-default-browser-check"],
    defaultViewport: {width: 1120, height: 700, deviceScaleFactor: 1},
  });
  const id = await browser.installExtension(resolve(root, "extension"));
  const base = `chrome-extension://${id}`;
  const app = await browser.newPage();
  await app.goto(`${base}/app.html`, {waitUntil: "domcontentloaded"});
  await app.waitForSelector("#settings-btn", {timeout: 15000});

  await app.evaluate(async (samples) => {
    const {importPages} = await import("./db.js");
    const {mergeCapture} = await import("./core.js");
    const records = samples.map((p, idx) => {
      const merged = mergeCapture(undefined, {
        url: p.url, title: p.title, text: p.text, siteName: p.siteName, navigationId: p.url,
      }, p.lastVisited);
      return {
        ...merged,
        firstVisited: p.lastVisited,
        lastVisited: p.lastVisited,
        visits: [p.lastVisited],
        starred: Boolean(p.starred),
        archived: false,
        tags: [],
        tabMemory: {
          firstOpened: p.lastVisited,
          lastOpened: p.lastVisited,
          pending: idx !== 0,
          openCount: 1,
          opens: [{eventId: `zh-${idx}`, openedAt: p.lastVisited, timeSource: "opened", source: null}],
        },
      };
    });
    await importPages(records);
    const {settings = {}} = await chrome.storage.local.get("settings");
    await chrome.storage.local.set({
      "shiye-ui-language": "zh-CN",
      settings: {...settings, tabMemoryEnabled: true, paused: false},
    });
  }, zhSamples);

  await app.reload({waitUntil: "domcontentloaded"});
  await app.waitForFunction(() => document.documentElement.lang === "zh-CN", {timeout: 15000});
  await app.waitForSelector(".card", {timeout: 15000});
  await app.addStyleTag({content: ".language-setting{display:none!important}"});
  await app.evaluate(() => {
    document.getElementById("dismiss-welcome")?.click();
    window.scrollTo(0, 0);
  });
  await new Promise((r) => setTimeout(r, 250));

  // Scene 1: Chinese card library overview (1.8s)
  await snap(app, 18);

  // Scene 2: Switch to list view & open date filter
  await app.evaluate(() => {
    document.getElementById("list-btn").click();
    document.getElementById("filter-btn").click();
  });
  await new Promise((r) => setTimeout(r, 200));
  await snap(app, 8);

  // Scene 3: Type Chinese body phrase "毫秒级正文" (matches body text, NOT title!)
  const query = "毫秒级正文";
  for (let i = 1; i <= query.length; i++) {
    const partial = query.slice(0, i);
    await app.evaluate((q) => {
      const input = document.getElementById("search");
      input.focus();
      input.value = q;
      input.dispatchEvent(new Event("input", {bubbles: true}));
      if (q === "毫秒级正文") input.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true}));
    }, partial);
    await new Promise((r) => setTimeout(r, i === query.length ? 300 : 120));
    await snap(app, i === query.length ? 24 : 3);
  }

  // Scene 4: Open reader to show full text & source link
  await app.evaluate(() => document.querySelector('[data-action="open"]')?.click());
  await app.waitForSelector("#reader[open]", {timeout: 10000});
  await new Promise((r) => setTimeout(r, 250));
  await snap(app, 22);

  // Scene 5: Open Settings & Data to show 100% local + JSON export
  await app.evaluate(() => {
    document.getElementById("reader-close")?.click();
    document.getElementById("settings-btn")?.click();
  });
  await app.waitForSelector("#settings[open]", {timeout: 10000});
  await app.evaluate(() => document.querySelector("#settings .data-actions")?.scrollIntoView({block: "center"}));
  await new Promise((r) => setTimeout(r, 250));
  await snap(app, 22);

  const gifOut = resolve(outDir, "shiye-demo-zh.gif");
  const swiftSrc = resolve(scratch, "make_gif.swift");
  await writeFile(swiftSrc, `
import Foundation
import ImageIO
import UniformTypeIdentifiers

let args = CommandLine.arguments
let framesDir = URL(fileURLWithPath: args[1])
let outUrl = URL(fileURLWithPath: args[2])
let files = try FileManager.default.contentsOfDirectory(at: framesDir, includingPropertiesForKeys: nil)
  .filter { $0.pathExtension == "png" }
  .sorted { $0.lastPathComponent < $1.lastPathComponent }

guard let dest = CGImageDestinationCreateWithURL(outUrl as CFURL, UTType.gif.identifier as CFString, files.count, nil) else {
  fatalError("Failed to create GIF destination")
}
let gifProps = [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary
CGImageDestinationSetProperties(dest, gifProps)
let frameProps = [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: 0.1, kCGImagePropertyGIFUnclampedDelayTime: 0.1]] as CFDictionary

for url in files {
  if let src = CGImageSourceCreateWithURL(url as CFURL, nil), let img = CGImageSourceCreateImageAtIndex(src, 0, nil) {
    CGImageDestinationAddImage(dest, img, frameProps)
  }
}
guard CGImageDestinationFinalize(dest) else { fatalError("Failed to finalize GIF") }
print("Wrote ZH GIF with \\(files.count) frames to \\(outUrl.path)")
`);

  execFileSync("/usr/bin/swift", [swiftSrc, framesDir, gifOut], {stdio: "inherit"});
  await copyFile(gifOut, resolve(docsAssets, "shiye-demo-zh.gif"));
  await copyFile(gifOut, resolve(webAssets, "demo-zh.gif"));
  console.log("Recorded Chinese demo GIF:", {frames: frameIndex, gifOut});
} finally {
  if (browser) await browser.close();
  await rm(scratch, {recursive: true, force: true});
}
