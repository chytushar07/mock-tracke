// Drive is the record: the dashboard fills itself from the owner's Apps Script (apps-script/Code.gs).
// The browser only keeps a temporary copy (IndexedDB, per person) so each visit downloads just the new files.
const DB = 'mocktracker-drive';
const open = () => new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function cacheGetAll(prefix) {
  const d = await open();
  return new Promise((res) => {
    const out = new Map(); const q = d.transaction('files').objectStore('files').openCursor(IDBKeyRange.bound(prefix, prefix + '￿'));
    q.onsuccess = () => { const c = q.result; if (!c) return res(out); out.set(c.key.slice(prefix.length), c.value); c.continue(); };
    q.onerror = () => res(out);
  });
}
async function cachePut(entries) { const d = await open(); await new Promise((res) => { const t = d.transaction('files', 'readwrite'); for (const [k, v] of entries) t.objectStore('files').put(v, k); t.oncomplete = res; t.onerror = res; }); }
async function cacheDel(keys) { const d = await open(); await new Promise((res) => { const t = d.transaction('files', 'readwrite'); for (const k of keys) t.objectStore('files').delete(k); t.oncomplete = res; t.onerror = res; }); }
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const asFile = (path, bytes) => new File([bytes], path.split('/').pop(), { type: path.endsWith('.png') ? 'image/png' : 'application/json' });

export function createDriveStore({ url, profile, code }) {
  const prefix = profile + ':';
  async function post(body) {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ name: profile, code, ...body }) });
    if (!r.ok) throw new Error(`Drive answered ${r.status}`);
    const j = await r.json(); if (!j.ok) throw new Error(j.error || 'Drive refused');
    return j;
  }
  return {
    /** Every recording of this person in Drive, as File objects for the dashboard. */
    async loadFiles(onProgress = () => {}) {
      const { files, folderUrl } = await post({ action: 'list' });
      const wanted = files.filter((f) => /\.(png|json)$/i.test(f.path) && !/-answer\.png$/i.test(f.path));
      const cached = await cacheGetAll(prefix);
      const out = [], need = [];
      for (const f of wanted) { const c = cached.get(f.path); if (c && c.sha256 === f.sha256) out.push(asFile(f.path, c.bytes)); else need.push(f); }
      const stale = [...cached.keys()].filter((p) => !wanted.some((f) => f.path === p)).map((p) => prefix + p);
      let done = 0;
      for (let i = 0; i < need.length;) { // batches of about 8 MB
        const batch = []; let size = 0;
        while (i < need.length && (batch.length === 0 || size + (need[i].size || 0) < 8e6)) { size += need[i].size || 0; batch.push(need[i++].path); }
        const j = await post({ action: 'get', paths: batch });
        const put = [];
        for (const g of j.files || []) { const bytes = fromB64(g.data); out.push(asFile(g.path, bytes)); put.push([prefix + g.path, { sha256: g.sha256, bytes }]); }
        for (const p of j.gone || []) stale.push(prefix + p);
        await cachePut(put); done += batch.length; onProgress(done, need.length);
      }
      if (stale.length) await cacheDel(stale);
      return { files: out, fromDrive: need.length, fromCache: out.length - need.length, folderUrl };
    },
    async getState() { return (await post({ action: 'getState' })).state; },
    async putState(state) { await post({ action: 'putState', state }); },
  };
}
