import {LANGUAGE_KEY, resolveLanguage} from './i18n.js';
const hasEnglishPath=location.pathname.startsWith('/en/');
let preferred='auto';try{preferred=localStorage.getItem(LANGUAGE_KEY)||'auto';}catch{}
// Keep every language URL stable. Recommend a language; only a user follows it.
const recommendation = resolveLanguage(preferred);
if ((hasEnglishPath ? 'en' : 'zh-CN') !== recommendation) {
  const link = document.querySelector(`[data-language="${recommendation}"]`);
  if (link) {
    link.dataset.recommended = 'true';
    link.title = recommendation === 'en' ? 'Recommended language' : '推荐语言';
    const note = document.createElement('small');
    note.textContent = recommendation === 'en' ? ' (recommended)' : '（推荐）';
    link.append(note);
  }
}
for(const link of document.querySelectorAll('[data-language]'))link.addEventListener('click',()=>{try{localStorage.setItem(LANGUAGE_KEY,link.dataset.language);}catch{}});
import {uiText, uiHtml} from "./i18n.js";
const header = document.querySelector(".site-header");
const row = document.querySelector(".header-inner");
const menu = document.querySelector("#site-menu");
const menuButton = document.querySelector(".menu-button");
const nativePopover = Object.hasOwn(HTMLElement.prototype, "popover");
if (header && row && menu) {
  if (!nativePopover) {
    // Old browsers keep the single link tree visible and wrapping; no remote polyfill.
    menu.removeAttribute("popover");
    header.classList.add("nav-fallback");
    menuButton.hidden = true;
  } else {
    let queued = false, previousWidth = 0;
    function measure() {
      const width = row.clientWidth;
      if (!header.classList.contains("is-wide") && width <= previousWidth && previousWidth) return;
      previousWidth = width;
      const wasOpen = menu.matches(":popover-open");
      if (wasOpen) menu.hidePopover();
      menu.removeAttribute("popover");
      header.classList.add("is-measuring", "is-wide");
      const wide = row.scrollWidth <= row.clientWidth;
      header.classList.toggle("is-wide", wide);
      if (!wide) {
        menu.setAttribute("popover", "auto");
        if (wasOpen) menu.showPopover();
      }
      requestAnimationFrame(() => header.classList.remove("is-measuring"));
    }
    function schedule() {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; measure(); });
    }
    const resize = new ResizeObserver(schedule);
    resize.observe(row); resize.observe(menu);
    menu.addEventListener("toggle", (event) => menuButton.setAttribute("aria-expanded", String(event.newState === "open")));
    menu.addEventListener("click", (event) => {
      if (event.target.closest("a") && menu.hasAttribute("popover") && menu.matches(":popover-open")) menu.hidePopover();
    });
    measure();
  }
}
const search = document.querySelector("#preview-search");
const cards = [...document.querySelectorAll(".preview-card")];
const applyPreviewSearch = () => {
  const query = search.value.trim().toLowerCase();
  cards.forEach((card) => { card.hidden = query ? !`${card.dataset.search} ${card.textContent}`.toLowerCase().includes(query) : false; });
  document.querySelector("#preview-empty").hidden = cards.some((card) => !card.hidden);
};
search?.addEventListener("input", applyPreviewSearch);
document.querySelectorAll("[data-try-query]").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (!search) return;
    search.value = btn.textContent === btn.dataset.tryQuery ? btn.dataset.tryQuery : btn.textContent;
    if (btn.dataset.tryQuery === "") search.value = "";
    applyPreviewSearch();
    search.focus();
  });
});
const illustrations = {
  save: uiHtml`<p class="visual-label">一次阅读，留下完整线索</p><div class="saved-document"><span class="document-icon" aria-hidden="true">▤</span><small>正文存档</small><h3>Chrome 插件的自动保存机制</h3><p>页面授权之后，正文提取在本机完成。记录保留来源和访问时间，方便日后找到与核对。</p><div class="document-lines" aria-hidden="true"><i></i><i></i><i></i></div><div class="document-meta"><span>✓ 正文</span><span>✓ 原始来源</span><span>✓ 访问时间</span></div></div><span class="visual-footnote">功能示意 · 无需每次手动收藏</span>`,
  search: uiHtml`<p class="visual-label">只记得一小段，也有线索可循</p><div class="saved-document"><span class="document-icon" aria-hidden="true">⌕</span><small>搜索：自动保存</small><h3>Chrome 插件的自动保存机制</h3><p>“…页面授权之后，<mark>自动保存</mark>会把正文与访问时间留在本机，方便日后找到与核对…”</p><div class="document-lines" aria-hidden="true"><i></i><i></i><i></i></div><div class="document-meta"><span>正文关键词命中</span><span>昨天访问</span></div></div><span class="visual-footnote">功能示意 · 关键词检索与日期筛选</span>`,
  review: uiHtml`<p class="visual-label">昨天读过的，今天再遇见</p><div class="saved-document"><span class="document-icon" aria-hidden="true">✦</span><small>昨日回顾 · 正文精选</small><h3>好的界面，让内容成为主角</h3><p>“减少不必要的选择，让重要信息自然显现。给阅读留一点空间，才能让新的想法发生。”</p><div class="document-lines" aria-hidden="true"><i></i><i></i><i></i></div><div class="document-meta"><span>产品设计</span><span>来源可核对</span></div></div><span class="visual-footnote">功能示意 · 主题与正文摘录</span>`
};
document.querySelectorAll("[data-preview]").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll("[data-preview]").forEach((tab) => {
      tab.classList.toggle("active", tab === button);
      tab.setAttribute("aria-pressed", String(tab === button));
    });
    const visual = document.querySelector("#feature-visual");
    visual.innerHTML = illustrations[button.dataset.preview];
    visual.setAttribute("aria-label", uiHtml`${button.querySelector("strong").textContent}功能示意`);
  });
});
