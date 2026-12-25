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
    /** What Drive holds for this person: [{path, sha256, size}] (no file contents). */
    async list() { // months this browser already has are not sent again
      const kept = (await cacheGetAll(prefix + '#month:'));
      const known = {}; for (const [k, v] of kept) known[k] = v.rev;
      const j = await post({ action: 'list', known });
      if (!j.revs) return { files: j.files || [], folderUrl: j.folderUrl }; // older script
      const put = [], drop = [];
      for (const [k, m] of Object.entries(j.months || {})) { kept.set(k, m); put.push([prefix + '#month:' + k, m]); }
      for (const k of [...kept.keys()]) if (!(k in j.revs)) { kept.delete(k); drop.push(prefix + '#month:' + k); }
      if (put.length) await cachePut(put); if (drop.length) await cacheDel(drop);
      return { files: [...kept.values()].flatMap((m) => m.files), folderUrl: j.folderUrl, monthsSent: Object.keys(j.months || {}).length };
    },
    /** Files this browser kept from earlier visits (same content as in Drive). */
    async fromCache(entries) {
      const cached = await cacheGetAll(prefix), out = new Map();
      for (const f of entries) { const c = cached.get(f.path); if (c && c.sha256 === f.sha256) out.set(f.path, asFile(f.path, c.bytes)); }
      const keep = new Set(entries.map((f) => f.path));
      const stale = [...cached.keys()].filter((p) => !p.startsWith('#month:') && !keep.has(p)).map((p) => prefix + p);
      if (stale.length) await cacheDel(stale);
      return out;
    },
    /** Downloads files from Drive (batches of ~8 MB) and keeps a copy in this browser. */
    async fetch(entries, onProgress = () => {}) {
      const out = new Map(); let done = 0;
      for (let i = 0; i < entries.length;) {
        const batch = []; let size = 0;
        while (i < entries.length && (batch.length === 0 || size + (entries[i].size || 0) < 8e6)) { size += entries[i].size || 0; batch.push(entries[i++].path); }
        const j = await post({ action: 'get', paths: batch });
        const put = [];
        for (const g of j.files || []) { const bytes = fromB64(g.data); out.set(g.path, asFile(g.path, bytes)); put.push([prefix + g.path, { sha256: g.sha256, bytes }]); }
        if (j.gone?.length) await cacheDel(j.gone.map((p) => prefix + p));
        await cachePut(put); done += batch.length; onProgress(done, entries.length);
      }
      return out;
    },
    async getPulses() { return (await post({ action: 'getPulse' })).pulses || []; },
    async getState() { return (await post({ action: 'getState' })).state; },
    async putState(state) { await post({ action: 'putState', state }); },
    // record-everything recordings (SPEC §15) live as data documents; finished sessions go in like the laptop's files
    async docList(prefix) { return (await post({ action: 'docList', prefix })).keys || []; },
    async docGet(key) { return (await post({ action: 'docGet', key })).doc ?? null; },
    async docPut(key, doc) { await post({ action: 'docPut', key, doc }); },
    async put(files) { return (await post({ action: 'put', files })).results || []; },
  };
}
