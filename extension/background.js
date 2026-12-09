import {uiText, uiHtml, initLanguage, currentLanguage} from "./i18n.js";
import {DEFAULT_SETTINGS, canonicalUrl, isExcluded, mergeCapture, yesterdayKey, visitedOn} from "./core.js";
import {allPages, mutatePage, deleteAllPages, saveTabMetadata} from "./db.js";
import {welcomeGuidePage} from "./demo.js";
import {SYNC_API_BASE, createRandomState, getSyncState, publicSyncState, pollLoginOnce, runCloudSync, logoutCloudSync} from "./sync.js";

import {BETA_API_BASE} from "./beta-config.js";
import {createBetaClient, betaPlatform} from "./beta-client.js";
import {safeTabUrl, tabObservation} from "./tab-memory.js";

const localeReady = initLanguage();
const beta = createBetaClient({storage: chrome.storage.local, fetcher: (...args) => fetch(...args), base: BETA_API_BASE,
  version: chrome.runtime.getManifest().version, platform: betaPlatform(navigator.userAgentData?.platform || navigator.platform),
  permission: (origin) => chrome.permissions.contains({origins: [`${origin}/*`]}),
});
async function resumeBeta() {
  const status = await beta.status();
  if (status.configured && status.consent) { await chrome.alarms.create("beta-events", {periodInMinutes: 1}); void beta.flush().catch(console.error); }
  else await chrome.alarms.clear("beta-events");
}
async function betaModeEnabled() { if (await beta.recordEvent("history_mode_enabled")) await beta.flush(); }
const HOST_ORIGINS = ["http://*/*", "https://*/*"];
const manualRequests = new Map();
const activeDocuments = new Map();
let clearing = false;
let writes = Promise.resolve();
function serializeWrite(operation) {
  const result = writes.then(operation, operation);
  writes = result.catch(() => {});
  return result;
}
const settings = async () => ({...DEFAULT_SETTINGS, ...(await chrome.storage.local.get("settings")).settings});
async function hasHostAccess() {
  return chrome.permissions.contains({origins: HOST_ORIGINS}).catch(() => false);
}
async function badge() {
  const config = await settings();
  const auto = await hasHostAccess();
  await chrome.action.setBadgeText({text: config.paused ? "Ⅱ" : auto ? "AUTO" : ""});
  await chrome.action.setBadgeBackgroundColor({color: config.paused ? "#c9a96a" : "#6d5efc"});
}
function internal(sender) {
  return sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL(""));
}
function isHttpTab(tab) {
  return Number.isInteger(tab?.id) && !tab.incognito && /^https?:/i.test(tab.url || "");
}
async function injectCapture(tab) {
  if (!isHttpTab(tab)) return false;
  const config = await settings();
  if (config.paused || isExcluded(tab.url, config.excludedDomains)) return false;
  try {
    const results = await chrome.scripting.executeScript({target: {tabId: tab.id, allFrames: false}, files: ["vendor/Readability.js", "capture.js"]});
    await chrome.tabs.sendMessage(tab.id, {type: "CAPTURE_MODE_CHANGED"}).catch(() => {});
    if (results[0]?.documentId) activeDocuments.set(tab.id, results[0].documentId);
    return results[0]?.documentId || true;
  } catch { return false; }
}
async function injectActiveTabs() {
  if (!(await hasHostAccess())) return;
  const tabs = await chrome.tabs.query({active: true, url: HOST_ORIGINS});
  await Promise.allSettled(tabs.map(injectCapture));
}
async function captureActiveTab() {
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  if (!isHttpTab(tab)) return {ok: false, error: uiText("此页面无法保存，请打开普通网页后重试")};
  const config = await settings();
  if (config.paused || clearing) return {ok: true, skipped: true, reason: "paused"};
  if (isExcluded(tab.url, config.excludedDomains)) return {ok: true, skipped: true, reason: "excluded"};
  const documentId = await injectCapture(tab);
  if (!documentId) return {ok: false, error: uiText("无法读取此页：请检查网站访问权限，或刷新页面后重试")};
  const token = crypto.randomUUID();
  manualRequests.set(token, {tabId: tab.id, documentId, url: canonicalUrl(tab.url), expires: Date.now() + 30000});
  try {
    const [result] = await chrome.scripting.executeScript({
      target: {tabId: tab.id, allFrames: false},
      func: (manualToken) => globalThis.__shiyeCaptureNow?.(manualToken),
      args: [token],
    });
    return result?.result || {ok: false, error: uiText("页面发生了跳转，请重新保存")};
  } catch (error) { return {ok: false, error: error.message}; }
  finally { manualRequests.delete(token); }
}
async function receiveCapture(payload, sender) {
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.tab.incognito || sender.frameId !== 0 || !sender.url) throw new Error(uiText("采集来源无效"));
  if (!payload || typeof payload.text !== "string" || typeof payload.title !== "string" || typeof payload.navigationId !== "string") throw new Error(uiText("网页内容格式无效"));
  const config = await settings();
  if (clearing || config.paused) return {ok: true, skipped: true, reason: "paused"};
  if (isExcluded(sender.url, config.excludedDomains)) return {ok: true, skipped: true, reason: "excluded"};
  const source = canonicalUrl(payload.url);
  if (new URL(source).origin !== new URL(sender.url).origin) throw new Error(uiText("网页来源不匹配"));
  const tab = await chrome.tabs.get(sender.tab.id);
  if (!isHttpTab(tab) || canonicalUrl(tab.url) !== source) return {ok: true, skipped: true, reason: "navigation"};
  const manual = manualRequests.get(payload.manualToken);
  const explicit = Boolean(manual && (manual.documentId === true || manual.documentId === sender.documentId) && manual.tabId === tab.id && manual.url === source && manual.expires > Date.now());
  if (!explicit && !(await hasHostAccess())) return {ok: true, skipped: true, reason: "permission"};
  if (!explicit) {
    if (!activeDocuments.has(tab.id)) {
      const [context] = await chrome.scripting.executeScript({target: {tabId: tab.id}, func: () => location.href});
      if (!context?.documentId || canonicalUrl(context.result) !== source) return {ok: true, skipped: true, reason: "navigation"};
      activeDocuments.set(tab.id, context.documentId);
    }
    if (activeDocuments.get(tab.id) !== sender.documentId) return {ok: true, skipped: true, reason: "navigation"};
  }
  if (!explicit && !tab.active) return {ok: true, skipped: true, reason: "background"};
  // Serialize storage writes and deletion. Suppressed URLs cannot be resurrected by auto capture.
  const record = await mutatePage(source, (existing) => mergeCapture(existing, {...payload, url: source}), {capture: true, explicit});
  if (!record) return {ok: true, skipped: true, reason: "deleted"};
  if (explicit) manualRequests.delete(payload.manualToken);
  chrome.runtime.sendMessage({type: "PAGE_SAVED", id: record.id}).catch(() => {});
  return {ok: true, saved: true, id: record.id, captureStatus: record.captureStatus};
}

function tabMemoryError(error) {
  console.error("Tab memory:", error);
  void chrome.storage.local.set({tabMemoryError: uiText("历史标签保存失败，请检查存储空间并重新收下当前标签。")});
}
async function observeTab(tab, info = {}, explicit = false) {
  const config = await settings();
  if (!config.tabMemoryEnabled || config.paused || clearing || !Number.isInteger(tab?.id) || tab.incognito) return false;
  const url = safeTabUrl(tab.pendingUrl || tab.url);
  if (!url || isExcluded(url, config.excludedDomains)) return false;
  const key = `tab-memory:${tab.id}`;
  const previous = (await chrome.storage.session.get(key))[key];
  let source = previous?.source || null;
  if ((!previous || (!previous.source && previous.sourceEligible !== false)) && Number.isInteger(tab.openerTabId)) {
    try {
      const opener = await chrome.tabs.get(tab.openerTabId);
      const sourceUrl = safeTabUrl(opener.url);
      if (sourceUrl && !opener.incognito && !isExcluded(sourceUrl, config.excludedDomains)) source = {url: sourceUrl, title: (opener.title || "").slice(0, 500), kind: "opener"};
    } catch { /* Missing/closed opener: source remains unknown. */ }
  }
  const observation = tabObservation(previous, tab, info, {url, source, explicit, eventId: crypto.randomUUID(), now: Date.now()});
  const next = observation.state;
  if (observation.deferred) { await chrome.storage.session.set({[key]: next}); return false; }
  const {newOpen, from} = observation;
  const saved = await saveTabMetadata({...next, newOpen}, {from, explicit});
  await chrome.storage.session.set({[key]: next});
  if (saved) {
    chrome.runtime.sendMessage({type: "PAGE_SAVED", id: saved.id}).catch(() => {});
    return true;
  }
  return false;
}
async function collectOpenTabs(explicit = false) {
  const config = await settings();
  if (!config.tabMemoryEnabled || config.paused) return {ok: true, count: 0, paused: config.paused};
  let count = 0;
  for (const tab of await chrome.tabs.query({})) if (await observeTab(tab, {snapshot: true}, explicit)) count++;
  return {ok: true, count};
}
async function stashWindowTabs(closeTabs = false) {
  const config = await settings();
  if (config.paused || clearing) return {ok: true, paused: true, saved: 0, closed: 0};
  const tabs = await chrome.tabs.query({currentWindow: true});
  const now = Date.now();
  const stashed = [];
  for (const tab of tabs) {
    if (!Number.isInteger(tab?.id) || tab.incognito) continue;
    const url = safeTabUrl(tab.pendingUrl || tab.url);
    if (!url || isExcluded(url, config.excludedDomains)) continue;
    const saved = await saveTabMetadata(
      {url, title: (tab.title || "").slice(0, 500), eventId: crypto.randomUUID(), openedAt: now, source: null, newOpen: true, timeSource: "snapshot"},
      {explicit: true},
    );
    if (saved) stashed.push(tab);
  }
  let closed = 0;
  if (closeTabs && stashed.length) {
    const toClose = stashed.filter((tab) => !tab.pinned).map((tab) => tab.id);
    if (toClose.length) {
      if (tabs.length - toClose.length <= 0) {
        await chrome.tabs.create({url: chrome.runtime.getURL("app.html#tabs")});
      }
      await chrome.tabs.remove(toClose).catch(() => {});
      closed = toClose.length;
    }
  }
  if (stashed.length) chrome.runtime.sendMessage({type: "PAGE_SAVED"}).catch(() => {});
  return {ok: true, saved: stashed.length, closed};
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message || typeof message.type !== "string") return;
  const task = async () => {
    await localeReady;
    if (message.type === "CAPTURE_PAGE") return serializeWrite(() => receiveCapture(message.page, sender));
    if (message.type === "CAPTURE_ACCESS_STATUS") {
      const config = await settings();
      return {ok: true, auto: !clearing && !config.paused && !isExcluded(sender.url || "", config.excludedDomains) && await hasHostAccess()};
    }
    if (!internal(sender)) throw new Error(uiText("仅扩展页面可执行此操作"));
    if (message.type === "BETA_STATUS") return {ok: true, ...await beta.status()};
    if (message.type === "BETA_SET_CONSENT") {
      if (typeof message.enabled !== "boolean") throw new Error(uiText("无效的统计选择"));
      const status = await beta.setConsent(message.enabled);
      if (message.enabled) {
        await chrome.alarms.create("beta-events", {periodInMinutes: 1});
        void beta.flush().catch(console.error);
      } else await chrome.alarms.clear("beta-events");
      return {ok: true, ...status};
    }
    if (message.type === "BETA_SUBMIT_FEEDBACK") return {ok: true, ...await beta.submitFeedback(message.form || {})};
    if (message.type === "BETA_CLEAR_DRAFT") { await beta.clearDraft(); return {ok: true}; }
    if (message.type === "SET_TAB_MEMORY") return serializeWrite(async () => {
      if (typeof message.enabled !== "boolean") throw new Error(uiText("无效的历史标签设置"));
      const previous = await settings();
      await chrome.storage.local.set({settings: {...previous, tabMemoryEnabled: message.enabled}, tabMemoryError: ""});
      if (message.enabled && !previous.tabMemoryEnabled) void betaModeEnabled().catch(console.error);
      return message.enabled ? collectOpenTabs(false) : {ok: true, count: 0};
    });
    if (message.type === "COLLECT_OPEN_TABS") return serializeWrite(() => collectOpenTabs(message.restoreDeleted === true));
    if (message.type === "STASH_WINDOW_TABS") return serializeWrite(() => stashWindowTabs(message.closeTabs === true));
    if (message.type === "SYNC_STATUS") return {ok: true, state: publicSyncState(await getSyncState())};
    if (message.type === "SYNC_START_LOGIN") {
      const state = createRandomState();
      await chrome.tabs.create({url: `${SYNC_API_BASE}/auth/google/start?state=${encodeURIComponent(state)}`});
      return {ok: true, state};
    }
    if (message.type === "SYNC_POLL_LOGIN") {
      const res = await pollLoginOnce(message.state);
      if (res.status === "ready") {
        await chrome.alarms.create("cloud-sync", {periodInMinutes: 15});
        const synced = await runCloudSync();
        chrome.runtime.sendMessage({type: "PAGE_SAVED"}).catch(() => {});
        return {ok: true, status: "ready", user: res.user, sync: synced};
      }
      return {ok: true, status: res.status};
    }
    if (message.type === "SYNC_NOW") {
      const synced = await runCloudSync();
      if (synced.applied) chrome.runtime.sendMessage({type: "PAGE_SAVED"}).catch(() => {});
      return synced;
    }
    if (message.type === "SYNC_LOGOUT") {
      await chrome.alarms.clear("cloud-sync");
      const next = await logoutCloudSync();
      return {ok: true, state: next};
    }
    if (message.type === "OPEN_SAVED_TAB") {
      const saved = (await allPages()).find((page) => page.id === message.id);
      if (!saved || !safeTabUrl(saved.url)) throw new Error(uiText("记录已删除或网址不可打开"));
      await chrome.tabs.create({url: saved.url});
      return {ok: true};
    }
    if (message.type === "CAPTURE_ACTIVE_TAB") return captureActiveTab();
    if (message.type === "HOST_ACCESS_STATUS") return {ok: true, granted: await hasHostAccess()};
    // permissions.request is issued directly by a click in popup/app so the user gesture is preserved.
    if (message.type === "REQUEST_HOST_ACCESS") { await badge(); await injectActiveTabs(); return {ok: true, granted: await hasHostAccess()}; }
    if (message.type === "REVOKE_HOST_ACCESS") { await chrome.permissions.remove({origins: HOST_ORIGINS}); await badge(); return {ok: true}; }
    if (message.type === "CLEAR_LIBRARY") return serializeWrite(async () => {
      clearing = true;
      try {
        await chrome.storage.local.set({settings: {...await settings(), paused: true}});
        const openUrls = [];
        for (const tab of await chrome.tabs.query({})) {
          if (tab.incognito) continue;
          for (const raw of [tab.url, tab.pendingUrl]) { const url = safeTabUrl(raw); if (url) openUrls.push(url); }
        }
        await deleteAllPages(openUrls);
        chrome.runtime.sendMessage({type: "PAGE_SAVED"}).catch(() => {});
        return {ok: true};
      } finally { clearing = false; }
    });
    if (message.type === "OPEN_LIBRARY") { await chrome.tabs.create({url: chrome.runtime.getURL("app.html")}); return {ok: true}; }
    throw new Error(uiText("未知操作"));
  };
  task().then(respond).catch((error) => respond({ok: false, error: error.message}));
  return true;
});
chrome.runtime.onInstalled.addListener(async ({reason}) => {
  // Fixed optional exit survey; no IDs, browsing records or automatic submission.
  void chrome.runtime.setUninstallURL?.("https://shiye.app/feedback/uninstall/").catch(() => {});
  if (!(await chrome.storage.local.get("settings")).settings) await chrome.storage.local.set({settings: {...DEFAULT_SETTINGS}});
  await chrome.alarms.create("daily-review", {periodInMinutes: 60});
  await badge(); await injectActiveTabs();
  void resumeBeta().catch(console.error);
  if (reason === "install") {
    await localeReady;
    if ((await allPages()).length === 0) {
      const guide = welcomeGuidePage(currentLanguage());
      await mutatePage(guide.id, (existing) => existing || guide, {explicit: true}).catch(() => {});
    }
    await chrome.tabs.create({url: chrome.runtime.getURL("app.html")});
  }
});
chrome.runtime.onStartup.addListener(async () => {
  await chrome.alarms.create("daily-review", {periodInMinutes: 60});
  await badge(); await injectActiveTabs(); await dailyReview();
  void resumeBeta().catch(console.error);
  void serializeWrite(() => collectOpenTabs()).catch(tabMemoryError);
});
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status === "loading") activeDocuments.delete(tabId);
  if (info.url || info.title || info.status) void serializeWrite(() => observeTab(tab, info)).catch(tabMemoryError);
  if (info.status === "complete" && tab.active) hasHostAccess().then((auto) => { if (auto) void injectCapture(tab); });
});
chrome.tabs.onCreated.addListener((tab) => { void serializeWrite(() => observeTab(tab)).catch(tabMemoryError); });
chrome.tabs.onRemoved.addListener((tabId) => {
  activeDocuments.delete(tabId);
  void serializeWrite(async () => { await chrome.storage.session.remove(`tab-memory:${tabId}`); }).catch(tabMemoryError);
});
chrome.tabs.onActivated.addListener(({tabId}) => {
  hasHostAccess().then(async (auto) => { if (auto) await injectCapture(await chrome.tabs.get(tabId)); }).catch(() => {});
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.settings) {
    void badge(); void injectActiveTabs();
    if (changes.settings.oldValue?.paused && !changes.settings.newValue?.paused) void serializeWrite(() => collectOpenTabs()).catch(tabMemoryError);
  }
});
chrome.permissions.onAdded.addListener(() => { void badge(); void injectActiveTabs(); });
async function notifyModes() {
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(tabs.map((tab) => chrome.tabs.sendMessage(tab.id, {type: "CAPTURE_MODE_CHANGED"})));
}
chrome.permissions.onRemoved.addListener(() => { void badge(); void notifyModes(); });
async function dailyReview() {
  const config = await settings();
  if (!config.reminder || new Date().getHours() < 9) return;
  const day = yesterdayKey();
  if ((await chrome.storage.local.get("lastReminded")).lastReminded === day) return;
  const count = (await allPages()).filter((r) => !r.archived && visitedOn(r, day)).length;
  if (!count) return;
  await chrome.notifications.create("yesterday-review", {type: "basic", iconUrl: "icons/icon128.png", title: uiText("拾页 · 昨日阅读回顾"), message: uiHtml`昨天的 ${count} 个网页已经为你留好。花一分钟，重新遇见值得记住的内容。`});
  await chrome.storage.local.set({lastReminded: day});
}
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === "daily-review") dailyReview().catch(console.error); });
chrome.notifications.onClicked.addListener((id) => { if (id === "yesterday-review") chrome.tabs.create({url: chrome.runtime.getURL("app.html#yesterday")}); });

chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === "beta-events") void beta.flush().catch(console.error); });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "cloud-sync") {
    void runCloudSync().then((res) => { if (res?.applied) chrome.runtime.sendMessage({type: "PAGE_SAVED"}).catch(() => {}); }).catch(console.error);
  }
});
