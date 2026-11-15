import puppeteer from "puppeteer-core";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile, writeFile, cp, mkdtemp, mkdir} from "node:fs/promises";
import {resolve, dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {tmpdir} from "node:os";

// Background-only policy: never fall back to a visible browser during debugging.
if (process.env.HEADLESS && process.env.HEADLESS !== "1") {
  throw new Error("Smoke tests require HEADLESS=1; native gestures remain unverified rather than launching headed Chrome.");
}
const headless = true;
// This switches a virtual tab inside the isolated headless browser only.
const activateTab = (page) => page.bringToFront();
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const productionPath = resolve(root, "extension");
const scratch = await mkdtemp(resolve(tmpdir(), "page-memory-e2e-"));
const extensionPath = resolve(scratch, "extension");
await cp(productionPath, extensionPath, {recursive: true});
const manifest = JSON.parse(await readFile(resolve(extensionPath, "manifest.json"), "utf8"));
const HOST_ORIGINS = ["http://*/*", "https://*/*"];
const report = {
  version: manifest.version, status: "running", checks: [],
  platform: process.platform, headless,
  permissionHarness: "Isolated temporary extension/profile; no production manifest or personal browser data modified.",
  limitation: "Optional host permission is seeded through a temporary test-only required-host manifest then reloaded with the original optional-only manifest. Capture and revocation use actual Chrome permissions. Native permission-request and toolbar user gestures are not covered.",
};
let browser, app, article, extensionId;
const errors = [];
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const fixtureServer = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, "http://localhost").pathname;
    const fixture = pathname.startsWith("/delayed") ? "delayed.html" : "article.html";
    response.writeHead(200, {"Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store"});
    response.end(await readFile(resolve(root, "tests/fixtures", fixture)));
  } catch (error) { response.writeHead(500); response.end(error.message); }
});
await new Promise((resolveListen, reject) => {
  fixtureServer.once("error", reject);
  fixtureServer.listen(0, "127.0.0.1", resolveListen);
});
const origin = `http://127.0.0.1:${fixtureServer.address().port}`;
async function install() {
  if (typeof browser.installExtension === "function") return browser.installExtension(extensionPath);
  const session = await browser.target().createCDPSession();
  return (await session.send("Extensions.loadUnpacked", {path: extensionPath})).id;
}
async function openApp() {
  const page = await browser.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") console.error("APP CONSOLE:", message.text()); });
  await page.goto(`chrome-extension://${extensionId}/app.html`, {waitUntil: "domcontentloaded"});
  try {
    await page.waitForFunction(() => document.querySelector("#result-count")?.textContent?.includes("条"), {timeout: 15000, polling: 100});
  } catch (error) {
    console.error("APP INIT DIAGNOSTIC:", await page.evaluate(() => ({
      title: document.title, result: document.querySelector("#result-count")?.textContent,
      toast: document.querySelector("#toast")?.textContent,
      scripts: [...document.scripts].map((script) => script.src),
    })));
    throw error;
  }
  return page;
}
async function records() { return app.evaluate(async () => (await import("./db.js")).allPages()); }
async function find(url) { return (await records()).find((record) => record.url === url); }
async function settings(patch) {
  await app.evaluate(async (next) => {
    const {settings: current} = await chrome.storage.local.get("settings");
    await chrome.storage.local.set({settings: {...current, ...next}});
  }, patch);
}
async function until(predicate, message, timeout = 18000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await predicate();
    if (value) return value;
    await delay(200);
  }
  throw new Error(message);
}
async function check(name, action) {
  const start = Date.now();
  process.stdout.write(`• ${name} … `);
  try {
    const detail = await action();
    report.checks.push({name, passed: true, elapsedMs: Date.now() - start, ...(detail ? {detail} : {})});
    console.log("通过");
  } catch (error) {
    report.checks.push({name, passed: false, elapsedMs: Date.now() - start, error: error.message});
    console.log(`失败：${error.message}`); throw error;
  }
}
async function mutateBody(marker) { await article.evaluate((text) => window.fixture.append(text), marker); }
async function navigate(path, marker) { await article.evaluate(({path, marker}) => window.fixture.navigate(path, marker), {path, marker}); }
async function quietNoRecord(url, ms = 2400) {
  await delay(ms); assert.equal(await find(url), undefined, `不应保存 ${url}`);
}
try {
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || process.env.CHROME_EXECUTABLE || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome"),
    headless, ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--no-first-run", "--no-default-browser-check"],
    userDataDir: resolve(scratch, "profile"), defaultViewport: {width: 1440, height: 1000},
  });
  report.browserVersion = await browser.version();
  extensionId = await install();
  report.extensionId = extensionId;
  app = await openApp();
  await settings({captureDelay: 1, reminder: false, paused: false, excludedDomains: []});
  article = await browser.newPage();
  article.on("pageerror", (error) => errors.push(error.message));
  await check("正式配置默认没有全站权限，网页不会自动采集", async () => {
    assert.ok(!manifest.host_permissions?.length && !manifest.content_scripts?.length);
    assert.equal(await app.$eval("#retrieval-guide", (node) => node.hidden), false);
    assert.equal(await app.$$eval("#retrieval-guide li", (nodes) => nodes.length), 4);
    assert.equal(await app.evaluate((origins) => chrome.permissions.contains({origins}), HOST_ORIGINS), false);
    await article.goto(`${origin}/default`, {waitUntil: "domcontentloaded"});
    await quietNoRecord(`${origin}/default`);
    return {recordCount: (await records()).length};
  });
  await check("未授权时真实脚本注入被 Chrome 拒绝", async () => {
    const result = await app.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({url});
      try {
        await chrome.scripting.executeScript({target: {tabId: tab.id}, files: ["vendor/Readability.js", "capture.js"]});
        return {blocked: false};
      } catch (error) { return {blocked: true, error: error.message}; }
    }, `${origin}/default`);
    assert.equal(result.blocked, true); return result;
  });
  await check("测试授权后恢复原始 optional-only 配置", async () => {
    // Chrome DevTools has no optional extension-host grant API. Seed only a
    // disposable test copy, then reinstall its original manifest. The retained
    // host grant becomes optional and chrome.permissions.remove can revoke it.
    await writeFile(resolve(extensionPath, "manifest.json"), JSON.stringify({...manifest, host_permissions: HOST_ORIGINS}, null, 2));
    assert.equal(await install(), extensionId);
    await writeFile(resolve(extensionPath, "manifest.json"), JSON.stringify(manifest, null, 2));
    assert.equal(await install(), extensionId);
    app = await openApp();
    await settings({captureDelay: 1, reminder: false, paused: false, excludedDomains: []});
    assert.equal(await app.evaluate((origins) => chrome.permissions.contains({origins}), HOST_ORIGINS), true);
    assert.deepEqual(JSON.parse(await readFile(resolve(productionPath, "manifest.json"), "utf8")), manifest);
    return {productionManifestUntouched: true, nativeGrantGestureCovered: false};
  });
  await check("两个授权入口保留暂停，只有明确继续才恢复真实写入（授权响应替身）", async () => {
    // Actual optional permission was seeded above. Stub only request's response:
    // this validates both production UI handlers + real storage/background/IDB,
    // not the native permission prompt or a toolbar activeTab gesture.
    for (const entry of ["popup", "app"]) {
      console.log(`\n  ${entry}: pause and open`);
      await settings({paused: true});
      const page = entry === "popup" ? await browser.newPage() : app;
      await activateTab(page);
      if (entry === "popup") {
        await page.goto(`chrome-extension://${extensionId}/popup.html`, {waitUntil: "domcontentloaded"});
        await page.waitForFunction(() => document.querySelector("#status-label").textContent.includes("已暂停") && !document.querySelector("#grant").disabled);
      } else {
        await app.reload({waitUntil: "domcontentloaded"});
        await app.waitForFunction(() => document.querySelector("#capture-label").textContent.includes("已暂停"));
        await app.click("#settings-btn");
      }
      const button = entry === "popup" ? "grant" : "settings-enable-auto";
      await page.evaluate((id) => {
        chrome.permissions.request = async () => true;
        document.getElementById(id).hidden = false;
      }, button);
      console.log(`  ${entry}: click authorization`);
      await page.click(`#${button}`);
      await page.waitForFunction((isPopup) => (document.querySelector(isPopup ? "#current-status" : "#toast").textContent.includes(isPopup ? "仍暂停" : "仍处于暂停")), {}, entry === "popup");
      assert.equal(await app.evaluate(async () => (await chrome.storage.local.get("settings")).settings.paused), true);
      console.log(`  ${entry}: verify pause and no write`);
      await activateTab(article);
      await article.goto(`${origin}/grant-paused-${entry}`, {waitUntil: "domcontentloaded"});
      await quietNoRecord(`${origin}/grant-paused-${entry}`);
      await activateTab(page);
      if (entry === "app") await app.click("#settings-close");
      console.log(`  ${entry}: explicit continue`);
      await page.click(entry === "popup" ? "#pause" : "#pause-btn");
      await until(() => app.evaluate(async () => !(await chrome.storage.local.get("settings")).settings.paused), "明确继续未恢复设置");
      await activateTab(article);
      const saved = await until(() => find(`${origin}/grant-paused-${entry}`), "明确继续后没有真实保存");
      assert.equal(saved.captureStatus, "article");
      if (entry === "popup") await page.close();
    }
    return {entries: ["popup", "app"], realPausedWriteGuard: true, nativeGrantGestureCovered: false, requestResponseStubbed: true};
  });
  await check("无需点击保存：真实正文经 capture → background → IDB 入库", async () => {
    await activateTab(article);
    await article.goto(`${origin}/automatic`, {waitUntil: "domcontentloaded"});
    const record = await until(() => find(`${origin}/automatic`), "前台网页未自动保存");
    assert.ok(record.text.includes("cyanmagnolia"));
    assert.ok(record.text.length > 180);
    assert.ok(!record.text.includes("PRIVATE_FORM_SECRET"));
    assert.equal(record.captureStatus, "article");
    assert.equal(record.visits.length, 1);
    assert.ok(record.summary.length > 30);
    return {title: record.title, characters: record.text.length, visits: record.visits.length};
  });
  await check("管理页能通过正文独有词查找并展开正文", async () => {
    await activateTab(app); await app.reload({waitUntil: "domcontentloaded"});
    await app.waitForSelector("#search"); await app.type("#search", "cyanmagnolia");
    await until(async () => (await app.$$eval(".card", (cards) => cards.length)) > 0, "正文检索没有返回卡片");
    await app.click('.card[data-id] .card-open');
    await app.waitForSelector("#reader[open]");
    assert.ok((await app.$eval("#reader-text", (node) => node.textContent)).includes("cyanmagnolia"));
    assert.equal(await app.$eval("#original-link", (node) => node.href), `${origin}/automatic`);
    assert.match(await app.$eval("#reader-meta", (node) => node.textContent), /首次保存/);
    await app.click("#visits-tab");
    assert.ok(await app.$$eval("#reader-visits div", (nodes) => nodes.length));
    await app.click("#reader-close");
    await app.$eval("#search", (input) => { input.value = ""; input.dispatchEvent(new Event("input", {bubbles: true})); });
    return {query: "cyanmagnolia", readerContainsBody: true};
  });
  await check("零结果可清除查询/日期/主题，归档入口清除隐藏条件后找回正文", async () => {
    await activateTab(app);
    await app.waitForFunction(() => document.querySelector("#cards .card"));
    await app.locator('.card[data-id] [data-action="archive"]').click();
    await app.$eval("#search", (input) => { input.value = "unmatchable-zeroflower"; input.dispatchEvent(new Event("input", {bubbles: true})); });
    await app.waitForFunction(() => !document.querySelector("#empty").hidden && !document.querySelector("#reset-results").hidden);
    await app.click("#filter-btn");
    await app.$eval("#from-date", (input) => { input.value = "2099-12-31"; input.dispatchEvent(new Event("change", {bubbles: true})); });
    await app.$eval("#to-date", (input) => { input.value = "2000-01-01"; input.dispatchEvent(new Event("change", {bubbles: true})); });
    await app.waitForFunction(() => document.querySelector("#empty h2").textContent.includes("开始日期"));
    await app.click("#empty-archive");
    await app.waitForFunction(() => document.querySelector("#cards .card") && location.hash === "#archive");
    assert.equal(await app.$eval("#search", (input) => input.value), "");
    assert.equal(await app.$eval("#from-date", (input) => input.value), "");
    assert.equal(await app.$eval("#to-date", (input) => input.value), "");
    await app.locator('.card[data-id] [data-action="archive"]').click();
    // The click only dispatches an async IDB mutation. While it is pending,
    // the archive card is still rendered and #empty (with reset) stays hidden.
    // Wait for the resulting empty archive, not just for the click to return.
    const beforeReset = await app.evaluate(() => ({
      view: location.hash,
      emptyHidden: document.querySelector("#empty").hidden,
      cardCount: document.querySelectorAll("#cards .card").length,
    }));
    await app.waitForFunction(() => location.hash === "#archive" &&
      !document.querySelector("#empty").hidden &&
      !document.querySelector("#reset-results").hidden &&
      document.querySelectorAll("#cards .card").length === 0,
    {polling: 100});
    await app.locator("#reset-results").click();
    await app.waitForFunction(() => document.querySelector("#cards .card") && location.hash === "#all");
    const topic = await app.$(".card [data-topic]");
    if (!topic) throw new Error("Fixture should provide a topic for filter recovery");
    await app.locator(".card [data-topic]").click();
    await app.$eval("#search", (input) => { input.value = "unmatchable-zeroflower"; input.dispatchEvent(new Event("input", {bubbles: true})); });
    await app.waitForFunction(() => !document.querySelector("#empty").hidden);
    await app.locator("#reset-results").click();
    await app.waitForFunction(() => document.querySelectorAll("#cards .card").length >= 3);
    assert.match(await app.$eval("#result-label", (node) => node.textContent), /你的阅读记录/);
    return {clearsQueryDatesTopic: true, archiveReachable: true, beforeReset, waitedForEmptyArchive: true, inputMethod: "Puppeteer pointer click via visible locator"};
  });
  await check("重复导航合并一条文章、保留两次访问", async () => {
    await activateTab(article); await article.reload({waitUntil: "domcontentloaded"});
    const record = await until(async () => {
      const saved = await find(`${origin}/automatic`);
      return saved?.visits.length === 2 && saved;
    }, "重复访问未正确计数");
    assert.equal((await records()).filter((r) => r.url === `${origin}/automatic`).length, 1);
    await mutateBody("same-navigation-content-update");
    await until(async () => (await find(`${origin}/automatic`))?.text.includes("same-navigation-content-update"), "正文变更未保存");
    assert.equal((await find(`${origin}/automatic`)).visits.length, 2);
    return {visits: record.visits.length, recordsForUrl: 1};
  });
  await check("SPA pushState 页面保存不同 URL 与新正文", async () => {
    await navigate("/spa-b", "jadeviolet");
    let record;
    try { record = await until(() => find(`${origin}/spa-b`), "SPA 路由未保存"); }
    catch (error) {
      const diagnostic = await app.evaluate(() => chrome.runtime.sendMessage({type: "CAPTURE_ACTIVE_TAB"}));
      throw new Error(`${error.message}；同页手动链诊断：${JSON.stringify(diagnostic)}`);
    }
    assert.ok(record.text.includes("jadeviolet"));
    assert.ok(!record.text.includes("cyanmagnolia"));
    return {url: record.url};
  });
  await check("hash router 两篇文章不互相覆盖", async () => {
    await navigate("/hash#/article/one", "amberlotus");
    const one = await until(() => find(`${origin}/hash#/article/one`), "hash 路由 one 未保存");
    await navigate("/hash#/article/two", "silverorchid");
    const two = await until(() => find(`${origin}/hash#/article/two`), "hash 路由 two 未保存");
    assert.ok(one.text.includes("amberlotus")); assert.ok(two.text.includes("silverorchid"));
    assert.ok((await find(one.url)).text.includes("amberlotus"));
    return {distinctUrls: [one.url, two.url]};
  });
  await check("6.5 秒后异步到达的正文仍完整保存", async () => {
    await article.goto(`${origin}/delayed`, {waitUntil: "domcontentloaded"});
    const record = await until(async () => {
      const saved = await find(`${origin}/delayed`);
      return saved?.text.includes("delayedpeony") && saved;
    }, "异步正文未保存", 22000);
    assert.equal(record.captureStatus, "article"); assert.equal(record.visits.length, 1);
    return {title: record.title, characters: record.text.length};
  });
  await check("暂停后已注入页面变化与导航均不写入", async () => {
    await settings({paused: true});
    const before = await find(`${origin}/delayed`);
    await mutateBody("pausedsecret"); await delay(1800);
    assert.equal((await find(`${origin}/delayed`)).text, before.text);
    await navigate("/paused", "pausedlily"); await quietNoRecord(`${origin}/paused`);
  });
  await check("排除域后已注入页面不保存；恢复后继续自动保存", async () => {
    await settings({paused: false, excludedDomains: ["127.0.0.1"]});
    await navigate("/excluded", "excludediris"); await quietNoRecord(`${origin}/excluded`);
    await settings({excludedDomains: []});
    const saved = await until(() => find(`${origin}/excluded`), "移除排除后未恢复自动记录");
    assert.ok(saved.text.includes("excludediris"));
  });
  await check("删除后自动不会回填，明确手动保存可以恢复", async () => {
    const url = `${origin}/excluded`;
    await app.evaluate(async (id) => (await import("./db.js")).mutatePage(id, () => null), url);
    await mutateBody("deletedshouldstaydeleted"); await quietNoRecord(url);
    await article.reload({waitUntil: "domcontentloaded"}); await quietNoRecord(url);
    // Uses the real manual background token and capture promise while host access
    // remains granted. The native activeTab toolbar gesture is not simulated.
    const result = await app.evaluate(() => chrome.runtime.sendMessage({type: "CAPTURE_ACTIVE_TAB"}));
    assert.equal(result.ok, true); assert.equal(result.saved, true);
    assert.ok((await find(url))?.text.includes("cyanmagnolia"));
    return {manualCommitAcknowledged: result.saved, nativeToolbarGestureCovered: false};
  });
  await check("管理页面重新加载后正文与访问记录仍存在", async () => {
    const before = await records();
    await app.reload({waitUntil: "domcontentloaded"}); await app.waitForSelector("#search");
    const after = await records();
    assert.equal(after.length, before.length);
    assert.ok(after.find((r) => r.url === `${origin}/automatic`)?.text.includes("cyanmagnolia"));
    assert.equal(after.find((r) => r.url === `${origin}/automatic`).visits.length, 2);
    return {persistedRecordCount: after.length};
  });
  await check("撤销真实可选权限后已注入页面和新页面均不保存", async () => {
    await activateTab(article);
    const removed = await app.evaluate((origins) => chrome.permissions.remove({origins}), HOST_ORIGINS);
    assert.equal(removed, true);
    assert.equal(await app.evaluate((origins) => chrome.permissions.contains({origins}), HOST_ORIGINS), false);
    await navigate("/revoked-spa", "revokedcamellia"); await quietNoRecord(`${origin}/revoked-spa`);
    await article.goto(`${origin}/revoked-new`, {waitUntil: "domcontentloaded"}); await quietNoRecord(`${origin}/revoked-new`);
  });
  await check("清空知识库同步暂停，页面更新不能重建数据", async () => {
    const result = await app.evaluate(() => chrome.runtime.sendMessage({type: "CLEAR_LIBRARY"}));
    assert.equal(result.ok, true); assert.equal((await records()).length, 0);
    assert.equal(await app.evaluate(async () => (await chrome.storage.local.get("settings")).settings.paused), true);
    await mutateBody("clearedhibiscus"); await delay(1500); assert.equal((await records()).length, 0);
  });
  report.status = "passed";
  report.browserErrors = errors;
  assert.deepEqual(errors, [], "页面出现未处理 JavaScript 错误");
} catch (error) {
  report.status = "failed"; report.error = error.stack || error.message; report.browserErrors = errors; process.exitCode = 1;
} finally {
  await mkdir(resolve(root, "artifacts"), {recursive: true});
  await writeFile(resolve(root, "artifacts/smoke-report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (browser) await browser.close().catch(() => {});
  await new Promise((resolveClose) => fixtureServer.close(resolveClose));
  console.log(`隔离测试目录：${scratch}`);
}
