import {uiText, uiHtml, currentLanguage} from "./i18n.js";
export const DEFAULT_SETTINGS = Object.freeze({
  paused: false,
  tabMemoryEnabled: false,
  captureDelay: 2,
  reminder: true,
  excludedDomains: ["mail.google.com", "outlook.live.com", "outlook.office.com"],
});

export function canonicalUrl(raw) {
  const url = new URL(raw);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error(uiText("仅支持 HTTP(S) 网页"));
  url.username = "";
  url.password = "";
  if (!/^#(?:!\/|\/)/.test(url.hash)) url.hash = "";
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
    } catch { throw new Error(uiHtml`域名格式不正确：${value}`); }
  }))];
}

export function cleanText(text = "") {
  return String(text).replace(/\r/g, "").split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n").trim();
}

export function summarize(text, description = "") {
  const content = cleanText(text);
  if (!content) return cleanText(description).slice(0, 280) || "已保存网页链接。此页面暂无可提取的正文。";
  const sentences = (content.match(/[^。！？.!?\n]+[。！？.!?]?/g) || []).map((s) => s.trim());
  const candidates = sentences.map((sentence, position) => ({sentence, position}))
    .filter(({sentence}) => sentence.length >= 20 && !/^(cookie|subscribe|sign in|log in|订阅|登录|接受.*cookie|版权)/i.test(sentence));
  if (!candidates.length) return content.slice(0, 280);
  // Extractive summary: selected text always comes from the stored body.
  const frequencies = new Map();
  const terms = (s) => normalizeSearch(s).match(/[a-z]{3,}|[\u3400-\u9fff]{2}/g) || [];
  for (const {sentence} of candidates.slice(0, 120)) {
    for (const term of new Set(terms(sentence))) frequencies.set(term, (frequencies.get(term) || 0) + 1);
  }
  const ranked = candidates.slice(0, 120).map((item) => ({...item, score:
    terms(item.sentence).reduce((n, t) => n + Math.min(frequencies.get(t) || 0, 4), 0) / Math.sqrt(item.sentence.length)
    + (item.position < 4 ? 2 : 0) + (/因此|关键|建议|需要|should|important|because|however/i.test(item.sentence) ? 1 : 0)}));
  const selected = [];
  for (const item of ranked.sort((a, b) => b.score - a.score)) {
    if (selected.some((old) => old.sentence === item.sentence)) continue;
    if (selected.length && selected.reduce((n, old) => n + old.sentence.length + 1, 0) + item.sentence.length > 280) continue;
    selected.push(item);
    if (selected.length >= 3) break;
  }
  return selected.sort((a, b) => a.position - b.position).map(({sentence}) => sentence).join(" ").slice(0, 280);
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
  const normalized = normalizeSearch(query).slice(0, 500);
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

const searchCache = new WeakMap();
function searchDocument(record) {
  let doc = searchCache.get(record);
  if (!doc) {
    const title = normalizeSearch(record.title);
    doc = {title, metadata: normalizeSearch(`${record.summary} ${record.url} ${(record.tags || []).join(" ")} ${(record.topics || []).join(" ")}`), body: normalizeSearch(record.text), titleWords: title.split(" ")};
    searchCache.set(record, doc);
  }
  return doc;
}
export function searchScore(record, query) {
  const tokens = searchTokens(query);
  if (!tokens.length) return 1;
  const {title, metadata, body, titleWords} = searchDocument(record);
  let score = 0;
  let matched = 0;
  const phrase = normalizeSearch(query);
  if (title.includes(phrase)) score += 30;
  if (body.includes(phrase)) score += 10;
  for (const token of tokens) {
    if (title.includes(token)) { score += 8; matched++; }
    else if (metadata.includes(token)) { score += 4; matched++; }
    else if (body.includes(token)) { score += 2; matched++; }
    else if (/^[a-z]{4,24}$/.test(token) && titleWords.some((w) => editDistance(token, w) <= 1)) {
      score += 3; matched++;
    }
  }
  // Short keyword queries require every term; a generic word must not swamp an unrelated qualifier.
  const shortLatin = tokens.length <= 3 && tokens.every((token) => /^[a-z0-9]+$/.test(token));
  return (shortLatin ? matched === tokens.length : matched / tokens.length >= 0.35) ? score : 0;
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
  // A tab gets one visit per document navigation, even if the page body changes.
  const navigationIds = existing?.navigationIds || (existing?.lastNavigation ? [existing.lastNavigation] : []);
  const sameNavigation = navigationIds.includes(capture.navigationId);
  const addVisit = !sameNavigation;
  const nextVisits = addVisit ? [...visits, now] : visits.length ? visits : [now];
  const transient = /^(loading[. …]*|加载中[. …]*|please wait[. …]*)$/i.test(text.trim()) || /^(sign in|log in|登录|访问受限|error|错误)/i.test(capture.title || "");
  const preserveBody = Boolean(existing?.text?.length >= 180 && (text.length < 180 || transient || (text.length < existing.text.length * 0.35 && existing.text.length > 1000)));
  const keep = (field, fallback = "") => preserveBody ? existing[field] || fallback : cleanText(capture[field]).slice(0, field === "title" ? 500 : 200) || fallback;
  const nextText = preserveBody ? existing.text : text;
  const nextDescription = capture.description || "";
  return {
    ...(existing?.tabMemory ? {tabMemory: existing.tabMemory} : {}),
    id: canonicalUrl(capture.url),
    url: canonicalUrl(capture.url),
    title: keep("title", new URL(capture.url).hostname),
    text: nextText,
    summary: preserveBody ? summarize(existing.text) : summarize(nextText, nextDescription),
    summarySource: nextText ? "body" : "description",
    topics: preserveBody ? existing.topics : inferTopics(capture.title || "", nextText),
    author: keep("author"),
    siteName: keep("siteName", new URL(capture.url).hostname),
    image: preserveBody ? existing.image || "" : safeImage(capture.image),
    firstVisited: existing?.firstVisited || now,
    lastVisited: addVisit || !existing ? now : existing.lastVisited,
    updatedAt: now,
    visits: nextVisits,
    lastNavigation: capture.navigationId,
    navigationIds: sameNavigation ? navigationIds : [...navigationIds, capture.navigationId].slice(-256),
    truncated: preserveBody ? existing.truncated || false : capture.truncated === true,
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

export function shouldShowReviewPrompt(state) {
  return Boolean(state && !state.dismissed && Number(state.recalls || 0) >= 2);
}

export function recordRecall(state) {
  const current = state && typeof state === "object" ? state : {};
  if (current.dismissed) return {recalls: Number(current.recalls || 0), dismissed: true};
  return {recalls: Number(current.recalls || 0) + 1, dismissed: false};
}

export function filterRecords(records, {query = "", view = "all", topic = "", from = "", to = "", sort = "recent", tabStatus = "all"} = {}) {
  const yesterday = yesterdayKey();
  return records.map((record) => ({record, score: searchScore(record, query)}))
    .filter(({record: r, score}) => {
      if (!score) return false;
      if (view === "tabs" && (!r.tabMemory || (tabStatus === "pending" && !r.tabMemory.pending) || (tabStatus === "done" && r.tabMemory.pending))) return false;
      if (view === "starred" && !r.starred) return false;
      if (view === "archive" ? !r.archived : view === "tabs" ? false : r.archived) return false;
      if (view === "yesterday" && !visitedOn(r, yesterday)) return false;
      if (topic && ![...(r.topics || []), ...(r.tags || [])].includes(topic)) return false;
      if (from || to) {
        const dates = (view === "tabs" ? [r.tabMemory.firstOpened, ...r.tabMemory.opens.map((item) => item.openedAt), r.tabMemory.lastOpened] : r.visits || [r.lastVisited]).map(localDateKey);
        if (!dates.some((date) => (!from || date >= from) && (!to || date <= to))) return false;
      }
      return true;
    }).sort((a, b) => {
      if (query && a.score !== b.score) return b.score - a.score;
      if (sort === "oldest") return (view === "tabs" ? a.record.tabMemory.firstOpened - b.record.tabMemory.firstOpened : a.record.firstVisited - b.record.firstVisited);
      if (sort === "title") return a.record.title.localeCompare(b.record.title, currentLanguage());
      return view === "tabs" ? b.record.tabMemory.lastOpened - a.record.tabMemory.lastOpened : b.record.lastVisited - a.record.lastVisited;
    }).map(({record}) => record);
}
