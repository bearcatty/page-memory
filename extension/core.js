export const DEFAULT_SETTINGS = Object.freeze({
  paused: false,
  captureDelay: 1,
  reminder: true,
  excludedDomains: ["mail.google.com", "outlook.live.com", "outlook.office.com"],
});

export function canonicalUrl(raw) {
  const url = new URL(raw);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("仅支持 HTTP(S) 网页");
  url.username = "";
  url.password = "";
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.+|fbclid|gclid|msclkid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.href;
}

export function isExcluded(raw, domains = []) {
  let host;
  try { host = new URL(raw).hostname.toLowerCase(); } catch { return true; }
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

export function normalizeDomains(text) {
  return [...new Set(text.split(/[\s,，]+/).filter(Boolean).map((value) => {
    const input = value.replace(/^\*\./, "");
    try {
      const url = new URL(input.includes("://") ? input : `https://${input}`);
      if (!url.hostname.includes(".") && url.hostname !== "localhost") throw new Error();
      return url.hostname.toLowerCase();
    } catch { throw new Error(`域名格式不正确：${value}`); }
  }))];
}

export function cleanText(text = "") {
  return String(text).replace(/\r/g, "").split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n").trim();
}

export function summarize(text, description = "") {
  const content = cleanText(text);
  const sentences = content.match(/[^。！？.!?\n]+[。！？.!?]?/g) || [];
  const candidates = sentences.map((s) => s.trim()).filter((s) => s.length >= 22);
  const lead = cleanText(description);
  const parts = lead.length > 35 ? [lead] : candidates.slice(0, 3);
  const summary = parts.join(" ").slice(0, 280);
  return summary || content.slice(0, 280) || "已保存网页链接。此页面暂无可提取的正文。";
}

const TOPICS = [
  ["人工智能", /人工智能|大模型|机器学习|llm|openai|anthropic|chatgpt|gemini|claude|neural|artificial intelligence/i],
  ["开发", /编程|开发|代码|javascript|typescript|python|github|react|api\b|developer|programming|software/i],
  ["产品设计", /产品|设计|用户体验|design|ux\b|interface|figma|product/i],
  ["商业", /商业|创业|融资|收入|营销|startup|business|funding|revenue|marketing/i],
  ["阅读生活", /生活|阅读|旅行|书籍|心理|reading|travel|book|life|health/i],
];

export function inferTopics(title, text) {
  const haystack = `${title}\n${text.slice(0, 6000)}`;
  return TOPICS.filter(([, pattern]) => pattern.test(haystack)).map(([name]) => name).slice(0, 3);
}

export function normalizeSearch(text = "") {
  return String(text).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function searchTokens(query) {
  const normalized = normalizeSearch(query);
  const words = normalized.split(/\s+/).filter(Boolean);
  const tokens = new Set(words);
  for (const word of words) {
    if (/[\u3400-\u9fff]/.test(word) && word.length > 2) {
      for (let i = 0; i < word.length - 1; i++) tokens.add(word.slice(i, i + 2));
    }
  }
  return [...tokens];
}

function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const row = Array.from({length: b.length + 1}, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const old = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = old;
    }
  }
  return row[b.length];
}

export function searchScore(record, query) {
  const tokens = searchTokens(query);
  if (!tokens.length) return 1;
  const title = normalizeSearch(record.title);
  const metadata = normalizeSearch(`${record.summary} ${record.url} ${(record.tags || []).join(" ")} ${(record.topics || []).join(" ")}`);
  const body = normalizeSearch(record.text);
  let score = 0;
  let matched = 0;
  const phrase = normalizeSearch(query);
  if (title.includes(phrase)) score += 30;
  if (body.includes(phrase)) score += 10;
  const titleWords = title.split(" ");
  for (const token of tokens) {
    if (title.includes(token)) { score += 8; matched++; }
    else if (metadata.includes(token)) { score += 4; matched++; }
    else if (body.includes(token)) { score += 2; matched++; }
    else if (/^[a-z]{4,24}$/.test(token) && titleWords.some((w) => editDistance(token, w) <= 1)) {
      score += 3; matched++;
    }
  }
  // Long natural-language queries can match partially; most terms must be relevant.
  return matched / tokens.length >= 0.35 ? score : 0;
}

export function localDateKey(time = Date.now()) {
  const d = new Date(time);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function yesterdayKey(now = Date.now()) {
  const d = new Date(now);
  d.setDate(d.getDate() - 1);
  return localDateKey(d);
}

export function visitedOn(record, key) {
  return (record.visits || [record.lastVisited]).some((time) => localDateKey(time) === key);
}

export function mergeCapture(existing, capture, now = Date.now()) {
  const text = cleanText(capture.text).slice(0, 200000);
  const visits = existing?.visits || [];
  const lastVisit = visits.at(-1);
  // A tab gets one visit per document navigation, even if the page body changes.
  const sameNavigation = existing?.lastNavigation === capture.navigationId;
  const addVisit = !sameNavigation && (!lastVisit || now - lastVisit > 1000);
  const nextVisits = addVisit ? [...visits, now] : visits.length ? visits : [now];
  const preserveBody = existing?.text?.length > text.length && text.length < 180;
  const nextText = preserveBody ? existing.text : text;
  const nextDescription = capture.description || "";
  return {
    id: canonicalUrl(capture.url),
    url: canonicalUrl(capture.url),
    title: cleanText(capture.title).slice(0, 500) || new URL(capture.url).hostname,
    text: nextText,
    summary: summarize(nextText, preserveBody ? "" : nextDescription),
    topics: inferTopics(capture.title || "", nextText),
    author: cleanText(capture.author).slice(0, 200),
    siteName: cleanText(capture.siteName).slice(0, 200) || new URL(capture.url).hostname,
    image: safeImage(capture.image),
    firstVisited: existing?.firstVisited || now,
    lastVisited: addVisit || !existing ? now : existing.lastVisited,
    updatedAt: now,
    visits: nextVisits,
    lastNavigation: capture.navigationId,
    starred: existing?.starred || false,
    archived: existing?.archived || false,
    tags: existing?.tags || [],
    wordCount: nextText.match(/[\u3400-\u9fff]|[a-z0-9]+/gi)?.length || 0,
    captureStatus: nextText.length >= 180 ? "article" : "link",
  };
}

export function safeImage(raw) {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch { return ""; }
}

export function filterRecords(records, {query = "", view = "all", topic = "", from = "", to = "", sort = "recent"} = {}) {
  const yesterday = yesterdayKey();
  return records.map((record) => ({record, score: searchScore(record, query)}))
    .filter(({record: r, score}) => {
      if (!score) return false;
      if (view === "starred" && !r.starred) return false;
      if (view === "archive" ? !r.archived : r.archived) return false;
      if (view === "yesterday" && !visitedOn(r, yesterday)) return false;
      if (topic && ![...(r.topics || []), ...(r.tags || [])].includes(topic)) return false;
      if (from || to) {
        const dates = (r.visits || [r.lastVisited]).map(localDateKey);
        if (!dates.some((date) => (!from || date >= from) && (!to || date <= to))) return false;
      }
      return true;
    }).sort((a, b) => {
      if (query && a.score !== b.score) return b.score - a.score;
      if (sort === "oldest") return a.record.firstVisited - b.record.firstVisited;
      if (sort === "title") return a.record.title.localeCompare(b.record.title, "zh");
      return b.record.lastVisited - a.record.lastVisited;
    }).map(({record}) => record);
}
