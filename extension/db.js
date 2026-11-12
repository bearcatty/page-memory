let connection;
export function openDatabase() {
  if (!connection) connection = new Promise((resolve, reject) => {
    const request = indexedDB.open("page-memory", 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore("pages", {keyPath: "id"});
      store.createIndex("lastVisited", "lastVisited");
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); connection = undefined; };
      resolve(db);
    };
    request.onerror = () => { connection = undefined; reject(request.error); };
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

export async function mutatePage(id, change) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("pages", "readwrite");
    const store = tx.objectStore("pages");
    let result;
    const request = store.get(id);
    request.onsuccess = () => {
      try {
        result = change(request.result);
        if (result === null) store.delete(id);
        else store.put(result);
      } catch (error) { reject(error); tx.abort(); }
    };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("保存已取消"));
  });
}

export async function importPages(records) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("pages", "readwrite");
    for (const record of records) tx.objectStore("pages").put(record);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
