// Mock Tracker service worker: journals every flush to chrome.storage.local, turns a
// finished section into one verified PNG and saves it to Downloads/MockTracker/YYYY/MM/.
import { encodeSession, encodeReview, encodeQuestion, fileName } from './codec/mtpng.js';
import { computeMetrics } from './codec/metrics.js';
import { checkDisk } from './selfupdate.js';
import './adapters.js'; // sets self.MT_BUNDLED_CONFIG
import './guard.js';

const store = chrome.storage.local;
const IDLE_END_MS = 15 * 60 * 1000;
let queue = Promise.resolve();
const serial = (fn) => (queue = queue.then(fn, fn));

const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function fingerprint(q) {
  const part = (String(q.title || '').match(/ · Q(\d+)$/) || [])[1]; // MSR: several questions share one text box
  const s = `${q.stem || ''}|${part ? '' : (q.options || []).join('|')}${part ? `|q${part}` : ''}`.toLowerCase().replace(/\s+/g, ' ').trim(); // shared-passage questions: options left out, so the fp is the same as before they were saved (SPEC §12)
  if (!s.replace(/\|/g, '').trim()) return null;
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).slice(0, 16);
}
async function deviceId() {
  const { deviceId: d } = await store.get('deviceId'); if (d) return d;
  const id = crypto.randomUUID(); await store.set({ deviceId: id }); return id;
}
async function asJpeg(blob, quality = 0.82) {
  try {
    const bmp = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bmp.width, bmp.height); const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0);
    const out = await c.convertToBlob({ type: 'image/jpeg', quality });
    return out.size && out.size < blob.size ? out : null; // keep the PNG when it is already smaller
  } catch { return null; }
}
function toDataUrl(bytes) {
  let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return 'data:image/png;base64,' + btoa(s);
}

// ---------- quiet saving: no download bubble/shelf pops up for Mock Tracker's own files ----------
// Chrome's download UI is switched off only while our files are being written, then switched back on,
// so the person's own downloads still show normally.
const ourDownloads = new Set(); let uiTimer = null;
async function setDownloadUi(enabled) { try { await chrome.downloads.setUiOptions({ enabled }); } catch { /* older Chrome: ignore */ } }
const downloadOpts = new Map(); // id -> what was asked, so a failed save can be tried again
async function quietDownload(opts, tries = 0) {
  const person = await drivePerson();
  // two people on one laptop: each person's files go in their own folder (MockTracker/<Name>/...)
  if (person && /^MockTracker\//.test(opts.filename) && tries === 0) opts = { ...opts, filename: opts.filename.replace(/^MockTracker\//, `MockTracker/${person}/`) };
  if (tries === 0) await toOutbox(opts).catch((e) => log({ level: 'warn', kind: 'drive', msg: 'Could not queue for Drive: ' + e.message }));
  clearTimeout(uiTimer); await setDownloadUi(false);
  try { const id = await chrome.downloads.download(opts); ourDownloads.add(id); downloadOpts.set(id, { opts, tries }); return id; }
  finally { uiTimer = setTimeout(() => { if (!ourDownloads.size) setDownloadUi(true); }, 1500); }
}
chrome.downloads.onChanged.addListener((d) => {
  if (!d.state || d.state.current === 'in_progress' || !ourDownloads.has(d.id)) return;
  ourDownloads.delete(d.id);
  const asked = downloadOpts.get(d.id); downloadOpts.delete(d.id);
  if (d.state.current === 'interrupted' && asked) { // disk full, folder missing, antivirus...: try twice more, then say so
    if (asked.tries < 2) setTimeout(() => quietDownload({ ...asked.opts, conflictAction: 'uniquify' }, asked.tries + 1).catch(() => {}), 3000 * (asked.tries + 1));
    else log({ level: 'error', kind: 'save', msg: `Could not save ${asked.opts.filename.split('/').pop()} (${d.error?.current || 'interrupted'}). It is still kept for Google Drive and in "Save my last 30 days again".` });
  }
  if (!ourDownloads.size) { clearTimeout(uiTimer); uiTimer = setTimeout(() => setDownloadUi(true), 1500); }
});

// ---------- Google Drive backup straight from the extension (no website needed) ----------
// Every file Mock Tracker saves also goes into an outbox; the outbox is sent to the owner's Drive script in
// bundles, right after each section and every 5 minutes, and a file leaves the outbox only once Drive has it.
const UPLOAD_URL = 'https://script.google.com/macros/s/AKfycbw1OXOoM5x3dkpJZS2DHXxbrklM1y8PQuCyMx1PgDsaSuGbSa3wjBDN5koAKL0V5mQ7Vw/exec';
async function driveSettings() { return (await store.get('drive')).drive || null; }
async function drivePerson() { return (await driveSettings())?.person || null; }
const b64ToBytes = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
async function toOutbox(opts) {
  const dv = await driveSettings(); if (!dv?.person || !/^data:/.test(opts.url || '')) return;
  const rel = opts.filename.replace(/^MockTracker\/(?:[^/]+\/(?=\d{4}\/|diagnostics\/))?/, '');
  if (!/^(\d{4}\/|diagnostics\/)/.test(rel)) return;
  const data = opts.url.slice(opts.url.indexOf(',') + 1);
  const sha256 = hex(await crypto.subtle.digest('SHA-256', b64ToBytes(data)));
  const d = await idb();
  await new Promise((res, rej) => { const t = d.transaction('outbox', 'readwrite'); t.objectStore('outbox').put({ path: rel, person: dv.person, data, sha256, size: Math.round(data.length * 0.75), at: Date.now(), tries: 0 }); t.oncomplete = res; t.onerror = () => rej(t.error); });
}
async function outboxAll() { const d = await idb(); return new Promise((res) => { const q = d.transaction('outbox').objectStore('outbox').getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => res([]); }); }
async function outboxDel(paths) { const d = await idb(); await new Promise((res) => { const t = d.transaction('outbox', 'readwrite'); for (const p of paths) t.objectStore('outbox').delete(p); t.oncomplete = res; t.onerror = res; }); }
async function drivePost(body) {
  const dv = await driveSettings(); const cfg = await getConfig().catch(() => null);
  const r = await fetch(cfg?.uploadUrl || UPLOAD_URL, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ name: dv?.person, code: dv?.code, ...body }) });
  if (!r.ok) throw new Error('Drive answered ' + r.status);
  const j = await r.json(); if (!j.ok) throw new Error(j.error || 'Drive refused'); return j;
}
let flushing = null;
function flushOutbox() { if (!flushing) flushing = doFlush().finally(() => { flushing = null; }); return flushing; }
async function doFlush() {
  const dv = await driveSettings(); if (!dv?.person) return { sent: 0 };
  const all = (await outboxAll()).filter((x) => x.person === dv.person).sort((a, b) => a.at - b.at);
  let sent = 0;
  for (let i = 0; i < all.length;) {
    const batch = []; let size = 0;
    while (i < all.length && batch.length < 10 && (batch.length === 0 || size + all[i].size < 6e6)) { size += all[i].size; batch.push(all[i++]); }
    let j; try { j = await drivePost({ action: 'put', files: batch.map((x) => ({ path: x.path, sha256: x.sha256, data: x.data })) }); }
    catch (e) { // offline or Drive down: try again later
      await store.set({ driveLast: { at: Date.now(), error: e.message } });
      log({ level: 'warn', kind: 'drive', msg: `Drive backup waiting (${e.message}); ${all.length - sent} file(s) kept, retrying every 5 min` }, 'drivefail', 30 * 60e3);
      return { sent, error: e.message };
    }
    const done = [];
    for (const x of batch) {
      const r = j.results?.[x.path] || {};
      if (!r.error) done.push(x.path);
      else if (/not a Mock Tracker file name/.test(r.error)) { done.push(x.path); log({ level: 'error', kind: 'drive', msg: `Drive refused ${x.path}: ${r.error}` }); }
      else log({ level: 'warn', kind: 'drive', msg: `Drive: ${x.path} not saved yet (${r.error}); will retry` });
    }
    await outboxDel(done); sent += done.length;
  }
  await store.set({ driveLast: { at: Date.now(), error: null } });
  if (sent) log({ kind: 'drive', msg: `Sent ${sent} file(s) to ${dv.person}'s Google Drive` });
  return { sent };
}
chrome.alarms.create('outbox', { periodInMinutes: 5 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'outbox') flushOutbox().catch(() => {}).finally(() => sendPulse('every 5 min').catch(() => {})); });

// ---------- pulse: this laptop reports in to Drive (MockTracker/<Name>/pulse/<device>.json) ----------
// So the owner (or Claude, through the Drive script) can see each laptop's state and recent log without reaching it:
// last seen, version, on/paused, open sections, files waiting for Drive, last Drive error, recent saves, last 200 log lines.
async function pulseData(reason) {
  const hs = await headers(); const { idx = [] } = await store.get('idx'); const { log: L = [] } = await store.get('log');
  const ob = (await outboxAll()); const dv = await driveSettings(); const { driveLast } = await store.get('driveLast');
  return {
    at: new Date().toISOString(), reason, version: chrome.runtime.getManifest().version, person: dv?.person || null,
    paused: await isPaused(), siteSettings: (await getConfig())?.version ?? null, updatePending: !!updatePending, online: navigator.onLine,
    browser: (navigator.userAgent.match(/(Edg|Chrome)\/[\d.]+/) || [''])[0],
    raw: await (async () => { const out = []; for (const rid of await rawIds()) { const r = await rawGet(rid); if (r) out.push({ host: r.host, status: r.status, screens: r.screens.length, imgs: r.imgs, start: r.startUtc }); } return out; })(),
    rawSites: (await store.get('rawSites')).rawSites || {},
    skippedKept: hs.filter((h) => h.status === 'skipped').map((h) => ({ section: h.meta?.section || '', url: String(h.meta?.url || '').slice(0, 120), why: h.skipWhy, at: new Date(h.skippedAt || 0).toISOString() })),
    open: hs.filter((h) => h.status !== 'skipped').map((h) => ({ status: h.status, section: h.meta?.section || '', mock: h.meta?.mock || '', started: h.meta?.startUtc || null, lastActivity: h.lastActivity ? new Date(h.lastActivity).toISOString() : null, chunks: (h.seqs || []).length, detached: !!h.detachedAt })),
    outbox: { waiting: ob.length, bytes: ob.reduce((a, x) => a + (x.size || 0), 0), oldest: ob.length ? new Date(Math.min(...ob.map((x) => x.at))).toISOString() : null },
    drive: driveLast || null,
    recentSaves: idx.slice(-15).reverse().map((x) => ({ file: String(x.file || '').split('/').pop(), started: x.startUtc })),
    folder: await folderListing(),
    log: L.slice(-200).map((e) => ({ at: e.at, level: e.level || 'info', kind: e.kind || '', msg: String(e.msg || '').slice(0, 300) })),
  };
}
// what is in this laptop's MockTracker folder, as Chrome's download records know it (files Mock Tracker saved):
// path inside MockTracker, size, time, finished or failed, and whether the file is still on disk
async function folderListing() {
  try {
    const dl = (await chrome.downloads.search({ orderBy: ['-startTime'], limit: 20000 })).filter((d) => d.byExtensionId === chrome.runtime.id);
    if (!dl.length) return { files: 0 };
    const rel = (f) => (/[\\/]MockTracker[\\/]/.test(f) ? f.replace(/^.*?[\\/]MockTracker[\\/]/, '') : f.split(/[\\/]/).pop()).replace(/\\/g, '/');
    const withRoot = dl.find((d) => /[\\/]MockTracker[\\/]/.test(d.filename));
    const root = withRoot ? withRoot.filename.replace(/([\\/]MockTracker)[\\/].*$/, '$1') : (dl[0].filename.replace(/[\\/][^\\/]*$/, '') || '?');
    const byDay = {}; for (const d of dl) { const k = (d.startTime || '').slice(0, 10); byDay[k] = (byDay[k] || 0) + 1; }
    const item = (d) => ({ path: rel(d.filename), size: d.fileSize || d.totalBytes || 0, at: d.startTime, state: d.state, exists: d.exists, error: d.error || undefined });
    return {
      root, files: dl.length, bytes: dl.reduce((a, d) => a + (d.fileSize || 0), 0), byDay,
      failed: dl.filter((d) => d.state === 'interrupted').slice(0, 200).map(item),
      missing: dl.filter((d) => d.state === 'complete' && d.exists === false).slice(0, 500).map(item),
      recent: dl.slice(0, 300).map(item),
    };
  } catch (e) { return { error: e.message }; }
}
let lastPulseAt = 0;
async function sendPulse(reason = 'now', force = false) {
  const dv = await driveSettings(); if (!dv?.person || !navigator.onLine) return { sent: false };
  if (!force && Date.now() - lastPulseAt < 60e3) return { sent: false }; // at most once a minute
  lastPulseAt = Date.now();
  try { await drivePost({ action: 'pulse', device: await deviceId(), data: await pulseData(reason) }); return { sent: true }; }
  catch (e) { return { sent: false, error: e.message }; } // an older Drive script without pulse, or offline: try next time
}
async function driveSetup({ person, code }) {
  if (!person) { await store.set({ drive: null }); return { ok: true }; }
  const before = await driveSettings();
  await store.set({ drive: { person, code: String(code || '').trim() } });
  try { const j = await drivePost({ action: 'have', files: [] }); log({ kind: 'drive', msg: `Backing up to ${person}'s Google Drive folder` }); flushOutbox().catch(() => {}).finally(() => sendPulse('backup switched on', true).catch(() => {})); return { ok: true, folderUrl: j.folderUrl }; }
  catch (e) { await store.set({ drive: before }); return { ok: false, error: /passcode/.test(e.message) ? 'That passcode is not right for ' + person : e.message }; }
}
async function driveStatus() {
  const dv = await driveSettings(); const { driveLast } = await store.get('driveLast');
  const waiting = dv ? (await outboxAll()).filter((x) => x.person === dv.person).length : 0;
  return { person: dv?.person || null, waiting, last: driveLast || null };
}

// ---------- log: every stop, skip, error and fix is recorded (popup shows the latest) ----------
let logQ = Promise.resolve();
const logSeen = new Map();
function log(entry, dedupeKey, dedupeMs = 3600e3) {
  if (dedupeKey) { const t = Date.now(); if (t - (logSeen.get(dedupeKey) || 0) < dedupeMs) return logQ; logSeen.set(dedupeKey, t); }
  logQ = logQ.then(async () => { const { log: L = [] } = await store.get('log'); L.push({ at: new Date().toISOString(), level: 'info', ...entry }); await store.set({ log: L.slice(-500) }); }).catch(() => {});
  return logQ;
}
self.addEventListener('error', (e) => { log({ level: 'error', kind: 'sw', msg: String(e.message || e) }); });
self.addEventListener('unhandledrejection', (e) => { log({ level: 'error', kind: 'sw', msg: String(e.reason?.message || e.reason) }); });

// ---------- config: site adapters as data, refreshed daily from GitHub ----------
const CONFIG_URL = 'https://raw.githubusercontent.com/chytushar07/mock-tracke/main/extension/adapters.json';
function validConfig(c) {
  return !!c && Number.isFinite(c.version) && Array.isArray(c.adapters) && c.adapters.every((a) => a && typeof a.id === 'string' && Array.isArray(a.hosts) && a.hosts.every((h) => { try { new RegExp(h); return true; } catch { return false; } }));
}
async function getConfig() {
  const { cfg } = await store.get('cfg'); const b = self.MT_BUNDLED_CONFIG;
  return cfg && validConfig(cfg) && cfg.version >= (b?.version || 0) ? cfg : b;
}
async function fetchConfig() {
  try {
    const r = await fetch(`${CONFIG_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const c = await r.json();
    if (!validConfig(c)) throw new Error('invalid config');
    const cur = await getConfig();
    if (c.version > (cur?.version || 0)) log({ kind: 'update', msg: `Site settings updated to version ${c.version}` });
    if (c.version >= (cur?.version || 0)) await store.set({ cfg: c, cfgFetchedAt: Date.now() });
  } catch (e) { log({ level: 'warn', kind: 'config', msg: 'Could not refresh site settings: ' + e.message }, 'cfgfail', 6 * 3600e3); }
}

// ---------- safety copy: every saved image is also kept here for 30 days ----------
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('mt', 3);
    r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('images')) d.createObjectStore('images', { keyPath: 'sid' }); if (!d.objectStoreNames.contains('shots')) d.createObjectStore('shots', { keyPath: 'key' }); if (!d.objectStoreNames.contains('outbox')) d.createObjectStore('outbox', { keyPath: 'path' }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}

// ---------- screenshots of each question (what the student actually saw, diagrams included) ----------
let shotQ = Promise.resolve(), lastShotAt = 0;
const SHOT_W = 1000, MAX_SHOTS = 3;
function onShot(msg, sender) {
  const done = shotQ = shotQ.then(async () => {
    const tab = sender.tab; if (!tab) return;
    let blob = null;
    if (msg.htmlOnly) { /* no picture, only the question's HTML */ }
    else if (msg.dataUrl) blob = await (await fetch(msg.dataUrl)).blob(); // picture of the question element made by the page
    else {
      const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
      if (active?.id !== tab.id) return; // never capture a different tab
      const wait = 600 - (Date.now() - lastShotAt); if (wait > 0) await new Promise((r) => setTimeout(r, wait)); // Chrome allows ~2 captures/s
      lastShotAt = Date.now();
      const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      blob = await (await fetch(url)).blob();
    }
    const d = await idb();
    await new Promise((res) => { const t = d.transaction('shots', 'readwrite'); t.objectStore('shots').put({ key: `${msg.sid}|${msg.i}|${msg.k}`, sid: msg.sid, i: msg.i, k: msg.k, blob, html: typeof msg.html === 'string' ? msg.html : null, rect: msg.rect || null, at: Date.now() }); t.oncomplete = res; t.onerror = res; });
  }).catch((e) => log({ level: 'warn', kind: 'shot', msg: 'Screenshot failed: ' + e.message }, 'shotfail', 600e3));
  return done.then(() => ({ ok: true }));
}
async function shotsFor(sid) {
  const d = await idb();
  const all = await new Promise((res) => { const q = d.transaction('shots').objectStore('shots').getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => res([]); });
  return all.filter((x) => x.sid === sid);
}
async function dropShots(list) { const d = await idb(); await new Promise((res) => { const t = d.transaction('shots', 'readwrite'); for (const x of list) t.objectStore('shots').delete(x.key); t.oncomplete = res; t.onerror = res; }); }
async function composeShots(list) {
  if (!list.length) return null;
  const bms = [];
  for (const x of list.sort((a, b) => a.k - b.k).slice(0, MAX_SHOTS)) {
    try {
      const full = await createImageBitmap(x.blob);
      if (x.rect && x.rect.vw) { // crop to the question area (rect is in page pixels; the capture is in device pixels)
        const k = full.width / x.rect.vw;
        bms.push(await createImageBitmap(full, Math.round(x.rect.x * k), Math.round(x.rect.y * k), Math.max(1, Math.round(x.rect.w * k)), Math.max(1, Math.round(x.rect.h * k))));
      } else bms.push(full);
    } catch { /* skip */ }
  }
  if (!bms.length) return null;
  // never enlarge a narrow crop (keeps text sharp); cap width at SHOT_W
  const W = Math.min(SHOT_W, Math.max(...bms.map((b) => b.width)));
  const hs = bms.map((b) => Math.round(b.height * Math.min(1, W / b.width))); const H = hs.reduce((a, b) => a + b, 0);
  const c = new OffscreenCanvas(W, H); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); let y = 0;
  bms.forEach((b, k) => { const w = Math.round(b.width * Math.min(1, W / b.width)); g.drawImage(b, 0, y, w, hs[k]); if (k) { g.fillStyle = '#c2185b'; g.fillRect(0, y, W, 3); } y += hs[k]; });
  const px = g.getImageData(0, 0, W, H).data; const rgb = new Uint8Array(W * H * 3);
  for (let i = 0, j = 0; i < px.length; i += 4, j += 3) { rgb[j] = px[i]; rgb[j + 1] = px[i + 1]; rgb[j + 2] = px[i + 2]; }
  return { w: W, h: H, rgb };
}
// One page per section, saved next to its question images: double-click it to review the section with no website.
const escH = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ansL = (v) => (v == null || v === '' ? '—' : typeof v === 'number' ? ('ABCDEF'[v] ?? String(v)) : String(v));
const mmssB = (ms) => { if (ms == null) return '—'; const s2 = Math.round(ms / 1000); return `${Math.floor(s2 / 60)}:${String(s2 % 60).padStart(2, '0')}`; };
function sectionPage(meta, questions, rows, imgNames, answerNames = new Map()) {
  const right = rows.filter((r) => r.correct === true).length, judged = rows.filter((r) => r.correct != null).length;
  const when = new Date(Date.parse(meta.startUtc) || Date.now()).toLocaleString();
  const cards = questions.map((q) => {
    const m = rows.find((r) => r.i === q.i) || {};
    const state = m.final == null || m.final === '' ? 'Skipped' : m.correct === true ? 'Right' : m.correct === false ? 'Wrong' : 'No answer key';
    const key = m.answer ?? q.answer;
    const opts = (q.options || []).map((o, k) => {
      const cls = [k === key ? 'key' : '', k === m.final ? 'you' : ''].join(' ').trim();
      return `<li class="${cls}"><b>${'ABCDEF'[k] || k + 1}</b> ${escH(String(o).replace(/^[A-F]\s*[).:-]?\s*/, ''))}${k === m.final ? ' <em>your answer</em>' : ''}</li>`;
    }).join('');
    const facts = [['Result', state], ['Your answer', ansL(m.final)], ['Time', mmssB(m.timeMs)], ['Reading before first answer', mmssB(m.readMs)], ['Answer path', (m.trail || []).map(ansL).join(' → ') || '—'], ['Answer changes', m.changes ?? 0], ['Visits', m.visits ?? 0], ['Options hovered', (m.hoverOpts || []).map(ansL).join(', ') || '—'], ['Away from the window', mmssB(m.focusLostMs)], ['Idle', mmssB(m.idleMs)], ['Marked for review', m.marked ? 'yes' : 'no'], ['Last time on this site', q.previous || '—'], ['Patterns', (m.patterns || []).join(', ') || '—']];
    return `<article id="q${escH(q.label)}" class="${state === 'Right' ? 'ok' : state === 'Wrong' ? 'bad' : ''}">
<h2>Q${escH(q.label)} <span class="pill">${escH(state)}</span></h2>
<p class="tags">${escH([q.topic, q.subtopic, q.difficulty, q.level].filter(Boolean).join(' · '))}${/^https?:\/\//.test(q.url || '') ? ` · <a href="${escH(q.url.replace(/#.*$/, ''))}" target="_blank" rel="noopener">open question</a>` : ''}</p>
${imgNames.has(q.i) ? `<img src="${escH(imgNames.get(q.i))}" alt="Question ${escH(q.label)} as it looked">` : ''}
${q.stem ? `<details><summary>${q.prompt ? 'Passage' : 'Question text'}</summary><p class="stem">${escH(q.stem)}</p></details>` : ''}
${q.prompt ? `<p class="stem"><b>${escH(q.prompt)}</b></p>` : ''}
${opts ? `<ol class="opts">${opts.replace(/class="([^"]*)key([^"]*)"/g, 'class="$1$2" data-key')}</ol>` : ''}
<details class="answer"><summary>Show answer</summary><p>Correct answer: <b>${escH(ansL(key))}</b>${q.answerSource ? ` (${escH(q.answerSource)})` : ''}</p>${answerNames.has(q.i) ? `<img src="${escH(answerNames.get(q.i))}" alt="The question after the answer was shown">` : ''}${q.solution ? `<p class="stem">${escH(q.solution)}</p>` : ''}${/^https:\/\//.test(q.url || '') ? `<p><a href="${escH(q.url)}" target="_blank" rel="noopener">Open the original page and its explanations</a></p>` : ''}</details>
<table>${facts.map(([k, v]) => `<tr><th>${escH(k)}</th><td>${escH(v)}</td></tr>`).join('')}</table>
</article>`;
  }).join('\n');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escH(meta.exam)} ${escH(meta.section)} · ${escH(meta.mock || '')}</title>
<style>body{font:16px/1.5 system-ui,Segoe UI,sans-serif;margin:0;background:#f6f6f8;color:#1b1d26}header{background:#c2185b;color:#fff;padding:20px max(4vw,16px)}header h1{margin:0;font-size:26px}main{max-width:1040px;margin:0 auto;padding:16px}
article{background:#fff;border:1px solid #e3d3db;border-left:6px solid #bbb;border-radius:12px;padding:16px;margin:16px 0}article.ok{border-left-color:#1b1d26}article.bad{border-left-color:#d32f2f}
h2{margin:0 0 4px;font-size:20px}.pill{font-size:13px;background:#f3e1ea;border-radius:99px;padding:2px 10px;vertical-align:middle}.bad .pill{background:#d32f2f;color:#fff}.ok .pill{background:#1b1d26;color:#fff}
.tags{color:#5d6070;margin:0 0 8px}img{max-width:100%;border:1px solid #ddd;border-radius:8px}.stem{white-space:pre-wrap}
.opts{list-style:none;padding:0}.opts li{padding:6px 10px;border-radius:8px;margin:4px 0;background:#f6f6f8}.opts li.you{outline:2px solid #1b1d26}.answer[open] .opts{}.opts em{color:#5d6070;font-size:13px}
details{margin:8px 0}summary{cursor:pointer;font-weight:600;color:#c2185b}details.answer[open] ~ table{}table{border-collapse:collapse;font-size:14px;margin-top:8px}th{text-align:left;color:#5d6070;font-weight:500;padding:3px 16px 3px 0}td{padding:3px 0}
nav{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}nav a{color:#fff;background:rgba(255,255,255,.18);border-radius:6px;padding:2px 8px;text-decoration:none}</style>
<style>article:has(details.answer[open]) .opts [data-key]{background:#e6f4ea;outline:2px solid #2e7d32}</style></head><body>
<header><h1>${escH(meta.exam)} ${escH(meta.section)} · ${escH(meta.mock || meta.platform)}</h1><div>${escH(when)} · ${escH(mmssB(meta.durationMs))} · ${judged ? `${right}/${judged} right` : 'answer key not captured'} · ${questions.length} question(s)</div>
<nav>${questions.map((q) => `<a href="#q${escH(q.label)}">Q${escH(q.label)}</a>`).join('')}</nav></header>
<main>${cards}</main></body></html>`;
}

async function saveQuestionImages(meta, questions, events) {
  const shots = await shotsFor(meta.sid);
  const rows = computeMetrics({ meta, questions, events });
  let n = 0; const imgNames = new Map(); const answerNames = new Map();
  for (const q of questions) {
    const mine = shots.filter((x) => x.i === q.i && x.k < 100);
    const ans = shots.find((x) => x.i === q.i && x.k >= 100);
    const m = rows.find((r) => r.i === q.i) || {};
    const evs = events.filter((e) => e.q === q.i);
    try {
      const bytes = await encodeQuestion({ meta: { sid: meta.sid, exam: meta.exam, platform: meta.platform, mock: meta.mock, section: meta.section, startUtc: meta.startUtc, tzOffsetMin: meta.tzOffsetMin, url: meta.url }, i: q.i, question: q, metrics: m, events: evs, html: { question: mine.find((x) => x.html)?.html || null, answer: ans?.html || null } }, await composeShots(mine.filter((x) => x.blob)));
      const filename = fileName({ ...meta, kind: 'question', label: q.label, i: q.i });
      await quietDownload({ url: toDataUrl(bytes), filename, conflictAction: 'uniquify', saveAs: false });
      imgNames.set(q.i, filename.split('/').pop()); n++;
      if (ans?.blob) { // the same box after the answer was revealed: a plain picture, shown only behind "Show answer"
        // a plain picture, no data inside: JPEG is ~5x smaller than PNG (about half of a year's Drive space)
        const jpg = await asJpeg(ans.blob);
        const aName = filename.replace(/\.png$/, jpg ? '-answer.jpg' : '-answer.png');
        const aBytes = new Uint8Array(await (jpg || ans.blob).arrayBuffer());
        await quietDownload({ url: jpg ? toDataUrl(aBytes).replace('image/png', 'image/jpeg') : toDataUrl(aBytes), filename: aName, conflictAction: 'uniquify', saveAs: false });
        answerNames.set(q.i, aName.split('/').pop());
      }
    } catch (e) { log({ level: 'warn', kind: 'question', msg: `Question image ${q.label} failed: ${e.message}` }); }
  }
  await dropShots(shots);
  try { // the section's own review page, in the same folder as its question images
    const html = sectionPage(meta, questions, rows, imgNames, answerNames);
    const folder = fileName(meta).replace(/\.png$/, '');
    const links = questions.filter((q) => /^https?:\/\//.test(q.url || '')).map((q) => `Q${q.label}\t${(q.title || q.stem || '').replace(/\s+/g, ' ').slice(0, 90)}\t${q.url.replace(/#.*$/, '')}`);
    if (links.length) await quietDownload({ url: 'data:text/plain;base64,' + btoa(unescape(encodeURIComponent(links.join('\r\n') + '\r\n'))), filename: folder + '/links.txt', conflictAction: 'overwrite', saveAs: false });
    const page = folder + '/index.html';
    await quietDownload({ url: 'data:text/html;base64,' + btoa(unescape(encodeURIComponent(html))), filename: page, conflictAction: 'overwrite', saveAs: false });
  } catch (e) { log({ level: 'warn', kind: 'question', msg: 'Section page failed: ' + e.message }); }
  return n;
}
async function keepCopy(sid, filename, bytes) {
  try {
    const d = await idb(); const cutoff = Date.now() - 30 * 864e5;
    await new Promise((res) => { const t = d.transaction('images', 'readwrite'); const st = t.objectStore('images'); st.put({ sid, filename, bytes, at: Date.now() }); st.openCursor().onsuccess = (e) => { const c = e.target.result; if (!c) return; if (c.value.at < cutoff) c.delete(); c.continue(); }; t.oncomplete = res; t.onerror = res; });
  } catch (e) { log({ level: 'warn', kind: 'safety', msg: 'Safety copy failed: ' + e.message }); }
}
async function allCopies() { try { const d = await idb(); return await new Promise((res) => { const q = d.transaction('images').objectStore('images').getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => res([]); }); } catch { return []; } }
async function resaveAll() {
  const list = await allCopies();
  for (const r of list) await quietDownload({ url: toDataUrl(r.bytes), filename: r.filename, conflictAction: 'uniquify', saveAs: false }).catch(() => {});
  log({ kind: 'safety', msg: `Re-saved ${list.length} image(s) from the safety copy` });
  return { ok: true, count: list.length };
}

// ---------- updates never interrupt a mock ----------
let updatePending = false;
chrome.runtime.onUpdateAvailable.addListener(() => { updatePending = true; log({ kind: 'update', msg: 'Extension update downloaded; it installs once no section is being recorded' }); maybeUpdate(); });
let diskState = { seen: null };
async function checkFolderUpdate() {
  const running = chrome.runtime.getManifest().version;
  const r = await checkDisk({ running, state: diskState, fetchManifest: () => fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' }).then((x) => x.json()) });
  diskState = r.state;
  if (r.ready && !updatePending) { updatePending = true; log({ kind: 'update', msg: `Version ${r.disk} is in the extension folder; it loads once no section is being recorded` }); }
}
async function maybeUpdate() {
  await checkFolderUpdate().catch(() => {});
  if (!updatePending) return;
  const hs = await headers();
  if (hs.some((h) => h.status === 'recording' || h.status === 'saving')) return;
  chrome.runtime.reload();
}

// ---------- toolbar badge: REC while recording, a tick when saved, OFF on exam software ----------
async function badge(tabId, text, color) { if (tabId == null) return; try { await chrome.action.setBadgeText({ tabId, text }); if (color) await chrome.action.setBadgeBackgroundColor({ tabId, color }); } catch { /* tab gone */ } }
const tell = (tabId, text, ok = true) => { if (tabId != null) chrome.tabs.sendMessage(tabId, { type: 'saved', text, ok }).catch(() => {}); };

// ---------- journal ----------
async function onFlush(msg, tabId) {
  await store.set({ [`c:${msg.sid}:${msg.seq}`]: { events: msg.events, cursor: msg.cursor, strings: msg.strings, questions: msg.questions } });
  await serial(async () => {
    const k = `j:${msg.sid}`; const h = (await store.get(k))[k] || { status: 'recording', seqs: [], created: Date.now() };
    if (h.status !== 'recording') return;
    h.meta = msg.meta; h.tabId = tabId; h.lastActivity = Date.now(); delete h.detachedAt;
    const isNew = !h.seqs.length;
    if (!h.badged) { h.badged = true; badge(tabId, 'REC', '#d32f2f'); }
    if (!h.seqs.includes(msg.seq)) h.seqs.push(msg.seq);
    await store.set({ [k]: h });
    if (isNew) cutOffSessions = (await headers()).filter((o) => o.sid !== msg.sid && o.status === 'recording' && o.tabId === tabId).map((o) => o.sid);
  });
  // a new session in a tab whose earlier session was cut off (internet dropped, page crashed, error page):
  // save the earlier one now instead of waiting for its grace period or the 15-minute idle end
  for (const sid of cutOffSessions.splice(0)) { log({ kind: 'save', msg: 'Saved a section that was cut off (page reloaded or connection lost)' }); finalize(sid, 'page-closed').catch(() => {}); }
  return { ok: true };
}
let cutOffSessions = [];

async function finalize(sid, reason, recovered = false) {
  return serial(async () => {
    const k = `j:${sid}`; const h = (await store.get(k))[k];
    if (!h || (h.status !== 'recording' && h.status !== 'failed')) return;
    const seqs = [...h.seqs].sort((a, b) => a - b);
    const chunks = await store.get(seqs.map((s) => `c:${sid}:${s}`));
    const qs = new Map(), events = [], cursor = [], strings = [];
    for (const s of seqs) {
      const c = chunks[`c:${sid}:${s}`]; if (!c) continue;
      events.push(...(c.events || [])); cursor.push(...(c.cursor || [])); strings.push(...(c.strings || []));
      for (const q of c.questions || []) if (q) qs.set(q.i, { ...(qs.get(q.i) || {}), ...q });
    }
    const questions = [...qs.values()].sort((a, b) => a.i - b.i);
    if (!questions.length && !events.some((e) => e.type === 1)) { await cleanup(sid, seqs); return; }
    const answered = events.some((e) => e.type === 3 || e.type === 5);
    const looksLikeQuestions = questions.some((q) => (q.options || []).length >= 2 || q.type === 'tita' || (q.stem || '').length > 40);
    if (!looksLikeQuestions && reason !== 'manual') { // e.g. a page with a text box that was mistaken for a question
      log({ kind: 'skip', msg: `Not saved: ${h.meta?.url || 'a page'} had no real question on it` });
      await keepSkipped(sid, 'no real question on the page'); return;
    }
    const spanMs = Math.max(0, ...events.map((e) => e.t || 0));
    // nothing answered: a short look, or one or two questions left open in a tab (re-recorded at every pause), is not practice
    if (!answered && (spanMs < 60000 || questions.length <= 2) && reason !== 'manual') {
      log({ kind: 'skip', msg: `Not saved: ${h.meta?.section || h.meta?.url || 'a page'} was ${spanMs < 60000 ? `only viewed for ${Math.round(spanMs / 1000)} s` : `open with ${questions.length} question(s)`} and nothing was answered` });
      await keepSkipped(sid, 'nothing was answered'); return;
    }
    for (const q of questions) { q.fp ??= await fingerprint(q); if (!('final' in q)) q.final = null; }
    const meta = { ...h.meta, strings, recovered: recovered || !!h.meta?.recovered, endReason: reason, deviceId: await deviceId(), ext: chrome.runtime.getManifest().version, person: await drivePerson() };
    meta.durationMs = Math.max(0, ...events.map((e) => e.t || 0), ...cursor.map((c) => c.t || 0));
    let bytes;
    try { bytes = await encodeSession({ meta, questions, events, cursor }); }
    catch (e) { h.status = 'failed'; h.error = String(e); await store.set({ [k]: h }); return; }
    const filename = fileName(meta);
    await keepCopy(sid, filename, bytes);
    h.status = 'saving'; h.filename = filename; await store.set({ [k]: h });
    try {
      const id = await quietDownload({ url: toDataUrl(bytes), filename, conflictAction: 'uniquify', saveAs: false });
      h.downloadId = id; await store.set({ [k]: h, [`dl:${id}`]: sid });
    } catch (e) { h.status = 'failed'; h.error = String(e); await store.set({ [k]: h }); return; }
    await remember(meta, questions, filename);
    badge(h.tabId, '✓', '#2e7d32'); setTimeout(() => badge(h.tabId, ''), 8000);
    saveQuestionImages(meta, questions, events)
      .finally(() => flushOutbox().catch(() => {}).finally(() => sendPulse('section saved', true).catch(() => {}))) // straight to Google Drive, no website needed
      .then((n) => tell(h.tabId, `Saved to Downloads › MockTracker · ${meta.section || 'section'} · ${questions.length} question${questions.length === 1 ? '' : 's'}${n ? ` + ${n} question image${n === 1 ? '' : 's'}` : ''}`))
      .catch((e) => { log({ level: 'warn', kind: 'question', msg: 'Question images failed: ' + e.message }); tell(h.tabId, 'Section saved, but question images failed (see the log)', false); });
  });
}
// a section judged "not practice" is kept (journal + pictures) for 14 days, never deleted at once:
// the popup's "Save skipped sections" turns them into normal recordings if the judgement was wrong
const SKIP_KEEP_MS = 14 * 864e5;
async function keepSkipped(sid, why) {
  const k = `j:${sid}`; const h = (await store.get(k))[k]; if (!h) return;
  h.status = 'skipped'; h.skippedAt = Date.now(); h.skipWhy = why; await store.set({ [k]: h });
}
async function saveSkipped() {
  let n = 0;
  for (const h of await headers()) if (h.status === 'skipped') { const k = `j:${h.sid}`; await store.set({ [k]: { ...h, status: 'recording' } }); await finalize(h.sid, 'manual').catch(() => {}); n++; }
  log({ kind: 'save', msg: `Saved ${n} skipped section(s) at your request` });
  return { ok: true, count: n };
}
async function cleanup(sid, seqs) { await store.remove([`j:${sid}`, ...seqs.map((s) => `c:${sid}:${s}`)]); }
async function remember(meta, questions, filename) {
  const { idx = [] } = await store.get('idx');
  idx.push({ sid: meta.sid, platform: meta.platform, mock: meta.mock, section: meta.section, exam: meta.exam, startUtc: meta.startUtc, file: filename, labels: Object.fromEntries(questions.map((q) => [String(q.label), { i: q.i, type: q.type, final: q.final ?? null }])) });
  await store.set({ idx: idx.slice(-300) });
}

chrome.downloads.onChanged.addListener(async (d) => {
  if (!d.state) return;
  const key = `dl:${d.id}`; const sid = (await store.get(key))[key]; if (!sid) return;
  await serial(async () => {
    const k = `j:${sid}`; const h = (await store.get(k))[k]; if (!h) return;
    if (d.state.current === 'complete') {
      await store.remove([key, k, ...h.seqs.map((s) => `c:${sid}:${s}`)]);
      const [item] = await chrome.downloads.search({ id: d.id });
      if (item && !/MockTracker[\\/]/.test(item.filename)) {
        const { warnings = [] } = await store.get('warnings');
        warnings.push({ at: new Date().toISOString(), msg: `An image was saved outside the MockTracker folder: ${item.filename}. Turn off "Ask where to save each file" in Chrome's download settings.` });
        await store.set({ warnings: warnings.slice(-20) });
        log({ level: 'warn', kind: 'save', msg: 'Image saved outside the MockTracker folder: ' + item.filename });
      }
    }
    else if (d.state.current === 'interrupted') { h.status = 'failed'; h.error = 'download interrupted'; await store.set({ [k]: h }); await store.remove(key); }
  });
});

// ---------- sweeps: idle, closed tabs, crash recovery, retries ----------
async function headers() { const all = await store.get(null); return Object.entries(all).filter(([k]) => k.startsWith('j:')).map(([k, h]) => ({ sid: k.slice(2), ...h })); }
async function sweep(startup = false) {
  for (const h of await headers()) {
    if (startup && h.status === 'recording') { log({ kind: 'recover', msg: `Recovered an unfinished section (${h.meta?.section || '?'}) after Chrome closed` }); await finalize(h.sid, 'recovered', true); continue; }
    if (h.status === 'failed') { await finalize(h.sid, h.endReason || 'retry'); continue; }
    if (h.status === 'saving' && Date.now() - (h.lastActivity || 0) > 10 * 60 * 1000) {
      // a download that never reported back: try again
      const k = `j:${h.sid}`; const cur = (await store.get(k))[k]; if (cur) { cur.status = 'failed'; await store.set({ [k]: cur }); }
      continue;
    }
    if (h.status === 'skipped') { if (Date.now() - (h.skippedAt || 0) > SKIP_KEEP_MS) { await dropShots(await shotsFor(h.sid)); await cleanup(h.sid, h.seqs || []); } continue; }
    if (h.status !== 'recording') continue;
    if (h.detachedAt && Date.now() - h.detachedAt > 100000) { await checkDetached(h.sid); continue; }
    let tabAlive = true; try { await chrome.tabs.get(h.tabId); } catch { tabAlive = false; }
    if (!tabAlive && Date.now() - h.lastActivity > 5000) await finalize(h.sid, 'tab-closed');
    else if (Date.now() - h.lastActivity > IDLE_END_MS) await finalize(h.sid, 'idle');
  }
  await maybeUpdate();
  const { cfgFetchedAt = 0 } = await store.get('cfgFetchedAt');
  if (Date.now() - cfgFetchedAt > 24 * 3600e3) fetchConfig();
}
chrome.alarms.create('sweep', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'sweep') sweep(); });
chrome.runtime.onStartup.addListener(() => sweep(true));
chrome.runtime.onInstalled.addListener(async (d) => {
  sweep(false); fetchConfig();
  log({ kind: 'update', msg: `Extension ${d.reason} (version ${chrome.runtime.getManifest().version})` });
  // put the recorder into tabs that were already open (after an update it resumes the same section)
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] }).catch(() => []);
  for (const t of tabs) chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['guard.js', 'adapters.js', 'content.js'] }).catch(() => {});
});
chrome.tabs.onRemoved.addListener((tabId) => setTimeout(async () => { for (const h of await headers()) if (h.tabId === tabId && h.status === 'recording') await finalize(h.sid, 'tab-closed'); }, 3000));

// ---------- review images ----------
function normAns(v, type) {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  if (type === 'mcq') { if (/^[A-E]$/i.test(s)) return s.toUpperCase().charCodeAt(0) - 65; if (/^[1-5]$/.test(s)) return +s - 1; }
  return s;
}
async function onReview(msg) {
  const hash = JSON.stringify(msg.items.map((i) => [i.label, i.correct])).slice(0, 4000) + msg.platform + msg.section;
  const { reviewSeen = {} } = await store.get('reviewSeen');
  for (const [k, at] of Object.entries(reviewSeen)) if (Date.now() - at > 7 * 864e5) delete reviewSeen[k];
  if (reviewSeen[hash]) return { ok: true, duplicate: true };
  const { idx = [] } = await store.get('idx');
  const weekAgo = Date.now() - 7 * 864e5;
  let cands = idx.filter((s) => s.platform === msg.platform && Date.parse(s.startUtc) >= weekAgo);
  if (msg.section) { const c2 = cands.filter((s) => s.section === msg.section); if (c2.length) cands = c2; }
  if (msg.mock) { const c3 = cands.filter((s) => s.mock === msg.mock); if (c3.length) cands = c3; }
  if (!cands.length) { log({ level: 'warn', kind: 'review', msg: `Solutions page on ${msg.platform} had no matching recorded section in the last 7 days` }); return { ok: false, error: 'No matching recorded section in the last 7 days' }; }
  // choose the session whose recorded answers agree most with "your answer" on the page
  let best = null, bestScore = -1;
  for (const s of cands.slice().reverse()) {
    let score = 0;
    for (const it of msg.items) { const L = s.labels[String(it.label)]; if (!L) continue; score += 1; if (it.yours != null && String(normAns(it.yours, L.type)) === String(L.final)) score += 2; }
    if (score > bestScore) { best = s; bestScore = score; }
  }
  const patches = [];
  for (const it of msg.items) {
    if (it.correct == null) continue;
    const L = best.labels[String(it.label)]; if (!L) continue;
    const set = {}; const a = normAns(it.correct, L.type);
    if (a !== null) set.answer = a;
    if (it.timeMs != null) set.platformTimeMs = it.timeMs;
    if (it.solution) set.solution = it.solution;
    patches.push({ sid: best.sid, q: L.i, set });
  }
  if (!patches.length) return { ok: false, error: 'No answers found on this page' };
  const meta = { exam: best.exam, platform: best.platform, mock: best.mock, section: best.section, startUtc: new Date().toISOString(), tzOffsetMin: -new Date().getTimezoneOffset(), kind: 'review' };
  const bytes = await encodeReview({ meta, targets: [best.sid], patches });
  const filename = fileName({ ...meta, sid: crypto.randomUUID() });
  await quietDownload({ url: toDataUrl(bytes), filename, conflictAction: 'uniquify', saveAs: false });
  reviewSeen[hash] = Date.now(); await store.set({ reviewSeen });
  log({ kind: 'review', msg: `${msg.auto ? 'Auto-captured' : 'Captured'} answer key for ${patches.length} question(s) (${best.section || best.mock})` });
  return { ok: true, matched: patches.length, target: best.sid, file: filename };
}

// ---------- messages ----------
const guardedTabs = new Map();
async function onGuard(msg, tabId) {
  guardedTabs.set(tabId, { host: msg.host, level: msg.level, rule: msg.rule });
  badge(tabId, msg.level === 'hard' ? 'OFF' : 'ASK', msg.level === 'hard' ? '#616161' : '#b26a00');
  log({ kind: 'guard', level: 'warn', msg: msg.level === 'hard' ? `Not recording on ${msg.host}: real exam software (rule ${msg.rule}). This is never recorded.` : `Paused on ${msg.host}: this platform also runs real exams (rule ${msg.rule}). Use "Record anyway on this site" if it is practice.` }, 'guard:' + msg.host);
  return { ok: true };
}
async function siteAllowed(host) { const { allowedSites = [] } = await store.get('allowedSites'); return { allowed: allowedSites.includes(host) }; }
async function allowSite(host, tabId) {
  const { allowedSites = [] } = await store.get('allowedSites');
  if (!allowedSites.includes(host)) allowedSites.push(host);
  await store.set({ allowedSites }); guardedTabs.delete(tabId);
  log({ kind: 'guard', msg: `Owner allowed recording on ${host}` });
  if (tabId != null) chrome.tabs.sendMessage(tabId, { type: 'allowSite', host }).catch(() => {});
  return { ok: true };
}
async function onDiag(msg) {
  // at most one automatic outline per site per day (manual ones from the popup always save)
  if (!/^manual/.test(msg.reason || '')) {
    const { diagSeen = {} } = await store.get('diagSeen'); const key = msg.host;
    if (Date.now() - (diagSeen[key] || 0) < 864e5) return { ok: true, skipped: true };
    diagSeen[key] = Date.now(); await store.set({ diagSeen });
  }
  const now = new Date(); const p = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  const body = { kind: 'mocktracker-diagnostic', v: 1, at: now.toISOString(), ext: chrome.runtime.getManifest().version, ...msg, type: undefined };
  const json = JSON.stringify(body);
  const filename = `MockTracker/diagnostics/${stamp}_${String(msg.host).replace(/[^A-Za-z0-9.-]+/g, '-').slice(0, 40)}.json`;
  await quietDownload({ url: 'data:application/json;base64,' + btoa(unescape(encodeURIComponent(json))), filename, conflictAction: 'uniquify', saveAs: false }).catch(() => {});
  log({ level: 'warn', kind: 'diag', msg: `Page outline saved for ${msg.host} (${msg.reason}). Drop the MockTracker folder into the website to report it.` });
  return { ok: true };
}
async function onDetached(sid, graceMs = 20000) {
  await serial(async () => { const k = `j:${sid}`; const h = (await store.get(k))[k]; if (h && h.status === 'recording') { h.detachedAt = Date.now(); await store.set({ [k]: h }); } });
  setTimeout(() => checkDetached(sid), graceMs);
  return { ok: true };
}
async function checkDetached(sid) {
  const k = `j:${sid}`; const h = (await store.get(k))[k];
  if (h && h.status === 'recording' && h.detachedAt && h.lastActivity <= h.detachedAt + 1000) await finalize(sid, 'page-closed');
}
async function resume(msg, tabId) {
  for (const h of await headers()) {
    if (h.status !== 'recording' || h.tabId !== tabId) continue;
    if (msg.anyUrl ? h.meta?.platform !== msg.host : h.meta?.url !== msg.url) continue;
    if (Date.now() - (h.lastActivity || 0) > (msg.anyUrl ? 300000 : 180000)) continue;
    if (msg.section && h.meta?.section && msg.section !== h.meta.section) continue;
    const chunks = await store.get(h.seqs.map((s) => `c:${h.sid}:${s}`));
    const stringsCount = Object.values(chunks).reduce((n, c) => n + (c?.strings?.length || 0), 0);
    const idx = {}; for (const c of Object.values(chunks)) for (const q of c?.questions || []) if (q?.key != null) idx[q.key] = q.i;
    const answeredQs = new Set(); for (const c of Object.values(chunks)) for (const e of c?.events || []) if (e.type === 3 || e.type === 5) answeredQs.add(e.q);
    return { sid: h.sid, t0: Date.parse(h.meta.startUtc), nextSeq: Math.max(-1, ...h.seqs) + 1, stringsCount, meta: h.meta, section: h.meta.section, idx, answered: answeredQs.size, wallStart: h.created || Date.parse(h.meta.startUtc) };
  }
  return { sid: null };
}
// ---------- record-everything mode (raw.js, SPEC §15): unprocessed recordings, worked out later by Claude ----------
const RAW_IDLE_MS = 10 * 60e3, RAW_DOC_MAX = 1900000;
const rawCache = new Map(); let rawQ = Promise.resolve(), rawSaveT = null;
const rawDo = (fn) => (rawQ = rawQ.then(fn).catch((e) => { log({ level: 'warn', kind: 'raw', msg: 'Record-everything: ' + e.message }, 'rawerr:' + e.message, 600e3); return null; }));
async function rawGet(rid) { if (rawCache.has(rid)) return rawCache.get(rid); const k = 'raw:' + rid; const r = (await store.get(k))[k] || null; if (r) rawCache.set(rid, r); return r; }
function rawSaveSoon() { clearTimeout(rawSaveT); rawSaveT = setTimeout(rawSaveNow, 2000); }
async function rawSaveNow() { const o = {}; for (const [rid, r] of rawCache) o['raw:' + rid] = r; if (Object.keys(o).length) await store.set(o); }
async function rawIds() { return (await store.get('rawList')).rawList || []; }
async function rawListSet(fn) { const l = await rawIds(); await store.set({ rawList: fn(l) }); }
async function rawSite(msg) {
  const { rawSites = {} } = await store.get('rawSites');
  if (msg.mode) { rawSites[msg.host] = msg.mode; await store.set({ rawSites }); log({ kind: 'raw', msg: msg.mode === 'never' ? `Record-everything: never ask on ${msg.host}` : `Record-everything: always on ${msg.host}` }); }
  return { mode: rawSites[msg.host] || null };
}
function rawStart(msg, sender) {
  return rawDo(async () => {
    if (await isPaused()) return { rid: null };
    if (msg.always) await rawSite({ host: msg.host, mode: 'always' });
    const rid = crypto.randomUUID(), t = Date.now();
    rawCache.set(rid, { v: 1, rid, host: msg.host, url: msg.url, title: msg.title, startUtc: new Date(t).toISOString(), tzOffsetMin: -new Date().getTimezoneOffset(), tabId: sender.tab?.id ?? null, status: 'recording', lastAt: t, screens: [], events: [], imgs: 0, ext: chrome.runtime.getManifest().version });
    await rawSaveNow(); await rawListSet((l) => [...l, rid]);
    log({ kind: 'raw', msg: `Recording everything on ${msg.host} (asked first: this screen isn't known yet)` });
    return { rid };
  });
}
function rawContinue(msg) { return rawDo(async () => { const r = await rawGet(msg.rid); if (!r || r.status !== 'recording') return { ok: false }; return { ok: true, n: r.screens.length }; }); }
function rawScreen(msg, sender) {
  return rawDo(async () => {
    const r = await rawGet(msg.rid); if (!r || r.status !== 'recording') return { ok: false };
    r.lastAt = Date.now(); if (sender.tab?.id != null) r.tabId = sender.tab.id;
    r.screens.push({ n: msg.n, t: msg.t, url: String(msg.url || '').slice(0, 300), title: String(msg.title || '').slice(0, 200), text: String(msg.text || '').slice(0, 15000), sel: (msg.sel || []).slice(0, 12) });
    try { // the picture: only of this tab, only when it is the visible one
      const tab = sender.tab; const [active] = tab ? await chrome.tabs.query({ active: true, windowId: tab.windowId }) : [];
      if (active?.id === tab?.id) {
        const wait = 600 - (Date.now() - lastShotAt); if (wait > 0) await new Promise((res) => setTimeout(res, wait)); lastShotAt = Date.now();
        const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 55 });
        await store.set({ [`rawimg:${r.rid}:${msg.n}`]: url }); r.imgs += 1;
      }
    } catch { /* no picture for this screen */ }
    rawSaveSoon(); return { ok: true };
  });
}
function rawEvent(msg) { return rawDo(async () => { const r = await rawGet(msg.rid); if (!r || r.status !== 'recording') return { ok: false }; r.lastAt = Date.now(); if (r.events.length < 5000) r.events.push(msg.ev); rawSaveSoon(); return { ok: true }; }); }
function rawEnd(rid, reason) {
  return rawDo(async () => {
    const r = await rawGet(rid); if (!r || r.status !== 'recording') return { ok: true };
    r.status = 'done'; r.endUtc = new Date(r.lastAt).toISOString(); r.endReason = reason;
    if (!r.screens.length) { rawCache.delete(rid); await store.remove('raw:' + rid); await rawListSet((l) => l.filter((x) => x !== rid)); return { ok: true }; }
    await rawSaveNow();
    log({ kind: 'raw', msg: `Kept everything from ${r.host}: ${r.screens.length} screen(s), ${r.events.filter((e) => e.kind === 'click').length} click(s) (${reason}); Claude works out the questions on the website` });
    return { ok: true };
  }).then((x) => { rawUpload().catch(() => {}); return x; });
}
async function rawSweep() {
  for (const rid of await rawIds()) {
    const r = await rawGet(rid); if (!r || r.status !== 'recording') continue;
    let alive = true; try { await chrome.tabs.get(r.tabId); } catch { alive = false; }
    if (Date.now() - r.lastAt > RAW_IDLE_MS || (!alive && Date.now() - r.lastAt > 120e3)) await rawEnd(rid, alive ? 'idle' : 'tab-closed');
  }
  await rawUpload();
}
let rawUploading = null;
function rawUpload() { if (!rawUploading) rawUploading = rawUploadNow().finally(() => { rawUploading = null; }); return rawUploading; }
async function rawUploadNow() {
  const dv = await driveSettings(); if (!dv?.person) return;
  for (const rid of await rawIds()) {
    const r = await rawGet(rid); if (!r || r.status !== 'done') continue;
    const keys = r.screens.map((x) => `rawimg:${rid}:${x.n}`); const imgs = await store.get(keys);
    // pictures first, a few per document; the main document last, so its presence means everything arrived
    const parts = []; let cur = {}, size = 0;
    for (const x of r.screens) { const u = imgs[`rawimg:${rid}:${x.n}`]; if (!u) continue; if (size + u.length > RAW_DOC_MAX && size) { parts.push(cur); cur = {}; size = 0; } cur[x.n] = u; size += u.length; }
    if (size) parts.push(cur);
    try {
      for (let k = 0; k < parts.length; k++) await drivePost({ action: 'docPut', key: `rawimg-${rid}-${k}`, doc: { rid, k, imgs: parts[k] } });
      const doc = { ...r, person: dv.person, imgDocs: parts.length, processed: null }; delete doc.tabId;
      let txt = JSON.stringify(doc); for (let cap = 8000; txt.length > RAW_DOC_MAX && cap >= 1000; cap = Math.floor(cap / 2)) { doc.screens = doc.screens.map((x) => ({ ...x, text: x.text.slice(0, cap) })); txt = JSON.stringify(doc); }
      await drivePost({ action: 'docPut', key: `raw-${rid}`, doc });
      rawCache.delete(rid); await store.remove(['raw:' + rid, ...keys]); await rawListSet((l) => l.filter((x) => x !== rid));
      log({ kind: 'drive', msg: `Sent an unprocessed recording (${r.host}, ${r.screens.length} screen(s)) to ${dv.person}'s Google Drive` });
    } catch (e) { await store.set({ driveLast: { at: Date.now(), error: e.message } }); return; }
  }
}
// GMAT Club Tests results pages (gct.js, SPEC §15.2): the review table of a finished test, sent to Drive once
async function gctSeen(id) { const { gctDone = {} } = await store.get('gctDone'); return { seen: !!gctDone[id] }; }
async function gctSave(doc) {
  const { gctPending = {} } = await store.get('gctPending'); gctPending[doc.id] = doc; await store.set({ gctPending });
  log({ kind: 'raw', msg: `Read GMAT Club test ${doc.id} (${doc.title}): ${Object.entries(doc.sections).map(([k, r]) => `${k} ${r.length}`).join(', ')}` });
  await gctFlush(); return { ok: true };
}
async function gctFlush() {
  const dv = await driveSettings(); if (!dv?.person) return;
  const { gctPending = {}, gctDone = {} } = await store.get(['gctPending', 'gctDone']);
  for (const [id, doc] of Object.entries(gctPending)) {
    try { await drivePost({ action: 'docPut', key: `gct-${id}`, doc: { ...doc, person: dv.person } }); } catch { return; }
    delete gctPending[id]; gctDone[id] = Date.now(); await store.set({ gctPending, gctDone });
    log({ kind: 'drive', msg: `Sent GMAT Club test ${id} to ${dv.person}'s Google Drive; the website adds it to Sessions` });
  }
}
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'sweep') { rawSweep().catch(() => {}); gctFlush().catch(() => {}); } });
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const tabId = sender.tab?.id;
  const p = msg?.type === 'flush' ? onFlush(msg, tabId)
    : msg?.type === 'end' ? finalize(msg.sid, msg.reason).then(() => ({ ok: true }))
    : msg?.type === 'review' ? onReview(msg)
    : msg?.type === 'guard' ? onGuard(msg, tabId)
    : msg?.type === 'config' ? Promise.all([getConfig(), isPaused(), store.get('learned')]).then(([config, paused, l]) => ({ config, paused, learned: (l.learned || {})[sender.url ? new URL(sender.url).hostname : ''] || null }))
    : msg?.type === 'learn' ? store.get('learned').then(async ({ learned = {} }) => { learned[msg.host] = msg.selector; await store.set({ learned }); log({ kind: 'learn', msg: `Learned where questions are on ${msg.host} (${msg.selector})` }, 'learn:' + msg.host + msg.selector); return { ok: true }; })
    : msg?.type === 'setPaused' ? setPaused(!!msg.value).then(() => ({ ok: true }))
    : msg?.type === 'siteAllowed' ? siteAllowed(msg.host)
    : msg?.type === 'allowSite' ? allowSite(msg.host, msg.tabId)
    : msg?.type === 'frameLabel' ? (tabId != null ? chrome.tabs.sendMessage(tabId, { type: 'sharedLabel', text: msg.text, num: msg.num, section: msg.section }).catch(() => {}) : Promise.resolve()).then(() => ({ ok: true }))
    : msg?.type === 'diag' ? onDiag(msg)
    : msg?.type === 'resume' ? resume(msg, tabId)
    : msg?.type === 'detached' ? onDetached(msg.sid, msg.graceMs)
    : msg?.type === 'shot' ? onShot(msg, sender)
    : msg?.type === 'gctSeen' ? gctSeen(msg.id)
    : msg?.type === 'gctSave' ? gctSave(msg.doc)
    : msg?.type === 'rawSite' ? rawSite(msg)
    : msg?.type === 'rawStart' ? rawStart(msg, sender)
    : msg?.type === 'rawContinue' ? rawContinue(msg)
    : msg?.type === 'rawScreen' ? rawScreen(msg, sender)
    : msg?.type === 'rawEvent' ? rawEvent(msg)
    : msg?.type === 'rawEnd' ? rawEnd(msg.rid, msg.reason || 'stopped')
    : msg?.type === 'log' ? log({ level: msg.level || 'info', kind: msg.kind || 'content', host: msg.host, msg: msg.msg }, msg.level === 'error' ? 'e:' + msg.msg : null).then(() => ({ ok: true }))
    : msg?.type === 'resave' ? resaveAll()
    : msg?.type === 'clearWarnings' ? store.set({ warnings: [] }).then(() => ({ ok: true }))
    : msg?.type === 'popupStatus' ? popupStatus(msg.tabId)
    : msg?.type === 'driveSetup' ? driveSetup(msg)
    : msg?.type === 'driveFlush' ? flushOutbox()
    : msg?.type === 'saveSkipped' ? saveSkipped()
    : msg?.type === 'fullLog' ? (async () => ({ ok: true, log: (await store.get('log')).log || [], drive: await driveStatus(), version: chrome.runtime.getManifest().version }))()
    : null;
  if (!p) return false;
  p.then(reply, (e) => reply({ ok: false, error: String(e) }));
  return true;
});
async function popupStatus(tabId) {
  const { idx = [] } = await store.get('idx');
  const hs = await headers();
  const { log: L = [], warnings = [] } = await store.get(['log', 'warnings']);
  const cfg = await getConfig();
  return { ok: true, skippedKept: hs.filter((h) => h.status === 'skipped').length, drive: await driveStatus(), paused: await isPaused(), guard: guardedTabs.get(tabId) || null, cfgVersion: cfg?.version, updatePending, safetyCopies: (await allCopies()).length, warnings,
    log: L.filter((e) => e.level !== 'info' || ['guard', 'review', 'update', 'recover', 'resume', 'safety', 'drive', 'save'].includes(e.kind)).slice(-8).reverse(),
    recording: hs.filter((h) => h.status === 'recording' && h.tabId === tabId).map((h) => ({ section: h.meta?.section, since: h.created })), pending: hs.filter((h) => h.status !== 'recording' && h.status !== 'skipped').length, recent: idx.slice(-5).reverse().map((s) => ({ file: s.file, at: s.startUtc })) };
}
// ---------- the on/off switch (Pause / Start), remembered across restarts ----------
async function isPaused() { return !!(await store.get('paused')).paused; }
async function setPaused(v) {
  await store.set({ paused: v });
  await chrome.action.setBadgeText({ text: v ? 'II' : '' }).catch(() => {});
  if (v) await chrome.action.setBadgeBackgroundColor({ color: '#616161' }).catch(() => {});
  log({ kind: 'pause', msg: v ? 'Paused by you: nothing is recorded until you press Start' : 'Started by you: recording begins when a question appears' });
  for (const t of await chrome.tabs.query({}).catch(() => [])) chrome.tabs.sendMessage(t.id, { type: v ? 'pause' : 'resume' }).catch(() => {});
  if (v) setTimeout(async () => { // sessions whose page is gone (cut off) can't hear "pause": save them here
    for (const h of await headers()) if (h.status === 'recording') await finalize(h.sid, 'paused').catch(() => {});
    for (const rid of await rawIds()) { const r = await rawGet(rid); if (r?.status === 'recording') await rawEnd(rid, 'paused'); }
  }, 3000);
  setTimeout(() => sendPulse(v ? 'paused' : 'started', true).catch(() => {}), 5000);
}
chrome.commands.onCommand.addListener(async (cmd) => { if (cmd === 'toggle-recording') setPaused(!(await isPaused())); });
isPaused().then((p) => p && chrome.action.setBadgeText({ text: 'II' }).catch(() => {}));
// test hook (used by the automated end-to-end tests only)
self.__mt = { gctFlush, rawSweep, rawUpload, rawIds, rawGet, rawEnd, rawSaveNow, sweep, finalize, headers, fetchConfig, getConfig, log, allowSite, resaveAll, allCopies, setPaused, isPaused, driveSetup, flushOutbox, outboxAll, driveStatus, sendPulse, pulseData, saveSkipped, folderListing };
