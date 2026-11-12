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
    tx.objectStore("pages").clear();
    tx.objectStore("deleted").clear();
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
