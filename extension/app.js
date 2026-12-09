import {uiText, uiHtml, localizeMessage, initLanguage, localizeInitialDocument, formatLocalDate, currentLanguage} from "./i18n.js";
import {DEFAULT_SETTINGS, filterRecords, normalizeDomains, canonicalUrl, mergeCapture, yesterdayKey, visitedOn, searchTokens, summarize, localDateKey, recordRecall, shouldShowReviewPrompt} from "./core.js";
import {allPages, mutatePage, importPages} from "./db.js";
import {BETA_API_BASE} from "./beta-config.js";
import {betaOrigin} from "./beta-client.js";
import {normalizeTabMemory} from "./tab-memory.js";
import {demoPages} from "./demo.js";
import {detectExternalImportFormat, parseBookmarksHtml, parseOneTabText} from "./importers.js";

await initLanguage();
localizeInitialDocument();
function syncButtonTooltips() {
  document.querySelectorAll("button[aria-label]").forEach((btn) => { btn.title = btn.getAttribute("aria-label") || ""; });
}
syncButtonTooltips();
document.addEventListener("shiye-language-change", syncButtonTooltips);
const $ = (id) => document.getElementById(id);
const extension = Boolean(globalThis.chrome?.runtime?.id);
const HOST_ORIGINS = ["http://*/*", "https://*/*"];
const PAGE_SIZE = 48;
let records = [];
let userTagLabels = new Set();
const PRODUCT_TOPICS = {"人工智能":"AI", "开发":"Development", "产品设计":"Product design", "商业":"Business", "阅读生活":"Reading", "其他阅读":"Other reading"};
function topicCaption(value) { return !userTagLabels.has(value) && Object.hasOwn(PRODUCT_TOPICS,value) ? uiText(value) : value; }
let config = {...DEFAULT_SETTINGS};
let hostGranted = false;
let hostStatusKnown = !extension;
let view = location.hash.slice(1) || "all";
let topic = "";
let selectedId;
let demo = !extension;
let toastTimer;
let searchTimer;
let refreshTimer;
let refreshing;
let refreshAgain = false;
let visibleCount = PAGE_SIZE;
let resultKey = "";
let welcomeDismissed = false;
let onboardingDismissed = false;
let reviewPromptState = {recalls: 0, dismissed: false};
let syncState = {loggedIn: false, user: null, used: 0, quota: 100, lastSyncedAt: 0, skippedOverQuota: 0, lastError: ""};
let syncPollTimer;
function renderSyncUI() {
  const logged = Boolean(syncState.loggedIn && syncState.user);
  if ($("sync-user-label")) $("sync-user-label").textContent = logged ? (syncState.user.name || syncState.user.email) : uiText("我的记忆空间");
  if ($("sync-user-hint")) $("sync-user-hint").textContent = logged ? uiHtml`云端已同步 ${syncState.used} / ${syncState.quota} 条` : uiText("本机 · 可选登录云同步");
  if ($("sync-avatar")) $("sync-avatar").textContent = logged ? (syncState.user.name || syncState.user.email || "U").slice(0, 1).toUpperCase() : uiText("我");
  if ($("about-btn")) $("about-btn").textContent = logged ? (syncState.user.name || syncState.user.email || "U").slice(0, 1).toUpperCase() : uiText("我");
  if ($("topbar-sync-btn")) {
    $("topbar-sync-btn").textContent = logged
      ? uiHtml`☁ 已登录 · 云端 ${syncState.used} / ${syncState.quota} 条`
      : uiText("● 仅存本机 · 登录免费同步 100 页");
    $("topbar-sync-btn").classList.toggle("synced", logged);
  }
  if ($("sync-quota-bar") && $("sync-quota-fill")) {
    $("sync-quota-bar").hidden = !logged;
    const pct = syncState.quota > 0 ? Math.min(100, Math.round((syncState.used / syncState.quota) * 100)) : 0;
    $("sync-quota-fill").style.width = `${pct}%`;
  }
  if ($("sync-login-btn")) $("sync-login-btn").hidden = !extension || logged;
  if ($("sync-now-btn")) $("sync-now-btn").hidden = !extension || !logged;
  if ($("sync-logout-btn")) $("sync-logout-btn").hidden = !extension || !logged;
  if ($("sync-status-copy")) {
    if (!extension) {
      $("sync-status-copy").textContent = uiText("普通网页仅预览管理页，请安装正式扩展后登录开启云同步。");
    } else if (logged) {
      const quotaNote = syncState.used >= syncState.quota ? uiText("（免费云端额度已满，本地仍无限保存）") : "";
      const timeNote = syncState.lastSyncedAt ? uiHtml` · 上次同步 ${date(syncState.lastSyncedAt, true)}` : "";
      $("sync-status-copy").textContent = uiHtml`已登录 ${syncState.user.email} · 云端 ${syncState.used} / ${syncState.quota} 条${quotaNote}${timeNote}`;
    } else if (syncState.lastError === "session_expired") {
      $("sync-status-copy").textContent = uiText("登录状态已过期，请重新登录以恢复跨设备同步（本机数据不受影响）。");
    } else {
      $("sync-status-copy").textContent = uiText("不登录也可在本机无限使用。登录后可跨设备同步最多 100 条网页（含正文与标签），本地仍无限保存。");
    }
  }
}
async function loadSyncState() {
  if (!extension) { renderSyncUI(); return; }
  try {
    const res = await requestMessage({type: "SYNC_STATUS"});
    if (res?.state) syncState = res.state;
  } catch {}
  renderSyncUI();
}
function renderReviewPrompt() {
  const el = $("review-prompt");
  if (el) el.hidden = !extension || demo || !shouldShowReviewPrompt(reviewPromptState);
}
async function trackSuccessfulRecall() {
  if (!extension || demo || reviewPromptState.dismissed) return;
  if (!$("search").value.trim()) return;
  reviewPromptState = recordRecall(reviewPromptState);
  await chrome.storage.local.set({reviewPrompt: reviewPromptState}).catch(() => {});
  renderReviewPrompt();
}
async function dismissReviewPrompt() {
  reviewPromptState = {...reviewPromptState, dismissed: true};
  renderReviewPrompt();
  if (extension) await chrome.storage.local.set({reviewPrompt: reviewPromptState}).catch(() => {});
}
let tagsDirty = false;
let confirmAction = "delete";
let pendingDeleteId;
let recordsRevision = 0;
let recordLookup = new Map();
let renderRequest = 0;
let worker;
let workerFailed = false;
let workerWarningShown = false;
let pendingSearch;
let completedSearch;
const palette = [
  ["#efeafa", "#8f7db4", "◎", "THINK & CONNECT"],
  ["#e8eef0", "#657e85", "✳", "IDEAS IN MOTION"],
  ["#f5eae4", "#b58d77", "◒", "LESS, BUT BETTER"],
  ["#e9eaf3", "#727997", "⌘", "BUILD SOMETHING"],
  ["#eaf0e8", "#84967b", "↗", "START SMALL"],
  ["#f5efdf", "#aa9d71", "☷", "A MOMENT TO READ"],
];
const titles = {tabs: uiText("关掉标签，也能找回来"), all: uiText("每一次阅读，都值得留住"), yesterday: uiText("重新遇见，昨天的灵感"), starred: uiText("那些值得一直留住的内容"), archive: uiText("整理之后，仍有迹可循")};
const subtitles = {tabs: uiText("未读后台标签先留链接；按打开时间、域名和待处理状态找回。仅链接无法按未保存的正文检索。"), all: uiText("保存读过的网页，在需要时找回内容与访问时间。"), yesterday: uiText("把昨天保存的内容串起来，找回值得回味的片刻。"), starred: uiText("主动留下的知识与灵感，随时回来继续思考。"), archive: uiText("已归档的网页依然保有正文、摘要与访问记录。")};
const labels = {tabs: uiText("历史标签"), all: uiText("全部内容"), yesterday: uiText("昨日回顾"), starred: uiText("长期保留"), archive: uiText("已归档")};

function escape(text = "") {
  return String(text).replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
}
function date(time, full = false) { return formatLocalDate(time,full); }

function toast(message) {
  $("toast").textContent = message; $("toast").hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $("toast").hidden = true; }, 4500);
}
async function guarded(action) {
  try { await action(); } catch (error) { console.error(error); toast(uiHtml`操作失败：${localizeMessage(error.message)}`); }
}
async function requestMessage(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) throw new Error(localizeMessage(response?.error) || uiText("扩展后台未响应，请重新加载扩展后重试"));
  return response;
}
function shouldHideOnboarding() {
  return !extension || demo || view === "tabs" || hostGranted || config.tabMemoryEnabled || onboardingDismissed || records.length >= 3;
}
function updateModeUI() {
  const state = !extension ? uiText("管理页演示") : !hostStatusKnown ? uiText("采集状态暂不可用") : config.paused ? hostGranted ? uiText("自动记录 · 已暂停") : uiText("点击保存 · 已暂停") : hostGranted ? uiText("全站自动记录已开启") : uiText("点击插件保存当前页");
  $("capture-label").textContent = state;
  $("capture-hint").textContent = !extension ? uiText("示例不写入真实知识库") : config.paused ? uiText("点击继续才恢复保存") : hostGranted ? uiText("前台网页 · 本机保存") : uiText("在设置中可开启自动记录");
  $("pause-btn").textContent = config.paused ? "▶" : "Ⅱ";
  $("pause-btn").setAttribute("aria-label", config.paused ? uiText("继续保存") : uiText("暂停保存"));
  document.querySelector(".pulse").style.background = !hostStatusKnown ? "#a79ab9" : config.paused ? "#c9a96a" : hostGranted ? "#74ad92" : "#a79ab9";
  $("settings-mode").textContent = state;
  $("settings-mode-copy").textContent = !extension ? uiText("普通网页仅预览管理页，没有采集权限。请加载正式扩展后开启。") : config.paused ? hostGranted ? uiText("网站权限已授予，保存仍暂停。明确开启「允许保存网页」并保存设置，或点击左下角继续，才会恢复自动记录。") : uiText("点击保存已暂停。授予网站权限也会保留暂停；点击继续后才恢复。") : hostGranted ? uiText("已经授予网站权限。关闭全站自动会撤销该权限，恢复点击采集；现有记录保留。") : uiText("安装后不默认读取所有网站。点击下方按钮授权后，前台浏览即可自动保存。");
  $("settings-enable-auto").hidden = !extension || hostGranted;
  $("settings-disable-auto").hidden = !extension || !hostGranted;
  $("onboarding").hidden = shouldHideOnboarding();
  $("settings-tab-copy").textContent = config.tabMemoryEnabled ? config.paused ? uiText("历史标签已开启，但全局暂停中；明确继续后才收录。关闭历史标签不会撤销正文授权。") : uiText("历史标签已开启，仅记录元数据；关闭不会撤销正文授权。") : uiText("历史标签默认关闭，可在历史标签入口主动开启，无需全站正文授权。");
  renderWelcome();
}
function renderWelcome() {
  $("welcome").classList.toggle("demo-notice", demo);
  const onboardingVisible = !$("onboarding").hidden;
  $("welcome").hidden = !demo && !config.paused && (welcomeDismissed || onboardingVisible);
  if (demo) {
    $("welcome-title").textContent = uiText("管理页演示 · 示例内容");
    $("welcome-copy").textContent = extension ? uiText("演示数据不会写入知识库。点击右侧 × 返回真实记录。") : uiText("这是管理页预览。加载 Chrome 扩展并授权后，才会保存你浏览的网页。");
  } else if (config.paused) {
    $("welcome-title").textContent = uiText("采集已暂停，已有记忆随时可查");
    $("welcome-copy").textContent = uiText("新网页暂时不会保存。点击左下角继续按钮，恢复当前采集模式。");
  } else if (hostGranted) {
    $("welcome-title").textContent = uiText("自动记录已开启，照常阅读就好");
    $("welcome-copy").textContent = uiText("前台网页停留片刻后自动保存。支持随时暂停、排除网站和导出本机数据。");
  } else {
    $("welcome-title").textContent = uiText("先留下第一篇，再决定是否自动记录");
    $("welcome-copy").textContent = uiText("默认点击工具栏「拾页」保存当前页。在设置中可随时开启所有网站自动记录。");
  }
}
async function loadSettings() {
  if (extension) {
    const [stored, access] = await Promise.all([chrome.storage.local.get(["settings", "reviewPrompt", "welcomeDismissed", "onboardingDismissed"]), chrome.permissions.contains({origins: HOST_ORIGINS}).then((granted) => ({granted, known: true})).catch(() => ({granted: false, known: false}))]);
    config = {...DEFAULT_SETTINGS, ...stored.settings}; hostGranted = access.granted; hostStatusKnown = access.known;
    if (stored.reviewPrompt && typeof stored.reviewPrompt === "object") reviewPromptState = stored.reviewPrompt;
    if (stored.welcomeDismissed === true) welcomeDismissed = true;
    if (stored.onboardingDismissed === true) onboardingDismissed = true;
    renderReviewPrompt();
    await loadSyncState();
  } else {
    try { config = {...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem("preview-settings") || "{}")}; } catch {}
  }
  updateModeUI();
  if (extension) {
    const {tabMemoryError} = await chrome.storage.local.get("tabMemoryError");
    $("tab-memory-error").textContent = localizeMessage(tabMemoryError || "");
    $("tab-memory-error").hidden = !tabMemoryError;
  }
}
async function saveSettings(next) {
  if (extension) await chrome.storage.local.set({settings: next});
  else localStorage.setItem("preview-settings", JSON.stringify(next));
  await loadSettings();
}
function failWorker(error) {
  workerFailed = true;
  worker?.terminate();
  worker = undefined;
  completedSearch = undefined;
  if (pendingSearch) {
    clearTimeout(pendingSearch.timer);
    pendingSearch.reject(error);
    pendingSearch = undefined;
  }
}
function syncSearchRecords() {
  recordsRevision++;
  completedSearch = undefined;
  recordLookup = new Map(records.map((record) => [record.id, record]));
  if (pendingSearch) {
    clearTimeout(pendingSearch.timer);
    pendingSearch.resolve(null);
    pendingSearch = undefined;
  }
  if (workerFailed) return;
  try {
    if (!worker) {
      worker = new Worker(new URL("./search-worker.js", import.meta.url), {type: "module"});
      worker.onmessage = ({data}) => {
        if (data.type === "ERROR") {
          if (data.revision === recordsRevision) failWorker(new Error(data.error || uiText("检索线程暂不可用")));
          return;
        }
        if (data.type !== "SEARCH_RESULT" || !pendingSearch || data.requestId !== pendingSearch.requestId || data.revision !== recordsRevision) return;
        const request = pendingSearch;
        clearTimeout(request.timer);
        pendingSearch = undefined;
        completedSearch = {revision: recordsRevision, key: request.key, ids: data.ids};
        request.resolve(data.ids);
      };
      worker.onerror = (event) => { event.preventDefault(); failWorker(new Error(uiText("本地检索线程启动失败"))); };
      worker.onmessageerror = () => failWorker(new Error(uiText("本地检索数据读取失败")));
    }
    // Only snapshots/revisions travel here. Keystrokes send small filter messages.
    worker.postMessage({type: "SET_RECORDS", revision: recordsRevision, records});
  } catch (error) { failWorker(error); }
}
async function searchInWorker(filters, key, requestId) {
  if (workerFailed || !worker) throw new Error(uiText("本地检索线程暂不可用"));
  if (completedSearch?.revision === recordsRevision && completedSearch.key === key) return completedSearch.ids;
  if (pendingSearch) {
    clearTimeout(pendingSearch.timer);
    pendingSearch.resolve(null);
    pendingSearch = undefined;
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => failWorker(new Error(uiText("检索线程超时"))), 15000);
    pendingSearch = {requestId, key, timer, resolve, reject};
    try { worker.postMessage({type: "SEARCH", requestId, revision: recordsRevision, filters}); }
    catch (error) { failWorker(error); }
  });
}
async function refresh() {
  if (refreshing) { refreshAgain = true; return refreshing; }
  refreshing = (async () => {
    if (!demo) records = await allPages();
    else if (!records.length && !demoWasCleared) records = demoPages();
    syncSearchRecords();
    void render();
    if ($("reader").open && selectedId) {
      if (!records.some((r) => r.id === selectedId)) {
        $("reader").close(); selectedId = undefined; toast(uiText("这条记录已被移除"));
      } else showReader(selectedId, {preserveDraft: true, preserveTab: true});
    }
  })();
  try { await refreshing; } finally {
    refreshing = undefined;
    if (refreshAgain) { refreshAgain = false; queueRefresh(); }
  }
}
let demoWasCleared = false;
function queueRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => { if (document.visibilityState === "visible") void guarded(refresh); }, 180);
}
function setView(next) {
  view = Object.hasOwn(labels, next) ? next : "all";
  topic = "";
  location.hash = view;
  render();
}
function renderTopics() {
  userTagLabels = new Set(records.flatMap(record => record.tags || []));
  const counts = new Map();
  for (const record of records.filter((r) => !r.archived)) {
    for (const t of new Set([...(record.topics || []), ...(record.tags || [])])) counts.set(t, (counts.get(t) || 0) + 1);
  }
  $("topics").innerHTML = [...counts].sort((a, b) => b[1] - a[1]).map(([t, count], i) =>
    `<button class="topic-btn ${topic === t ? "active" : ""}" data-topic="${escape(t)}" aria-pressed="${topic === t}"><span class="topic-dot" style="--dot:${palette[i % palette.length][1]}"></span>${escape(topicCaption(t))}<em>${count}</em></button>`
  ).join("") || uiText('<p class="no-topics">阅读之后，主题会自然出现</p>');
}
function renderDigest() {
  const pages = records.filter((r) => !r.archived && visitedOn(r, yesterdayKey()));
  $("digest").hidden = view !== "yesterday" || !pages.length;
  const topics = new Map();
  for (const record of pages) {
    const t = record.topics?.[0] || uiText("其他阅读");
    topics.set(t, (topics.get(t) || 0) + 1);
  }
  const reading = Math.max(1, Math.round(pages.reduce((n, p) => n + (p.wordCount || 0), 0) / 400));
  const ranked = pages.filter((record) => record.text?.length >= 180).sort((a, b) =>
    digestWeight(b) - digestWeight(a) || b.lastVisited - a.lastVisited);
  const selected = [];
  const seenExcerpts = new Set();
  const seenTopics = new Set();
  // Give different themes a turn before filling the remaining slots by weight.
  for (const diverse of [true, false]) {
    for (const record of ranked) {
      if (selected.length >= 5 || selected.some((item) => item.id === record.id)) continue;
      const excerpt = digestExcerpt(record);
      const theme = record.topics?.[0] || uiText("其他阅读");
      if (!excerpt || seenExcerpts.has(excerpt) || (diverse && seenTopics.has(theme))) continue;
      selected.push({...record, digestExcerpt: excerpt});
      seenExcerpts.add(excerpt); seenTopics.add(theme);
    }
  }
  const highlights = selected.length ? uiHtml`<h3 class="digest-section-title">值得再看 · 正文精选摘录</h3><div class="digest-highlights">${selected.map((record) => {
    let source = record.siteName;
    try { source ||= new URL(record.url).hostname; } catch { source ||= uiText("网页"); }
    return uiHtml`<button class="digest-item" data-digest-id="${escape(record.id)}"><span class="digest-item-heading">${escape(record.title)}</span><q>${escape(record.digestExcerpt)}</q><span class="digest-item-source">${escape(source)} · ${date(record.lastVisited)} · 打开正文 ↗</span></button>`;
  }).join("")}</div>` : uiText('<p class="digest-no-excerpts">昨日记录暂未保存足够正文。下方链接仍可帮助你回到原网页。</p>');
  $("digest").innerHTML = uiHtml`<h2>✦ 昨天，你留下了 ${pages.length} 页记忆</h2><p>内容主要围绕 ${[...topics.keys()].map(t=>escape(topicCaption(t))).join("、")}，保存正文约 ${reading} 分钟阅读量。<br>精选摘录直接来自已保存正文；完整记录仍在下方。</p><div class="digest-groups">${[...topics].map(([t, n]) => uiHtml`<button data-topic="${escape(t)}">${escape(topicCaption(t))} · ${n} 篇</button>`).join("")}</div>${highlights}`;
}
function digestWeight(record) {
  return (record.starred ? 4 : 0) + Math.min(record.tags?.length || 0, 3) + (record.topics?.length ? 1 : 0)
    + Math.min(record.wordCount || 0, 3000) / 1000;
}
function digestExcerpt(record) {
  const body = record.text.slice(0, 6000);
  // Avoid trusting an old meta-description summary as a quotation from the body.
  const paragraphs = body.split(/\n+/).map((part) => part.trim()).filter((part) =>
    part.length >= 45 && !/^(cookie|subscribe|sign in|log in|订阅|登录|版权)/i.test(part));
  return (paragraphs[0] || body).replace(/\s+/g, " ").trim().slice(0, 220);
}
function matchSnippet(record, tokens) {
  let summary = !record.text && (!record.summary || record.summary === summarize("")) ? uiText("该网页暂无可提取的正文，你仍可通过上方链接打开原网页。") : record.summary;
  const text = record.text || "";
  const lower = text.toLowerCase();
  const found = tokens.find((t) => lower.includes(t));
  if (found) {
    const at = lower.indexOf(found);
    summary = `${at > 40 ? "…" : ""}${text.slice(Math.max(0, at - 40), at + 160)}${text.length > at + 160 ? "…" : ""}`;
  }
  return summary;
}
function highlighted(text, tokens) {
  // Highlight literal evidence only; never insert unescaped source HTML.
  const sorted = tokens.filter((t) => t.length > 1).sort((a, b) => b.length - a.length).slice(0, 30);
  if (!sorted.length) return escape(text);
  const escapedTokens = sorted.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(`(${escapedTokens.join("|")})`, "ig");
  return String(text || "").split(pattern).map((part, i) => i % 2 ? `<mark>${escape(part)}</mark>` : escape(part)).join("");
}
async function render() {
  const requestId = ++renderRequest;
  if (!Object.hasOwn(labels, view)) view = "all";
  const query = $("search").value.trim();
  const from = $("from-date").value;
  const to = $("to-date").value;
  const tabStatus = $("tab-status").value;
  const key = JSON.stringify([view, topic, query, $("sort").value, from, to, tabStatus]);
  if (key !== resultKey) { visibleCount = PAGE_SIZE; resultKey = key; }
  const invalidRange = from && to && from > to;
  const filters = {view, topic, query, sort: $("sort").value, from, to, tabStatus};
  $("tab-status-control").hidden = view !== "tabs";
  $("tab-memory-panel").hidden = view !== "tabs" || demo;
  $("tab-memory-copy").textContent = config.tabMemoryEnabled ? config.paused ? uiText("已开启，但保存已暂停。点击左下角继续才恢复；开启或重新收下不会解除暂停。") : uiText("历史标签已开启，当前与后续普通标签会留下元数据。关闭只停止新增，已有记录仍可查。") : uiText("默认关闭。主动开启后，会收下当前和后续普通标签的链接（含未激活标签）。");
  $("enable-tab-memory").hidden = config.tabMemoryEnabled;
  $("disable-tab-memory").hidden = !config.tabMemoryEnabled;
  $("collect-open-tabs").hidden = !config.tabMemoryEnabled;
  $("tabs-count").textContent = records.filter((r) => r.tabMemory).length;
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view && !topic);
    if (button.dataset.view === view && !topic) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current");
  });
  $("page-title").innerHTML = `${escape(topic ? topicCaption(topic) : titles[view])}<span>.</span>`;
  $("page-subtitle").textContent = topic ? uiHtml`围绕「${topicCaption(topic)}」的内容与阅读记忆。` : subtitles[view];
  $("breadcrumb").innerHTML = uiHtml`知识库 <span>/</span> ${escape(topic ? topicCaption(topic) : labels[view])}`;
  $("all-count").textContent = records.filter((r) => !r.archived).length;
  $("starred-count").textContent = records.filter((r) => r.starred && !r.archived).length;
  $("archive-count").textContent = records.filter((r) => r.archived).length;
  $("yesterday-count").textContent = records.filter((r) => !r.archived && visitedOn(r, yesterdayKey())).length;
  $("result-label").textContent = query ? uiHtml`搜索「${query}」` : topic ? uiHtml`${topicCaption(topic)} · 相关内容` : view === "yesterday" ? uiText("昨天留下的内容") : uiText("你的阅读记录");
  $("onboarding").hidden = shouldHideOnboarding();
  renderTopics(); renderDigest(); renderWelcome();
  let pages;
  $("search-warning").hidden = !query || !workerFailed;
  if (invalidRange) pages = [];
  else if (!query) pages = filterRecords(records, filters);
  else {
    const cached = completedSearch?.revision === recordsRevision && completedSearch.key === key;
    if (!cached) {
      $("result-count").textContent = uiText("正在查找…");
      $("cards").replaceChildren(); $("cards").setAttribute("aria-busy", "true");
      $("empty").hidden = true; $("pagination").hidden = true;
    }
    try {
      const ids = await searchInWorker(filters, key, requestId);
      if (requestId !== renderRequest || ids === null) return;
      pages = ids.map((id) => recordLookup.get(id)).filter(Boolean);
    } catch {
      if (requestId !== renderRequest) return;
      $("search-warning").hidden = false;
      $("search-warning").textContent = uiText("检索线程暂不可用，正在使用本地备用检索。内容仍保存在本机；可重新打开管理页恢复。");
      if (!workerWarningShown) { workerWarningShown = true; toast(uiText("本地检索线程暂不可用，已切换备用检索")); }
      // Paint the clear pending state and explanation before the fallback computation.
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (requestId !== renderRequest) return;
      pages = filterRecords(records, filters);
    }
  }
  if (requestId !== renderRequest) return;
  $("cards").setAttribute("aria-busy", "false");
  $("result-count").textContent = uiHtml`${pages.length} 条内容${demo ? uiText(" · 演示数据") : ""}${query && workerFailed ? uiText(" · 备用检索") : ""}`;
  const tokens = searchTokens(query);
  $("cards").innerHTML = pages.slice(0, visibleCount).map((record) => {
    const hash = [...record.url].reduce((sum, c) => sum + c.charCodeAt(0), 0);
    const [bg, fg, symbol, caption] = palette[hash % palette.length];
    let host;
    try { host = new URL(record.url).hostname.replace(/^www\./, ""); } catch { host = uiText("未知来源"); }
    return uiHtml`<div class="card" data-id="${escape(record.id)}">
      <button class="star-button ${record.starred ? "starred" : ""}" data-action="star" aria-label="${record.starred ? uiText("取消长期保留") : uiText("长期保留")}" aria-pressed="${Boolean(record.starred)}">${record.starred ? "★" : "☆"}</button>
      <button class="card-open" data-action="open" aria-label="阅读：${escape(record.title)}">
        <div class="card-cover" style="--cover-bg:${bg};--cover-fg:${fg}"><span class="cover-domain">${escape(host.toUpperCase())}</span><span class="cover-symbol" aria-hidden="true">${symbol}</span><span class="cover-title">${caption}</span><span class="saved-badge">${record.demo ? uiText("演示内容") : record.captureStatus === "article" ? record.truncated ? uiText("✓ 正文已保存 · 已截断") : uiText("✓ 正文已保存") : uiText("↗ 链接已保存")}</span></div>
        <div class="card-body"><div class="source"><span class="source-icon" aria-hidden="true">${escape(host[0].toUpperCase())}</span><span>${escape(record.siteName || host)}</span><span>${record.captureStatus === "article" ? uiText("网页文章") : uiText("网页链接")}</span></div><h2>${highlighted(record.title, tokens)}</h2><p class="card-summary">${highlighted(matchSnippet(record, tokens), tokens)}</p></div>
      </button>
      <div class="card-tags">${[...(record.topics || []), ...(record.tags || [])].slice(0, 4).map((t) => `<button class="tag" data-topic="${escape(t)}">${escape(topicCaption(t))}</button>`).join("") || uiText('<span class="tag">未分类</span>')}</div>
      <div class="card-footer"><span>◷ ${record.tabMemory && view === "tabs" ? uiHtml`最近收下/打开 ${date(record.tabMemory.lastOpened)}` : date(record.lastVisited)} · ${(record.visits || []).length} 次正文保存</span><button data-action="archive" aria-label="${record.archived ? uiText("移出归档") : uiText("归档")}">${record.archived ? "↶" : "▤"}</button></div>
      ${record.tabMemory ? (() => { const source = tabSource(record); return uiHtml`<div class="tab-memory-meta"><span>${record.tabMemory.pending ? uiText("待处理") : uiText("已处理")} · ${record.captureStatus === "article" ? uiText("已有正文") : uiText("仅链接")}${record.tabMemory.openCount > 1 ? uiHtml` · 打开 ${record.tabMemory.openCount} 次` : ""}</span><small>保存于 ${date(record.tabMemory.firstOpened)}${source ? uiHtml` · ${escape(source)}` : ""}</small><div><button data-action="reopen" class="secondary-button">重新打开 ↗</button><button data-action="process" class="secondary-button">${record.tabMemory.pending ? uiText("标为已处理") : uiText("设为待处理")}</button></div></div>`; })() : ""}
    </div>`;
  }).join("");
  const displayed = Math.min(pages.length, visibleCount);
  $("pagination").hidden = pages.length <= PAGE_SIZE;
  $("page-progress").textContent = uiHtml`已显示 ${displayed} / ${pages.length} 条`;
  $("load-more").hidden = displayed >= pages.length;
  $("retrieval-guide").hidden = demo || view === "tabs";
  $("empty-archive").hidden = !records.some((record) => record.archived) || view === "archive";
  $("empty").hidden = pages.length > 0;
  $("reset-results").hidden = !query && !topic && !from && !to && view === "all";
  if (!pages.length && (records.length || query || topic || from || to || view !== "all")) {
    $("empty").querySelector("h2").textContent = invalidRange ? uiText("开始日期应早于结束日期") : view === "yesterday" && !query && !topic && !from && !to ? uiText("昨天还没有留下阅读记录") : uiText("暂时没有匹配的内容");
    $("empty").querySelector("p").textContent = invalidRange ? uiText("调整时间范围后，结果会重新显示。") : uiText("清除搜索与筛选，或换成原文中的短词。已归档内容需到「已归档」查找；若只有链接，正文词不会命中。请先确认网页确实保存了正文，关键词搜索不保证同义理解。");
    $("sample-link").hidden = true; $("demo-btn").hidden = true;
  } else if (!pages.length) {
    $("empty").querySelector("h2").textContent = config.paused ? uiText("保存已暂停，恢复后开始积累") : uiText("你的下一次阅读，就是第一段记忆");
    $("empty").querySelector("p").textContent = config.paused ? uiText("保存已暂停，不会新增记录。先点击左下角「继续保存」，或在设置中开启「允许保存网页」并保存设置；之后按当前网站权限恢复点击保存或自动记录。") : hostGranted ? uiText("打开一篇文章，在前台停留片刻后回到这里，正文与访问时间会自动出现。") : uiText("先在上方开启自动记录，或打开一篇文章后点击工具栏「拾页」保存当前页。");
    $("sample-link").hidden = config.paused; $("demo-btn").hidden = false;
  }
}
async function changePage(id, changes) {
  if (demo) records = records.map((r) => r.id === id ? {...r, ...changes} : r);
  else await mutatePage(id, (existing) => {
    if (!existing) throw new Error(uiText("记录已不存在"));
    return {...existing, ...changes};
  });
  await refresh();
}
function tabSource(record) {
  const source = [...record.tabMemory.opens].reverse().find((item) => item.source)?.source;
  if (!source) return "";
  try { return uiHtml`来自 ${new URL(source.url).hostname.replace(/^www\./, "")}`; } catch { return ""; }
}
function showReader(id, {preserveDraft = false, preserveTab = false} = {}) {
  const record = records.find((r) => r.id === id);
  if (!record) { toast(uiText("记录已不存在，请刷新后重试")); return; }
  const sameRecord = selectedId === id && $("reader").open;
  selectedId = id;
  $("reader-title").textContent = record.title;
  $("reader-meta").textContent = uiHtml`${record.siteName} ${record.author ? `· ${record.author}` : ""} · 首次保存 ${date(record.firstVisited, true)}`;
  try { $("original-link").href = canonicalUrl(record.url); $("original-link").hidden = false; } catch { $("original-link").hidden = true; }
  $("reader-tab-memory").hidden = !record.tabMemory;
  const readerSource = record.tabMemory ? tabSource(record) : "";
  $("reader-tab-memory").textContent = record.tabMemory ? uiHtml`${record.tabMemory.pending ? uiText("待处理") : uiText("已处理")} · 首次打开 ${date(record.tabMemory.firstOpened, true)} · 最近打开 ${date(record.tabMemory.lastOpened, true)}${readerSource ? uiHtml` · ${readerSource}` : ""}` : "";
  $("reader-status").textContent = record.captureStatus === "article" ? record.truncated ? uiText("正文已保存 · 长内容已截断") : uiText("正文已保存在本机") : uiText("仅保存链接与短内容");
  $("reader-summary").textContent = !record.text ? uiText("该网页暂无可提取的正文，你仍可通过上方链接打开原网页。") : record.summarySource === "body" ? record.summary : summarize(record.text);
  $("reader-text").textContent = record.text || uiText("该网页暂无可提取的正文，你仍可通过上方链接打开原网页。");
  $("reader-star").textContent = record.starred ? "★" : "☆";
  $("reader-star").style.color = record.starred ? "#c49a46" : "";
  const starLabel = record.starred ? uiText("取消长期保留") : uiText("长期保留");
  $("reader-star").setAttribute("aria-label", starLabel);
  $("reader-star").title = starLabel;
  $("reader-star").setAttribute("aria-pressed", String(Boolean(record.starred)));
  $("reader-archive").textContent = record.archived ? "↶" : "▤";
  const archiveLabel = record.archived ? uiText("移出归档") : uiText("归档");
  $("reader-archive").setAttribute("aria-label", archiveLabel);
  $("reader-archive").title = archiveLabel;
  if (!preserveDraft || !sameRecord || !tagsDirty) { $("tag-input").value = (record.tags || []).join(", "); tagsDirty = false; }
  $("tag-draft-status").hidden = !tagsDirty;
  $("reader-visits").replaceChildren();
  for (const time of [...(record.visits || [])].reverse()) {
    const line = document.createElement("div"); line.textContent = `◷ ${date(time, true)}`; $("reader-visits").append(line);
  }
  if (!preserveTab || !sameRecord) readerTab(false);
  if (!$("reader").open) $("reader").showModal();
}
function readerTab(visits) {
  $("reader-text").hidden = visits; $("reader-visits").hidden = !visits;
  $("body-tab").classList.toggle("active", !visits); $("visits-tab").classList.toggle("active", visits);
}
function resetResults(targetView = "all") {
  clearTimeout(searchTimer); $("search").value = ""; $("from-date").value = ""; $("to-date").value = ""; topic = ""; $("tab-status").value = "all"; setView(targetView);
}
document.addEventListener("click", (event) => {
  const digestButton = event.target.closest("[data-digest-id]");
  if (digestButton) { showReader(digestButton.dataset.digestId); return; }
  const topicButton = event.target.closest("[data-topic]");
  if (topicButton) { topic = topic === topicButton.dataset.topic ? "" : topicButton.dataset.topic; render(); return; }
  const nav = event.target.closest("[data-view]");
  if (nav) { setView(nav.dataset.view); return; }
  const action = event.target.closest("[data-action]");
  if (action) {
    const record = records.find((r) => r.id === action.closest("[data-id]")?.dataset.id);
    if (!record) { toast(uiText("记录已不存在，请刷新后重试")); return; }
    if (action.dataset.action === "reopen") { void trackSuccessfulRecall(); void guarded(() => requestMessage({type: "OPEN_SAVED_TAB", id: record.id})); }
    if (action.dataset.action === "process") void guarded(() => changePage(record.id, {tabMemory: {...record.tabMemory, pending: !record.tabMemory.pending}}));
    if (action.dataset.action === "open") { void trackSuccessfulRecall(); showReader(record.id); }
    if (action.dataset.action === "star") void guarded(() => changePage(record.id, {starred: !record.starred}));
    if (action.dataset.action === "archive") void guarded(async () => { await changePage(record.id, {archived: !record.archived}); toast(record.archived ? uiText("已移出归档") : uiText("已归档，仍可在归档中查找")); });
  }
});
$("search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  // Discard any response for the previous query as soon as typing resumes.
  renderRequest++;
  if ($("search").matches(":focus")) $("result-count").textContent = uiText("正在查找…");
  searchTimer = setTimeout(render, 160);
});
$("search").addEventListener("keydown", (event) => { if (event.key === "Enter") { clearTimeout(searchTimer); render(); } });
$("sort").addEventListener("change", render);
$("tab-status").addEventListener("change", render);
for (const id of ["from-date", "to-date"]) $(id).addEventListener("change", render);
$("load-more").onclick = () => { visibleCount += PAGE_SIZE; render(); };
$("reset-results").onclick = () => resetResults();
$("empty-archive").onclick = () => resetResults("archive");
$("review-btn").onclick = () => setView("yesterday");
$("filter-btn").onclick = () => { $("date-filters").hidden = !$("date-filters").hidden; $("filter-btn").setAttribute("aria-expanded", String(!$("date-filters").hidden)); };
$("clear-filter").onclick = () => { $("from-date").value = ""; $("to-date").value = ""; render(); };
function setLayout(list) {
  $("cards").classList.toggle("list", list); $("grid-btn").classList.toggle("selected", !list); $("list-btn").classList.toggle("selected", list);
  $("grid-btn").setAttribute("aria-pressed", String(!list)); $("list-btn").setAttribute("aria-pressed", String(list));
}
$("grid-btn").onclick = () => setLayout(false);
$("list-btn").onclick = () => setLayout(true);
$("dismiss-welcome").onclick = () => {
  if (demo && extension) { demo = false; records = []; demoWasCleared = false; void guarded(refresh); }
  else {
    welcomeDismissed = true; $("welcome").hidden = true;
    if (extension) void chrome.storage.local.set({welcomeDismissed: true}).catch(() => {});
  }
};
$("demo-btn").onclick = () => { demo = true; records = demoPages(); demoWasCleared = false; selectedId = undefined; syncSearchRecords(); updateModeUI(); render(); };
$("keep-manual").onclick = () => {
  onboardingDismissed = true; $("onboarding").hidden = true;
  if (extension) void chrome.storage.local.set({onboardingDismissed: true}).catch(() => {});
  renderWelcome();
  toast(uiText("点击工具栏「拾页」即可保存当前网页；在设置中可随时开启自动记录"));
};
// Permission request is created synchronously in the actual button handler.
function enableAutomatic() {
  if (!extension) { toast(uiText("加载正式扩展后才能授权采集")); return; }
  const permission = chrome.permissions.request({origins: HOST_ORIGINS});
  void guarded(async () => {
    const granted = await permission;
    if (!granted) { toast(config.paused ? uiText("未授予网站权限，保存仍暂停") : uiText("未授权自动记录，你仍可点击插件保存当前页")); return; }
    await loadSettings(); render(); toast(config.paused ? uiText("已授权自动记录；保存仍处于暂停，可在左下角恢复") : uiText("自动记录已开启，打开网页前台停留片刻即可保存"));
  });
}
$("enable-auto").onclick = enableAutomatic;
$("settings-enable-auto").onclick = enableAutomatic;
$("settings-disable-auto").onclick = () => void guarded(async () => {
  await requestMessage({type: "REVOKE_HOST_ACCESS"}); await loadSettings(); render(); toast(uiText("已关闭全站自动记录，现有内容保留"));
});
$("reader-close").onclick = () => $("reader").close();
$("reader").addEventListener("close", () => { selectedId = undefined; tagsDirty = false; });
$("tag-input").addEventListener("input", () => { tagsDirty = true; $("tag-draft-status").hidden = false; });
$("body-tab").onclick = () => readerTab(false);
$("visits-tab").onclick = () => readerTab(true);
for (const [id, field] of [["reader-star", "starred"], ["reader-archive", "archived"]]) {
  $(id).onclick = () => void guarded(async () => {
    const r = records.find((r) => r.id === selectedId);
    if (!r) throw new Error(uiText("记录已不存在"));
    await changePage(r.id, {[field]: !r[field]});
  });
}
$("save-tags").onclick = () => void guarded(async () => {
  if (!selectedId) throw new Error(uiText("请先打开一条记录"));
  const tags = [...new Set($("tag-input").value.split(/[,，]/).map((t) => t.trim().slice(0, 40)).filter(Boolean))].slice(0, 20);
  await changePage(selectedId, {tags}); tagsDirty = false; $("tag-draft-status").hidden = true; toast(uiText("标签已保存"));
});
function openConfirmation(action) {
  confirmAction = action;
  pendingDeleteId = action === "delete" ? selectedId : undefined;
  $("confirm-title").textContent = action === "clear" ? demo ? uiText("清空演示数据？") : uiText("清空知识库并暂停保存？") : uiText("删除这条记录？");
  $("confirm-copy").textContent = action === "clear" ? demo ? uiText("只删除当前演示内容，不影响你的真实知识库或采集设置。") : uiText("全部正文、摘要、标签和打开线索将从本机删除，同时暂停两种保存；保留最小 URL 停止标记以防自动回填。此操作无法撤销，建议先导出备份。") : uiText("正文、摘要与访问记录将从本机移除，自动浏览不会重新保存这个网址。需要时可点击插件手动保存。");
  $("confirm-delete").textContent = action === "clear" ? demo ? uiText("清空演示数据") : uiText("清空并暂停保存") : uiText("确认删除");
  $("confirm-dialog").showModal();
}
$("delete-page").onclick = () => { if (selectedId) openConfirmation("delete"); };
$("clear-library").onclick = () => openConfirmation("clear");
$("cancel-delete").onclick = () => $("confirm-dialog").close();
$("confirm-delete").onclick = () => void guarded(async () => {
  const button = $("confirm-delete"); button.disabled = true;
  try {
    if (confirmAction === "clear") {
      if (demo) { records = []; demoWasCleared = true; }
      else { await requestMessage({type: "CLEAR_LIBRARY"}); await loadSettings(); }
    } else {
      if (!pendingDeleteId) throw new Error(uiText("记录已不存在"));
      if (demo) records = records.filter((r) => r.id !== pendingDeleteId);
      else await mutatePage(pendingDeleteId, () => null);
    }
    $("confirm-dialog").close(); $("reader").close(); await refresh(); showStorageInfo();
    if ($("settings").open) $("enabled").checked = !config.paused;
    toast(confirmAction === "clear" ? demo ? uiText("演示内容已清空") : uiText("知识库已清空，保存已暂停") : uiText("记录已删除，自动浏览不会重新保存"));
  } finally { button.disabled = false; }
});
$("pause-btn").onclick = () => void guarded(async () => {
  await saveSettings({...config, paused: !config.paused}); render(); toast(config.paused ? uiText("保存已暂停") : hostGranted ? uiText("自动保存已恢复") : uiText("已恢复点击保存，自动记录仍需授权"));
});
async function setTabMemory(enabled) {
  const result = await requestMessage({type: "SET_TAB_MEMORY", enabled});
  await loadSettings(); await refresh();
  toast(enabled ? result.paused ? uiText("已开启历史标签，仍暂停；点击继续后才收录") : uiHtml`历史标签已开启，本次收下 ${result.count} 个标签` : uiText("已关闭历史标签记录；正文授权及已有内容保留"));
}
$("onboarding-enable-tabs").onclick = () => void guarded(() => setTabMemory(true));
$("review-prompt-dismiss").onclick = () => void dismissReviewPrompt();
$("review-prompt-link").onclick = () => void dismissReviewPrompt();
$("enable-tab-memory").onclick = () => void guarded(() => setTabMemory(true));
$("disable-tab-memory").onclick = () => void guarded(() => setTabMemory(false));
$("collect-open-tabs").onclick = () => void guarded(async () => {
  const result = await requestMessage({type: "COLLECT_OPEN_TABS", restoreDeleted: true});
  await refresh(); toast(result.paused ? uiText("保存仍暂停，需明确继续才可重新收下") : uiHtml`已明确重新收下 ${result.count} 个当前标签（含已删除网址）`);
});
function requestBetaOrigin() {
  let origin;
  try { origin = betaOrigin(BETA_API_BASE); } catch { return Promise.resolve(false); }
  if (!origin) return Promise.resolve(false);
  // Keep this request synchronous in the actual consent/submit click handler.
  return chrome.permissions.request({origins: [`${origin}/*`]});
}
async function renderBeta(restoreDraft = false) {
  const status = await requestMessage({type: "BETA_STATUS"});
  $("beta-configured-area").hidden = !status.configured;
  if ($("direct-feedback-area")) $("direct-feedback-area").hidden = status.configured;
  $("beta-service-status").textContent = status.configured ? uiHtml`反馈服务：${status.origin}。统计${status.consent ? uiText("已同意") : uiText("未同意")}，待发 ${status.queued} 项。${localizeMessage(status.error)}` : uiText("直接填写并发送反馈，无需打开邮件客户端。完全匿名自愿，请勿附带私人浏览记录。");
  $("beta-enable").hidden = status.consent;
  $("beta-disable").hidden = !status.consent;
  $("beta-enable").disabled = !status.configured;
  $("feedback-submit").disabled = !status.configured;
  if (restoreDraft && status.draft) {
    $("feedback-category").value = status.draft.category;
    $("feedback-message").value = status.draft.message;
    $("feedback-email").value = status.draft.email;
    $("feedback-link").checked = status.draft.linkInstance;
  }
}
$("feedback-btn").onclick = () => void guarded(async () => {
  if (!extension || demo) { toast(uiText("演示不发送反馈或产品事件，请打开正式插件")); return; }
  await renderBeta(true); $("beta-dialog").showModal();
});
$("beta-close").onclick = () => $("beta-dialog").close();
if ($("direct-feedback-form")) {
  $("direct-feedback-form").onsubmit = (event) => {
    event.preventDefault();
    const msg = ($("direct-feedback-message").value || "").trim();
    if (!msg) return;
    const controls = [...$("direct-feedback-form").querySelectorAll("input,textarea,select,button")];
    controls.forEach((n) => { n.disabled = true; });
    $("direct-feedback-result").textContent = uiText("正在发送反馈…");
    void (async () => {
      try {
        const res = await fetch("https://uninstall-api.shiye.app/feedback", {
          method: "POST",
          headers: {"Content-Type": "application/json"},
          body: JSON.stringify({
            category: $("direct-feedback-category").value,
            message: msg.slice(0, 2000),
            contact: ($("direct-feedback-contact").value || "").trim().slice(0, 200),
            version: chrome.runtime?.getManifest?.().version || "",
            lang: currentLanguage(),
          }),
          credentials: "omit",
          referrerPolicy: "no-referrer",
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        $("direct-feedback-result").textContent = uiText("已收到你的反馈，感谢帮助拾页变得更好！");
        $("direct-feedback-form").reset();
      } catch {
        $("direct-feedback-result").textContent = uiText("发送失败，请稍后重试或通过下方邮件联系我们。");
      } finally {
        controls.forEach((n) => { n.disabled = false; });
      }
    })();
  };
}
$("beta-enable").onclick = () => {
  const permission = requestBetaOrigin();
  void guarded(async () => {
    if (!(await permission)) { $("beta-service-status").textContent = uiText("未授予服务连接权限，统计仍关闭"); return; }
    await requestMessage({type: "BETA_SET_CONSENT", enabled: true}); await renderBeta();
  });
};
$("beta-disable").onclick = () => void guarded(async () => { await requestMessage({type: "BETA_SET_CONSENT", enabled: false}); await renderBeta(); });
$("feedback-form").onsubmit = (event) => {
  event.preventDefault();
  const permission = requestBetaOrigin();
  $("feedback-form").querySelectorAll("input,textarea,select,button").forEach(node => { node.disabled = true; }); $("feedback-result").textContent = uiText("正在提交，请等待真实回执…");
  void (async () => {
    try {
      if (!(await permission)) throw new Error(uiText("未授予服务连接权限，未提交反馈"));
      const result = await requestMessage({type: "BETA_SUBMIT_FEEDBACK", form: {category: $("feedback-category").value, message: $("feedback-message").value, email: $("feedback-email").value, linkInstance: $("feedback-link").checked}});
      $("feedback-result").textContent = uiHtml`已收到反馈，编号 ${result.feedback_id}${result.duplicate ? uiText("（同一请求已收到）") : ""}`;
      $("feedback-form").reset();
    } catch (error) { $("feedback-result").textContent = uiHtml`尚未确认成功：${error.message}`; }
    finally { $("feedback-form").querySelectorAll("input,textarea,select,button").forEach(node => { node.disabled = false; }); $("feedback-submit").disabled = !BETA_API_BASE; }
  })();
};
$("feedback-clear").onclick = () => void guarded(async () => { await requestMessage({type: "BETA_CLEAR_DRAFT"}); $("feedback-form").reset(); $("feedback-result").textContent = uiText("本机反馈草稿已清除"); });
$("settings-open-tabs").onclick = () => { $("settings").close(); setView("tabs"); };
function showSettings() {
  $("enabled").checked = !config.paused; $("reminder").checked = config.reminder;
  $("capture-delay").value = String(config.captureDelay); $("excluded-domains").value = config.excludedDomains.join("\n");
  showStorageInfo(); updateModeUI(); if (!$("settings").open) $("settings").showModal();
}
$("settings-btn").onclick = showSettings;
if ($("sync-workspace-btn")) {
  $("sync-workspace-btn").onclick = showSettings;
  $("sync-workspace-btn").onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); showSettings(); } };
}
if ($("sync-login-btn")) {
  $("sync-login-btn").onclick = () => void guarded(async () => {
    if (!extension || demo) { toast(uiText("请加载正式扩展并退出演示后登录")); return; }
    clearInterval(syncPollTimer);
    const start = await requestMessage({type: "SYNC_START_LOGIN"});
    toast(uiText("已打开 Google 登录页，完成登录后将自动同步"));
    let attempts = 0;
    syncPollTimer = setInterval(() => {
      attempts++;
      if (attempts > 80) { clearInterval(syncPollTimer); return; }
      void requestMessage({type: "SYNC_POLL_LOGIN", state: start.state}).then(async (res) => {
        if (res?.status === "ready") {
          clearInterval(syncPollTimer);
          await loadSyncState();
          await refresh();
          toast(uiText("登录成功 ✓ 已开启免费 100 条云端同步"));
        } else if (res?.status === "expired") {
          clearInterval(syncPollTimer);
        }
      }).catch(() => {});
    }, 1500);
  });
}
if ($("topbar-sync-btn")) $("topbar-sync-btn").onclick = showSettings;
if ($("sync-now-btn")) {
  $("sync-now-btn").onclick = () => void guarded(async () => {
    $("sync-now-btn").disabled = true;
    const origText = $("sync-now-btn").textContent;
    $("sync-now-btn").textContent = uiText("同步中…");
    if ($("sync-inline-feedback")) $("sync-inline-feedback").textContent = uiText("正在与云端同步…");
    try {
      const res = await requestMessage({type: "SYNC_NOW"});
      if (res?.state) syncState = res.state;
      renderSyncUI();
      await refresh();
      const msg = res?.ok ? uiHtml`✓ 已同步 · 云端 ${syncState.used} / ${syncState.quota} 条` : uiText("云端同步失败，请稍后重试");
      if ($("sync-inline-feedback")) $("sync-inline-feedback").textContent = msg;
      toast(msg);
    } finally {
      $("sync-now-btn").textContent = origText;
      $("sync-now-btn").disabled = false;
    }
  });
}
if ($("sync-logout-btn")) {
  $("sync-logout-btn").onclick = () => void guarded(async () => {
    clearInterval(syncPollTimer);
    const res = await requestMessage({type: "SYNC_LOGOUT"});
    if (res?.state) syncState = res.state;
    renderSyncUI();
    toast(uiText("已退出登录，本机数据全部保留"));
  });
}
$("about-btn").onclick = showSettings;
$("settings-close").onclick = () => $("settings").close();
$("settings-form").onsubmit = (event) => {
  event.preventDefault();
  void guarded(async () => {
    await saveSettings({...config, paused: !$("enabled").checked, reminder: $("reminder").checked, captureDelay: Number($("capture-delay").value), excludedDomains: normalizeDomains($("excluded-domains").value)});
    render(); toast(uiText("设置已保存")); $("settings").close();
  });
};
$("export-btn").onclick = () => void guarded(async () => {
  const latest = demo ? records : await allPages();
  const blob = new Blob([JSON.stringify({version: 2, exportedAt: new Date().toISOString(), pages: latest}, null, 2)], {type: "application/json"});
  const url = URL.createObjectURL(blob); const anchor = document.createElement("a");
  anchor.href = url; anchor.download = uiHtml`拾页-${localDateKey()}${demo ? uiText("-演示") : ""}.json`; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000); toast(demo ? uiText("已导出演示数据") : uiText("已导出本机记录"));
});
$("import-btn").onclick = () => { if (demo) toast(uiText("请加载正式扩展并退出演示后导入")); else $("import-file").click(); };
$("import-file").onchange = (event) => void guarded(async () => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (demo) throw new Error(uiText("请加载正式扩展并退出演示后导入"));
    if (file.size > 50 * 1024 * 1024) throw new Error(uiText("文件超过 50 MB，请拆分导入"));
    const rawText = await file.text();
    const format = detectExternalImportFormat(rawText, file.name);
    let incoming;
    if (format === "bookmarks-html") {
      incoming = parseBookmarksHtml(rawText);
      if (!incoming.length) throw new Error(uiText("未在书签文件中找到可导入的 http/https 链接"));
    } else if (format === "onetab-text") {
      incoming = parseOneTabText(rawText);
      if (!incoming.length) throw new Error(uiText("未在文本中找到可导入的 OneTab 链接"));
    } else {
      const data = JSON.parse(rawText);
      if (![1, 2].includes(data.version) || !Array.isArray(data.pages) || data.pages.length > 10000) throw new Error(uiText("请导入拾页 JSON、OneTab 文本或 Chrome 书签 HTML 文件"));
      incoming = data.pages.map((p) => {
        if (!p || typeof p.url !== "string" || typeof p.title !== "string" || typeof p.text !== "string" || !Number.isFinite(p.firstVisited) || !Number.isFinite(p.lastVisited) || p.firstVisited <= 0 || p.lastVisited < p.firstVisited || p.lastVisited >= 8640000000000000) throw new Error(uiText("记录格式不正确"));
        const normalized = mergeCapture(undefined, {url: canonicalUrl(p.url), title: p.title, text: p.text, author: p.author, siteName: p.siteName}, p.firstVisited);
        const validVisits = Array.isArray(p.visits) ? p.visits.filter((n) => Number.isFinite(n) && n >= p.firstVisited && n <= p.lastVisited) : [];
        const memory = data.version === 2 ? normalizeTabMemory(p.tabMemory) : undefined;
        if (data.version === 2 && p.tabMemory && !memory) throw new Error(uiText("历史标签元数据格式不正确"));
        const visits = memory && !p.text && !validVisits.length ? [] : validVisits.length ? [...new Set(validVisits)].sort((a, b) => a - b) : [p.firstVisited, ...(p.lastVisited > p.firstVisited ? [p.lastVisited] : [])];
        return {...normalized, ...(memory ? {tabMemory: memory} : {}), ...(p.truncated === true ? {truncated: true} : {}), visits, lastVisited: p.lastVisited, starred: p.starred === true, archived: p.archived === true, tags: Array.isArray(p.tags) ? p.tags.filter((s) => typeof s === "string").map((s) => s.slice(0, 40)).slice(0, 20) : []};
      });
    }
    const existing = new Set((await allPages()).map((p) => p.id));
    const unique = new Map(incoming.map((p) => [p.id, p]));
    const additions = [...unique.values()].filter((p) => !existing.has(p.id));
    const added = await importPages(additions); await refresh(); showStorageInfo(); toast(uiHtml`已导入 ${added} 条，跳过已有记录；设置和权限不随备份迁移`);
  } finally { event.target.value = ""; }
});
function showStorageInfo() {
  const bytes = new Blob([JSON.stringify(records)]).size;
  $("storage-info").textContent = uiHtml`${records.length} 条记录 · 正文与元数据约 ${(bytes / 1024 / 1024).toFixed(2)} MB${demo ? uiText("（演示）") : ""}`;
  $("clear-library").textContent = demo ? uiText("清空演示数据") : uiText("清空知识库并暂停保存");
}
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && !$("reader").open && !$("settings").open) { event.preventDefault(); $("search").focus(); }
});
window.addEventListener("hashchange", () => { view = location.hash.slice(1) || "all"; topic = ""; render(); });
window.addEventListener("focus", () => { void guarded(loadSettings); queueRefresh(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { void guarded(loadSettings); queueRefresh(); } });
if (extension) {
  chrome.runtime.onMessage.addListener((message) => { if (message.type === "PAGE_SAVED" || message.type === "LIBRARY_CLEARED") queueRefresh(); });
  chrome.storage.onChanged.addListener((changes) => { if (changes.settings || changes.tabMemoryError) void guarded(loadSettings); });
  chrome.permissions.onAdded.addListener(() => void guarded(loadSettings));
  chrome.permissions.onRemoved.addListener(() => void guarded(loadSettings));
}
await guarded(async () => { await loadSettings(); await refresh(); if (location.hash === "#sync") showSettings(); });
