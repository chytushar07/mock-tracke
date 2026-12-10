// Mock Tracker service worker: journals every flush to chrome.storage.local, turns a
// finished section into one verified PNG and saves it to Downloads/MockTracker/YYYY/MM/.
import { encodeSession, encodeReview, encodeQuestion, fileName } from './codec/mtpng.js';
import { computeMetrics } from './codec/metrics.js';
import './adapters.js'; // sets self.MT_BUNDLED_CONFIG
import './guard.js';

const store = chrome.storage.local;
const IDLE_END_MS = 15 * 60 * 1000;
let queue = Promise.resolve();
const serial = (fn) => (queue = queue.then(fn, fn));

const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function fingerprint(q) {
  const s = `${q.stem || ''}|${(q.options || []).join('|')}`.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!s.replace(/\|/g, '').trim()) return null;
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).slice(0, 16);
}
async function deviceId() {
  const { deviceId: d } = await store.get('deviceId'); if (d) return d;
  const id = crypto.randomUUID(); await store.set({ deviceId: id }); return id;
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
async function quietDownload(opts) {
  clearTimeout(uiTimer); await setDownloadUi(false);
  try { const id = await chrome.downloads.download(opts); ourDownloads.add(id); return id; }
  finally { uiTimer = setTimeout(() => { if (!ourDownloads.size) setDownloadUi(true); }, 1500); }
}
chrome.downloads.onChanged.addListener((d) => {
  if (!d.state || d.state.current === 'in_progress' || !ourDownloads.has(d.id)) return;
  ourDownloads.delete(d.id);
  if (!ourDownloads.size) { clearTimeout(uiTimer); uiTimer = setTimeout(() => setDownloadUi(true), 1500); }
});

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
    const r = indexedDB.open('mt', 2);
    r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('images')) d.createObjectStore('images', { keyPath: 'sid' }); if (!d.objectStoreNames.contains('shots')) d.createObjectStore('shots', { keyPath: 'key' }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}

// ---------- screenshots of each question (what the student actually saw, diagrams included) ----------
let shotQ = Promise.resolve(), lastShotAt = 0;
const SHOT_W = 1000, MAX_SHOTS = 3;
function onShot(msg, sender) {
  const done = shotQ = shotQ.then(async () => {
    const tab = sender.tab; if (!tab) return;
    const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    if (active?.id !== tab.id) return; // never capture a different tab
    const wait = 600 - (Date.now() - lastShotAt); if (wait > 0) await new Promise((r) => setTimeout(r, wait)); // Chrome allows ~2 captures/s
    lastShotAt = Date.now();
    const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    const blob = await (await fetch(url)).blob();
    const d = await idb();
    await new Promise((res) => { const t = d.transaction('shots', 'readwrite'); t.objectStore('shots').put({ key: `${msg.sid}|${msg.i}|${msg.k}`, sid: msg.sid, i: msg.i, k: msg.k, blob, at: Date.now() }); t.oncomplete = res; t.onerror = res; });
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
  const bms = []; for (const x of list.sort((a, b) => a.k - b.k).slice(0, MAX_SHOTS)) { try { bms.push(await createImageBitmap(x.blob)); } catch { /* skip */ } }
  if (!bms.length) return null;
  const hs = bms.map((b) => Math.round(b.height * SHOT_W / b.width)); const H = hs.reduce((a, b) => a + b, 0);
  const c = new OffscreenCanvas(SHOT_W, H); const g = c.getContext('2d'); let y = 0;
  bms.forEach((b, k) => { g.drawImage(b, 0, y, SHOT_W, hs[k]); y += hs[k]; if (k) { g.fillStyle = '#c2185b'; g.fillRect(0, y - hs[k], SHOT_W, 3); } });
  const px = g.getImageData(0, 0, SHOT_W, H).data; const rgb = new Uint8Array(SHOT_W * H * 3);
  for (let i = 0, j = 0; i < px.length; i += 4, j += 3) { rgb[j] = px[i]; rgb[j + 1] = px[i + 1]; rgb[j + 2] = px[i + 2]; }
  return { w: SHOT_W, h: H, rgb };
}
async function saveQuestionImages(meta, questions, events) {
  const shots = await shotsFor(meta.sid);
  const rows = computeMetrics({ meta, questions, events });
  let n = 0;
  for (const q of questions) {
    const mine = shots.filter((x) => x.i === q.i);
    const m = rows.find((r) => r.i === q.i) || {};
    const evs = events.filter((e) => e.q === q.i);
    try {
      const bytes = await encodeQuestion({ meta: { sid: meta.sid, exam: meta.exam, platform: meta.platform, mock: meta.mock, section: meta.section, startUtc: meta.startUtc, tzOffsetMin: meta.tzOffsetMin, url: meta.url }, i: q.i, question: q, metrics: m, events: evs }, await composeShots(mine));
      const filename = fileName({ ...meta, kind: 'question', label: q.label, i: q.i });
      await quietDownload({ url: toDataUrl(bytes), filename, conflictAction: 'uniquify', saveAs: false });
      n++;
    } catch (e) { log({ level: 'warn', kind: 'question', msg: `Question image ${q.label} failed: ${e.message}` }); }
  }
  await dropShots(shots);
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
async function maybeUpdate() {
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
    if (!h.badged) { h.badged = true; badge(tabId, 'REC', '#d32f2f'); }
    if (!h.seqs.includes(msg.seq)) h.seqs.push(msg.seq);
    await store.set({ [k]: h });
  });
  return { ok: true };
}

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
    for (const q of questions) { q.fp ??= await fingerprint(q); if (!('final' in q)) q.final = null; }
    const meta = { ...h.meta, strings, recovered: recovered || !!h.meta?.recovered, endReason: reason, deviceId: await deviceId(), ext: chrome.runtime.getManifest().version };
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
      .then((n) => tell(h.tabId, `Saved to Downloads › MockTracker · ${meta.section || 'section'} · ${questions.length} question${questions.length === 1 ? '' : 's'}${n ? ` + ${n} question image${n === 1 ? '' : 's'}` : ''}`))
      .catch((e) => { log({ level: 'warn', kind: 'question', msg: 'Question images failed: ' + e.message }); tell(h.tabId, 'Section saved, but question images failed (see the log)', false); });
  });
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
    if (h.status !== 'recording') continue;
    if (h.detachedAt && Date.now() - h.detachedAt > 30000) { await checkDetached(h.sid); continue; }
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
    const L = best.labels[String(it.label)]; if (!L) continue;
    const set = {}; const a = normAns(it.correct, L.type);
    if (a !== null) set.answer = a;
    if (it.timeMs != null) set.platformTimeMs = it.timeMs;
    if (it.solution) set.solution = it.solution;
    patches.push({ sid: best.sid, q: L.i, set });
  }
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
async function onDetached(sid) {
  await serial(async () => { const k = `j:${sid}`; const h = (await store.get(k))[k]; if (h && h.status === 'recording') { h.detachedAt = Date.now(); await store.set({ [k]: h }); } });
  setTimeout(() => checkDetached(sid), 20000);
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
    return { sid: h.sid, t0: Date.parse(h.meta.startUtc), nextSeq: Math.max(-1, ...h.seqs) + 1, stringsCount, meta: h.meta, section: h.meta.section, idx };
  }
  return { sid: null };
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const tabId = sender.tab?.id;
  const p = msg?.type === 'flush' ? onFlush(msg, tabId)
    : msg?.type === 'end' ? finalize(msg.sid, msg.reason).then(() => ({ ok: true }))
    : msg?.type === 'review' ? onReview(msg)
    : msg?.type === 'guard' ? onGuard(msg, tabId)
    : msg?.type === 'config' ? getConfig().then((config) => ({ config }))
    : msg?.type === 'siteAllowed' ? siteAllowed(msg.host)
    : msg?.type === 'allowSite' ? allowSite(msg.host, msg.tabId)
    : msg?.type === 'frameLabel' ? (tabId != null ? chrome.tabs.sendMessage(tabId, { type: 'sharedLabel', text: msg.text, num: msg.num, section: msg.section }).catch(() => {}) : Promise.resolve()).then(() => ({ ok: true }))
    : msg?.type === 'diag' ? onDiag(msg)
    : msg?.type === 'resume' ? resume(msg, tabId)
    : msg?.type === 'detached' ? onDetached(msg.sid)
    : msg?.type === 'shot' ? onShot(msg, sender)
    : msg?.type === 'log' ? log({ level: msg.level || 'info', kind: msg.kind || 'content', host: msg.host, msg: msg.msg }, msg.level === 'error' ? 'e:' + msg.msg : null).then(() => ({ ok: true }))
    : msg?.type === 'resave' ? resaveAll()
    : msg?.type === 'clearWarnings' ? store.set({ warnings: [] }).then(() => ({ ok: true }))
    : msg?.type === 'popupStatus' ? popupStatus(msg.tabId)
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
  return { ok: true, guard: guardedTabs.get(tabId) || null, cfgVersion: cfg?.version, updatePending, safetyCopies: (await allCopies()).length, warnings,
    log: L.filter((e) => e.level !== 'info' || ['guard', 'review', 'update', 'recover', 'resume', 'safety'].includes(e.kind)).slice(-8).reverse(),
    recording: hs.filter((h) => h.status === 'recording' && h.tabId === tabId).map((h) => ({ section: h.meta?.section, since: h.created })), pending: hs.filter((h) => h.status !== 'recording').length, recent: idx.slice(-5).reverse().map((s) => ({ file: s.file, at: s.startUtc })) };
}
chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'toggle-recording') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) chrome.tabs.sendMessage(tab.id, { type: 'toggle' }).catch(() => {});
});
// test hook (used by the automated end-to-end tests only)
self.__mt = { sweep, finalize, headers, fetchConfig, getConfig, log, allowSite, resaveAll, allCopies };
