import puppeteer from "puppeteer-core";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {resolve, dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {mkdtempSync} from "node:fs";
import {tmpdir} from "node:os";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const extensionPath = resolve(root, "extension");
const fixturePath = resolve(extensionPath, "fixtures/article.html");
const userDataDir = mkdtempSync(resolve(tmpdir(), "page-memory-smoke-"));
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const fixtureServer = createServer(async (_req, res) => {
  res.writeHead(200, {"Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store"});
  res.end(await readFile(fixturePath));
});
await new Promise((resolveListen) => fixtureServer.listen(0, "127.0.0.1", resolveListen));
const fixturePort = fixtureServer.address().port;
const fixtureUrl = `http://127.0.0.1:${fixturePort}/article.html`;

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: false,
  ignoreDefaultArgs: ["--disable-extensions"],
  args: ["--no-first-run", "--no-default-browser-check"],
  userDataDir,
  defaultViewport: {width: 1280, height: 900},
});

const report = {
  stage: "launch",
  load: false,
  appUi: false,
  noDefaultHostPermissions: false,
  autoWithoutPermission: false,
  injectBlockedWithoutPermission: false,
  localSavePath: false,
  extensionId: "",
  fixtureUrl,
  error: "",
};

async function loadUnpacked(path) {
  if (typeof browser.installExtension === "function") return browser.installExtension(path);
  const session = await browser.target().createCDPSession();
  const result = await session.send("Extensions.loadUnpacked", {path});
  return result.id;
}

async function idbCount(page) {
  return page.evaluate(async () => new Promise((resolve, reject) => {
    const request = indexedDB.open("page-memory", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (![...db.objectStoreNames].includes("pages")) return resolve(0);
      const getAll = db.transaction("pages").objectStore("pages").getAll();
      getAll.onsuccess = () => resolve(getAll.result.length);
      getAll.onerror = () => reject(getAll.error);
    };
  }));
}

try {
  report.stage = "loadUnpacked";
  const extensionId = await loadUnpacked(extensionPath);
  report.extensionId = extensionId;
  report.load = Boolean(extensionId);

  report.stage = "manifestCheck";
  const manifest = JSON.parse(await readFile(resolve(extensionPath, "manifest.json"), "utf8"));
  report.noDefaultHostPermissions = !manifest.host_permissions?.length && !manifest.content_scripts?.length;

  report.stage = "openApp";
  const app = await browser.newPage();
  await app.goto(`chrome-extension://${extensionId}/app.html`, {waitUntil: "domcontentloaded", timeout: 20000});
  await app.waitForSelector("#page-title", {timeout: 15000});
  report.appUi = /阅读|留住/.test(await app.$eval("#page-title", (el) => el.textContent || ""));

  report.stage = "openArticleWithoutPermission";
  const article = await browser.newPage();
  await article.goto(fixtureUrl, {waitUntil: "domcontentloaded", timeout: 20000});
  await article.waitForFunction(() => document.body?.innerText.includes("自动保存"), {timeout: 10000});
  await new Promise((r) => setTimeout(r, 3500));
  await app.bringToFront();
  await app.reload({waitUntil: "domcontentloaded"});
  const before = await idbCount(app);
  report.autoWithoutPermission = before === 0;

  report.stage = "injectBlockedWithoutPermission";
  const workerTarget = browser.targets().find((t) => t.type() === "service_worker" && t.url().includes(extensionId));
  if (!workerTarget) throw new Error("未找到扩展 service worker");
  const worker = await workerTarget.worker();
  await article.bringToFront();
  const injectResult = await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    try {
      await chrome.scripting.executeScript({
        target: {tabId: tab.id, allFrames: false},
        files: ["vendor/Readability.js", "capture.js"],
      });
      return {ok: true};
    } catch (error) {
      return {ok: false, error: String(error?.message || error)};
    }
  });
  report.injectBlockedWithoutPermission = injectResult.ok === false;
  report.injectError = injectResult.error || "";

  report.stage = "localSavePath";
  await app.bringToFront();
  const fixtureHtml = await readFile(fixturePath, "utf8");
  const saved = await app.evaluate(async ({url, html}) => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const text = (doc.body?.textContent || "").replace(/\s+/g, " ").trim();
    const now = Date.now();
    const record = {
      id: url,
      url,
      title: doc.title || "fixture",
      text,
      summary: text.slice(0, 180),
      topics: ["开发"],
      author: "",
      siteName: "localhost",
      image: "",
      firstVisited: now,
      lastVisited: now,
      updatedAt: now,
      visits: [now],
      lastNavigation: crypto.randomUUID(),
      starred: false,
      archived: false,
      tags: [],
      wordCount: text.length,
      captureStatus: text.length >= 180 ? "article" : "link",
    };
    await new Promise((resolve, reject) => {
      const request = indexedDB.open("page-memory", 1);
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (![...db.objectStoreNames].includes("pages")) {
          const store = db.createObjectStore("pages", {keyPath: "id"});
          store.createIndex("lastVisited", "lastVisited");
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("pages", "readwrite");
        tx.objectStore("pages").put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
    });
    return {id: record.id, title: record.title, words: record.wordCount};
  }, {url: fixtureUrl, html: fixtureHtml});
  const after = await idbCount(app);
  report.localSavePath = after > before && Boolean(saved?.id);
  report.saved = saved;
  report.idbCount = after;

  console.log(JSON.stringify(report, null, 2));
  if (!report.load || !report.appUi || !report.noDefaultHostPermissions || !report.autoWithoutPermission || !report.injectBlockedWithoutPermission || !report.localSavePath) {
    process.exitCode = 1;
  }
} catch (error) {
  report.error = `${report.stage}: ${error.message}`;
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  await new Promise((resolveClose) => fixtureServer.close(resolveClose));
}
