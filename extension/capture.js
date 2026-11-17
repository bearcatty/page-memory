(() => {
  if (globalThis.__shiyeCaptureInstalled || window.top !== window || !/^https?:$/.test(location.protocol)) return;
  globalThis.__shiyeCaptureInstalled = true;
  let config, auto = false, enabled = true, timer, observer, routePoll, modePoll;
  let currentUrl = location.href, navigationId = crypto.randomUUID(), savedSignature = "", lastFingerprint = "", lastExtraction = 0;
  let inFlight, modeRequest = 0, lifecycle = 0;
  const ready = chrome.storage.local.get("settings").then(({settings}) => {
    config = {paused: false, captureDelay: 2, excludedDomains: [], ...settings};
  });
  const excluded = () => (config?.excludedDomains || []).some((domain) => location.hostname === domain || location.hostname.endsWith(`.${domain}`));
  function stop() {
    modeRequest++; lifecycle++;
    auto = false; clearTimeout(timer); timer = undefined;
    observer?.disconnect(); observer = undefined;
    clearInterval(routePoll); routePoll = undefined;
    clearInterval(modePoll); modePoll = undefined;
  }
  function navigation() {
    if (location.href === currentUrl) return;
    currentUrl = location.href; navigationId = crypto.randomUUID();
    savedSignature = ""; lastFingerprint = ""; lastExtraction = 0;
  }
  function extract() {
    const clone = document.cloneNode(true);
    clone.querySelectorAll("form, input, textarea, select, [contenteditable], script, style, noscript, [hidden], [aria-hidden=true]").forEach((node) => node.remove());
    let article;
    try { article = new Readability(clone, {charThreshold: 180}).parse(); } catch {}
    let fallback = "";
    if (!article?.textContent) {
      const root = document.querySelector("article, main, [role=main]") || document.body;
      const copy = root?.cloneNode(true);
      copy?.querySelectorAll("script, style, nav, header, footer, aside, form, input, textarea, select, [contenteditable], [hidden], [aria-hidden=true]").forEach((node) => node.remove());
      fallback = copy?.textContent || "";
    }
    return {
      url: location.href, title: article?.title || document.title || location.hostname,
      text: (article?.textContent || fallback).slice(0, 200000),
      description: document.querySelector('meta[name="description"]')?.content || article?.excerpt || "",
      author: article?.byline || "", siteName: article?.siteName || location.hostname,
      navigationId, truncated: (article?.textContent || fallback).length > 200000,
    };
  }
  async function capture(manualToken) {
    await ready;
    const explicit = typeof manualToken === "string";
    if (!enabled || config.paused || excluded()) return {ok: true, skipped: true, reason: config.paused ? "paused" : "excluded"};
    if (!explicit && (!auto || document.visibilityState !== "visible")) return {ok: true, skipped: true, reason: "background"};
    if (inFlight) {
      await inFlight;
      if (!explicit) { schedule(); return {ok: true, skipped: true}; }
      if (!enabled || config.paused || excluded()) return {ok: true, skipped: true, reason: config.paused ? "paused" : "excluded"};
    }
    navigation();
    const startedIn = lifecycle, startedMode = modeRequest;
    const operation = async () => {
      if (!explicit) {
        const access = await chrome.runtime.sendMessage({type: "CAPTURE_ACCESS_STATUS"});
        if (startedIn !== lifecycle || startedMode !== modeRequest || document.visibilityState !== "visible") return {ok: true, skipped: true, reason: "background"};
        if (!enabled || config.paused || excluded() || !access?.auto) { stop(); return {ok: true, skipped: true, reason: "permission"}; }
        const root = document.querySelector("article, main, [role=main]") || document.body;
        const fingerprint = `${location.href}\n${document.title}\n${(root?.textContent || "").slice(0, 210000)}`;
        if (fingerprint === lastFingerprint) return {ok: true, skipped: true, reason: "unchanged"};
        lastFingerprint = fingerprint;
      }
      lastExtraction = Date.now();
      const page = extract();
      const signature = `${page.url}\n${page.title}\n${page.text}`;
      if (!explicit && signature === savedSignature) return {ok: true, skipped: true, reason: "unchanged"};
      const response = await chrome.runtime.sendMessage({type: "CAPTURE_PAGE", page: {...page, manualToken}});
      if (response?.saved) savedSignature = signature;
      else lastFingerprint = ""; // Transient failure may retry when the page is revisited.
      return response || {ok: false, error: "未收到保存结果"};
    };
    inFlight = operation().catch((error) => {
      if (/invalidated/i.test(error.message)) { enabled = false; stop(); clearInterval(modePoll); }
      lastFingerprint = "";
      return {ok: false, error: error.message};
    });
    try { return await inFlight; } finally { inFlight = undefined; }
  }
  function schedule() {
    if (!enabled || !auto || config?.paused || excluded() || document.visibilityState !== "visible" || timer) return;
    const delay = Math.max(500, Number(config.captureDelay || 2) * 1000, lastExtraction ? 5000 - (Date.now() - lastExtraction) : 0);
    timer = setTimeout(() => { timer = undefined; void capture(); }, delay);
  }
  async function refreshMode() {
    const request = ++modeRequest;
    await ready;
    if (request !== modeRequest) return;
    if (!enabled || document.visibilityState !== "visible") { stop(); return; }
    try {
      const access = await chrome.runtime.sendMessage({type: "CAPTURE_ACCESS_STATUS"});
      if (request !== modeRequest) return;
      if (!enabled || document.visibilityState !== "visible" || !access?.auto || config.paused || excluded()) { stop(); return; }
      auto = true;
      if (!modePoll) modePoll = setInterval(() => void refreshMode(), 15000);
      if (!observer && document.body) {
        observer = new MutationObserver((mutations) => {
          const root = document.querySelector("article, main, [role=main]") || document.body;
          if (mutations.some((m) => root?.contains(m.target) || [...m.addedNodes, ...m.removedNodes].some((n) => n.nodeType === 1 && (n.contains(root) || n.matches?.("article, main, [role=main]"))))) schedule();
        });
        observer.observe(document.body, {childList: true, characterData: true, subtree: true});
      }
      if (!routePoll) routePoll = setInterval(() => { if (location.href !== currentUrl) { navigation(); schedule(); } }, 1500);
      schedule();
    } catch { if (request === modeRequest) stop(); }
  }
  globalThis.__shiyeCaptureNow = (token) => {
    clearTimeout(timer); timer = undefined;
    return capture(token);
  };
  globalThis.__shiyeRefreshMode = refreshMode;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings) { config = {...config, ...changes.settings.newValue}; void refreshMode(); }
  });
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "CAPTURE_MODE_CHANGED") void refreshMode();
  });
  document.addEventListener("visibilitychange", () => {
    clearTimeout(timer); timer = undefined;
    if (document.visibilityState === "visible") { navigation(); void refreshMode(); }
    else stop();
  });
  void refreshMode();
})();
