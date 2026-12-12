// Google Drive backup for the GitHub-hosted dashboard. Free: Drive API + Google sign-in, scope drive.file
// (the site can only see files it created). Mirrors the local MockTracker folder into Drive/MockTracker:
// - a file is identified by the SHA-256 of its bytes: identical content is never uploaded twice (even renamed)
// - a path whose content changed is updated in place; Drive keeps the old revision (keepRevisionForever)
// - Drive/MockTracker/sync-index.json records every path, hash, Drive id and version history
const API = 'https://www.googleapis.com/drive/v3';
const UP = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';
const ROOT_NAME = 'MockTracker';
const INDEX_NAME = 'sync-index.json';

export async function sha256Hex(blob) {
  const h = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = () => res(); s.onerror = () => rej(new Error('Could not load Google sign-in'));
    document.head.appendChild(s);
  });
}

export function createDriveSync({ clientId, profile = null, okKey = 'mt-drive-ok', onStatus = () => {} }) {
  let token = null, tokenExp = 0, tokenClient = null, rootId = null, indexId = null;
  let index = { v: 1, files: {}, byHash: {} };
  const folders = new Map(); // relative folder path -> Drive id

  async function ensureClient() {
    await loadGis();
    if (!tokenClient) tokenClient = window.google.accounts.oauth2.initTokenClient({ client_id: clientId, scope: 'https://www.googleapis.com/auth/drive.file', callback: () => {} });
  }
  /** interactive=true only from a click (Google shows its consent popup). */
  function getToken(interactive) {
    if (token && Date.now() < tokenExp - 60000) return Promise.resolve(token);
    return ensureClient().then(() => new Promise((res, rej) => {
      tokenClient.callback = (r) => {
        if (r.error || !r.access_token) return rej(new Error(r.error_description || r.error || 'Google sign-in failed'));
        token = r.access_token; tokenExp = Date.now() + (Number(r.expires_in) || 3600) * 1000;
        try { localStorage.setItem(okKey, '1'); } catch { /* ignore */ }
        res(token);
      };
      tokenClient.error_callback = (e) => rej(new Error(e?.type === 'popup_closed' ? 'Sign-in window was closed' : 'Google sign-in needs a click: press "Connect Google Drive"'));
      tokenClient.requestAccessToken({ prompt: interactive ? (localStorage.getItem(okKey) ? '' : 'consent') : '' });
    }));
  }
  async function api(url, opts = {}, retry = true) {
    const r = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + token, ...(opts.headers || {}) } });
    if (r.status === 401 && retry) { token = null; await getToken(false); return api(url, opts, false); }
    if (r.status === 429 || r.status >= 500) { if (retry) { await new Promise((s) => setTimeout(s, 1500)); return api(url, opts, false); } }
    if (!r.ok) throw new Error(`Google Drive ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return r;
  }
  const q = (s) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  async function findChild(parent, name, mime) {
    const query = `name='${q(name)}' and '${parent}' in parents and trashed=false${mime ? ` and mimeType='${mime}'` : ''}`;
    const r = await (await api(`${API}/files?q=${encodeURIComponent(query)}&fields=files(id,name,mimeType,appProperties)&spaces=drive&pageSize=10`)).json();
    return r.files?.[0] || null;
  }
  async function createFolder(parent, name) {
    const r = await api(`${API}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent] }) });
    return (await r.json()).id;
  }
  async function folderFor(relDir) {
    if (!relDir) return rootId;
    if (folders.has(relDir)) return folders.get(relDir);
    const parts = relDir.split('/'); const name = parts.pop();
    const parent = await folderFor(parts.join('/'));
    const id = (await findChild(parent, name, FOLDER))?.id || await createFolder(parent, name);
    folders.set(relDir, id); return id;
  }
  async function uploadNew(parent, name, blob, appProperties) {
    const boundary = 'mt' + Math.random().toString(36).slice(2);
    const meta = JSON.stringify({ name, parents: [parent], appProperties });
    const body = new Blob([`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${blob.type || 'application/octet-stream'}\r\n\r\n`, blob, `\r\n--${boundary}--`]);
    const r = await api(`${UP}/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
    return (await r.json()).id;
  }
  async function updateContent(id, blob, appProperties) {
    await api(`${UP}/files/${id}?uploadType=media&keepRevisionForever=true`, { method: 'PATCH', headers: { 'Content-Type': blob.type || 'application/octet-stream' }, body: blob });
    await api(`${API}/files/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appProperties }) });
  }
  async function loadIndex() {
    rootId = (await findChild('root', ROOT_NAME, FOLDER))?.id || await createFolder('root', ROOT_NAME);
    if (profile) rootId = (await findChild(rootId, profile, FOLDER))?.id || await createFolder(rootId, profile); // Drive/MockTracker/<name>/
    const f = await findChild(rootId, INDEX_NAME);
    if (f) { indexId = f.id; try { index = await (await api(`${API}/files/${f.id}?alt=media`)).json(); index.files ||= {}; index.byHash ||= {}; } catch { /* rebuild */ } }
  }
  async function saveIndex() {
    const blob = new Blob([JSON.stringify(index)], { type: 'application/json' });
    if (indexId) await api(`${UP}/files/${indexId}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: blob });
    else indexId = await uploadNew(rootId, INDEX_NAME, blob, { kind: 'mocktracker-index' });
  }

  return {
    get connected() { return !!token && Date.now() < tokenExp; },
    async connect() { await getToken(true); await loadIndex(); onStatus({ state: 'connected', files: Object.keys(index.files).length }); },
    /**
     * entries: [{path:'2026/12/x.png', file:File, hash}] (hash optional; computed if missing).
     * Returns {uploaded, updated, skipped, failed}.
     */
    async sync(entries, { interactive = false } = {}) {
      await getToken(interactive);
      if (!rootId) await loadIndex();
      const res = { uploaded: 0, updated: 0, skipped: 0, failed: 0, errors: [] };
      let n = 0;
      for (const e of entries) {
        n++; onStatus({ state: 'syncing', done: n, total: entries.length });
        try {
          const hash = e.hash || await sha256Hex(e.file);
          const known = index.files[e.path];
          if (known && known.hash === hash) { res.skipped++; continue; } // same file, same content
          if (!known && index.byHash[hash]) { res.skipped++; index.files[e.path] = { ...index.files[index.byHash[hash]], alias: index.byHash[hash] }; continue; } // same content elsewhere: never upload twice
          const parts = e.path.split('/'); const name = parts.pop();
          const props = { sha256: hash, mt: '1' };
          if (known && !known.alias) {
            await updateContent(known.id, e.file, props);
            known.versions = [...(known.versions || [{ hash: known.hash, at: known.at }]), { hash, at: new Date().toISOString() }];
            known.hash = hash; known.at = new Date().toISOString(); known.size = e.file.size;
            res.updated++;
          } else {
            const id = await uploadNew(await folderFor(parts.join('/')), name, e.file, props);
            index.files[e.path] = { id, hash, size: e.file.size, at: new Date().toISOString(), versions: [{ hash, at: new Date().toISOString() }] };
            res.uploaded++;
          }
          index.byHash[hash] = e.path;
          if ((res.uploaded + res.updated) % 20 === 0) await saveIndex(); // keep progress if the tab closes mid-way
        } catch (err) { res.failed++; res.errors.push(`${e.path}: ${err.message}`); if (/401|403|sign-in/i.test(err.message)) break; }
      }
      if (res.uploaded || res.updated || res.skipped) await saveIndex();
      onStatus({ state: 'done', ...res, files: Object.keys(index.files).length, at: new Date() });
      return res;
    },
    stats() { return { files: Object.keys(index.files).length, rootId }; },
    folderUrl() { return rootId ? `https://drive.google.com/drive/folders/${rootId}` : null; },
  };
}
