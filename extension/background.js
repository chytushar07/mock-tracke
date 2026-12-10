// Mock Tracker service worker: journals every flush to chrome.storage.local, turns a
// finished section into one verified PNG and saves it to Downloads/MockTracker/YYYY/MM/.
import { encodeSession, encodeReview, fileName } from './codec/mtpng.js';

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

// ---------- journal ----------
async function onFlush(msg, tabId) {
  await store.set({ [`c:${msg.sid}:${msg.seq}`]: { events: msg.events, cursor: msg.cursor, strings: msg.strings, questions: msg.questions } });
  await serial(async () => {
    const k = `j:${msg.sid}`; const h = (await store.get(k))[k] || { status: 'recording', seqs: [], created: Date.now() };
    if (h.status !== 'recording') return;
    h.meta = msg.meta; h.tabId = tabId; h.lastActivity = Date.now();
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
    for (const q of questions) q.fp ??= await fingerprint(q);
    const meta = { ...h.meta, strings, recovered: recovered || !!h.meta?.recovered, endReason: reason, deviceId: await deviceId(), ext: chrome.runtime.getManifest().version };
    meta.durationMs = Math.max(0, ...events.map((e) => e.t || 0), ...cursor.map((c) => c.t || 0));
    let bytes;
    try { bytes = await encodeSession({ meta, questions, events, cursor }); }
    catch (e) { h.status = 'failed'; h.error = String(e); await store.set({ [k]: h }); return; }
    const filename = fileName(meta);
    h.status = 'saving'; h.filename = filename; await store.set({ [k]: h });
    try {
      const id = await chrome.downloads.download({ url: toDataUrl(bytes), filename, conflictAction: 'uniquify', saveAs: false });
      h.downloadId = id; await store.set({ [k]: h, [`dl:${id}`]: sid });
    } catch (e) { h.status = 'failed'; h.error = String(e); await store.set({ [k]: h }); return; }
    await remember(meta, questions, filename);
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
    if (d.state.current === 'complete') { await store.remove([key, k, ...h.seqs.map((s) => `c:${sid}:${s}`)]); }
    else if (d.state.current === 'interrupted') { h.status = 'failed'; h.error = 'download interrupted'; await store.set({ [k]: h }); await store.remove(key); }
  });
});

// ---------- sweeps: idle, closed tabs, crash recovery, retries ----------
async function headers() { const all = await store.get(null); return Object.entries(all).filter(([k]) => k.startsWith('j:')).map(([k, h]) => ({ sid: k.slice(2), ...h })); }
async function sweep(startup = false) {
  for (const h of await headers()) {
    if (startup && h.status === 'recording') { await finalize(h.sid, 'recovered', true); continue; }
    if (h.status === 'failed') { await finalize(h.sid, h.endReason || 'retry'); continue; }
    if (h.status === 'saving' && Date.now() - (h.lastActivity || 0) > 10 * 60 * 1000) {
      // a download that never reported back: try again
      const k = `j:${h.sid}`; const cur = (await store.get(k))[k]; if (cur) { cur.status = 'failed'; await store.set({ [k]: cur }); }
      continue;
    }
    if (h.status !== 'recording') continue;
    let tabAlive = true; try { await chrome.tabs.get(h.tabId); } catch { tabAlive = false; }
    if (!tabAlive && Date.now() - h.lastActivity > 5000) await finalize(h.sid, 'tab-closed');
    else if (Date.now() - h.lastActivity > IDLE_END_MS) await finalize(h.sid, 'idle');
  }
}
chrome.alarms.create('sweep', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'sweep') sweep(); });
chrome.runtime.onStartup.addListener(() => sweep(true));
chrome.runtime.onInstalled.addListener(() => sweep(false));
chrome.tabs.onRemoved.addListener((tabId) => setTimeout(async () => { for (const h of await headers()) if (h.tabId === tabId && h.status === 'recording') await finalize(h.sid, 'tab-closed'); }, 3000));

// ---------- review images ----------
function normAns(v, type) {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  if (type === 'mcq') { if (/^[A-E]$/i.test(s)) return s.toUpperCase().charCodeAt(0) - 65; if (/^[1-5]$/.test(s)) return +s - 1; }
  return s;
}
async function onReview(msg) {
  const { idx = [] } = await store.get('idx');
  const weekAgo = Date.now() - 7 * 864e5;
  let cands = idx.filter((s) => s.platform === msg.platform && Date.parse(s.startUtc) >= weekAgo);
  if (msg.section) { const c2 = cands.filter((s) => s.section === msg.section); if (c2.length) cands = c2; }
  if (msg.mock) { const c3 = cands.filter((s) => s.mock === msg.mock); if (c3.length) cands = c3; }
  if (!cands.length) return { ok: false, error: 'No matching recorded section in the last 7 days' };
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
  await chrome.downloads.download({ url: toDataUrl(bytes), filename, conflictAction: 'uniquify', saveAs: false });
  return { ok: true, matched: patches.length, target: best.sid, file: filename };
}

// ---------- messages ----------
const guardedTabs = new Set();
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const tabId = sender.tab?.id;
  const p = msg?.type === 'flush' ? onFlush(msg, tabId)
    : msg?.type === 'end' ? finalize(msg.sid, msg.reason).then(() => ({ ok: true }))
    : msg?.type === 'review' ? onReview(msg)
    : msg?.type === 'guard' ? Promise.resolve(guardedTabs.add(tabId)).then(() => ({ ok: true }))
    : msg?.type === 'popupStatus' ? popupStatus(msg.tabId)
    : null;
  if (!p) return false;
  p.then(reply, (e) => reply({ ok: false, error: String(e) }));
  return true;
});
async function popupStatus(tabId) {
  const { idx = [] } = await store.get('idx');
  const hs = await headers();
  return { ok: true, guarded: guardedTabs.has(tabId), recording: hs.filter((h) => h.status === 'recording' && h.tabId === tabId).map((h) => ({ section: h.meta?.section, since: h.created })), pending: hs.filter((h) => h.status !== 'recording').length, recent: idx.slice(-5).reverse().map((s) => ({ file: s.file, at: s.startUtc })) };
}
chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'toggle-recording') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) chrome.tabs.sendMessage(tab.id, { type: 'toggle' }).catch(() => {});
});
// test hook (used by the automated end-to-end tests only)
self.__mt = { sweep, finalize, headers };
