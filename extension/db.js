import {mergeTabMetadata, removeRedirectEvent} from "./tab-memory.js";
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
    request.onblocked = () => { connection = undefined; reject(new Error("请关闭旧版拾页页面，然后重新打开")); };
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
export async function mutatePage(id, change, {capture = false, explicit = false} = {}) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["pages", "deleted"], "readwrite");
    const pages = tx.objectStore("pages"), deleted = tx.objectStore("deleted");
    let result;
    const denied = deleted.get(id);
    denied.onsuccess = () => {
      if (capture && denied.result && !explicit) { result = null; return; }
      const request = pages.get(id);
      request.onsuccess = () => {
        try {
          result = change(request.result);
          if (result === null) { pages.delete(id); deleted.put({id, deletedAt: Date.now()}); }
          else { pages.put(result); if (explicit) deleted.delete(id); }
        } catch (error) { reject(error); tx.abort(); }
      };
    };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("保存已取消"));
  });
}
export async function importPages(records) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["pages", "deleted"], "readwrite");
    const store = tx.objectStore("pages");
    let added = 0;
    for (const record of records) {
      const request = store.get(record.id);
      request.onsuccess = () => {
        if (!request.result) { store.put(record); tx.objectStore("deleted").delete(record.id); added++; }
      };
    }
    tx.oncomplete = () => resolve(added);
    tx.onerror = () => reject(tx.error);
  });
}
export async function deleteAllPages() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["pages", "deleted"], "readwrite");
    const pages = tx.objectStore("pages"), deleted = tx.objectStore("deleted");
    const keys = pages.getAllKeys();
    keys.onsuccess = () => {
      for (const id of keys.result) deleted.put({id, deletedAt: Date.now()});
      pages.clear();
    };
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

// A provisional redirect and its final URL move in one transaction. A tombstone
// blocks either end; other opens, captured text and organization survive.
export async function saveTabMetadata(event, {from = null, explicit = false} = {}) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["pages", "deleted"], "readwrite");
    const pages = tx.objectStore("pages"), deleted = tx.objectStore("deleted");
    let result = null;
    const blocked = deleted.get(event.url);
    blocked.onsuccess = () => {
      if (blocked.result && !explicit) return;
      const oldBlock = from ? deleted.get(from) : null;
      function save() {
        if (oldBlock?.result && !explicit) return;
        const current = pages.get(event.url);
        current.onsuccess = () => {
          result = mergeTabMetadata(current.result, event);
          pages.put(result);
          if (explicit) deleted.delete(event.url);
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
      if (oldBlock) oldBlock.onsuccess = save; else save();
    };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("标签保存已取消"));
  });
}
