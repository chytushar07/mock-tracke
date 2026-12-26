// Mock Tracker data core: everything the website does except drawing it. Ported from web/app.js (v0.7) on 16 Dec 2026:
// the same folder sync, Google Drive load and backup, Claude labels / answer checks / reports, scores and laptop
// reports, now as a store the React screens subscribe to. Messages that used to be written into the page are state.
import { decode, encodeSession, fileName } from '../../../codec/mtpng.js';
import { rawPrompt, sessionsFromRaw } from '../../../codec/raw.js';
import { gctSessions } from '../../../codec/gct.js';
import { History } from '../../../codec/history.js';
import { promptFromStencil } from '../../../codec/stencil.js';
import { validScore, isTotal, DEFAULT_TARGET } from '../../../codec/score.js';
import { PROFILES, currentCode, logout as forget } from '../../../web/profiles.js';
import { checkNames } from '../../../web/names.js';

const LEGACY = 'Tushar';
export const REPO = 'chytushar07/mock-tracke';
const clean = (o) => JSON.parse(JSON.stringify(o));
const withTimeout = async (p, ms = 10000) => { let t; try { return await Promise.race([p, new Promise((_, r) => { t = setTimeout(() => r(new Error('timeout')), ms); })]); } finally { clearTimeout(t); } };
const cleanLabel = (s) => String(s ?? '').replace(/[^A-Za-z0-9.-]+/g, '-').replace(/-+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 6) || 'na';
const loadDriveConfig = async () => { try { return await import(/* @vite-ignore */ new URL('drive-config.js', document.baseURI).href); } catch { return {}; } };

export function createCore(PROFILE) {
  const pkey = (k) => (PROFILE === LEGACY ? k : `${PROFILE}:${k}`);
  const lsGet = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  const lsSet = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* storage blocked */ } };

  // ---------- state the screens read ----------
  let state = {
    profile: PROFILE, v: 0, dataV: 0, imgV: 0,
    sync: '', prog: '', progress: null, label: '', store: '', storeInfo: '', busy: false,
    folder: { supported: !!window.showDirectoryPicker && window === window.top, name: '', has: false },
    drive: { kind: null, folderUrl: '', needConnect: false, connected: false },
    strangers: [], laptopWarnings: [], pulses: null, pulsesBusy: false, pulsesError: '', canLaptops: false,
    selected: null, report: { text: '', working: false, note: '' }, keyMsg: '', loaded: false, mode: 'loading',
  };
  const subs = new Set();
  let raf = 0;
  const emit = (patch = {}, data = false) => {
    state = { ...state, ...patch, v: state.v + 1, dataV: state.dataV + (data ? 1 : 0) };
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; for (const f of subs) f(); });
  };
  const set = (patch) => emit(patch);

  // ---------- activity log ----------
  let actLog = []; try { actLog = JSON.parse(localStorage.getItem(pkey('mt-actlog')) || '[]'); } catch { /* fresh */ }
  function note(level, msg) {
    actLog.push(`${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${msg}`);
    if (actLog.length > 1500) actLog = actLog.slice(-1500);
    try { localStorage.setItem(pkey('mt-actlog'), JSON.stringify(actLog)); } catch { actLog = actLog.slice(-300); }
    emit();
  }
  note('info', `Page opened as ${PROFILE} · ${location.href.split('?')[0]} · ${navigator.userAgent.replace(/^Mozilla\/5\.0 /, '')}`);
  addEventListener('error', (e) => note('error', 'Page error: ' + e.message));
  addEventListener('unhandledrejection', (e) => note('error', 'Page error: ' + (e.reason?.message || e.reason)));

  let H = new History();
  let db = null, uid = null, sample = null, col = null, store = null, pushTimer = null, stopLabel = false;
  const labelBuckets = new Map(), verdictBuckets = new Map();
  let diagnostics = [];
  const qImages = new Map(); // qid -> { url, data }
  const touch = () => emit({}, true);

  // ---------- Claude ----------
  const LS = { key: 'mt-anthropic-key', model: 'mt-model' };
  const apiKey = () => lsGet(pkey(LS.key));
  const modelName = () => lsGet(pkey(LS.model)) || 'claude-sonnet-5-5';
  const aiReady = () => !!sample || !!apiKey();
  async function askClaude(prompt, { json = false, tier = 'default', onText, maxTokens } = {}) {
    if (sample) return json ? sample.json(prompt, { modelTier: tier }) : (await sample(prompt, { modelTier: tier, onText })).text;
    const key = apiKey(); if (!key) throw Object.assign(new Error('No Claude access'), { code: 'no_ai' });
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model: modelName(), max_tokens: maxTokens || (json ? 8000 : 3000), messages: [{ role: 'user', content: prompt }] }),
    });
    if (r.status === 429 || r.status === 529) throw Object.assign(new Error('busy'), { code: 'rate_limited' });
    if (!r.ok) throw new Error(`Claude API ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const text = (await r.json()).content.map((c) => c.text || '').join('');
    if (json) { const m = text.match(/\[[\s\S]*\]/); return JSON.parse(m ? m[0] : text); }
    onText?.({ text }); return text;
  }

  // ---------- this browser's copy ----------
  const idb = () => new Promise((res, rej) => { const r = indexedDB.open('mocktracker', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  async function idbGet(k) { try { const d = await idb(); return await new Promise((res) => { const q = d.transaction('kv').objectStore('kv').get(pkey(k)); q.onsuccess = () => res(q.result); q.onerror = () => res(undefined); }); } catch { return undefined; } }
  async function idbSet(k, v) { try { const d = await idb(); await new Promise((res) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, pkey(k)); t.oncomplete = res; t.onerror = res; }); } catch { /* private mode */ } }
  const saveLocal = () => {
    const st = clean({ labels: [...H.labels.entries()], reports: H.reports, verdicts: [...H.verdicts.entries()], scores: H.scores, target: H.target == null ? null : { value: H.target, at: H.targetAt } });
    if (store) { clearTimeout(pushTimer); pushTimer = setTimeout(() => store.putState(st).then(() => note('info', `Drive: saved topics/answer checks/reports (${st.labels.length} labels, ${st.reports.length} reports)`), (e) => note('error', 'Drive: could not save topics/reports: ' + e.message)), 1500); }
    return idbSet('state', st);
  };
  function applyState(st, onlyMissing = false) {
    if (!st) return;
    H.setLabels((st.labels || []).filter(([fp]) => !onlyMissing || !H.labels.has(fp)).map(([fp, l]) => ({ fp, ...l })));
    H.setVerdicts((st.verdicts || []).filter(([fp]) => !onlyMissing || !H.verdicts.has(fp)).map(([fp, v]) => ({ fp, ...v })));
    const seen = new Set(H.reports.map((r) => r.at));
    for (const r of st.reports || []) if (!seen.has(r.at)) H.reports.push(r);
    H.reports.sort((a, b) => String(a.at).localeCompare(String(b.at)));
    H.mergeScores(st.scores);
    if (st.target && Number.isInteger(st.target.value) && (!H.targetAt || String(st.target.at || '') > String(H.targetAt))) { H.target = st.target.value; H.targetAt = st.target.at || null; }
  }
  async function saveVerdicts(list) {
    const touched = new Set();
    for (const v of list) { const b = v.fp.slice(0, 2); const m = verdictBuckets.get(b) || {}; m[v.fp] = H.verdicts.get(v.fp); verdictBuckets.set(b, m); touched.add(b); }
    if (col) for (const b of touched) await col.doc('v_' + b).set(clean({ m: verdictBuckets.get(b) })); else await saveLocal();
  }
  async function loadAll() {
    const snap = await withTimeout(col.get(), 20000);
    const st = { sessions: [], labels: [], pending: [], reports: [], verdicts: [] };
    for (const d of snap.docs) {
      const id = d.id || d.ref?.id || ''; const v = d.data();
      if (id.startsWith('s_')) { if (!History.isNoise(v)) st.sessions.push(v); }
      else if (id.startsWith('l_')) { labelBuckets.set(id.slice(2), { ...(v.m || {}) }); for (const [fp, a] of Object.entries(v.m || {})) st.labels.push([fp, { topic: a[0], subtopic: a[1], difficulty: a[2], confidence: a[3] ?? null, source: a[4] || 'claude' }]); }
      else if (id.startsWith('v_')) { verdictBuckets.set(id.slice(2), { ...(v.m || {}) }); for (const [fp, x] of Object.entries(v.m || {})) st.verdicts.push([fp, x]); }
      else if (id.startsWith('p_')) st.pending.push([id.slice(2), v.patches || []]);
      else if (id.startsWith('r_')) st.reports.push(v);
      else if (id === 'scores') { st.scores = v.list || []; st.target = v.target ?? null; st.targetAt = v.targetAt ?? null; }
    }
    st.reports.sort((a, b) => String(a.at).localeCompare(String(b.at)));
    H = History.fromJSON(st);
  }
  async function saveSessions(sids) { if (!col) return; for (const sid of sids) { const r = H.byId.get(sid); if (r) await col.doc('s_' + sid).set(clean(r)); } }
  async function savePending() { if (!col) return; for (const [sid, patches] of H.pending) await col.doc('p_' + sid).set(clean({ patches })); }
  async function dropPending(sids) { if (!col) return; for (const sid of sids) await col.doc('p_' + sid).delete().catch(() => {}); }
  async function saveLabels(list) {
    const touched = new Set();
    for (const l of list) { const cur = H.labels.get(l.fp); if (!cur) continue; const b = l.fp.slice(0, 2); const m = labelBuckets.get(b) || {}; m[l.fp] = [cur.topic, cur.subtopic, cur.difficulty, cur.confidence, cur.source]; labelBuckets.set(b, m); touched.add(b); }
    if (col) for (const b of touched) await col.doc('l_' + b).set({ m: labelBuckets.get(b) }); else await saveLocal();
  }
  const saveScores = async () => { if (col) await col.doc('scores').set(clean({ list: H.scores, target: H.target, targetAt: H.targetAt || null })); else await saveLocal(); };

  // ---------- whose file is it ----------
  const unnamedOwner = () => lsGet('mt-unnamed-owner');
  const isUnnamed = (path) => /^(\d{4}|diagnostics)\//.test(path);
  function ownPath(path, dirName) {
    if (PROFILES.some((p) => p.name === dirName)) return dirName === PROFILE ? path : null;
    const top = path.split('/')[0];
    if (PROFILES.some((p) => p.name === top)) return top === PROFILE ? path.slice(top.length + 1) : null;
    if (isUnnamed(path)) return unnamedOwner() === PROFILE ? path : null;
    return path;
  }
  async function localPaths() {
    const out = new Set();
    try {
      const dir = await idbGet('dir'); if (!dir || (await dir.queryPermission({ mode: 'read' })) !== 'granted') return out;
      const walk = async (d, pre) => { for await (const [n, h] of d.entries()) { if (n.startsWith('_to_delete')) continue; if (h.kind === 'directory') await walk(h, pre + n + '/'); else { const own = ownPath(pre + n, dir.name); if (own) out.add(own); } } };
      await walk(dir, '');
    } catch { /* no folder here */ }
    return out;
  }

  // ---------- question wording from a picture's page copy (older Reading Comprehension / MSR recordings, SPEC §12) ----------
  function fillFromPicture(qdata) {
    const n = (String(qdata?.question?.title || '').match(/ · Q(\d+)$/) || [])[1]; if (!n || !qdata.qid) return null;
    const rec = H.byId.get(qdata.qid.split(':')[0]); const q = rec?.questions.find((x) => x.i === qdata.i);
    if (!q || q.prompt) return null;
    const pf = promptFromStencil(qdata.html?.question, n);
    return pf && H.fillPrompt(qdata.qid, pf) ? rec.meta.sid : null;
  }

  // ---------- question pictures: fetched from Drive only when a card comes on screen ----------
  const lazyPics = new Map(); const lazyQueue = new Set(); let lazyTimer = null;
  function noteLazyPictures(entries) {
    if (!entries.length) return;
    const bySid8 = new Map();
    for (const { rec, q } of H.rows()) { const k = String(rec.meta.sid).replace(/-/g, '').slice(0, 8); if (!bySid8.has(k)) bySid8.set(k, []); bySid8.get(k).push({ rec, q }); }
    for (const e of entries) {
      const m = e.path.match(/_([A-Za-z0-9]{1,8})\/Q([^/]+?)( \(\d+\))?\.png$/); if (!m) continue;
      const hit = (bySid8.get(m[1]) || []).find(({ q }) => cleanLabel(q.label) === m[2]);
      if (hit) { const qid = `${hit.rec.meta.sid}:${hit.q.i}`; if (!qImages.has(qid)) lazyPics.set(qid, e); }
    }
    emit({ imgV: state.imgV + 1 });
  }
  function wantPicture(qid) {
    if (!store || !lazyPics.has(qid) || qImages.has(qid)) return;
    lazyQueue.add(qid); clearTimeout(lazyTimer); lazyTimer = setTimeout(flushPictures, 250);
  }
  async function flushPictures() {
    const qids = [...lazyQueue].slice(0, 20); qids.forEach((q) => lazyQueue.delete(q));
    const filled = new Set();
    try {
      const got = await store.fetch(qids.map((q) => lazyPics.get(q)).filter(Boolean));
      for (const qid of qids) {
        const e = lazyPics.get(qid); const f = e && got.get(e.path); if (!f) continue;
        const d = await decode(new Uint8Array(await f.arrayBuffer()));
        if (d?.kind !== 'question') continue;
        qImages.set(qid, { url: URL.createObjectURL(f), data: d.qdata }); lazyPics.delete(qid);
        const sid = fillFromPicture(d.qdata); if (sid) filled.add(sid);
      }
      if (filled.size) { await saveSessions(filled).catch(() => {}); note('info', `Question wording added from pictures to ${filled.size} section(s)`); touch(); }
      emit({ imgV: state.imgV + 1 });
    } catch (e) { note('warn', `Pictures: could not fetch ${qids.length} from Drive: ${e?.message || e}`); }
    if (lazyQueue.size) lazyTimer = setTimeout(flushPictures, 250);
  }

  // ---------- reading recordings ----------
  const noiseSeen = new Set(); let ingesting = false, progClear = null;
  async function ingestFiles(files) {
    while (ingesting) await new Promise((r) => setTimeout(r, 200));
    ingesting = true;
    const pngs = files.filter((f) => /\.png$/i.test(f.name) && !/-answer\.png$/i.test(f.name));
    for (const f of files.filter((x) => /\.json$/i.test(x.name))) {
      try { const j = JSON.parse(await f.text()); if (j?.kind === 'mocktracker-diagnostic' && !diagnostics.some((d) => d.at === j.at && d.host === j.host)) diagnostics.push(j); } catch { /* not ours */ }
    }
    const count = { added: 0, duplicate: 0, patched: 0, rejected: 0, core: 0, review: 0 };
    const dirty = new Set(); const before = new Set(H.pending.keys()); const qDatas = [];
    set({ progress: { value: 0, max: 1 } });
    for (let i = 0; i < pngs.length; i += 25) {
      const batch = pngs.slice(i, i + 25);
      const decoded = await Promise.all(batch.map(async (f) => { try { const d = await decode(new Uint8Array(await f.arrayBuffer())); if (d) d._file = f; return d; } catch { return null; } }));
      for (const d of decoded) {
        if (d?.kind === 'question') {
          const qu = String(d.qdata.question?.url || d.qdata.meta?.url || '');
          if (/claudeusercontent\.com|chytushar07\.github\.io|^about:|^chrome/i.test(qu) || (d.qdata.meta?.exam === 'OTHER' && !d.qdata.meta?.platform)) { count.noise = (count.noise || 0) + 1; continue; }
          const qid = d.qdata.qid; if (!qImages.has(qid)) { qImages.set(qid, { url: URL.createObjectURL(d._file), data: d.qdata }); count.qimg = (count.qimg || 0) + 1; }
          qDatas.push(d.qdata);
          continue;
        }
        if (d && d.kind !== 'review' && d.meta?.sid && History.isNoise(d)) { count.noise = (count.noise || 0) + 1; noiseSeen.add(d.meta.sid); continue; }
        const r = H.ingest(d); count[r] = (count[r] || 0) + 1;
        if (d?.level === 'core') count.core++;
        if (d?.kind === 'review') { count.review++; for (const t of d.review?.targets || []) if (H.byId.has(t)) dirty.add(t); }
        else if (r === 'added' || r === 'patched') dirty.add(d.meta.sid);
      }
      set({ progress: { value: Math.min(pngs.length, i + 25), max: Math.max(1, pngs.length) }, prog: `Reading images… ${Math.min(pngs.length, i + 25)} of ${pngs.length}` });
      await new Promise((r) => setTimeout(r, 0));
    }
    for (const qd of qDatas) { const sid = fillFromPicture(qd); if (sid) dirty.add(sid); } // after every section in this batch is in
    for (const qid of [...qImages.keys()]) if (noiseSeen.has(qid.split(':')[0])) { URL.revokeObjectURL(qImages.get(qid).url); qImages.delete(qid); count.qimg = Math.max(0, (count.qimg || 0) - 1); count.noise = (count.noise || 0) + 1; }
    set({ prog: `Saving ${dirty.size} section(s)…` });
    try { await saveSessions(dirty); const applied = [...before].filter((s) => !H.pending.has(s)); await dropPending(applied); await savePending(); }
    catch (e) { set({ prog: 'Could not save to your history: ' + e.message }); }
    const parts = [`${count.added} new section(s)`];
    if (count.qimg) parts.push(`${count.qimg} question image(s)`);
    if (count.duplicate) parts.push(`${count.duplicate} already uploaded`);
    if (count.review) parts.push(`${count.review} review image(s)`);
    if (count.core) parts.push(`${count.core} read from the backup strip`);
    if (count.rejected) parts.push(`${count.rejected} not Mock Tracker images`);
    const others = files.length - pngs.length - files.filter((x) => /\.json$/i.test(x.name) || /-answer\.(png|jpg)$/i.test(x.name) || /\.html$/i.test(x.name)).length;
    if (others > 0) parts.push(`${others} other file(s) skipped`);
    if (diagnostics.length) parts.push(`${diagnostics.length} problem report(s) found (see Settings › Recordings)`);
    clearTimeout(progClear); progClear = setTimeout(() => set({ prog: '' }), 20000);
    const latest = H.sessions().at(-1);
    ingesting = false;
    emit({ prog: parts.join(' · ') + '.', progress: null, selected: latest && dirty.size ? latest.meta.sid : state.selected || latest?.meta.sid || null }, true);
    if (sample && H.unlabeled(1).length) labelAll();
  }
  async function filesFromDrop(dt) {
    const out = [];
    const walk = async (entry) => {
      if (entry.isFile) { out.push(await new Promise((r, j) => entry.file(r, j))); return; }
      const rd = entry.createReader();
      for (;;) { const batch = await new Promise((r, j) => rd.readEntries(r, j)); if (!batch.length) break; for (const e of batch) await walk(e); }
    };
    const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    if (entries.length) { for (const e of entries) await walk(e); return out; }
    return [...dt.files];
  }

  // ---------- Claude: topic labels, answer-key checks, reports ----------
  const TAX = {
    'CAT|VARC': ['Reading Comprehension', 'Para Jumbles', 'Para Summary', 'Odd Sentence Out', 'Para Completion'],
    'CAT|DILR': ['Arrangements', 'Games & Tournaments', 'Tables & Charts', 'Venn & Sets', 'Routes & Networks', 'Scheduling', 'Quant-based DI', 'Puzzles'],
    'CAT|QA': ['Arithmetic', 'Algebra', 'Geometry & Mensuration', 'Number System', 'Modern Maths'],
    'GMAT|Quant': ['Arithmetic', 'Algebra', 'Word Problems', 'Number Properties', 'Statistics', 'Rates & Work'],
    'GMAT|Verbal': ['Critical Reasoning', 'Reading Comprehension'],
    'GMAT|Data Insights': ['Data Sufficiency', 'Multi-Source Reasoning', 'Table Analysis', 'Graphics Interpretation', 'Two-Part Analysis'],
  };
  const topicsFor = (exam, section) => { const k = Object.keys(TAX).find((x) => x.toLowerCase() === `${exam}|${section}`.toLowerCase()) || Object.keys(TAX).find((x) => x.startsWith(exam + '|') && new RegExp(String(section).split(/\s+/)[0], 'i').test(x)); return k ? TAX[k] : [...new Set(Object.values(TAX).flat())]; };
  const TAXONOMY = `CAT
- VARC: Reading Comprehension (subtopics: main idea, inference, detail, tone, application) | Para Jumbles | Para Summary | Odd Sentence Out | Para Completion
- DILR: Arrangements | Games & Tournaments | Tables & Charts | Venn & Sets | Routes & Networks | Scheduling | Quant-based DI | Puzzles
- QA: Arithmetic (percentages, profit-loss, interest, ratio, mixtures, time-work, time-speed-distance, averages) | Algebra (linear, quadratic, inequalities, functions, logs, progressions) | Geometry & Mensuration | Number System | Modern Maths (P&C, probability, sets)
GMAT Focus
- Quant: Arithmetic | Algebra | Word Problems | Number Properties | Statistics | Rates & Work
- Verbal: Critical Reasoning (assumption, strengthen, weaken, inference, evaluate, boldface, explain, flaw) | Reading Comprehension (main idea, detail, inference, function, tone)
- Data Insights: Data Sufficiency | Multi-Source Reasoning | Table Analysis | Graphics Interpretation | Two-Part Analysis`;
  const labelPrompt = (batch, strong = false) => `You classify CAT and GMAT practice questions into a fixed taxonomy.\n${TAXONOMY}\n` +
    `For each item return {"fp", "topic", "subtopic", "difficulty", "confidence"}: topic is one name from the list for that exam and section, exactly as written; subtopic a short lowercase phrase or null; difficulty "easy"|"medium"|"hard"; confidence 0..1 that the topic is right. ` +
    `Items with the same "set" belong to one reading passage or one DILR set: give them the same topic. Use the options and solution as evidence, not only the question text. ` +
    (strong ? 'These were labelled with low confidence before ("current"); think carefully and correct them if needed. ' : '') +
    `Section names may be abbreviated (VARC, DILR, QA, Quant, Verbal, Data Insights). Reply with only a JSON array, same order, no prose.\nItems:\n` +
    JSON.stringify(batch.map((b) => ({ fp: b.fp, exam: b.exam, section: b.section, set: b.set, passage: b.passage, q: (b.stem || '').slice(0, 600), options: b.options, solution: b.solution, current: b.current })));
  async function verifyKeys() {
    if (!aiReady() || state.busy) return; set({ busy: true });
    let n = 0, disputed = 0;
    try {
      for (let round = 0; round < 30; round++) {
        const batch = H.toVerify(8); if (!batch.length) break;
        set({ label: `Checking answer keys of questions marked wrong… ${n} checked.` });
        const prompt = `You are checking the official answer keys of CAT/GMAT practice questions that a student got "wrong". For each item, solve it yourself from the question, passage and options, then compare with "key" (the official answer; for multiple choice an option index, 0 = first option). ` +
          `Return a JSON array of {"fp", "claudeAnswer", "verdict", "confidence", "note"}: verdict "agree" if the key is right, "disagree" if you are confident the key is wrong, "unsure" if the question is incomplete (e.g. a missing figure) or you cannot tell. confidence 0..1. note: one short sentence. Only JSON.\nItems:\n` +
          JSON.stringify(batch.map((b) => ({ fp: b.fp, exam: b.exam, section: b.section, passage: b.passage, q: b.stem.slice(0, 1200), options: b.options, key: b.key, solution: b.solution })));
        let out;
        try { out = await askClaude(prompt, { json: true, tier: 'complex' }); } catch (e) { if (e?.code === 'rate_limited') break; throw e; }
        const vs = (Array.isArray(out) ? out : []).filter((x) => x && batch.some((b) => b.fp === x.fp));
        for (const b of batch) if (!vs.some((x) => x.fp === b.fp)) vs.push({ fp: b.fp, verdict: 'unsure', confidence: 0 });
        H.setVerdicts(vs); await saveVerdicts(vs); n += vs.length; disputed += vs.filter((v) => v.verdict === 'disagree' && (v.confidence ?? 1) >= 0.8).length;
      }
      set({ label: n ? `Checked ${n} answer key(s); ${disputed} look wrong and are marked "disputed" (left out of your accuracy).` : 'No wrong answers with full question text to check.' });
    } catch (e) { set({ label: 'Answer-key check stopped: ' + (e?.message || e) }); }
    emit({ busy: false }, true);
  }
  async function labelAll() {
    if (!aiReady() || state.busy) return; set({ busy: true }); stopLabel = false;
    let done = 0;
    try {
      for (let round = 0; round < 200 && !stopLabel; round++) {
        const batch = H.unlabeled(40); if (!batch.length) break;
        set({ label: `Classifying questions by topic… ${done} done, working on ${batch.length} more.` });
        let out;
        try { out = await askClaude(labelPrompt(batch), { json: true, tier: 'quick' }); }
        catch (e) { if (e?.code === 'not_granted') { sample = null; break; } if (e?.code === 'rate_limited') { set({ label: 'Claude is busy; topic labelling paused. It resumes next time you upload or press the button.' }); break; } throw e; }
        const ok = (Array.isArray(out) ? out : []).filter((x) => x && batch.some((b) => b.fp === x.fp));
        for (const b of batch) if (!ok.some((x) => x.fp === b.fp)) ok.push({ fp: b.fp, topic: 'Other', subtopic: null, difficulty: null });
        H.setLabels(ok.map((x) => ({ ...x, source: 'claude' }))); await saveLabels(ok); done += ok.length; touch();
      }
      for (let round = 0; round < 10 && !stopLabel; round++) {
        const unsure = H.lowConfidence(15); if (!unsure.length) break;
        set({ label: `Double-checking ${unsure.length} uncertain topic label(s)…` });
        let out;
        try { out = await askClaude(labelPrompt(unsure, true), { json: true, tier: 'complex' }); } catch (e) { if (e?.code === 'rate_limited') break; throw e; }
        const ok = (Array.isArray(out) ? out : []).filter((x) => x && unsure.some((b) => b.fp === x.fp));
        for (const b of unsure) if (!ok.some((x) => x.fp === b.fp)) ok.push({ fp: b.fp, topic: b.current, confidence: 0.6 });
        H.setLabels(ok.map((x) => ({ ...x, source: 'claude-strong', confidence: Math.max(0.6, Number(x.confidence) || 0.6) }))); await saveLabels(ok);
      }
      set({ label: done ? `Classified ${done} question(s) by topic.` : '' });
    } catch (e) { set({ label: 'Topic labelling stopped: ' + (e?.message || e) }); }
    emit({ busy: false }, true);
  }
  const reportPrompt = (sid) => `You are a sharp, kind CAT/GMAT coach. Below is compact JSON about one practice section ("mock") and the student's whole history (topic rows are [exam|section|topic|subtopic, questions, accuracy, avg seconds, answer changes per question]; patterns: second_guess = changed away from the right answer, rush = wrong and under 30% of median time, sink = over 2.5x median time, lucky = right but very fast).\nWrite a report in plain Markdown (## headings, - bullets, **bold**), under 450 words, with these sections: ## Headline (one sentence: the single most important finding), ## This section (score, pacing, which questions cost the most time for nothing), ## Answer changes, ## Weak topics (cite numbers: accuracy, time, n; compare last 30 days vs before when possible), ## Trend, ## Next 7 days (4-6 concrete drills tied to the weaknesses). Use only numbers present in the data; say when a sample is small (n<8). Then, after a line containing only ===, write a 2-sentence summary for your own memory next time.\nDATA:\n${JSON.stringify(H.reportInput(sid))}`;
  async function writeReport() {
    const sid = state.selected;
    if (!aiReady() || !sid || state.busy) return;
    set({ busy: true, report: { text: '', working: true, note: 'Claude is reading this section against your whole history…' } });
    try {
      const text = await askClaude(reportPrompt(sid), { tier: 'complex', onText: ({ text: t }) => set({ report: { ...state.report, text: t.split('\n===')[0] } }) });
      const [body, summary] = text.split(/\n===\s*\n?/);
      H.addReport(sid, body, summary || body.slice(0, 600));
      const rep = { ...H.reports.at(-1), text: body }; H.reports[H.reports.length - 1] = rep;
      if (col) await col.doc('r_' + Date.now()).set(clean(rep)); else await saveLocal();
      set({ report: { text: body, working: false, note: '' } });
    } catch (e) {
      set({ report: { text: '', working: false, note: e?.code === 'rate_limited' ? 'Claude is busy right now. Try again in a minute.' : e?.code === 'not_granted' ? 'Reports need permission to ask Claude.' : 'The report could not be written: ' + (e?.message || e) } });
    }
    emit({ busy: false }, true);
  }

  // ---------- folder sync + Drive backup (GitHub Pages in Chrome/Edge) ----------
  let drive = null, syncing = false, currentDir = null; const seen = new Map(); const skipped = new Set();
  const readDir = async (dir, prefix = '', out = []) => { for await (const [name, h] of dir.entries()) { if (name.startsWith('_to_delete')) continue; if (h.kind === 'directory') await readDir(h, prefix + name + '/', out); else out.push({ path: prefix + name, file: await h.getFile() }); } return out; };
  const permitted = async (dir, ask) => (await dir.queryPermission({ mode: 'read' })) === 'granted' || (ask && (await dir.requestPermission({ mode: 'read' })) === 'granted');
  const say = (t) => set({ sync: t });
  async function syncOnce({ interactive = false } = {}) {
    if (syncing) return; syncing = true;
    try {
      const dir = currentDir || await idbGet('dir'); if (!dir) { say('Choose your MockTracker folder first.'); return; }
      if (!(await permitted(dir, interactive))) { say('Press "Sync now" to let this page read your folder again.'); return; }
      note('info', `Sync (${interactive ? 'by you' : 'automatic'}): reading folder "${dir.name}"`);
      const raw = await readDir(dir);
      const unnamed = PROFILES.some((p) => p.name === dir.name) ? [] : raw.filter((e) => isUnnamed(e.path));
      if (unnamed.length && !unnamedOwner()) { lsSet('mt-unnamed-owner', PROFILE); note('info', `Sync: ${unnamed.length} older file(s) with no name on them are now ${PROFILE}'s on this computer (first person to sync here)`); }
      else if (unnamed.length) note('info', `Sync: ${unnamed.length} older file(s) with no name on them are ${unnamedOwner()}'s on this computer${unnamedOwner() === PROFILE ? '' : ', so they are left out'}`);
      const listed = raw.map((e) => ({ ...e, path: ownPath(e.path, dir.name) })).filter((e) => e.path);
      const { ok: all, strangers } = checkNames(listed);
      const unknown = strangers.filter((e) => !skipped.has(e.path));
      set({ strangers: unknown.map((e) => e.path) });
      note('info', `Sync: ${listed.length} file(s) are ${PROFILE}'s, ${all.length} made by Mock Tracker${strangers.length ? `, ${strangers.length} not (${skipped.size} skipped by you)` : ''}`);
      if (unknown.length) {
        note('warn', 'Sync stopped: files Mock Tracker did not make: ' + unknown.slice(0, 20).map((e) => e.path).join(' | ') + (unknown.length > 20 ? ` …+${unknown.length - 20}` : ''));
        say(`Sync stopped: ${unknown.length} file(s) not made by Mock Tracker.`); return;
      }
      const fresh = all.filter((e) => seen.get(e.path) !== `${e.file.size}:${e.file.lastModified}`);
      for (const e of fresh) seen.set(e.path, `${e.file.size}:${e.file.lastModified}`);
      const forDash = fresh.filter((e) => /\.(png|json)$/i.test(e.path)).map((e) => e.file);
      if (forDash.length) { note('info', `Dashboard: reading ${forDash.length} new or changed file(s)`); await ingestFiles(forDash); }
      if (drive && (drive.connected || interactive || lsGet(pkey('mt-drive-ok')) || drive.kind === 'script')) {
        const r = await drive.sync(all, { interactive });
        const parts = [`${r.uploaded} new`, `${r.updated} updated`, `${r.skipped} already in Drive`];
        if (r.failed) parts.push(`${r.failed} failed (${r.errors[0]})`);
        note(r.failed ? 'warn' : 'info', `Drive backup: ${parts.join(', ')}`);
        for (const er of r.errors) note('error', 'Drive backup: ' + er);
        say(`Synced ${new Date().toLocaleTimeString()}: ${parts.join(' · ')}. ${drive.stats().files} files backed up.`);
      } else say(`Checked ${new Date().toLocaleTimeString()}: ${fresh.length} new or changed file(s) loaded.${drive ? ' Connect Google Drive to back them up.' : ''}`);
    } catch (e) { note('error', 'Sync stopped: ' + (e?.stack || e?.message || e)); say('Sync stopped: ' + (e?.message || e)); }
    finally { syncing = false; }
  }
  async function looksLikeTracker(dir) {
    if (/^mocktracker$/i.test(dir.name) || PROFILES.some((p) => p.name === dir.name)) return true;
    for await (const [n, h] of dir.entries()) if (h.kind === 'directory' && (/^\d{4}$/.test(n) || n === 'diagnostics' || PROFILES.some((p) => p.name === n))) return true;
    return false;
  }
  function useFolder(dir) { currentDir = dir; seen.clear(); skipped.clear(); set({ strangers: [], folder: { ...state.folder, name: dir.name, has: true } }); }
  async function pickFolder() {
    let dir; try { dir = await window.showDirectoryPicker({ id: 'mocktracker-' + (PROFILE || 'me').toLowerCase(), mode: 'read' }); } catch { return null; }
    if (!(await looksLikeTracker(dir))) { note('warn', `Folder "${dir.name}" refused: not a MockTracker folder`); say(`"${dir.name}" doesn't look like your MockTracker folder (it's in Downloads › MockTracker). Nothing was read. Choose again.`); return null; }
    await idbSet('dir', dir); useFolder(dir); return dir;
  }
  async function chooseFolder() { const dir = (await idbGet('dir')) || await pickFolder(); if (!dir) return; useFolder(dir); syncOnce({ interactive: true }); }
  async function changeFolder() { if (await pickFolder()) syncOnce({ interactive: true }); }
  const syncNow = () => syncOnce({ interactive: true });
  function skipStrangers() { for (const p of state.strangers) skipped.add(p); set({ strangers: [] }); syncOnce({ interactive: true }); }
  async function driveConnect() { try { await drive.connect(); syncOnce({ interactive: true }); } catch (e) { say(e.message); } }

  async function startFolderSync(cfg) {
    if (!state.folder.supported) return;
    const d = await idbGet('dir'); if (d) set({ folder: { ...state.folder, name: d.name, has: true } });
    const mins = cfg.AUTO_SYNC_MINUTES || 5;
    const showFolder = () => { const u = drive.folderUrl(); if (u) set({ drive: { ...state.drive, folderUrl: u, connected: true } }); };
    if (cfg.UPLOAD_URL) {
      const { createScriptSync } = await import('../../../web/uploader.js');
      drive = createScriptSync({ url: cfg.UPLOAD_URL, profile: PROFILE, code: currentCode(), onStatus: (st) => {
        if (st.state === 'syncing') say(`Backing up to Google Drive… ${st.done}/${st.total}`);
        if (st.state === 'checked') note('info', `Drive backup: ${st.total} file(s) checked, ${st.have} already in Drive, ${st.total - st.have} to send`);
        if (st.state === 'file') note(st.error ? 'error' : 'info', `Drive backup: ${st.path} → ${st.error || st.result}`);
      } });
      set({ drive: { ...state.drive, kind: 'script' } });
      drive.connect().then(() => { showFolder(); note('info', `Drive: connected as ${PROFILE}`); }).catch((e) => { note('error', 'Drive: could not connect: ' + e.message); set({ store: 'Google Drive not reachable: ' + e.message }); });
    } else if (cfg.GOOGLE_CLIENT_ID) {
      const { createDriveSync } = await import('../../../web/drive.js');
      drive = createDriveSync({ clientId: cfg.GOOGLE_CLIENT_ID, profile: PROFILE, okKey: pkey('mt-drive-ok'), onStatus: (st) => { if (st.state === 'syncing') say(`Backing up to Google Drive… ${st.done}/${st.total}`); if (st.state === 'connected') showFolder(); } });
      set({ drive: { ...state.drive, kind: 'oauth', needConnect: true } });
    }
    setInterval(() => { if (!document.hidden) syncOnce(); }, mins * 60000);
    if (d) syncOnce();
  }

  // ---------- laptops ----------
  const ago = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} day(s) ago`; };
  function laptopProblems(list) {
    const out = [], newest = list.map((p) => p.data?.version).filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
    for (const p of list) {
      const d = p.data || {}, name = `${d.browser || 'Laptop'} ${p.device.slice(0, 6)}`;
      if (Date.now() - Date.parse(d.at) > 24 * 3600e3) out.push(`${name} hasn't reported for ${ago(d.at).replace(' ago', '')} (off, offline, or Chrome closed). Recent practice may not be in Drive yet.`);
      if (d.outbox?.waiting && Date.now() - Date.parse(d.outbox.oldest) > 3600e3) out.push(`${name}: ${d.outbox.waiting} file(s) waiting for Google Drive since ${ago(d.outbox.oldest)}${d.drive?.error ? ` (${d.drive.error})` : ''}.`);
      if (d.folder?.failed?.length) out.push(`${name}: ${d.folder.failed.length} file(s) failed to save on the laptop (they still go to Drive).`);
      if (d.folder?.missing?.length) out.push(`${name}: ${d.folder.missing.length} file(s) were deleted or moved out of the MockTracker folder.`);
      if (d.skippedKept?.length) out.push(`${name}: ${d.skippedKept.length} section(s) kept as "not practice". If that's wrong, use the extension popup → More → Save skipped sections.`);
      if (newest && d.version && d.version !== newest) out.push(`${name} is on v${d.version} (newest v${newest}): its auto-update may be off.`);
    }
    return out;
  }
  async function checkLaptops() {
    if (!store) { set({ pulses: [], pulsesError: 'Laptop reports come through Google Drive, which this copy of the page cannot reach.' }); return; }
    set({ pulsesBusy: true, pulsesError: '' });
    let pulses = [];
    try { pulses = await store.getPulses(); } catch (e) { set({ pulsesError: 'Could not ask Google Drive: ' + e.message }); }
    pulses.sort((a, b) => String(b.data?.at).localeCompare(String(a.data?.at)));
    set({ pulses, pulsesBusy: false, laptopWarnings: laptopProblems(pulses) });
    note('info', `Laptops: ${pulses.length} report(s) for ${PROFILE}`);
  }

  // ---------- record-everything recordings (SPEC §15): Claude works out the questions ----------
  const rawDocs = new Map();
  async function loadRaw() {
    if (!store?.docList) return;
    try {
      const keys = (await store.docList('raw-')).filter((k) => /^raw-[0-9a-f-]{36}$/.test(k));
      const docs = await Promise.all(keys.map((k) => (rawDocs.has(k) ? rawDocs.get(k) : store.docGet(k).catch(() => null))));
      keys.forEach((k, i) => docs[i] && rawDocs.set(k, docs[i]));
      const list = docs.filter((d) => d && !d.processed && d.screens?.length).map((d) => ({ rid: d.rid, host: d.host, startUtc: d.startUtc, endUtc: d.endUtc, screens: d.screens.length, clicks: (d.events || []).filter((e) => e.kind === 'click').length }))
        .sort((a, b) => String(b.startUtc).localeCompare(String(a.startUtc)));
      set({ raw: list });
    } catch (e) { note('warn', 'Unprocessed recordings: ' + (e?.message || e)); }
  }
  async function uploadSessions(sessions) { // new sessions → Drive (like the laptop's files) and this page
    const files = [], local = [];
    for (const s of sessions) {
      const bytes = await encodeSession(s); const rel = fileName(s.meta).replace(/^MockTracker\//, '');
      const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
      let b64 = ''; for (let i = 0; i < bytes.length; i += 0x8000) b64 += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      files.push({ path: rel, sha256: sha, data: btoa(b64) }); local.push(new File([bytes], rel.split('/').pop(), { type: 'image/png' }));
    }
    if (files.length) await store.put(files);
    return local; // the caller adds these to this page once Drive has them and the source is marked done
  }
  // GMAT Club Tests the extension read from their results page (SPEC §15.2): added to Sessions with no click
  async function loadGct() {
    if (!store?.docList) return;
    try {
      for (const key of (await store.docList('gct-')).filter((k) => /^gct-\d+$/.test(k))) {
        const d = await store.docGet(key).catch(() => null); if (!d || d.processed) continue;
        const sessions = (await gctSessions(d, PROFILE)).filter((s) => !H.byId.has(s.meta.sid));
        const local = await uploadSessions(sessions);
        const n = sessions.reduce((a, s) => a + s.questions.length, 0);
        await store.docPut(key, { ...d, processed: { at: new Date().toISOString(), sessions: sessions.map((s) => s.meta.sid), questions: n } });
        if (local.length) await ingestFiles(local);
        if (n) note('info', `Added a GMAT Club test (${d.title || d.id}): ${sessions.map((s) => `${s.meta.section} ${s.questions.length}`).join(', ')}`);
      }
    } catch (e) { note('warn', 'GMAT Club Tests import: ' + (e?.message || e)); }
  }
  const rawPromptFor = (rid) => { const d = rawDocs.get('raw-' + rid); return d ? rawPrompt(d) : ''; };
  async function processRaw(rid, pasted = '') {
    const d = rawDocs.get('raw-' + rid); if (!d || !store) return { ok: false, error: 'This recording is not loaded.' };
    set({ rawBusy: rid, rawNote: pasted ? 'Saving…' : 'Claude is reading the screens… (about a minute)' });
    try {
      const reply = pasted || await askClaude(rawPrompt(d), { tier: 'complex', maxTokens: 16000 });
      const sessions = sessionsFromRaw(d, reply, PROFILE);
      if (!sessions.length || !sessions.some((s) => s.questions.length)) throw new Error('Claude found no questions in this recording.');
      const local = await uploadSessions(sessions);
      const n = sessions.reduce((a, s) => a + s.questions.length, 0);
      const done = { ...d, processed: { at: new Date().toISOString(), sessions: sessions.map((s) => s.meta.sid), questions: n } };
      await store.docPut('raw-' + rid, done); rawDocs.set('raw-' + rid, done);
      await ingestFiles(local);
      note('info', `Worked out ${n} question(s) from a recording on ${d.host}: ${sessions.map((s) => `${s.meta.section} ${s.questions.length}`).join(', ')}`);
      set({ raw: (state.raw || []).filter((r) => r.rid !== rid) });
      set({ rawBusy: null, rawNote: `Done: ${n} question(s) added (${sessions.map((s) => `${s.meta.section} ${s.questions.length}`).join(', ')}).` });
      await loadRaw(); return { ok: true, n };
    } catch (e) {
      set({ rawBusy: null, rawNote: 'Not done: ' + (e?.message || e) });
      return { ok: false, error: String(e?.message || e) };
    }
  }

  // ---------- start: Drive (GitHub Pages), claude.ai storage, or this browser only ----------
  async function start() {
    const use = window.claude?.use;
    const cfg = await loadDriveConfig();
    startFolderSync(cfg);
    if (!use) {
      const local = await idbGet('state');
      if (!cfg.UPLOAD_URL) { applyState(local); emit({ store: '', storeInfo: 'Drop your whole MockTracker folder each visit (your images are the record). Topic labels and reports are remembered in this browser.', loaded: true, mode: 'browser' }, true); return; }
      const { createDriveStore } = await import('../../../web/drivestore.js');
      store = createDriveStore({ url: cfg.UPLOAD_URL, profile: PROFILE, code: currentCode() });
      set({ canLaptops: true, sync: 'Loading from Google Drive…', progress: { indeterminate: true }, mode: 'drive' });
      try {
        const ds = await store.getState();
        applyState(ds); applyState(local, true);
        if (local || ds) await saveLocal();
        note('info', 'Drive: asking what is stored…');
        const { files, monthsSent } = await store.list();
        note('info', `Drive: ${files.length} file(s) listed${monthsSent != null ? ` (${monthsSent} month(s) sent, the rest kept in this browser)` : ''}`);
        const wanted = files.filter((f) => /\.(png|json)$/i.test(f.path) && !/-answer\.(png|jpg)$/i.test(f.path));
        const onLaptop = await localPaths();
        const rest = wanted.filter((f) => !onLaptop.has(f.path));
        const kept = await store.fromCache(rest);
        const missing = rest.filter((f) => !kept.has(f.path));
        const isPicture = (f) => /\/Q[^/]+\.png$/.test(f.path);
        const now = await store.fetch(missing.filter((f) => !isPicture(f)), (d, n) => set({ sync: `Loading from Google Drive… ${d} of ${n} files`, progress: { value: d, max: n } }));
        const got = [...kept.values(), ...now.values()];
        note('info', `Drive load: ${onLaptop.size} on this laptop, ${kept.size} from this browser, ${now.size} downloaded, ${missing.filter(isPicture).length} picture(s) left for scrolling`);
        if (got.length) await ingestFiles(got);
        noteLazyPictures(missing.filter(isPicture));
        const needWording = new Set(H.missingPrompts().map((x) => x.qid)); // these pictures hold the question wording: fetch them now
        for (const qid of lazyPics.keys()) if (needWording.has(qid)) lazyQueue.add(qid);
        if (lazyQueue.size) flushPictures();
        const parts = [`${wanted.length} file(s) in Drive`];
        if (onLaptop.size) parts.push(`${wanted.filter((f) => onLaptop.has(f.path)).length} read from this laptop`);
        if (kept.size) parts.push(`${kept.size} kept from your last visit`);
        parts.push(`${now.size} downloaded now`);
        if (lazyPics.size) parts.push(`${lazyPics.size} picture(s) load as you scroll`);
        const info = `${PROFILE}'s history comes from Google Drive: ${parts.join(', ')}.`;
        note('info', info); set({ storeInfo: info, sync: 'Up to date with Google Drive' });
        loadRaw(); loadGct();
        store.getPulses().then((list) => { const probs = laptopProblems(list); set({ laptopWarnings: probs, pulses: list.sort((a, b) => String(b.data?.at).localeCompare(String(a.data?.at))) }); if (probs.length) note('warn', 'Laptops: ' + probs.join(' | ')); }).catch(() => {});
      } catch (e) { note('error', 'Drive load failed: ' + (e?.message || e)); applyState(local, true); set({ sync: '', store: `Google Drive could not be reached (${e.message}). Showing what this browser kept; try reloading.` }); }
      emit({ progress: null, loaded: true }, true); return;
    }
    const [d, u, s] = await Promise.all([use('db'), use('user'), use('sample')]);
    sample = s;
    if (d && u) {
      try { uid = await u.id(); db = d; col = db.collection(PROFILE === LEGACY ? 'data/users/' + uid : 'data/users/' + uid + '/people/' + PROFILE.toLowerCase()); await loadAll(); set({ storeInfo: 'History for ' + PROFILE + ' is saved to your account.' }); }
      catch (e) { set({ store: 'History could not be loaded (' + e.message + '); uploads still work for this visit.' }); col = null; }
    } else set({ storeInfo: 'History is kept only while this tab is open.' });
    emit({ loaded: true, mode: 'claude', selected: state.selected || H.sessions().at(-1)?.meta.sid || null }, true);
  }

  const core = {
    get state() { return state; },
    get H() { return H; },
    subscribe(f) { subs.add(f); return () => subs.delete(f); },
    getSnapshot: () => state,
    start,
    // images
    image: (qid) => qImages.get(qid)?.url || null,
    lazy: (qid) => lazyPics.has(qid),
    wantPicture, qImages: () => qImages,
    diagnostics: () => diagnostics,
    // recordings
    ingestFiles, filesFromDrop, chooseFolder, changeFolder, syncNow, skipStrangers, driveConnect,
    // Claude
    aiReady, isSample: () => !!sample, rawPromptFor, processRaw, loadRaw, apiKey, modelName, labelAll, verifyKeys, writeReport, reportPrompt,
    saveKey(key, model) { lsSet(pkey(LS.key), String(key || '').trim()); lsSet(pkey(LS.model), String(model || '').trim()); set({ keyMsg: apiKey() ? 'Saved in this browser only.' : 'Removed.' }); touch(); },
    forgetKey() { lsSet(pkey(LS.key), ''); set({ keyMsg: 'Key removed from this browser.' }); touch(); },
    showReport(text) { set({ report: { text, working: false, note: '' } }); },
    setReportNote(n) { set({ report: { ...state.report, note: n } }); },
    // sessions, labels, scores
    select(sid) { set({ selected: sid, report: { text: '', working: false, note: '' } }); },
    topicsFor,
    async setTopic(fp, topic, difficulty) { const l = { fp, topic, subtopic: null, difficulty, source: 'user', confidence: 1 }; H.setLabels([l]); await saveLabels([l]); touch(); },
    async addScore(input) {
      const sc = { id: crypto.randomUUID?.() || String(Date.now()) + Math.random(), at: new Date().toISOString(), ...input };
      for (const k of ['q', 'v', 'di']) if (sc[k] === undefined || sc[k] === '' || Number.isNaN(sc[k])) delete sc[k];
      if (sc.provider) sc.provider = String(sc.provider).slice(0, 60); else delete sc.provider;
      const chk = validScore(sc); if (!chk.ok) return { ok: false, error: 'Not saved. ' + chk.errors.map((x) => x[0].toUpperCase() + x.slice(1)).join('. ') + '.' };
      H.setScore(sc); await saveScores(); note('info', `Score added: ${sc.date} ${sc.kind} ${sc.total}`); touch(); return { ok: true };
    },
    async removeScore(id) { H.removeScore(id); await saveScores(); touch(); },
    async setTarget(v) {
      if (!isTotal(v)) return { ok: false, error: 'The target must be a real GMAT score: between 205 and 805, ending in 5 (for example 745).' };
      H.target = v; H.targetAt = new Date().toISOString(); await saveScores(); touch(); return { ok: true };
    },
    target: () => H.target ?? DEFAULT_TARGET,
    // laptops and log
    checkLaptops, laptopProblems, ago,
    log: () => actLog,
    clearLog() { actLog = []; try { localStorage.removeItem(pkey('mt-actlog')); } catch { /* ignore */ } note('info', 'Log cleared'); },
    note,
    logout() { forget(); location.reload(); },
  };
  return core;
}
