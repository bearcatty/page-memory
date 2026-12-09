import puppeteer from "puppeteer-core";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve} from "node:path";

const root = resolve(import.meta.dirname, "..");
const server = createServer((req, res) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if (req.url === "/alpha") {
    res.end("<!doctype html><html><head><title>Alpha Unread Article</title></head><body><article><h1>Alpha</h1><p>Unique alpha content about local indexing.</p></article></body></html>");
    return;
  }
  if (req.url === "/beta") {
    res.end("<!doctype html><html><head><title>Beta Unread Article</title></head><body><article><h1>Beta</h1><p>Unique beta content about tab stashing.</p></article></body></html>");
    return;
  }
  res.end("<!doctype html><html><head><title>Home</title></head><body><p>Home</p></body></html>");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const scratch = await mkdtemp(resolve(tmpdir(), "shiye-v050-"));
const oneTabPath = resolve(scratch, "onetab-export.txt");
const bookmarksPath = resolve(scratch, "chrome-bookmarks.html");
await writeFile(
  oneTabPath,
  "https://example.com/onetab-1 | OneTab Imported Guide\nhttps://example.com/onetab-2 | Second OneTab Item\njavascript:alert(1) | Bad Link\n",
);
await writeFile(
  bookmarksPath,
  '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><A HREF="https://example.com/bm-1" ADD_DATE="1700000000">Chrome Bookmark &amp; Test</A><DT><A HREF="https://example.com/onetab-1">Duplicate Link</A></DL><p>',
);

let browser;
try {
  browser = await puppeteer.launch({
    headless: true,
    userDataDir: scratch,
    ignoreDefaultArgs: ["--disable-extensions"],
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    args: ["--no-first-run", "--no-default-browser-check", "--lang=en-US"],
  });
  const extId = await browser.installExtension(resolve(root, "extension"));
  const base = `chrome-extension://${extId}`;

  // 1. Verify welcome guide page is pre-seeded on fresh install
  const appTarget = await browser.waitForTarget((t) => t.url() === `${base}/app.html`, {timeout: 15000});
  const app = await appTarget.page();
  await app.waitForFunction(async () => (await (await import("./db.js")).allPages()).length >= 1, {timeout: 10000});
  const initialPages = await app.evaluate(async () => (await import("./db.js")).allPages());
  assert.equal(initialPages.length, 1, "Fresh install must seed exactly 1 welcome guide page");
  assert.match(initialPages[0].title, /Welcome to Shiye|欢迎使用拾页/);

  // 2. Open 2 local HTTP tabs, then test Popup Quick Search + 350px overflow + Stash Window Tabs (with close)
  const tabA = await browser.newPage();
  await tabA.goto(`${origin}/alpha`, {waitUntil: "domcontentloaded"});
  const tabB = await browser.newPage();
  await tabB.goto(`${origin}/beta`, {waitUntil: "domcontentloaded"});

  const popup = await browser.newPage();
  await popup.setViewport({width: 350, height: 900});
  await popup.goto(`${base}/popup.html`, {waitUntil: "domcontentloaded"});
  await popup.waitForSelector("#quick-search");
  await popup.waitForFunction(() => !document.querySelector("#stash-tabs").disabled);

  // Check zero horizontal overflow at 350px
  assert.equal(await popup.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "Popup 350px overflow check");

  // Test Quick Search hits pre-seeded welcome guide via body keyword "IndexedDB"
  await popup.type("#quick-search", "IndexedDB");
  await popup.waitForFunction(() => document.querySelectorAll(".quick-result-item").length === 1);
  const hitTitle = await popup.$eval(".quick-result-title", (el) => el.textContent);
  assert.match(hitTitle, /Welcome to Shiye|欢迎使用拾页/);

  // Test Quick Search empty state
  await popup.$eval("#quick-search", (el) => { el.value = ""; el.dispatchEvent(new Event("input")); });
  await popup.type("#quick-search", "zzzz-no-match-9999");
  await popup.waitForSelector(".quick-empty");

  // Test One-Click Stash Window Tabs WITH close unpinned checked
  await popup.click("#stash-close");
  await popup.click("#stash-tabs");
  await popup.waitForFunction(() => !document.querySelector("#stash-tabs").disabled);
  await app.waitForFunction(async (o) => {
    const pages = await (await import("./db.js")).allPages();
    return pages.some((p) => p.url === `${o}/alpha`) && pages.some((p) => p.url === `${o}/beta`);
  }, {timeout: 10000}, origin);

  // Verify unpinned HTTP tabs were closed
  const remainingHttp = (await browser.pages()).filter((p) => p.url().startsWith(origin));
  assert.equal(remainingHttp.length, 0, "Unpinned HTTP tabs should be closed after stashing");

  // 3. Test OneTab .txt and Chrome Bookmarks .html import in Settings
  await app.setViewport({width: 1280, height: 900});
  await app.bringToFront();
  await app.click("#settings-btn");
  await app.waitForSelector("#settings[open]");
  const fileInput = await app.$("#import-file");
  await fileInput.uploadFile(oneTabPath);
  await app.waitForFunction(async () => {
    const pages = await (await import("./db.js")).allPages();
    return pages.some((p) => p.url === "https://example.com/onetab-1") && pages.some((p) => p.url === "https://example.com/onetab-2");
  }, {timeout: 10000});

  await fileInput.uploadFile(bookmarksPath);
  await app.waitForFunction(async () => {
    const pages = await (await import("./db.js")).allPages();
    return pages.some((p) => p.url === "https://example.com/bm-1" && p.title === "Chrome Bookmark & Test");
  }, {timeout: 10000});

  const finalPages = await app.evaluate(async () => (await import("./db.js")).allPages());
  assert.equal(finalPages.length, 6, "Expected 1 welcome + 2 stashed + 2 OneTab + 1 unique bookmark = 6 pages");
  console.log("✓ smoke-v050 passed: welcome guide, popup quick search, 350px layout, stash+close tabs, OneTab & Bookmarks import all verified in real Chrome.");
} finally {
  await browser?.close();
  server.close();
  await rm(scratch, {recursive: true, force: true});
}
