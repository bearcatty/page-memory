import {canonicalUrl, cleanText} from "./core.js";

export const MAX_TAB_OPENS = 32;
export function safeTabUrl(raw) {
  try { return canonicalUrl(raw); } catch { return null; }
}
export function normalizeTabMemory(value) {
  if (!value || !Number.isFinite(value.firstOpened) || !Number.isFinite(value.lastOpened) || value.firstOpened <= 0 || value.lastOpened < value.firstOpened || value.lastOpened >= 8640000000000000) return undefined;
  const opens = (Array.isArray(value.opens) ? value.opens : []).filter((item) => item && typeof item.eventId === "string" && Number.isFinite(item.openedAt) && item.openedAt >= value.firstOpened && item.openedAt <= value.lastOpened).slice(-MAX_TAB_OPENS).map((item) => {
    const source = safeTabUrl(item.source?.url);
    return {eventId: item.eventId.slice(0, 160), openedAt: item.openedAt, timeSource: item.timeSource === "observed" ? "observed" : "opened", source: source ? {url: source, title: cleanText(item.source.title).slice(0, 500), kind: "opener"} : null};
  });
  return {firstOpened: value.firstOpened, lastOpened: value.lastOpened, pending: value.pending !== false, openCount: Math.max(opens.length, Number.isSafeInteger(value.openCount) && value.openCount > 0 ? value.openCount : opens.length), opens};
}
export function mergeTabMetadata(existing, {url: raw, title, eventId, openedAt, source = null, newOpen = true, timeSource = "opened"}, now = Date.now()) {
  const url = canonicalUrl(raw);
  const base = existing || {id: url, url, title: cleanText(title).slice(0, 500) || new URL(url).hostname, text: "", summary: "", summarySource: "body", topics: [], author: "", siteName: new URL(url).hostname, image: "", firstVisited: openedAt, lastVisited: openedAt, visits: [], navigationIds: [], tags: [], archived: false, starred: false, captureStatus: "link", wordCount: 0};
  const memory = existing?.tabMemory;
  const seen = memory?.opens.some((item) => item.eventId === eventId);
  const append = !seen && (newOpen || !memory);
  const opens = append ? [...(memory?.opens || []), {eventId, openedAt, source, timeSource}].slice(-MAX_TAB_OPENS) : (memory?.opens || []).map(item => item.eventId === eventId && !item.source && source ? {...item, source} : item);
  return {...base,
    // Metadata never displaces a captured article, its title, tags or archive.
    title: base.text ? base.title : cleanText(title).slice(0, 500) || base.title,
    lastVisited: base.text ? base.lastVisited : Math.max(base.lastVisited, openedAt),
    updatedAt: now,
    tabMemory: {firstOpened: Math.min(memory?.firstOpened ?? openedAt, openedAt), lastOpened: Math.max(memory?.lastOpened ?? openedAt, openedAt), pending: memory?.pending !== false, openCount: (memory?.openCount || 0) + (append ? 1 : 0), opens},
  };
}
export function removeRedirectEvent(record, eventId) {
  if (!record?.tabMemory?.opens.some((item) => item.eventId === eventId)) return record;
  const opens = record.tabMemory.opens.filter((item) => item.eventId !== eventId);
  if (!opens.length && !record.text && !record.tags?.length && !record.starred && !record.archived) return null;
  if (!opens.length) { const {tabMemory, ...rest} = record; return rest; }
  return {...record, tabMemory: {...record.tabMemory, opens, openCount: Math.max(opens.length, record.tabMemory.openCount - 1), firstOpened: record.tabMemory.openCount > record.tabMemory.opens.length ? record.tabMemory.firstOpened : Math.min(...opens.map((item) => item.openedAt)), lastOpened: Math.max(...opens.map((item) => item.openedAt))}};
}

// Distinguish a new document from redirects within its loading phase. Keep a
// pending navigation across title-only events, which often arrive before URL.
export function tabObservation(previous, tab, info, {url, source, explicit = false, eventId, now}) {
  if (previous && info.status === "loading" && url === previous.url && previous.ready) {
    return {deferred: true, state: {...previous, nextNavigation: true, ready: false}};
  }
  const navigation = Boolean(previous && (previous.ready || previous.nextNavigation));
  const newOpen = explicit || !previous || (url !== previous.url && navigation) || (previous.nextNavigation && info.status === "complete");
  const state = {url, title: (tab.title || "").slice(0, 500), eventId: newOpen ? eventId : previous.eventId,
    openedAt: newOpen ? now : previous.openedAt, source: newOpen && previous && url !== previous.url ? null : source, sourceEligible: newOpen && previous && url !== previous.url ? false : previous?.sourceEligible !== false, timeSource: newOpen ? info.snapshot ? "observed" : "opened" : previous.timeSource, ready: tab.status === "complete",
    nextNavigation: Boolean(previous?.nextNavigation && !newOpen && url === previous.url && info.status !== "complete")};
  return {deferred: false, state, newOpen, from: previous && url !== previous.url && !newOpen ? previous.url : null};
}

export async function tabStopKey(url) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalUrl(url)));
  return `sha256:${[...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, "0")).join("")}`;
}
