// Everything stays in this browser: the chapter in progress and narration already paid for in quota.
let opening;

function db() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("recap-studio", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("kv");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening;
}

async function run(mode, fn) {
  try {
    const d = await db();
    return await new Promise((resolve, reject) => {
      const tx = d.transaction("kv", mode);
      const req = fn(tx.objectStore("kv"));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } catch {
    return undefined; // private windows can block storage; the site still works for this visit
  }
}

export const get = (key) => run("readonly", (s) => s.get(key));
export const set = (key, value) => run("readwrite", (s) => s.put(value, key));
export const clearAudio = () => run("readwrite", (s) => s.delete(IDBKeyRange.bound("tts:", "tts:\uffff")));
