import {DEFAULT_SETTINGS, canonicalUrl, isExcluded, mergeCapture, yesterdayKey, visitedOn} from "./core.js";
import {allPages, mutatePage} from "./db.js";

const HOST_ORIGINS = ["http://*/*", "https://*/*"];

async function settings() {
  const stored = await chrome.storage.local.get("settings");
  return {...DEFAULT_SETTINGS, ...stored.settings};
}

async function badge() {
  const config = await settings();
  const auto = await hasHostAccess();
  if (config.paused) {
    await chrome.action.setBadgeText({text: "Ⅱ"});
  } else if (auto) {
    await chrome.action.setBadgeText({text: "AUTO"});
  } else {
    await chrome.action.setBadgeText({text: ""});
  }
  await chrome.action.setBadgeBackgroundColor({color: config.paused ? "#c9a96a" : auto ? "#6d5efc" : "#8f7db4"});
}

async function hasHostAccess() {
  try {
    return await chrome.permissions.contains({origins: HOST_ORIGINS});
  } catch {
    return false;
  }
}

function isHttpTab(tab) {
  return Boolean(tab?.id) && /^https?:/i.test(tab.url || "");
}

async function injectCapture(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: {tabId, allFrames: false},
      files: ["vendor/Readability.js", "capture.js"],
    });
    return true;
  } catch {
    return false;
  }
}

async function triggerCaptureNow(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: {tabId, allFrames: false},
      func: () => {
        if (typeof globalThis.__shiyeCaptureNow === "function") globalThis.__shiyeCaptureNow();
      },
    });
    return true;
  } catch {
    return false;
  }
}

async function injectAllOpenTabs() {
  if (!(await hasHostAccess())) return;
  const tabs = await chrome.tabs.query({url: HOST_ORIGINS});
  await Promise.all(tabs.filter(isHttpTab).map((tab) => injectCapture(tab.id)));
}

async function captureActiveTab() {
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  if (!isHttpTab(tab)) return {ok: false, error: "当前标签页不是可采集的网页"};
  const config = await settings();
  if (config.paused) return {ok: true, skipped: true, reason: "paused"};
  if (isExcluded(tab.url, config.excludedDomains)) return {ok: true, skipped: true, reason: "excluded"};
  const injected = await injectCapture(tab.id);
  if (!injected) return {ok: false, error: "无法注入采集脚本（可能是受限页面）"};
  await triggerCaptureNow(tab.id);
  // Give the content script a moment to write, then confirm.
  await new Promise((r) => setTimeout(r, 400));
  const source = canonicalUrl(tab.url);
  const pages = await allPages();
  const saved = pages.some((p) => p.id === source);
  return {ok: true, saved, id: source};
}

chrome.runtime.onInstalled.addListener(async ({reason}) => {
  const stored = await chrome.storage.local.get("settings");
  if (!stored.settings) await chrome.storage.local.set({settings: {...DEFAULT_SETTINGS}});
  await chrome.alarms.create("daily-review", {periodInMinutes: 60});
  await badge();
  if (await hasHostAccess()) await injectAllOpenTabs();
  if (reason === "install") await chrome.tabs.create({url: chrome.runtime.getURL("app.html")});
});

chrome.runtime.onStartup.addListener(async () => {
  await chrome.alarms.create("daily-review", {periodInMinutes: 60});
  await badge();
  if (await hasHostAccess()) await injectAllOpenTabs();
  await dailyReview();
});

chrome.storage.onChanged.addListener((changes) => { if (changes.settings) void badge(); });

// Auto-inject only after the user explicitly grants optional host access.
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== "complete" || !isHttpTab(tab)) return;
  if (!(await hasHostAccess())) return;
  void injectCapture(tabId);
});

chrome.tabs.onActivated.addListener(async ({tabId}) => {
  if (!(await hasHostAccess())) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (isHttpTab(tab)) void injectCapture(tabId);
  } catch { /* tab gone */ }
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type === "CAPTURE_PAGE") {
    (async () => {
      if (!sender.tab || sender.tab.incognito || !sender.url) throw new Error("采集来源无效");
      const config = await settings();
      if (config.paused || isExcluded(sender.url, config.excludedDomains)) return {ok: true, skipped: true};
      const payload = message.page;
      if (!payload || typeof payload.text !== "string") throw new Error("网页内容格式无效");
      const source = canonicalUrl(sender.url);
      if (canonicalUrl(payload.url) !== source) throw new Error("网页地址不匹配");
      const record = await mutatePage(source, (existing) => mergeCapture(existing, {...payload, url: source}));
      chrome.runtime.sendMessage({type: "PAGE_SAVED", id: record.id}).catch(() => {});
      return {ok: true, id: record.id};
    })().then(respond).catch((error) => respond({ok: false, error: error.message}));
    return true;
  }
  if (message.type === "CAPTURE_ACTIVE_TAB") {
    captureActiveTab().then(respond).catch((error) => respond({ok: false, error: error.message}));
    return true;
  }
  if (message.type === "OPEN_LIBRARY") {
    chrome.tabs.create({url: chrome.runtime.getURL("app.html")}).then(() => respond({ok: true}));
    return true;
  }
  if (message.type === "HOST_ACCESS_STATUS") {
    hasHostAccess().then((granted) => respond({ok: true, granted})).catch((error) => respond({ok: false, error: error.message}));
    return true;
  }
  if (message.type === "REQUEST_HOST_ACCESS") {
    (async () => {
      const granted = await chrome.permissions.request({origins: HOST_ORIGINS});
      await badge();
      if (granted) await injectAllOpenTabs();
      return {ok: true, granted};
    })().then(respond).catch((error) => respond({ok: false, error: error.message}));
    return true;
  }
  if (message.type === "REVOKE_HOST_ACCESS") {
    (async () => {
      const removed = await chrome.permissions.remove({origins: HOST_ORIGINS});
      await badge();
      return {ok: true, removed};
    })().then(respond).catch((error) => respond({ok: false, error: error.message}));
    return true;
  }
});

chrome.permissions.onAdded.addListener((perms) => {
  if (perms.origins?.some((origin) => origin.includes("://"))) {
    void badge();
    void injectAllOpenTabs();
  }
});
chrome.permissions.onRemoved.addListener(() => { void badge(); });

async function dailyReview() {
  const config = await settings();
  if (!config.reminder || new Date().getHours() < 9) return;
  const day = yesterdayKey();
  const {lastReminded} = await chrome.storage.local.get("lastReminded");
  if (lastReminded === day) return;
  const count = (await allPages()).filter((r) => !r.archived && visitedOn(r, day)).length;
  if (!count) return;
  await chrome.notifications.create("yesterday-review", {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: "拾页 · 昨日阅读回顾",
    message: `昨天的 ${count} 个网页已经为你留好。花一分钟，重新遇见值得记住的内容。`,
  });
  await chrome.storage.local.set({lastReminded: day});
}
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "daily-review") dailyReview().catch(console.error);
});
chrome.notifications.onClicked.addListener((id) => {
  if (id === "yesterday-review") chrome.tabs.create({url: chrome.runtime.getURL("app.html#yesterday")});
});
