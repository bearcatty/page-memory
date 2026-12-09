import {uiText, uiHtml, localizeMessage, initLanguage, localizeInitialDocument, formatLocalDate, currentLanguage} from "./i18n.js";
import {DEFAULT_SETTINGS, localDateKey, visitedOn, canonicalUrl, isExcluded, filterRecords} from "./core.js";
import {allPages} from "./db.js";
await initLanguage();
localizeInitialDocument();
const $ = (id) => document.getElementById(id);
const origins = ["http://*/*", "https://*/*"];
let config, hostGranted = false, busy = false, cachedPages = [], lastMatches = [], syncState = {loggedIn: false, used: 0, quota: 100};
function message(text) { $("current-status").textContent = text; }
function renderQuickResults() {
  const input = $("quick-search");
  const box = $("quick-results");
  if (!input || !box || typeof box.replaceChildren !== "function") return;
  const query = (input.value || "").trim();
  if (!query) {
    lastMatches = [];
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  const matches = filterRecords(cachedPages, {query, view: "all", sort: "recent"}).slice(0, 5);
  lastMatches = matches;
  box.hidden = false;
  box.replaceChildren();
  if (!matches.length) {
    const empty = document.createElement("div");
    empty.className = "quick-empty";
    empty.textContent = uiText("没有找到匹配内容");
    box.append(empty);
    return;
  }
  for (const item of matches) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "quick-result-item";
    const title = document.createElement("span");
    title.className = "quick-result-title";
    title.textContent = item.title || item.url;
    const meta = document.createElement("span");
    meta.className = "quick-result-meta";
    meta.textContent = `${item.host || ""} · ${formatLocalDate(item.lastVisited || item.firstVisited)}`;
    btn.append(title, meta);
    btn.onclick = () => {
      if (item.url) void chrome.tabs.create({url: item.url}).then(() => globalThis.close?.());
    };
    box.append(btn);
  }
}
async function refresh() {
  hostGranted = await chrome.permissions.contains({origins});
  config = {...DEFAULT_SETTINGS, ...(await chrome.storage.local.get("settings")).settings};
  const pages = await allPages();
  cachedPages = pages;
  $("grant").hidden = hostGranted;
  $("revoke").hidden = !hostGranted;
  $("mode-copy").textContent = hostGranted
    ? config.paused ? uiText("网站权限已授予，保存仍暂停。点击「继续保存」后才会自动记录。") : uiText("授权已生效。前台打开网页后自动留住正文；可暂停、排除网站或关闭此权限。")
    : config.paused ? uiText("点击保存已暂停。授予网站权限也会保留暂停；点击「继续保存」才恢复。") : uiText("授权一次，以后浏览时自动保存。不开启也可点击保存当前页，内容始终留在本机。");
  $("history-mode-copy").textContent = config.tabMemoryEnabled ? config.paused ? uiText("历史标签已开启，当前随全局暂停") : uiText("历史标签已开启 · 仅链接元数据，本机保存") : uiText("历史标签默认关闭，可单独开启；不需要全站正文授权");
  $("total").textContent = pages.length;
  $("today").textContent = pages.filter((r) => visitedOn(r, localDateKey())).length;
  $("pause").textContent = config.paused ? uiText("继续保存") : uiText("暂停保存");
  $("dot").style.background = config.paused ? "#c9a96a" : hostGranted ? "#7bab95" : "#8f7db4";
  $("status-label").textContent = config.paused ? hostGranted ? uiText("自动记录 · 已暂停") : uiText("点击保存 · 已暂停") : hostGranted ? uiText("全站自动记录已开启") : uiText("手动保存模式");
  const windowTabs = await chrome.tabs.query({currentWindow: true});
  const eligibleCount = windowTabs.filter((t) => !t?.incognito && /^https?:/i.test(t?.url || "") && !isExcluded(t.url, config.excludedDomains)).length;
  if ($("stash-tabs")) $("stash-tabs").textContent = eligibleCount > 0 ? uiHtml`收下当前窗口 ${eligibleCount} 个标签` : uiText("收下当前窗口未读标签");
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  let text = uiText("打开普通网页即可保存");
  try {
    const url = canonicalUrl(tab.url);
    const saved = pages.find((p) => p.id === url);
    text = isExcluded(url, config.excludedDomains) ? uiText("此网站已排除，不会保存") : saved
      ? uiHtml`当前网页已留住 · ${saved.captureStatus === "article" ? uiText("正文存档") : uiText("仅链接或短内容")}`
      : hostGranted ? uiText("尚未保存，前台停留片刻；也可立即保存") : uiText("点击保存当前页，或开启自动记录");
  } catch { text = uiText("此页面无法采集，请打开普通网页"); }
  $("privacy").href = currentLanguage() !== "zh-CN" && currentLanguage() !== "zh-TW" ? "https://shiye.app/en/privacy/" : "https://shiye.app/privacy/";
  try {
    const sr = await chrome.runtime.sendMessage({type: "SYNC_STATUS"});
    if (sr?.state) syncState = sr.state;
  } catch {}
  if ($("popup-sync")) {
    const logged = Boolean(syncState?.loggedIn && syncState?.user);
    $("popup-sync").textContent = logged
      ? uiHtml`☁ 已登录 · 云端 ${syncState.used} / ${syncState.quota} 条（点击同步）`
      : uiText("☁ 登录免费跨端同步 100 页 →");
    $("popup-sync").classList?.toggle?.("synced", logged);
  }
  message(config.paused ? uiText("已停止保存，点击继续可恢复") : text);
  renderQuickResults();
}
async function perform(action) {
  if (busy) return;
  busy = true;
  document.querySelectorAll("button").forEach((button) => { button.disabled = true; });
  try { await action(); } catch (error) { message(uiHtml`操作失败：${localizeMessage(error.message)}`); }
  finally { busy = false; document.querySelectorAll("button").forEach((button) => { button.disabled = false; }); }
}
async function saveCurrent() {
  message(uiText("正在提取并保存正文…"));
  const response = await chrome.runtime.sendMessage({type: "CAPTURE_ACTIVE_TAB"});
  if (!response?.ok) throw new Error(response?.error || uiText("页面未保存，请重试"));
  if (response.skipped) {
    message(({excluded: uiText("此网站已排除，不会采集"), paused: uiText("保存已暂停"), navigation: uiText("页面已跳转，请重新保存")})[response.reason] || uiText("本次未保存，请重试"));
    return;
  }
  if (!response.saved) throw new Error(uiText("未收到写入完成回执"));
  await refresh();
  message(response.captureStatus === "article" ? uiText("保存完成 ✓ 正文已留在本机") : uiText("链接已保存，未提取到完整正文"));
}
$("save").onclick = () => void perform(saveCurrent);
if ($("stash-tabs")) {
  $("stash-tabs").onclick = () => void perform(async () => {
    const closeTabs = Boolean($("stash-close")?.checked);
    const res = await chrome.runtime.sendMessage({type: "STASH_WINDOW_TABS", closeTabs});
    if (!res?.ok) throw new Error(res?.error || uiText("收下标签失败，请重试"));
    if (res.paused) { message(uiText("保存已暂停")); return; }
    await refresh();
    message(res.closed > 0 ? uiHtml`已收下 ${res.saved} 个标签，并关闭 ${res.closed} 个非固定标签` : uiHtml`已收下当前窗口 ${res.saved} 个标签`);
  });
}
if ($("quick-search")) {
  $("quick-search").oninput = () => renderQuickResults();
  $("quick-search").onkeydown = (event) => {
    if (event.key === "Enter" && lastMatches.length) {
      event.preventDefault();
      void chrome.tabs.create({url: lastMatches[0].url}).then(() => globalThis.close?.());
    } else if (event.key === "Escape") {
      $("quick-search").value = "";
      renderQuickResults();
    }
  };
}
$("open").onclick = () => void perform(async () => { await chrome.tabs.create({url: chrome.runtime.getURL("app.html")}); window.close(); });
if ($("popup-sync")) {
  $("popup-sync").onclick = () => void perform(async () => {
    if (syncState?.loggedIn) {
      $("popup-sync").textContent = uiText("☁ 正在同步…");
      const res = await chrome.runtime.sendMessage({type: "SYNC_NOW"});
      if (res?.state) syncState = res.state;
      await refresh();
      message(res?.ok ? uiHtml`✓ 已同步 · 云端 ${syncState.used} / ${syncState.quota} 条` : uiText("云端同步失败，请稍后重试"));
    } else {
      await chrome.tabs.create({url: chrome.runtime.getURL("app.html#sync")});
      window.close();
    }
  });
}
$("history").onclick = () => void perform(async () => { await chrome.tabs.create({url: chrome.runtime.getURL("app.html#tabs")}); window.close(); });
$("pause").onclick = () => void perform(async () => { await chrome.storage.local.set({settings: {...config, paused: !config.paused}}); await refresh(); });
$("grant").onclick = () => {
  // Start permission request synchronously inside the user's click.
  const request = chrome.permissions.request({origins});
  void perform(async () => {
    if (!(await request)) { message(config.paused ? uiText("未授予网站权限，保存仍暂停") : uiText("未开启自动记录。你仍可手动保存当前页。")); return; }
    await chrome.runtime.sendMessage({type: "REQUEST_HOST_ACCESS"});
    await refresh();
    message(config.paused ? uiText("已授予网站权限，保存仍暂停；点击「继续保存」后恢复") : uiText("自动记录已开启 ✓ 无需再点击收藏"));
  });
};
$("revoke").onclick = () => void perform(async () => {
  const result = await chrome.runtime.sendMessage({type: "REVOKE_HOST_ACCESS"});
  if (!result?.ok) throw new Error(result?.error || uiText("无法关闭权限"));
  await refresh(); message(uiText("自动记录已关闭，已有存档保留在本机"));
});
document.addEventListener("shiye-language-change", () => { void refresh().catch(error=>message(localizeMessage(error.message))); });
chrome.runtime.onMessage.addListener((event) => { if (event.type === "PAGE_SAVED" && !busy) void refresh().catch(() => {}); });
void perform(async () => { await refresh(); if (!hostGranted && !config.paused) await saveCurrent(); });
