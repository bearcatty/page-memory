import {DEFAULT_SETTINGS, filterRecords, normalizeDomains, canonicalUrl, mergeCapture, yesterdayKey, visitedOn, searchTokens} from "./core.js";
import {allPages, mutatePage, importPages} from "./db.js";
import {demoPages} from "./demo.js";

const $ = (id) => document.getElementById(id);
const extension = Boolean(globalThis.chrome?.runtime?.id);
let records = [];
let config = {...DEFAULT_SETTINGS};
let view = location.hash.slice(1) || "all";
let topic = "";
let selectedId;
let demo = !extension;
let renderTimer;
const palette = [
  ["#efeafa", "#8f7db4", "◎", "THINK & CONNECT"],
  ["#e8eef0", "#657e85", "✳", "IDEAS IN MOTION"],
  ["#f5eae4", "#b58d77", "◒", "LESS, BUT BETTER"],
  ["#e9eaf3", "#727997", "⌘", "BUILD SOMETHING"],
  ["#eaf0e8", "#84967b", "↗", "START SMALL"],
  ["#f5efdf", "#aa9d71", "☷", "A MOMENT TO READ"],
];
const titles = {all: "每一次阅读，都值得留住", yesterday: "重新遇见，昨天的灵感", starred: "那些值得一直留住的内容", archive: "整理之后，仍有迹可循"};
const subtitles = {all: "你浏览过的网页，自动汇集在这里。随时找回那个灵感。", yesterday: "把昨天读过的内容串起来，找回值得回味的片刻。", starred: "主动留下的知识与灵感，随时回来继续思考。", archive: "已归档的网页依然保有正文、摘要与访问记录。"};
const labels = {all: "全部内容", yesterday: "昨日回顾", starred: "长期保留", archive: "已归档"};

function escape(text = "") {
  return String(text).replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
}
function date(time, full = false) {
  return new Intl.DateTimeFormat("zh-CN", {month: "short", day: "numeric", ...(full ? {year: "numeric", hour: "2-digit", minute: "2-digit"} : {})}).format(time);
}
function toast(message) {
  $("toast").textContent = message; $("toast").hidden = false;
  clearTimeout(renderTimer); renderTimer = setTimeout(() => { $("toast").hidden = true; }, 3500);
}
async function loadSettings() {
  if (extension) {
    const stored = await chrome.storage.local.get("settings");
    config = {...DEFAULT_SETTINGS, ...stored.settings};
  } else {
    try { config = {...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem("preview-settings") || "{}")}; } catch {}
  }
  $("capture-label").textContent = config.paused ? "保存已暂停" : "点击采集 / 可选全站自动";
  $("pause-btn").textContent = config.paused ? "▶" : "Ⅱ";
  $("pause-btn").setAttribute("aria-label", config.paused ? "继续保存" : "暂停保存");
  document.querySelector(".pulse").style.background = config.paused ? "#c9a96a" : "#74ad92";
}
async function saveSettings(next) {
  config = next;
  if (extension) await chrome.storage.local.set({settings: config});
  else localStorage.setItem("preview-settings", JSON.stringify(config));
  await loadSettings();
}
async function refresh() {
  if (!demo) records = await allPages();
  else records = records.length ? records : demoPages();
  render();
}
function setView(next) {
  view = Object.hasOwn(labels, next) ? next : "all";
  topic = "";
  location.hash = view;
  render();
}
function renderTopics() {
  const counts = new Map();
  for (const record of records.filter((r) => !r.archived)) {
    for (const t of new Set([...(record.topics || []), ...(record.tags || [])])) counts.set(t, (counts.get(t) || 0) + 1);
  }
  $("topics").innerHTML = [...counts].sort((a, b) => b[1] - a[1]).map(([t, count], i) =>
    `<button class="topic-btn ${topic === t ? "active" : ""}" data-topic="${escape(t)}"><span class="topic-dot" style="--dot:${palette[i % palette.length][1]}"></span>${escape(t)}<em>${count}</em></button>`
  ).join("") || '<p class="no-topics">阅读之后，主题会自然出现</p>';
}
function renderDigest() {
  const pages = records.filter((r) => !r.archived && visitedOn(r, yesterdayKey()));
  $("digest").hidden = view !== "yesterday" || !pages.length;
  const topics = new Map();
  for (const record of pages) {
    const t = record.topics?.[0] || "其他阅读";
    topics.set(t, (topics.get(t) || 0) + 1);
  }
  const reading = Math.max(1, Math.round(pages.reduce((n, p) => n + p.wordCount, 0) / 400));
  $("digest").innerHTML = `<h2>✦ 昨天，你留下了 ${pages.length} 页记忆</h2><p>内容主要围绕 ${[...topics.keys()].map(escape).join("、")}，保存正文约 ${reading} 分钟阅读量。<br>下面是昨日访问过的内容；点击卡片，展开摘要与原文。</p><div class="digest-groups">${[...topics].map(([t, n]) => `<button data-topic="${escape(t)}">${escape(t)} · ${n} 篇</button>`).join("")}</div>`;
}
function render() {
  if (!Object.hasOwn(labels, view)) view = "all";
  const pages = filterRecords(records, {view, topic, query: $("search").value, sort: $("sort").value, from: $("from-date").value, to: $("to-date").value});
  document.querySelectorAll("[data-view]").forEach((button) => button.classList.toggle("active", button.dataset.view === view && !topic));
  $("page-title").innerHTML = `${escape(topic || titles[view])}<span>.</span>`;
  $("page-subtitle").textContent = topic ? `围绕「${topic}」的内容与阅读记忆。` : subtitles[view];
  $("breadcrumb").innerHTML = `知识库 <span>/</span> ${escape(topic || labels[view])}`;
  $("all-count").textContent = records.filter((r) => !r.archived).length;
  $("starred-count").textContent = records.filter((r) => r.starred && !r.archived).length;
  $("archive-count").textContent = records.filter((r) => r.archived).length;
  $("yesterday-count").textContent = records.filter((r) => !r.archived && visitedOn(r, yesterdayKey())).length;
  $("result-label").textContent = $("search").value ? `搜索「${$("search").value}」` : topic ? `${topic} · 相关内容` : view === "yesterday" ? "昨天读过的内容" : "你的阅读收藏";
  $("result-count").textContent = `${pages.length} 条内容${demo ? " · 演示数据" : ""}`;
  renderTopics();
  renderDigest();
  $("cards").innerHTML = pages.map((record) => {
    const hash = [...record.url].reduce((sum, c) => sum + c.charCodeAt(0), 0);
    const [bg, fg, symbol, caption] = palette[hash % palette.length];
    const host = new URL(record.url).hostname.replace(/^www\./, "");
    let summary = record.summary;
    const tokens = searchTokens($("search").value);
    const at = tokens.length ? (record.text || "").toLowerCase().indexOf(tokens.find((t) => (record.text || "").toLowerCase().includes(t)) || "\0") : -1;
    if (at >= 0) summary = `${at > 40 ? "…" : ""}${record.text.slice(Math.max(0, at - 40), at + 160)}…`;
    return `<div class="card" data-id="${escape(record.id)}">
      <button class="star-button ${record.starred ? "starred" : ""}" data-action="star" aria-label="${record.starred ? "取消长期保留" : "长期保留"}">${record.starred ? "★" : "☆"}</button>
      <button class="card-open" data-action="open" aria-label="阅读：${escape(record.title)}">
        <div class="card-cover" style="--cover-bg:${bg};--cover-fg:${fg}"><span class="cover-domain">${escape(host.toUpperCase())}</span><span class="cover-symbol">${symbol}</span><span class="cover-title">${caption}</span><span class="saved-badge">${record.demo ? "演示内容" : record.captureStatus === "article" ? "✓ 正文已保存" : "↗ 链接已保存"}</span></div>
        <div class="card-body"><div class="source"><span class="source-icon">${escape(host[0].toUpperCase())}</span><span>${escape(record.siteName || host)}</span><span>${record.captureStatus === "article" ? "网页文章" : "网页链接"}</span></div><h2>${escape(record.title)}</h2><p class="card-summary">${escape(summary)}</p></div>
      </button>
      <div class="card-tags">${[...(record.topics || []), ...(record.tags || [])].slice(0, 4).map((t) => `<button class="tag" data-topic="${escape(t)}">${escape(t)}</button>`).join("") || '<span class="tag">未分类</span>'}</div>
      <div class="card-footer"><span>◷ ${date(record.lastVisited)} · ${(record.visits || []).length} 次访问</span><button data-action="archive" aria-label="${record.archived ? "移出归档" : "归档"}">${record.archived ? "↶" : "▤"}</button></div>
    </div>`;
  }).join("");
  $("empty").hidden = pages.length > 0;
  if (!pages.length && records.length) {
    $("empty").querySelector("h2").textContent = "暂时没有匹配的内容";
    $("empty").querySelector("p").textContent = "试试更短的关键词，或调整主题与时间范围。";
    $("empty").querySelector("a").hidden = true;
    $("demo-btn").hidden = true;
  } else if (!pages.length) {
    $("empty").querySelector("h2").textContent = "你的下一次阅读，就是第一段记忆";
    $("empty").querySelector("p").innerHTML = "默认点击工具栏「拾页」即可保存当前页。<br>若开启全站自动，打开网页短暂停留也会入库。";
    $("empty").querySelector("a").hidden = false;
    $("demo-btn").hidden = false;
  }
  if (demo) {
    $("welcome").hidden = false;
    $("welcome").classList.add("demo-notice");
    $("welcome").querySelector("strong").textContent = "管理页演示 · 示例内容";
    $("welcome").querySelector("p").textContent = extension ? "演示数据不会写入知识库。点击右侧 × 返回真实记录。" : "这是浏览器预览。加载 Chrome 扩展后，才会自动保存你访问的网页。";
  }
}
async function changePage(id, changes) {
  if (demo) records = records.map((r) => r.id === id ? {...r, ...changes} : r);
  else await mutatePage(id, (existing) => {
    if (!existing) throw new Error("记录已不存在");
    return {...existing, ...changes};
  });
  await refresh();
}
function showReader(id) {
  const record = records.find((r) => r.id === id);
  if (!record) return;
  selectedId = id;
  $("reader-title").textContent = record.title;
  $("reader-meta").textContent = `${record.siteName} ${record.author ? `· ${record.author}` : ""} · 首次保存 ${date(record.firstVisited, true)}`;
  $("original-link").href = record.url;
  $("reader-status").textContent = record.captureStatus === "article" ? "正文已保存在本机" : "仅保存链接与短内容";
  $("reader-summary").textContent = record.summary;
  $("reader-text").textContent = record.text || "该网页暂无可提取的正文，你仍可通过上方链接打开原网页。";
  $("reader-star").textContent = record.starred ? "★" : "☆";
  $("reader-star").style.color = record.starred ? "#c49a46" : "";
  $("reader-archive").textContent = record.archived ? "↶" : "▤";
  $("tag-input").value = (record.tags || []).join(", ");
  $("reader-visits").replaceChildren();
  for (const time of [...(record.visits || [])].reverse()) {
    const line = document.createElement("div");
    line.textContent = `◷ ${date(time, true)}`;
    $("reader-visits").append(line);
  }
  readerTab(false);
  if (!$("reader").open) $("reader").showModal();
}
function readerTab(visits) {
  $("reader-text").hidden = visits;
  $("reader-visits").hidden = !visits;
  $("body-tab").classList.toggle("active", !visits);
  $("visits-tab").classList.toggle("active", visits);
}
async function guarded(action) {
  try { await action(); } catch (error) { console.error(error); toast(`操作失败：${error.message}`); }
}

document.addEventListener("click", (event) => {
  const topicButton = event.target.closest("[data-topic]");
  if (topicButton) { topic = topic === topicButton.dataset.topic ? "" : topicButton.dataset.topic; if (view === "archive") view = "all"; render(); return; }
  const nav = event.target.closest("[data-view]");
  if (nav) { setView(nav.dataset.view); return; }
  const action = event.target.closest("[data-action]");
  if (action) {
    const record = records.find((r) => r.id === action.closest("[data-id]").dataset.id);
    if (action.dataset.action === "open") showReader(record.id);
    if (action.dataset.action === "star") void guarded(() => changePage(record.id, {starred: !record.starred}));
    if (action.dataset.action === "archive") void guarded(async () => { await changePage(record.id, {archived: !record.archived}); toast(record.archived ? "已移出归档" : "已归档，仍可在归档中查找"); });
  }
});
$("search").addEventListener("input", render);
$("sort").addEventListener("change", render);
for (const id of ["from-date", "to-date"]) $(id).addEventListener("change", render);
$("review-btn").onclick = () => setView("yesterday");
$("filter-btn").onclick = () => { $("date-filters").hidden = !$("date-filters").hidden; };
$("clear-filter").onclick = () => { $("from-date").value = ""; $("to-date").value = ""; render(); };
$("grid-btn").onclick = () => { $("cards").classList.remove("list"); $("grid-btn").classList.add("selected"); $("list-btn").classList.remove("selected"); };
$("list-btn").onclick = () => { $("cards").classList.add("list"); $("list-btn").classList.add("selected"); $("grid-btn").classList.remove("selected"); };
$("dismiss-welcome").onclick = () => {
  if (demo && extension) { demo = false; records = []; $("welcome").classList.remove("demo-notice"); void guarded(refresh); }
  $("welcome").hidden = true;
};
$("demo-btn").onclick = () => { demo = true; records = demoPages(); render(); };
$("reader-close").onclick = () => $("reader").close();
$("body-tab").onclick = () => readerTab(false);
$("visits-tab").onclick = () => readerTab(true);
for (const [id, field] of [["reader-star", "starred"], ["reader-archive", "archived"]]) {
  $(id).onclick = () => void guarded(async () => {
    const r = records.find((r) => r.id === selectedId);
    await changePage(r.id, {[field]: !r[field]}); showReader(r.id);
  });
}
$("save-tags").onclick = () => void guarded(async () => {
  const tags = [...new Set($("tag-input").value.split(/[,，]/).map((t) => t.trim().slice(0, 40)).filter(Boolean))].slice(0, 20);
  await changePage(selectedId, {tags}); toast("标签已保存");
});
$("delete-page").onclick = () => $("confirm-dialog").showModal();
$("cancel-delete").onclick = () => $("confirm-dialog").close();
$("confirm-delete").onclick = () => void guarded(async () => {
  if (demo) records = records.filter((r) => r.id !== selectedId);
  else await mutatePage(selectedId, () => null);
  $("confirm-dialog").close(); $("reader").close(); await refresh(); toast("记录已删除");
});
$("pause-btn").onclick = () => void guarded(async () => {
  await saveSettings({...config, paused: !config.paused}); toast(config.paused ? "保存已暂停" : "已恢复保存");
});
function showSettings() {
  $("enabled").checked = !config.paused;
  $("reminder").checked = config.reminder;
  $("capture-delay").value = String(config.captureDelay);
  $("excluded-domains").value = config.excludedDomains.join("\n");
  const bytes = new Blob([JSON.stringify(records)]).size;
  $("storage-info").textContent = `${records.length} 条记录 · 正文与元数据约 ${(bytes / 1024 / 1024).toFixed(2)} MB${demo ? "（演示）" : ""}`;
  $("settings").showModal();
}
$("settings-btn").onclick = showSettings;
$("about-btn").onclick = showSettings;
$("settings-close").onclick = () => $("settings").close();
$("settings-form").onsubmit = (event) => {
  event.preventDefault();
  void guarded(async () => {
    await saveSettings({...config, paused: !$("enabled").checked, reminder: $("reminder").checked, captureDelay: Number($("capture-delay").value), excludedDomains: normalizeDomains($("excluded-domains").value)});
    toast("设置已保存"); $("settings").close();
  });
};
$("export-btn").onclick = () => {
  const blob = new Blob([JSON.stringify({version: 1, exportedAt: new Date().toISOString(), pages: records}, null, 2)], {type: "application/json"});
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = `拾页-${new Date().toISOString().slice(0, 10)}.json`; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000); toast(demo ? "已导出演示数据" : "已导出本机记录");
};
$("import-file").onchange = (event) => void guarded(async () => {
  const file = event.target.files[0];
  if (!file) return;
  if (file.size > 50 * 1024 * 1024) throw new Error("文件超过 50 MB，请拆分导入");
  const data = JSON.parse(await file.text());
  if (data.version !== 1 || !Array.isArray(data.pages) || data.pages.length > 10000) throw new Error("请导入拾页导出的 JSON 文件");
  const incoming = data.pages.map((p) => {
    if (typeof p.url !== "string" || typeof p.title !== "string" || typeof p.text !== "string" || !Number.isFinite(p.firstVisited) || !Number.isFinite(p.lastVisited)) throw new Error("记录格式不正确");
    const normalized = mergeCapture(undefined, {url: canonicalUrl(p.url), title: p.title, text: p.text, author: p.author, siteName: p.siteName}, p.firstVisited);
    const visits = Array.isArray(p.visits) ? p.visits.filter((n) => Number.isFinite(n) && n > 0 && n < 8640000000000000) : [p.lastVisited];
    return {...normalized, visits, lastVisited: p.lastVisited, starred: p.starred === true, archived: p.archived === true, tags: Array.isArray(p.tags) ? p.tags.filter((s) => typeof s === "string").map((s) => s.slice(0, 40)).slice(0, 20) : []};
  });
  if (demo) throw new Error("请加载正式扩展后导入，演示模式不写入数据");
  // Existing content wins; importing an old backup must not overwrite newer records.
  const existing = new Set(records.map((p) => p.id));
  const additions = incoming.filter((p) => !existing.has(p.id));
  await importPages(additions); await refresh(); showStorageInfo(); toast(`已导入 ${additions.length} 条，跳过已有记录`);
  event.target.value = "";
});
function showStorageInfo() {
  $("storage-info").textContent = `${records.length} 条记录 · 已保存在本机`;
}
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); $("search").focus(); }
});
window.addEventListener("hashchange", () => { view = location.hash.slice(1) || "all"; topic = ""; render(); });
window.addEventListener("focus", () => void guarded(refresh));
if (extension) {
  chrome.runtime.onMessage.addListener((message) => { if (message.type === "PAGE_SAVED") void guarded(refresh); });
  chrome.storage.onChanged.addListener((changes) => { if (changes.settings) void loadSettings(); });
}
await guarded(async () => { await loadSettings(); await refresh(); });
