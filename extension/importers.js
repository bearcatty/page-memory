import {canonicalUrl} from "./core.js";
import {mergeTabMetadata} from "./tab-memory.js";

const MAX_IMPORT_ITEMS = 10000;

function decodeHtmlEntities(text = "") {
  return String(text)
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#(?:39|x27);|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
    })
    .replace(/\s+/g, " ")
    .trim();
}

function buildImportedRecord(rawUrl, rawTitle, timestamp, index) {
  let url;
  try {
    url = canonicalUrl(rawUrl);
  } catch {
    return null;
  }
  const title = (String(rawTitle || "").trim() || url).slice(0, 300);
  const ts = Number.isFinite(timestamp) && timestamp > 0 && timestamp < 8640000000000000 ? timestamp : Date.now();
  return mergeTabMetadata(
    undefined,
    {url, title, eventId: `import-${ts}-${index}`, openedAt: ts, source: null, newOpen: true, timeSource: "snapshot"},
    ts,
  );
}

export function parseOneTabText(raw, now = Date.now()) {
  const lines = String(raw || "").split(/\r?\n/);
  const byId = new Map();
  let index = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let urlPart = trimmed;
    let titlePart = "";
    const pipe = trimmed.indexOf("|");
    if (pipe > 0) {
      urlPart = trimmed.slice(0, pipe).trim();
      titlePart = trimmed.slice(pipe + 1).trim();
    } else {
      const space = trimmed.search(/\s/);
      if (space > 0) {
        urlPart = trimmed.slice(0, space).trim();
        titlePart = trimmed.slice(space + 1).trim();
      }
    }
    if (!/^https?:\/\//i.test(urlPart)) continue;
    const record = buildImportedRecord(urlPart, titlePart, now, index++);
    if (record && !byId.has(record.id)) {
      byId.set(record.id, record);
      if (byId.size >= MAX_IMPORT_ITEMS) break;
    }
  }
  return [...byId.values()];
}

export function parseBookmarksHtml(raw, now = Date.now()) {
  const html = String(raw || "");
  const byId = new Map();
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  let index = 0;
  while ((match = anchorRe.exec(html)) !== null) {
    const attrs = match[1] || "";
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const rawUrl = decodeHtmlEntities(hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? "");
    if (!/^https?:\/\//i.test(rawUrl)) continue;
    const addDateMatch = /\badd_date\s*=\s*(?:"(\d+)"|'(\d+)'|(\d+))/i.exec(attrs);
    const rawSec = Number(addDateMatch?.[1] ?? addDateMatch?.[2] ?? addDateMatch?.[3] ?? "");
    // Chrome exports ADD_DATE in Unix seconds; guard against ms or bogus future values
    let ts = now;
    if (Number.isFinite(rawSec) && rawSec > 0) {
      const candidate = rawSec > 1e12 ? rawSec : rawSec * 1000;
      if (candidate > 946684800000 && candidate <= now + 86400000) ts = candidate;
    }
    const rawTitle = decodeHtmlEntities((match[2] || "").replace(/<[^>]+>/g, " "));
    const record = buildImportedRecord(rawUrl, rawTitle, ts, index++);
    if (record && !byId.has(record.id)) {
      byId.set(record.id, record);
      if (byId.size >= MAX_IMPORT_ITEMS) break;
    }
  }
  return [...byId.values()];
}

export function detectExternalImportFormat(raw, fileName = "") {
  const name = String(fileName || "").toLowerCase();
  const trimmed = String(raw || "").trimStart();
  if (name.endsWith(".json") || trimmed.startsWith("{")) return "shiye-json";
  if (name.endsWith(".html") || name.endsWith(".htm") || /<!doctype\s+netscape-bookmark-file|<a\s+[^>]*href=/i.test(trimmed.slice(0, 4096))) {
    return "bookmarks-html";
  }
  if (name.endsWith(".txt") || /^https?:\/\//im.test(trimmed)) return "onetab-text";
  return "unknown";
}
