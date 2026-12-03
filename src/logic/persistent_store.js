// A small key-value store in IndexedDB that survives page reloads. IndexedDB is
// used rather than localStorage because dropped glTF files easily exceed the
// ~5 MB quota localStorage imposes.

const DB_NAME = "gltf-sample-viewer";
// Named for its first use; it holds every persisted value, not only assets.
const STORE_NAME = "dropped-assets";

function openDb() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => {
            request.result.createObjectStore(STORE_NAME);
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

/**
 * Stores a structured-cloneable value under a key.
 * @param {string} key
 * @param {unknown} value
 */
export async function putPersisted(key, value) {
    const db = await openDb();
    await new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readwrite");
        transaction.objectStore(STORE_NAME).put(value, key);
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error);
    });
    db.close();
}

/**
 * Returns the value stored under a key, or undefined when there is none.
 * @param {string} key
 */
export async function getPersisted(key) {
    const db = await openDb();
    const value = await new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readonly");
        const request = transaction.objectStore(STORE_NAME).get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    db.close();
    return value;
}
