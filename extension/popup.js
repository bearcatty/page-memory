import {DEFAULT_SETTINGS, localDateKey, visitedOn, canonicalUrl, isExcluded} from "./core.js";
import {allPages} from "./db.js";

let config;
let hostGranted = false;

async function refreshHostAccess() {
  try {
    const response = await chrome.runtime.sendMessage({type: "HOST_ACCESS_STATUS"});
    hostGranted = Boolean(response?.granted);
  } catch {
    hostGranted = await chrome.permissions.contains({origins: ["http://*/*", "https://*/*"]}).catch(() => false);
  }
  document.getElementById("grant").hidden = hostGranted;
  document.getElementById("revoke").hidden = !hostGranted;
  document.getElementById("mode-copy").textContent = hostGranted
    ? "已开启全站自动记录：打开 HTTP(S) 网页并停留片刻会自动入库。可随时关闭。"
    : "默认仅在你点击插件或「保存当前页」时采集当前标签页，不会默认读取所有网站。";
}

async function refresh() {
  await refreshHostAccess();
  const stored = await chrome.storage.local.get("settings");
  config = {...DEFAULT_SETTINGS, ...stored.settings};
  const pages = await allPages();
  document.getElementById("total").textContent = pages.length;
  document.getElementById("today").textContent = pages.filter((r) => visitedOn(r, localDateKey())).length;
  document.getElementById("pause").textContent = config.paused ? "继续保存" : "暂停保存";
  document.getElementById("dot").style.background = config.paused ? "#c9a96a" : hostGranted ? "#7bab95" : "#8f7db4";
  document.getElementById("status-label").textContent = config.paused
    ? "保存已暂停"
    : hostGranted ? "全站自动记录已开启" : "点击后采集当前页";

  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  let message = hostGranted
    ? "打开网页后会自动保存；也可点上方按钮立即保存当前页"
    : "点击「保存当前页」或打开本弹窗时，会保存当前标签页";
  try {
    const url = canonicalUrl(tab.url);
    if (isExcluded(url, config.excludedDomains)) message = "此网站已排除，不会采集";
    else if (pages.some((p) => p.id === url)) message = "当前网页已保存 ✓";
    else message = hostGranted
      ? "当前网页尚未入库，保持前台片刻或点「保存当前页」"
      : "当前网页尚未保存，点「保存当前页」即可写入本机";
  } catch {
    message = "浏览器内部页面无法采集";
  }
  document.getElementById("current-status").textContent = config.paused ? "恢复后可继续保存浏览内容" : message;
}

async function saveCurrent() {
  const status = document.getElementById("current-status");
  status.textContent = "正在保存当前页…";
  const response = await chrome.runtime.sendMessage({type: "CAPTURE_ACTIVE_TAB"});
  if (!response?.ok) {
    status.textContent = `保存失败：${response?.error || "未知错误"}`;
    return;
  }
  if (response.skipped) {
    status.textContent = response.reason === "excluded" ? "此网站已排除，不会采集" : "保存已暂停";
    return;
  }
  await refresh();
  document.getElementById("current-status").textContent = response.saved ? "当前网页已保存 ✓" : "已触发采集，请稍候再看管理页";
}

document.getElementById("save").onclick = () => { void saveCurrent(); };
document.getElementById("open").onclick = async () => {
  await chrome.tabs.create({url: chrome.runtime.getURL("app.html")});
  window.close();
};
document.getElementById("pause").onclick = async () => {
  await chrome.storage.local.set({settings: {...config, paused: !config.paused}});
  await refresh();
};
document.getElementById("grant").onclick = async () => {
  const response = await chrome.runtime.sendMessage({type: "REQUEST_HOST_ACCESS"});
  if (!response?.granted) {
    document.getElementById("current-status").textContent = "未开启全站自动。可继续使用默认的点击采集。";
    return;
  }
  await refresh();
};
document.getElementById("revoke").onclick = async () => {
  await chrome.runtime.sendMessage({type: "REVOKE_HOST_ACCESS"});
  await refresh();
};
document.getElementById("privacy").href = "https://cdn.jsdelivr.net/gh/bearcatty/page-memory@main/privacy.html";

// Opening the popup is an explicit user gesture: save the active tab in default (click) mode.
refresh()
  .then(async () => {
    if (!hostGranted && !config?.paused) await saveCurrent();
  })
  .catch((error) => {
    document.getElementById("current-status").textContent = `读取失败：${error.message}`;
  });
