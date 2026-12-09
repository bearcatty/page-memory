import {uiText, uiHtml} from "./i18n.js";
import {mergeTabMetadata, removeRedirectEvent, tabStopKey} from "./tab-memory.js";
let connection;
export function openDatabase() {
  if (!connection) connection = new Promise((resolve, reject) => {
    const request = indexedDB.open("page-memory", 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("pages")) {
        const store = db.createObjectStore("pages", {keyPath: "id"});
        store.createIndex("lastVisited", "lastVisited");
      }
      if (!db.objectStoreNames.contains("deleted")) db.createObjectStore("deleted", {keyPath: "id"});
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); connection = undefined; };
      resolve(db);
    };
    request.onerror = () => { connection = undefined; reject(request.error); };
    request.onblocked = () => { connection = undefined; reject(new Error(uiText("请关闭旧版拾页页面，然后重新打开"))); };
  });
  return connection;
}
export async function allPages() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("pages").objectStore("pages").getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function allDeleted() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("deleted").objectStore("deleted").getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function mutatePage(id, change, {capture = false, explicit = false} = {}) {
  const db = await openDatabase();
  const stopKey = await tabStopKey(id);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["pages", "deleted"], "readwrite");
    const pages = tx.objectStore("pages"), deleted = tx.objectStore("deleted");
    let result;
    const denied = deleted.get(id);
    const stopped = deleted.get(stopKey);
    stopped.onsuccess = () => {
      if (capture && (denied.result || stopped.result) && !explicit) { result = null; return; }
      const request = pages.get(id);
      request.onsuccess = () => {
        try {
          result = change(request.result);
          if (result === null) { pages.delete(id); deleted.put({id, deletedAt: Date.now()}); }
          else { pages.put(result); if (explicit) { deleted.delete(id); deleted.delete(stopKey); } }
        } catch (error) { reject(error); tx.abort(); }
      };
    };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error(uiText("保存已取消")));
  });
}
export async function importPages(records) {
  const stopKeys = await Promise.all(records.map(record => tabStopKey(record.id)));
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["pages", "deleted"], "readwrite");
    const store = tx.objectStore("pages");
    let added = 0;
    for (const [index, record] of records.entries()) {
      const request = store.get(record.id);
      request.onsuccess = () => {
        if (!request.result) { store.put(record); tx.objectStore("deleted").delete(record.id); tx.objectStore("deleted").delete(stopKeys[index]); added++; }
      };
    }
    tx.oncomplete = () => resolve(added);
    tx.onerror = () => reject(tx.error);
  });
}
export async function deleteAllPages(openUrls = []) {
  const stops = await Promise.all([...new Set(openUrls)].map(tabStopKey));
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["pages", "deleted"], "readwrite");
    const pages = tx.objectStore("pages"), deleted = tx.objectStore("deleted");
    const keys = pages.getAllKeys();
    keys.onsuccess = () => {
      for (const id of [...keys.result, ...stops]) deleted.put({id, deletedAt: Date.now()});
      pages.clear();
    };
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

// A provisional redirect and its final URL move in one transaction. A tombstone
// blocks either end; other opens, captured text and organization survive.
export async function saveTabMetadata(event, {from = null, explicit = false} = {}) {
  const targetStop = await tabStopKey(event.url);
  const fromStop = from ? await tabStopKey(from) : null;
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["pages", "deleted"], "readwrite");
    const pages = tx.objectStore("pages"), deleted = tx.objectStore("deleted");
    let result = null, pending = 0, blocked = false;
    const keys = [...new Set([event.url, targetStop, from, fromStop].filter(Boolean))];
    function save() {
      if (blocked && !explicit) return;
      const current = pages.get(event.url);
      current.onsuccess = () => {
        result = mergeTabMetadata(current.result, event);
        pages.put(result);
        if (explicit) { deleted.delete(event.url); deleted.delete(targetStop); }
        if (from && from !== event.url) {
          const previous = pages.get(from);
          previous.onsuccess = () => {
            if (!previous.result) return;
            const next = removeRedirectEvent(previous.result, event.eventId);
            if (next) pages.put(next); else pages.delete(from);
          };
        }
      };
    }
    pending = keys.length;
    for (const key of keys) {
      const request = deleted.get(key);
      request.onsuccess = () => { blocked ||= Boolean(request.result); if (--pending === 0) save(); };
    }
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error(uiText("标签保存已取消")));
  });
}
