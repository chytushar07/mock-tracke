// Sends files to the owner's Apps Script uploader (apps-script/Code.gs): no Google sign-in for anyone.
// Same interface as drive.js createDriveSync, so app.js can use either.
import { sha256Hex } from './drive.js';

const b64 = async (file) => { const u = new Uint8Array(await file.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };

export function createScriptSync({ url, profile, code, onStatus = () => {} }) {
  let folder = null, known = 0, ok = false;
  const hashes = new Map(); // "path|size|mtime" -> sha256, so unchanged files are not hashed again
  async function post(body) {
    // text/plain keeps this a "simple" request: Apps Script cannot answer a CORS preflight
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ name: profile, code, ...body }) });
    if (!r.ok) throw new Error(`uploader answered ${r.status}`);
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || 'uploader refused');
    return j;
  }
  return {
    kind: 'script',
    get connected() { return ok; },
    async connect() { const j = await post({ action: 'have', files: [] }); folder = j.folderUrl || null; ok = true; onStatus({ state: 'connected' }); },
    async sync(entries) {
      const res = { uploaded: 0, updated: 0, skipped: 0, failed: 0, errors: [] };
      for (const e of entries) { const k = `${e.path}|${e.file.size}|${e.file.lastModified}`; if (!hashes.has(k)) hashes.set(k, await sha256Hex(e.file)); e.hash = hashes.get(k); }
      const have = {};
      for (let i = 0; i < entries.length; i += 300) {
        const j = await post({ action: 'have', files: entries.slice(i, i + 300).map((e) => ({ path: e.path, sha256: e.hash })) });
        Object.assign(have, j.have || {}); folder = j.folderUrl || folder; ok = true;
      }
      const todo = entries.filter((e) => !have[e.path]); res.skipped = entries.length - todo.length;
      onStatus({ state: 'checked', total: entries.length, have: res.skipped });
      // bundles of up to 10 files / ~6 MB: the Drive log is written once per bundle
      let n = 0;
      for (let i = 0; i < todo.length;) {
        const batch = []; let size = 0;
        while (i < todo.length && batch.length < 10 && (batch.length === 0 || size + todo[i].file.size < 6e6)) { size += todo[i].file.size; batch.push(todo[i++]); }
        try {
          const files = []; for (const e of batch) files.push({ path: e.path, sha256: e.hash, data: await b64(e.file) });
          const j = await post({ action: 'put', files });
          for (const e of batch) {
            const r = j.results?.[e.path] || {};
            onStatus({ state: 'file', path: e.path, result: r.result || 'new', error: r.error || null });
            if (r.error) { res.failed++; res.errors.push(`${e.path}: ${r.error}`); } else if (r.result === 'updated') res.updated++; else if (r.result === 'skipped') res.skipped++; else res.uploaded++;
          }
        } catch (err) { for (const e of batch) onStatus({ state: 'file', path: e.path, error: err.message }); res.failed += batch.length; res.errors.push(`${batch[0].path}: ${err.message}`); if (/passcode/.test(err.message)) break; }
        n += batch.length; onStatus({ state: 'syncing', done: n, total: todo.length });
      }
      known = res.skipped + res.uploaded + res.updated;
      onStatus({ state: 'done', ...res, files: known, at: new Date() });
      return res;
    },
    stats() { return { files: known }; },
    folderUrl() { return folder; },
  };
}
