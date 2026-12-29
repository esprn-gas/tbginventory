// The only file that touches browser storage. For a server, replace this class with one that calls your REST API.
class BrowserStorageAdapter {
  async get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }
  async set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } }
  #db() {
    return this.db ??= new Promise((ok, no) => {
      const r = indexedDB.open('bgh-inventory', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('audit', { autoIncrement: true });
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
  }
  async append(entry) {
    const db = await this.#db();
    return new Promise((ok, no) => { const t = db.transaction('audit', 'readwrite'); t.objectStore('audit').add(entry); t.oncomplete = ok; t.onerror = () => no(t.error); });
  }
  async list() {
    const db = await this.#db();
    return new Promise((ok, no) => { const r = db.transaction('audit').objectStore('audit').getAll(); r.onsuccess = () => ok(r.result.reverse()); r.onerror = () => no(r.error); });
  }
}
export const store = new BrowserStorageAdapter();
