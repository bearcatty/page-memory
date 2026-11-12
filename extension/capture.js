(() => {
  if (globalThis.__shiyeCaptureInstalled) return;
  globalThis.__shiyeCaptureInstalled = true;
  if (window.top !== window || !/^https?:$/.test(location.protocol)) return;

  let config;
  let currentUrl = location.href;
  let navigationId = crypto.randomUUID();
  let timer;
  let observer;
  let savedSignature = "";
  let inFlight = false;
  let attempts = 0;
  let enabled = true;

  function excluded() {
    return (config.excludedDomains || []).some((domain) =>
      location.hostname === domain || location.hostname.endsWith(`.${domain}`));
  }

  function extract() {
    const clone = document.cloneNode(true);
    clone.querySelectorAll("input, textarea, select, [contenteditable], script, style, noscript").forEach((node) => node.remove());
    let article;
    try { article = new Readability(clone, {charThreshold: 180}).parse(); } catch { /* Fallback below. */ }
    const root = document.querySelector("article, main, [role=main]") || document.body;
    let fallback = "";
    if (!article?.textContent && root) {
      const copy = root.cloneNode(true);
      copy.querySelectorAll("script, style, nav, header, footer, aside, form, input, textarea, select, [contenteditable], [aria-hidden=true]").forEach((node) => node.remove());
      fallback = copy.textContent || "";
    }
    return {
      url: location.href,
      title: article?.title || document.title || location.hostname,
      text: (article?.textContent || fallback).slice(0, 200000),
      description: document.querySelector('meta[name="description"]')?.content || article?.excerpt || "",
      author: article?.byline || "",
      siteName: article?.siteName || location.hostname,
      image: document.querySelector('meta[property="og:image"]')?.content || "",
      navigationId,
    };
  }

  async function capture({force = false} = {}) {
    timer = undefined;
    if (!enabled || !config || config.paused || excluded()) return;
    if (!force && document.visibilityState !== "visible") return;
    if (location.href !== currentUrl) {
      currentUrl = location.href;
      navigationId = crypto.randomUUID();
      savedSignature = "";
      attempts = 0;
    }
    if (inFlight || (!force && attempts >= 8)) return;
    const page = extract();
    const signature = `${page.url}\n${page.title}\n${page.text}`;
    if (!force && signature === savedSignature) return;
    inFlight = true;
    if (!force) attempts++;
    try {
      const response = await chrome.runtime.sendMessage({type: "CAPTURE_PAGE", page});
      if (response?.ok && !response.skipped) savedSignature = signature;
    } catch (error) {
      if (/invalidated/i.test(String(error?.message || error))) {
        enabled = false;
        observer?.disconnect();
        clearInterval(routePoll);
      }
    } finally { inFlight = false; }
  }

  function schedule() {
    if (!config || config.paused || excluded() || !enabled || document.visibilityState !== "visible") return;
    if (timer) return;
    timer = setTimeout(() => capture(), Math.max(500, Number(config.captureDelay || 1) * 1000));
  }

  globalThis.__shiyeCaptureNow = () => {
    attempts = 0;
    clearTimeout(timer);
    timer = undefined;
    void capture({force: true});
  };

  const routePoll = setInterval(() => {
    if (!enabled) return;
    if (location.href !== currentUrl) {
      currentUrl = location.href;
      navigationId = crypto.randomUUID();
      attempts = 0;
      savedSignature = "";
      schedule();
    }
  }, 1500);

  chrome.storage.local.get("settings").then(({settings}) => {
    config = settings || {paused: false, captureDelay: 1, excludedDomains: []};
    schedule();
    if (document.body) {
      observer = new MutationObserver(schedule);
      observer.observe(document.body, {childList: true, subtree: true});
    }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings) {
      config = changes.settings.newValue;
      attempts = 0;
      schedule();
    }
  });
  document.addEventListener("visibilitychange", () => {
    clearTimeout(timer);
    timer = undefined;
    if (document.visibilityState === "visible") { attempts = 0; schedule(); }
  });
  setTimeout(schedule, 5000);
})();
