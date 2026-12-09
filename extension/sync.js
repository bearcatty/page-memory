import {canonicalUrl, mergeCapture} from "./core.js";
import {allPages, allDeleted, mutatePage} from "./db.js";

export const SYNC_API_BASE = "https://sync-api.shiye.app";
const STORAGE_KEY = "syncState";
const MAX_UPLOAD_TEXT = 32000;

export function createRandomState() {
  const arr = new Uint8Array(16);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function getSyncState() {
  const stored = (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY];
  if (!stored || typeof stored !== "object") {
    return {loggedIn: false, user: null, used: 0, quota: 100, lastSyncedAt: 0, skippedOverQuota: 0, lastError: ""};
  }
  return {
    loggedIn: Boolean(stored.token && stored.user),
    token: stored.token || "",
    user: stored.user || null,
    used: Number(stored.used || 0),
    quota: Number(stored.quota || 100),
    lastSyncedAt: Number(stored.lastSyncedAt || 0),
    skippedOverQuota: Number(stored.skippedOverQuota || 0),
    lastError: String(stored.lastError || ""),
  };
}

export function publicSyncState(state) {
  return {
    loggedIn: Boolean(state?.loggedIn),
    user: state?.user || null,
    used: Number(state?.used || 0),
    quota: Number(state?.quota || 100),
    lastSyncedAt: Number(state?.lastSyncedAt || 0),
    skippedOverQuota: Number(state?.skippedOverQuota || 0),
    lastError: String(state?.lastError || ""),
  };
}

export async function setSyncState(patch) {
  const current = (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY] || {};
  const next = {...current, ...patch};
  await chrome.storage.local.set({[STORAGE_KEY]: next});
  return getSyncState();
}

export function preparePageForSync(page) {
  return {
    id: page.id,
    url: page.url,
    title: String(page.title || page.url).slice(0, 500),
    siteName: String(page.siteName || "").slice(0, 120),
    host: String(page.host || "").slice(0, 120),
    author: String(page.author || "").slice(0, 120),
    summary: String(page.summary || "").slice(0, 1000),
    text: String(page.text || "").slice(0, MAX_UPLOAD_TEXT),
    tags: Array.isArray(page.tags) ? page.tags.slice(0, 20) : [],
    topics: Array.isArray(page.topics) ? page.topics.slice(0, 10) : [],
    starred: Boolean(page.starred),
    archived: Boolean(page.archived),
    captureStatus: page.captureStatus || (page.text ? "article" : "metadata"),
    firstVisited: Number(page.firstVisited || Date.now()),
    lastVisited: Number(page.lastVisited || page.firstVisited || Date.now()),
    updatedAt: Number(page.updatedAt || page.lastVisited || page.firstVisited || Date.now()),
  };
}

export function mergeRemotePageIntoLocal(existing, remote) {
  const safeUrl = canonicalUrl(remote.url);
  if (!existing) {
    const base = mergeCapture(undefined, {
      url: safeUrl,
      title: remote.title || safeUrl,
      text: remote.text || "",
      author: remote.author || "",
      siteName: remote.siteName || "",
    }, remote.firstVisited || remote.lastVisited || Date.now());
    return {
      ...base,
      summary: remote.summary || base.summary,
      tags: Array.isArray(remote.tags) ? remote.tags : [],
      topics: Array.isArray(remote.topics) && remote.topics.length ? remote.topics : base.topics,
      starred: Boolean(remote.starred),
      archived: Boolean(remote.archived),
      captureStatus: remote.captureStatus || base.captureStatus,
      firstVisited: Math.min(base.firstVisited, remote.firstVisited || base.firstVisited),
      lastVisited: Math.max(base.lastVisited, remote.lastVisited || base.lastVisited),
      updatedAt: remote.updatedAt || Date.now(),
    };
  }
  const localUpdated = Number(existing.updatedAt || existing.lastVisited || existing.firstVisited || 0);
  const remoteUpdated = Number(remote.updatedAt || remote.lastVisited || remote.firstVisited || 0);
  const remoteWins = remoteUpdated >= localUpdated;
  const bestText = (remote.text || "").length > (existing.text || "").length ? remote.text : existing.text;
  return {
    ...existing,
    title: remoteWins && remote.title ? remote.title : existing.title,
    text: bestText,
    summary: (remoteWins && remote.summary) ? remote.summary : existing.summary,
    tags: remoteWins && Array.isArray(remote.tags) ? remote.tags : existing.tags,
    topics: remoteWins && Array.isArray(remote.topics) && remote.topics.length ? remote.topics : existing.topics,
    starred: remoteWins ? Boolean(remote.starred) : Boolean(existing.starred),
    archived: remoteWins ? Boolean(remote.archived) : Boolean(existing.archived),
    captureStatus: bestText ? "article" : (remote.captureStatus || existing.captureStatus),
    firstVisited: Math.min(existing.firstVisited || remoteUpdated, remote.firstVisited || existing.firstVisited || remoteUpdated),
    lastVisited: Math.max(existing.lastVisited || 0, remote.lastVisited || 0),
    updatedAt: Math.max(localUpdated, remoteUpdated),
  };
}

export async function pollLoginOnce(state, fetcher = fetch) {
  const res = await fetcher(`${SYNC_API_BASE}/auth/poll?state=${encodeURIComponent(state)}`, {
    method: "GET",
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (data.status === "ready" && data.token && data.user) {
    await setSyncState({
      token: data.token,
      user: data.user,
      quota: Number(data.user.quota || 100),
      lastSyncedAt: 0,
      lastError: "",
    });
    return {status: "ready", user: data.user};
  }
  return {status: data.status || "pending"};
}

export async function runCloudSync(fetcher = fetch) {
  const state = await getSyncState();
  if (!state.loggedIn || !state.token) return {ok: true, skipped: "logged_out", state: publicSyncState(state)};

  const [pages, deleted] = await Promise.all([allPages(), allDeleted()]);
  const since = state.lastSyncedAt || 0;
  // On first sync (since===0), send top 120 pages (starred first, then newest); on incremental sync, send changed pages
  const eligible = since === 0
    ? [...pages].sort((a, b) => (b.starred ? 1 : 0) - (a.starred ? 1 : 0) || (b.lastVisited || 0) - (a.lastVisited || 0)).slice(0, 120)
    : pages.filter((p) => Number(p.updatedAt || p.lastVisited || p.firstVisited || 0) > since).slice(0, 120);
  const deletions = deleted
    .filter((d) => typeof d?.id === "string" && /^https?:\/\//i.test(d.id) && Number(d.deletedAt || 0) > since)
    .slice(0, 120)
    .map((d) => ({id: d.id, deletedAt: Number(d.deletedAt || Date.now())}));

  const res = await fetcher(`${SYNC_API_BASE}/api/sync`, {
    method: "POST",
    headers: {"Content-Type": "application/json", Authorization: `Bearer ${state.token}`},
    body: JSON.stringify({
      since,
      changes: eligible.map(preparePageForSync),
      deletions,
    }),
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });

  if (res.status === 401) {
    const cleared = await setSyncState({token: "", user: null, lastSyncedAt: 0, lastError: "session_expired"});
    return {ok: false, error: "session_expired", state: publicSyncState(cleared)};
  }
  if (!res.ok) {
    const failed = await setSyncState({lastError: `HTTP ${res.status}`});
    return {ok: false, error: `HTTP ${res.status}`, state: publicSyncState(failed)};
  }

  const data = await res.json();
  let applied = 0;
  for (const del of data.deletions || []) {
    if (!del?.id) continue;
    await mutatePage(del.id, (existing) => {
      if (!existing) return null;
      const localUpdated = Number(existing.updatedAt || existing.lastVisited || 0);
      return Number(del.deletedAt || 0) >= localUpdated ? null : existing;
    }, {explicit: false}).catch(() => {});
  }
  for (const remote of data.pages || []) {
    if (!remote?.id || !remote?.url) continue;
    await mutatePage(remote.id, (existing) => mergeRemotePageIntoLocal(existing, remote), {explicit: true}).catch(() => {});
    applied++;
  }

  const updated = await setSyncState({
    lastSyncedAt: Number(data.serverTime || Date.now()),
    used: Number(data.used || 0),
    quota: Number(data.quota || 100),
    skippedOverQuota: Number(data.skippedOverQuota || 0),
    lastError: "",
  });
  return {ok: true, applied, state: publicSyncState(updated)};
}

export async function logoutCloudSync(fetcher = fetch) {
  const state = await getSyncState();
  if (state.token) {
    await fetcher(`${SYNC_API_BASE}/api/logout`, {
      method: "POST",
      headers: {Authorization: `Bearer ${state.token}`},
      credentials: "omit",
      referrerPolicy: "no-referrer",
    }).catch(() => {});
  }
  await chrome.storage.local.remove(STORAGE_KEY);
  return publicSyncState(await getSyncState());
}
