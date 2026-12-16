// Mock Tracker website: upload PNGs -> decode -> history -> Claude labels + reports.
import { decode } from './codec/mtpng.js';
import { History } from './codec/history.js';
import { validScore, projection, causes, timing, nextSteps, isTotal, DEFAULT_TARGET } from './codec/score.js';

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text); return e; };
const pct = (x) => (x == null ? '–' : Math.round(x * 100) + '%');
const mmss = (ms) => { const s = Math.round((ms || 0) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const LETTER = 'ABCDEF';
const ansText = (v) => (v == null || v === '' ? '—' : typeof v === 'number' ? (LETTER[v] ?? String(v)) : String(v));
const PATTERN = { second_guess: 'Changed a right answer to a wrong one', rush: 'Answered too fast and got it wrong', sink: 'Took far longer than usual', lucky: 'Very fast and right (possibly a guess)', unattempted: 'Left unanswered' };

// ---------- who is using the dashboard: friends share one Google + one Claude account, so each name keeps its own space ----------
import { currentProfile, currentCode, askProfile, logout, PROFILES } from './profiles.js';
import { checkNames } from './names.js';
import { computeStreak, renderStreak, maybeCelebrate } from './streak.js';
const alsoTags = (q, main) => { const o = History.topicTags(q?.tags || []).filter((t) => t !== main).slice(0, 3); return o.length ? ` (also ${o.join(', ')})` : ''; }; // GMAT Club gives several topic tags
const PROFILE = currentProfile() || await askProfile();
{
  const who = document.getElementById('whoami');
  if (who) { who.hidden = false; who.querySelector('b').textContent = PROFILE; who.querySelector('button').onclick = () => { logout(); location.reload(); }; }
}
// every saved setting belongs to one person; Tushar keeps the keys used before profiles existed, so his history stays put
const LEGACY = 'Tushar';
const pkey = (k) => (PROFILE === LEGACY ? k : `${PROFILE}:${k}`);

// ---------- activity log: every Drive load, folder check and upload, kept in this browser per person ----------
let actLog = []; try { actLog = JSON.parse(localStorage.getItem(pkey('mt-actlog')) || '[]'); } catch { /* fresh */ }
function note(level, msg) {
  actLog.push(`${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${msg}`);
  if (actLog.length > 1500) actLog = actLog.slice(-1500);
  try { localStorage.setItem(pkey('mt-actlog'), JSON.stringify(actLog)); } catch { actLog = actLog.slice(-300); }
  renderLog();
}
function renderLog() {
  const pre = document.getElementById('actlog'); if (!pre) return;
  pre.textContent = actLog.slice(-400).join('\n'); pre.scrollTop = pre.scrollHeight;
  const errs = actLog.filter((l) => / (ERROR|WARN) /.test(l.slice(24, 31))).length;
  document.getElementById('actcount').textContent = `(${actLog.length} lines${errs ? `, ${errs} problem(s)` : ''})`;
}
note('info', `Page opened as ${PROFILE} · ${location.href.split('?')[0]} · ${navigator.userAgent.replace(/^Mozilla\/5\.0 /, '')}`);

let H = new History();
let db = null, uid = null, sample = null, col = null;
let store = null, pushTimer = null; // store: Google Drive via the owner's Apps Script (the record on the GitHub copy)
let selected = null, busy = false, stopLabel = false;
const labelBuckets = new Map(); // bucket -> {fp: [topic, sub, diff, confidence, source]}
const verdictBuckets = new Map(); // bucket -> {fp: {verdict, confidence, claudeAnswer, note}}
let diagnostics = []; // page outlines dropped in with the folder
const qImages = new Map(); // qid "sid:i" -> {url, data} from per-question images (screenshots)

// ---------- Claude access: inside claude.ai (sample) or anywhere else with your own API key ----------
const LS = { key: 'mt-anthropic-key', model: 'mt-model' };
const lsGet = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const lsSet = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* storage blocked */ } };
const apiKey = () => lsGet(pkey(LS.key));
const modelName = () => lsGet(pkey(LS.model)) || 'claude-sonnet-5-5';
const aiReady = () => !!sample || !!apiKey();
async function askClaude(prompt, { json = false, tier = 'default', onText } = {}) {
  if (sample) return json ? sample.json(prompt, { modelTier: tier }) : (await sample(prompt, { modelTier: tier, onText })).text;
  const key = apiKey(); if (!key) throw Object.assign(new Error('No Claude access'), { code: 'no_ai' });
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({ model: modelName(), max_tokens: json ? 8000 : 3000, messages: [{ role: 'user', content: prompt }] }),
  });
  if (r.status === 429 || r.status === 529) throw Object.assign(new Error('busy'), { code: 'rate_limited' });
  if (!r.ok) throw new Error(`Claude API ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const text = (await r.json()).content.map((c) => c.text || '').join('');
  if (json) { const m = text.match(/\[[\s\S]*\]/); return JSON.parse(m ? m[0] : text); }
  onText?.({ text }); return text;
}

// ---------- local cache in this browser (used when the page runs outside claude.ai) ----------
function idb() { return new Promise((res, rej) => { const r = indexedDB.open('mocktracker', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function idbGet(k) { try { const d = await idb(); return await new Promise((res) => { const q = d.transaction('kv').objectStore('kv').get(pkey(k)); q.onsuccess = () => res(q.result); q.onerror = () => res(undefined); }); } catch { return undefined; } }
async function idbSet(k, v) { try { const d = await idb(); await new Promise((res) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, pkey(k)); t.oncomplete = res; t.onerror = res; }); } catch { /* private mode */ } }
const saveLocal = () => {
  const st = clean({ labels: [...H.labels.entries()], reports: H.reports, verdicts: [...H.verdicts.entries()], scores: H.scores, target: H.target == null ? null : { value: H.target, at: H.targetAt } });
  if (store) { clearTimeout(pushTimer); pushTimer = setTimeout(() => store.putState(st).then(() => note('info', `Drive: saved topics/answer checks/reports (${st.labels.length} labels, ${st.reports.length} reports)`), (e) => note('error', 'Drive: could not save topics/reports: ' + e.message)), 1500); } // Drive keeps it too
  return idbSet('state', st);
};
function applyState(st, onlyMissing = false) { // onlyMissing: this browser's copy only fills gaps in Drive's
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

// ---------- storage (claude db, private per person) ----------
const clean = (o) => JSON.parse(JSON.stringify(o));
async function withTimeout(p, ms = 10000) { let t; try { return await Promise.race([p, new Promise((_, r) => { t = setTimeout(() => r(new Error('timeout')), ms); })]); } finally { clearTimeout(t); } }
async function loadAll() {
  const snap = await withTimeout(col.get(), 20000);
  const state = { sessions: [], labels: [], pending: [], reports: [], verdicts: [] };
  for (const d of snap.docs) {
    const id = d.id || d.ref?.id || ''; const v = d.data();
    if (id.startsWith('s_')) { if (!History.isNoise(v)) state.sessions.push(v); } // junk saved before the filter existed stays out
    else if (id.startsWith('l_')) { labelBuckets.set(id.slice(2), { ...(v.m || {}) }); for (const [fp, a] of Object.entries(v.m || {})) state.labels.push([fp, { topic: a[0], subtopic: a[1], difficulty: a[2], confidence: a[3] ?? null, source: a[4] || 'claude' }]); }
    else if (id.startsWith('v_')) { verdictBuckets.set(id.slice(2), { ...(v.m || {}) }); for (const [fp, x] of Object.entries(v.m || {})) state.verdicts.push([fp, x]); }
    else if (id.startsWith('p_')) state.pending.push([id.slice(2), v.patches || []]);
    else if (id.startsWith('r_')) state.reports.push(v);
    else if (id === 'scores') { state.scores = v.list || []; state.target = v.target ?? null; state.targetAt = v.targetAt ?? null; }
  }
  state.reports.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  H = History.fromJSON(state);
}
async function saveSessions(sids) { if (!col) return; for (const sid of sids) { const r = H.byId.get(sid); if (r) await col.doc('s_' + sid).set(clean(r)); } }
async function savePending() {
  if (!col) return;
  for (const [sid, patches] of H.pending) await col.doc('p_' + sid).set(clean({ patches }));
}
async function dropPending(sids) { if (!col) return; for (const sid of sids) await col.doc('p_' + sid).delete().catch(() => {}); }
async function saveLabels(list) {
  const touched = new Set();
  for (const l of list) { const cur = H.labels.get(l.fp); if (!cur) continue; const b = l.fp.slice(0, 2); const m = labelBuckets.get(b) || {}; m[l.fp] = [cur.topic, cur.subtopic, cur.difficulty, cur.confidence, cur.source]; labelBuckets.set(b, m); touched.add(b); }
  if (col) for (const b of touched) await col.doc('l_' + b).set({ m: labelBuckets.get(b) });
  else await saveLocal();
}

async function saveScores() { if (col) await col.doc('scores').set(clean({ list: H.scores, target: H.target, targetAt: H.targetAt || null })); else await saveLocal(); }

// ---------- upload ----------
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
// ---------- whose file is it? MockTracker/<Name>/... is that person's. Files straight in MockTracker/ were made before
// names were added: they belong to the first person who syncs on this computer (kept in 'mt-unnamed-owner'), so
// someone else signing in on the same computer later never takes them.
// Returns the path inside the person's space, or null for someone else's (or not yet decided) file.
const unnamedOwner = () => { try { return localStorage.getItem('mt-unnamed-owner') || ''; } catch { return ''; } };
const isUnnamed = (path) => /^(\d{4}|diagnostics)\//.test(path);
function ownPath(path, dirName) {
  if (PROFILES.some((p) => p.name === dirName)) return dirName === PROFILE ? path : null; // the chosen folder is a person's own
  const top = path.split('/')[0];
  if (PROFILES.some((p) => p.name === top)) return top === PROFILE ? path.slice(top.length + 1) : null;
  if (isUnnamed(path)) return unnamedOwner() === PROFILE ? path : null;
  return path; // something else: shown in the red box
}
// ---------- files on this laptop / pictures fetched only when seen ----------
async function localPaths() { // names only (fast), and only if the folder may be read without asking
  const out = new Set();
  try {
    const dir = await idbGet('dir'); if (!dir || (await dir.queryPermission({ mode: 'read' })) !== 'granted') return out;
    const walk = async (d, pre) => { for await (const [n, h] of d.entries()) { if (n.startsWith('_to_delete')) continue; if (h.kind === 'directory') await walk(h, pre + n + '/'); else { const own = ownPath(pre + n, dir.name); if (own) out.add(own); } } };
    await walk(dir, '');
  } catch { /* no folder here */ }
  return out;
}
const lazyPics = new Map(); // qid -> Drive entry of a question picture not downloaded yet
const lazyQueue = new Set(); let lazyTimer = null;
const cleanLabel = (s) => String(s ?? '').replace(/[^A-Za-z0-9.-]+/g, '-').replace(/-+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 6) || 'na';
function noteLazyPictures(entries) {
  if (!entries.length) return;
  const bySid8 = new Map();
  for (const { rec, q } of H.rows()) { const k = String(rec.meta.sid).replace(/-/g, '').slice(0, 8); if (!bySid8.has(k)) bySid8.set(k, []); bySid8.get(k).push({ rec, q }); }
  for (const e of entries) {
    const m = e.path.match(/_([A-Za-z0-9]{1,8})\/Q([^/]+?)( \(\d+\))?\.png$/); if (!m) continue;
    const hit = (bySid8.get(m[1]) || []).find(({ q }) => cleanLabel(q.label) === m[2]);
    if (hit) { const qid = `${hit.rec.meta.sid}:${hit.q.i}`; if (!qImages.has(qid)) lazyPics.set(qid, e); }
  }
  render();
}
function wantPicture(qid) {
  if (!store || !lazyPics.has(qid) || qImages.has(qid)) return;
  lazyQueue.add(qid); clearTimeout(lazyTimer); lazyTimer = setTimeout(flushPictures, 250);
}
async function flushPictures() {
  const qids = [...lazyQueue].slice(0, 20); qids.forEach((q) => lazyQueue.delete(q));
  try {
    const got = await store.fetch(qids.map((q) => lazyPics.get(q)).filter(Boolean));
    for (const qid of qids) {
      const e = lazyPics.get(qid); const f = e && got.get(e.path); if (!f) continue;
      const d = await decode(new Uint8Array(await f.arrayBuffer()));
      if (d?.kind !== 'question') continue;
      qImages.set(qid, { url: URL.createObjectURL(f), data: d.qdata }); lazyPics.delete(qid);
      for (const im of document.querySelectorAll('img[data-lazy]')) if (im.dataset.lazy === qid) { im.src = qImages.get(qid).url; delete im.dataset.lazy; im.classList.remove('waiting'); }
    }
  } catch (e) { note('warn', `Pictures: could not fetch ${qids.length} from Drive: ${e?.message || e}`); }
  if (lazyQueue.size) lazyTimer = setTimeout(flushPictures, 250);
}
const lazyObserver = typeof IntersectionObserver === 'function' ? new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { lazyObserver.unobserve(e.target); wantPicture(e.target.dataset.lazy); } }, { rootMargin: '600px' }) : null;
function lazyImg(qid, cls, alt) {
  const im = el('img', ((cls || '') + ' waiting').trim()); im.alt = alt; im.dataset.lazy = qid;
  if (lazyObserver) lazyObserver.observe(im); else wantPicture(qid);
  return im;
}

const setStatus = (t) => { const e = document.getElementById('syncmsg'); if (e) e.textContent = t; };
const noiseSeen = new Set();
async function ingestFiles(files) {
  while (busy) await new Promise((r) => setTimeout(r, 200)); // Drive load and folder sync can arrive together: queue, never drop
  busy = true;
  const pngs = files.filter((f) => /\.png$/i.test(f.name) && !/-answer\.png$/i.test(f.name)); // Qn-answer.png: plain pictures for index.html
  for (const f of files.filter((x) => /\.json$/i.test(x.name))) {
    try { const j = JSON.parse(await f.text()); if (j?.kind === 'mocktracker-diagnostic' && !diagnostics.some((d) => d.at === j.at && d.host === j.host)) diagnostics.push(j); } catch { /* not ours */ }
  }
  const count = { added: 0, duplicate: 0, patched: 0, rejected: 0, core: 0, review: 0 };
  const dirty = new Set(); const before = new Set(H.pending.keys());
  const bar = $('#prog'), msg = $('#progmsg'); bar.hidden = false; bar.max = 1;
  for (let i = 0; i < pngs.length; i += 25) {
    const batch = pngs.slice(i, i + 25);
    const decoded = await Promise.all(batch.map(async (f) => { try { const d = await decode(new Uint8Array(await f.arrayBuffer())); if (d) d._file = f; return d; } catch { return null; } }));
    for (const d of decoded) {
      if (d?.kind === 'question') { // one image per question: the picture is the page screenshot
        // a skipped question inside a real session is practice: only the tracker's own pages / blank frames are dropped here,
        // and pictures of sessions left out as a whole are removed below
        const qu = String(d.qdata.question?.url || d.qdata.meta?.url || '');
        if (/claudeusercontent\.com|chytushar07\.github\.io|^about:|^chrome/i.test(qu) || (d.qdata.meta?.exam === 'OTHER' && !d.qdata.meta?.platform)) { count.noise = (count.noise || 0) + 1; continue; }
        const qid = d.qdata.qid; if (!qImages.has(qid)) { qImages.set(qid, { url: URL.createObjectURL(d._file), data: d.qdata }); count.qimg = (count.qimg || 0) + 1; }
        continue;
      }
      // not practice (the tracker's own page, a blank frame, a question left open with nothing answered): left out
      if (d && d.kind !== 'review' && d.meta?.sid && History.isNoise(d)) { count.noise = (count.noise || 0) + 1; noiseSeen.add(d.meta.sid); continue; }
      const r = H.ingest(d); count[r] = (count[r] || 0) + 1;
      if (d?.level === 'core') count.core++;
      if (d?.kind === 'review') { count.review++; for (const t of d.review?.targets || []) if (H.byId.has(t)) dirty.add(t); }
      else if (r === 'added' || r === 'patched') dirty.add(d.meta.sid);
    }
    bar.value = Math.min(pngs.length, i + 25) / Math.max(1, pngs.length);
    msg.textContent = `Reading images… ${Math.min(pngs.length, i + 25)} of ${pngs.length}`;
    await new Promise((r) => setTimeout(r, 0));
  }
  for (const qid of [...qImages.keys()]) if (noiseSeen.has(qid.split(':')[0])) { URL.revokeObjectURL(qImages.get(qid).url); qImages.delete(qid); count.qimg = Math.max(0, (count.qimg || 0) - 1); count.noise = (count.noise || 0) + 1; }
  msg.textContent = `Saving ${dirty.size} section(s)…`;
  try {
    await saveSessions(dirty);
    const applied = [...before].filter((s) => !H.pending.has(s));
    await dropPending(applied); await savePending();
  } catch (e) { msg.textContent = 'Could not save to your history: ' + e.message; }
  const parts = [`${count.added} new section(s)`];
  if (count.qimg) parts.push(`${count.qimg} question image(s)`);
  if (count.duplicate) parts.push(`${count.duplicate} already uploaded`);
  if (count.review) parts.push(`${count.review} review image(s)`);
  if (count.core) parts.push(`${count.core} read from the backup strip`);
  if (count.rejected) parts.push(`${count.rejected} not Mock Tracker images`);
  const others = files.length - pngs.length - files.filter((x) => /\.json$/i.test(x.name) || /-answer\.(png|jpg)$/i.test(x.name) || /\.html$/i.test(x.name)).length;
  if (others > 0) parts.push(`${others} other file(s) skipped`);
  if (diagnostics.length) parts.push(`${diagnostics.length} problem report(s) found (see Health)`);
  msg.textContent = parts.join(' · ') + '.'; clearTimeout(ingestFiles.t); ingestFiles.t = setTimeout(() => { msg.textContent = ''; }, 20000);
  bar.hidden = true; busy = false;
  const latest = H.sessions().at(-1); if (latest && dirty.size) selected = latest.meta.sid;
  render();
  if (sample && H.unlabeled(1).length) labelAll(); // with a personal API key, labelling waits for the button (it costs credits)
}

// ---------- Claude: topic labels ----------
const TAX = {
  'CAT|VARC': ['Reading Comprehension', 'Para Jumbles', 'Para Summary', 'Odd Sentence Out', 'Para Completion'],
  'CAT|DILR': ['Arrangements', 'Games & Tournaments', 'Tables & Charts', 'Venn & Sets', 'Routes & Networks', 'Scheduling', 'Quant-based DI', 'Puzzles'],
  'CAT|QA': ['Arithmetic', 'Algebra', 'Geometry & Mensuration', 'Number System', 'Modern Maths'],
  'GMAT|Quant': ['Arithmetic', 'Algebra', 'Word Problems', 'Number Properties', 'Statistics', 'Rates & Work'],
  'GMAT|Verbal': ['Critical Reasoning', 'Reading Comprehension'],
  'GMAT|Data Insights': ['Data Sufficiency', 'Multi-Source Reasoning', 'Table Analysis', 'Graphics Interpretation', 'Two-Part Analysis'],
};
const topicsFor = (exam, section) => { const k = Object.keys(TAX).find((x) => x.toLowerCase() === `${exam}|${section}`.toLowerCase()) || Object.keys(TAX).find((x) => x.startsWith(exam + '|') && new RegExp(section.split(/\s+/)[0], 'i').test(x)); return k ? TAX[k] : [...new Set(Object.values(TAX).flat())]; };
const TAXONOMY = `CAT
- VARC: Reading Comprehension (subtopics: main idea, inference, detail, tone, application) | Para Jumbles | Para Summary | Odd Sentence Out | Para Completion
- DILR: Arrangements | Games & Tournaments | Tables & Charts | Venn & Sets | Routes & Networks | Scheduling | Quant-based DI | Puzzles
- QA: Arithmetic (percentages, profit-loss, interest, ratio, mixtures, time-work, time-speed-distance, averages) | Algebra (linear, quadratic, inequalities, functions, logs, progressions) | Geometry & Mensuration | Number System | Modern Maths (P&C, probability, sets)
GMAT Focus
- Quant: Arithmetic | Algebra | Word Problems | Number Properties | Statistics | Rates & Work
- Verbal: Critical Reasoning (assumption, strengthen, weaken, inference, evaluate, boldface, explain, flaw) | Reading Comprehension (main idea, detail, inference, function, tone)
- Data Insights: Data Sufficiency | Multi-Source Reasoning | Table Analysis | Graphics Interpretation | Two-Part Analysis`;
function labelPrompt(batch, strong = false) {
  return `You classify CAT and GMAT practice questions into a fixed taxonomy.\n${TAXONOMY}\n` +
    `For each item return {"fp", "topic", "subtopic", "difficulty", "confidence"}: topic is one name from the list for that exam and section, exactly as written; subtopic a short lowercase phrase or null; difficulty "easy"|"medium"|"hard"; confidence 0..1 that the topic is right. ` +
    `Items with the same "set" belong to one reading passage or one DILR set: give them the same topic. Use the options and solution as evidence, not only the question text. ` +
    (strong ? 'These were labelled with low confidence before ("current"); think carefully and correct them if needed. ' : '') +
    `Section names may be abbreviated (VARC, DILR, QA, Quant, Verbal, Data Insights). Reply with only a JSON array, same order, no prose.\nItems:\n` +
    JSON.stringify(batch.map((b) => ({ fp: b.fp, exam: b.exam, section: b.section, set: b.set, passage: b.passage, q: (b.stem || '').slice(0, 600), options: b.options, solution: b.solution, current: b.current })));
}
async function verifyKeys() {
  if (!aiReady() || busy) return; busy = true;
  const box = $('#labelmsg'); let n = 0, disputed = 0;
  try {
    for (let round = 0; round < 30; round++) {
      const batch = H.toVerify(8); if (!batch.length) break;
      box.textContent = `Checking answer keys of questions marked wrong… ${n} checked.`;
      const prompt = `You are checking the official answer keys of CAT/GMAT practice questions that a student got "wrong". For each item, solve it yourself from the question, passage and options, then compare with "key" (the official answer; for multiple choice an option index, 0 = first option). ` +
        `Return a JSON array of {"fp", "claudeAnswer", "verdict", "confidence", "note"}: verdict "agree" if the key is right, "disagree" if you are confident the key is wrong, "unsure" if the question is incomplete (e.g. a missing figure) or you cannot tell. confidence 0..1. note: one short sentence. Only JSON.\nItems:\n` +
        JSON.stringify(batch.map((b) => ({ fp: b.fp, exam: b.exam, section: b.section, passage: b.passage, q: b.stem.slice(0, 1200), options: b.options, key: b.key, solution: b.solution })));
      let out;
      try { out = await askClaude(prompt, { json: true, tier: 'complex' }); } catch (e) { if (e?.code === 'rate_limited') break; throw e; }
      const vs = (Array.isArray(out) ? out : []).filter((x) => x && batch.some((b) => b.fp === x.fp));
      for (const b of batch) if (!vs.some((x) => x.fp === b.fp)) vs.push({ fp: b.fp, verdict: 'unsure', confidence: 0 });
      H.setVerdicts(vs); await saveVerdicts(vs); n += vs.length; disputed += vs.filter((v) => v.verdict === 'disagree' && (v.confidence ?? 1) >= 0.8).length;
    }
    box.textContent = n ? `Checked ${n} answer key(s); ${disputed} look wrong and are marked "disputed" (left out of your accuracy).` : 'No wrong answers with full question text to check.';
  } catch (e) { box.textContent = 'Answer-key check stopped: ' + (e?.message || e); }
  busy = false; render();
}
async function labelAll() {
  if (!aiReady() || busy) return; busy = true; stopLabel = false;
  const box = $('#labelmsg');
  let done = 0;
  try {
    for (let round = 0; round < 200 && !stopLabel; round++) {
      const batch = H.unlabeled(40); if (!batch.length) break;
      box.textContent = `Classifying questions by topic… ${done} done, working on ${batch.length} more.`;
      const prompt = labelPrompt(batch);
      let out;
      try { out = await askClaude(prompt, { json: true, tier: 'quick' }); }
      catch (e) { if (e?.code === 'not_granted') { sample = null; break; } if (e?.code === 'rate_limited') { box.textContent = 'Claude is busy; topic labelling paused. It resumes next time you upload or press the button.'; break; } throw e; }
      const ok = (Array.isArray(out) ? out : []).filter((x) => x && batch.some((b) => b.fp === x.fp));
      // anything Claude skipped gets "Other" so the queue always moves forward
      for (const b of batch) if (!ok.some((x) => x.fp === b.fp)) ok.push({ fp: b.fp, topic: 'Other', subtopic: null, difficulty: null });
      H.setLabels(ok.map((x) => ({ ...x, source: 'claude' }))); await saveLabels(ok); done += ok.length;
    }
    // second look, with a stronger model and the full context, at labels Claude was unsure about
    for (let round = 0; round < 10 && !stopLabel; round++) {
      const unsure = H.lowConfidence(15); if (!unsure.length) break;
      box.textContent = `Double-checking ${unsure.length} uncertain topic label(s)…`;
      let out;
      try { out = await askClaude(labelPrompt(unsure, true), { json: true, tier: 'complex' }); } catch (e) { if (e?.code === 'rate_limited') break; throw e; }
      const ok = (Array.isArray(out) ? out : []).filter((x) => x && unsure.some((b) => b.fp === x.fp));
      for (const b of unsure) if (!ok.some((x) => x.fp === b.fp)) ok.push({ fp: b.fp, topic: b.current, confidence: 0.6 });
      H.setLabels(ok.map((x) => ({ ...x, source: 'claude-strong', confidence: Math.max(0.6, Number(x.confidence) || 0.6) }))); await saveLabels(ok);
    }
    box.textContent = done ? `Classified ${done} question(s) by topic.` : '';
  } catch (e) { box.textContent = 'Topic labelling stopped: ' + (e?.message || e); }
  busy = false; render();
}

// ---------- Claude: report ----------
function reportPrompt(sid) {
  const input = H.reportInput(sid);
  return `You are a sharp, kind CAT/GMAT coach. Below is compact JSON about one practice section ("mock") and the student's whole history (topic rows are [exam|section|topic|subtopic, questions, accuracy, avg seconds, answer changes per question]; patterns: second_guess = changed away from the right answer, rush = wrong and under 30% of median time, sink = over 2.5x median time, lucky = right but very fast).\nWrite a report in plain Markdown (## headings, - bullets, **bold**), under 450 words, with these sections: ## Headline (one sentence: the single most important finding), ## This section (score, pacing, which questions cost the most time for nothing), ## Answer changes, ## Weak topics (cite numbers: accuracy, time, n; compare last 30 days vs before when possible), ## Trend, ## Next 7 days (4-6 concrete drills tied to the weaknesses). Use only numbers present in the data; say when a sample is small (n<8). Then, after a line containing only ===, write a 2-sentence summary for your own memory next time.\nDATA:\n${JSON.stringify(input)}`;
}
async function writeReport() {
  if (!aiReady() || !selected || busy) return; busy = true;
  const out = $('#report'); out.textContent = ''; out.append(el('p', 'muted', 'Claude is reading this mock against your whole history…'));
  const prompt = reportPrompt(selected);
  try {
    const text = await askClaude(prompt, { tier: 'complex', onText: ({ text: t }) => renderMarkdown(out, t.split('\n===')[0]) });
    const [body, summary] = text.split(/\n===\s*\n?/);
    renderMarkdown(out, body);
    H.addReport(selected, body, summary || body.slice(0, 600));
    const rep = { ...H.reports.at(-1), text: body };
    H.reports[H.reports.length - 1] = rep;
    if (col) await col.doc('r_' + Date.now()).set(clean(rep)); else await saveLocal();
  } catch (e) {
    out.textContent = e?.code === 'rate_limited' ? 'Claude is busy right now. Try again in a minute.' : e?.code === 'not_granted' ? 'Reports need permission to ask Claude.' : 'The report could not be written: ' + (e?.message || e);
  }
  busy = false; renderReports();
}
function renderMarkdown(box, md) {
  box.textContent = ''; let ul = null;
  const inline = (parent, line) => { line.split(/(\*\*[^*]+\*\*)/).forEach((part) => { if (/^\*\*[^*]+\*\*$/.test(part)) parent.append(el('strong', null, part.slice(2, -2))); else if (part) parent.append(document.createTextNode(part)); }); };
  for (const raw of String(md || '').split('\n')) {
    const line = raw.trimEnd();
    if (/^#{1,4}\s/.test(line)) { ul = null; box.append(el('h3', null, line.replace(/^#+\s*/, ''))); }
    else if (/^\s*[-*]\s+/.test(line)) { if (!ul) { ul = el('ul'); box.append(ul); } const li = el('li'); inline(li, line.replace(/^\s*[-*]\s+/, '')); ul.append(li); }
    else if (line.trim()) { ul = null; const p = el('p'); inline(p, line); box.append(p); }
  }
}

// ---------- rendering ----------
function render() {
  const all = H.sessions();
  $('#empty').hidden = all.length > 0; $('#main').hidden = all.length === 0;
  { const rb = $('#recband'), slot = all.length ? $('#recslot-bottom') : $('#recslot-top'); if (rb && rb.parentElement !== slot) slot.append(rb); } // folder and Drive buttons: on top until there is data, then at the bottom
  const nQ = all.reduce((s, r) => s + r.questions.length, 0);
  $('#kpi-sessions').textContent = all.length.toLocaleString();
  $('#kpi-questions').textContent = nQ.toLocaleString();
  { const st = computeStreak(all); renderStreak($('#streak'), st); if (all.length && currentProfile()) maybeCelebrate(currentProfile(), st, { force: /[?&#]celebrate\b/.test(location.href) }); }
  const agg = H.aggregates();
  const tot = Object.values(agg.byExamSection).reduce((a, v) => ({ n: a.n + v.n, acc: a.acc + (v.accuracy ?? 0) * v.n, w: a.w + (v.accuracy == null ? 0 : v.n) }), { n: 0, acc: 0, w: 0 });
  $('#kpi-acc').textContent = tot.w ? pct(tot.acc / tot.w) : '–';
  const split = $('#kpi-split'); split.textContent = '';
  const exams = new Set(Object.keys(agg.byExamSection).map((k) => k.split('|')[0]));
  for (const [k, v] of Object.entries(agg.byExamSection).sort((a, b) => b[1].n - a[1].n)) {
    const [ex, sec] = k.split('|'); if (!v.n) continue;
    const chip = el('span'); chip.append(el('b', null, `${exams.size > 1 ? ex + ' ' : ''}${sec === 'na' ? 'Other' : sec}`), `: ${v.n} questions${v.accuracy == null ? '' : ', ' + pct(v.accuracy) + ' right'}`); split.append(chip);
  }
  { const pr = projection(H.liveScores(), H.target ?? DEFAULT_TARGET); $('#kpi-score').textContent = pr ? pr.projected : '–'; $('#kpi-score-note').textContent = pr ? `expected exam score (target ${H.target ?? DEFAULT_TARGET})` : 'expected exam score: needs an official practice exam'; }
  const waiting = H.unlabeled(100000).length;
  $('#labelbtn').hidden = !aiReady() || waiting === 0;
  $('#labelbtn').textContent = `Classify ${waiting.toLocaleString()} question(s) by topic`;
  if (!selected && all.length) selected = all.at(-1).meta.sid;
  if (bankState) renderBank(); // undefined on the very first render, before the bank code below has run
  renderSessionPicker(all); renderSheet(); renderTopics(agg); renderPatterns(agg); renderTrend(agg); renderReports(); renderHealth(all, agg); renderScores(); renderTiming(); renderNext();
  $('#verifybtn').hidden = !aiReady() || H.toVerify(1).length === 0;
  $('#reportbtn').disabled = !aiReady() || !selected;
  $('#copybtn').disabled = !selected;
  $('#reportnote').textContent = aiReady() ? '' : 'Add a Claude key under "Settings & help" at the bottom, or press "Copy prompt" and paste it into claude.ai.';
  $('#aibox').hidden = !!sample;
}
function renderSessionPicker(all) {
  const s = $('#pick'); s.textContent = '';
  for (const r of all.slice().reverse()) {
    const o = el('option', null, `${String(r.meta.startUtc || '').slice(0, 10)} · ${r.meta.exam || ''} ${r.meta.section || ''} · ${r.meta.mock || r.meta.platform || ''}${r.level === 'core' ? ' (backup)' : ''}`);
    o.value = r.meta.sid; if (r.meta.sid === selected) o.selected = true; s.append(o);
  }
}
function renderSheet() {
  const r = H.byId.get(selected); const g = $('#sheet'); g.textContent = '';
  if (!r) return;
  const right = r.metrics.filter((m) => m.correct === true).length, judged = r.metrics.filter((m) => m.correct != null).length;
  const att = r.metrics.filter((m) => m.final != null && m.final !== '').length;
  const st = new Date(r.meta.startUtc); const sec = r.meta.section && r.meta.section !== 'na' ? r.meta.section : '';
  $('#sheet-title').textContent = `${r.meta.mock || 'Practice'}${sec ? ' — ' + sec : ''}`;
  const where = r.meta.platform ? ` on ${r.meta.platform}` : '';
  const when = isNaN(st) ? '' : `, ${st.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} at ${st.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
  const n = r.metrics.length;
  $('#sheet-sub').textContent = `${[r.meta.exam, sec].filter(Boolean).join(' ')} practice${where}${when}. ${n} question${n === 1 ? '' : 's'} in ${mmss(r.meta.durationMs)}. You answered ${att} of ${n}${judged ? ` and got ${right} of ${judged} right` : '. The correct answers are not known yet, so nothing is marked right or wrong'}.${r.meta.recovered ? ' This session was saved after the browser closed unexpectedly.' : ''}`;
  const maxT = Math.max(1, ...r.metrics.map((m) => m.timeMs));
  for (const m of r.metrics) {
    const q = r.questions.find((x) => x.i === m.i) || {}; const lab = H.labelOf(q);
    const state = m.final == null || m.final === '' ? 'skip' : m.correct === true ? 'right' : m.correct === false ? 'wrong' : 'pending';
    const cell = el('button', 'q ' + state); cell.type = 'button';
    cell.style.setProperty('--t', (m.timeMs / maxT).toFixed(3));
    const res = { right: 'Right', wrong: 'Wrong', pending: 'Correct answer not known yet', skip: 'Left unanswered' }[state];
    cell.append(el('span', 'qn', `Question ${m.label}`), el('span', 'res', res));
    if (state !== 'skip') cell.append(el('span', 'ans', `You answered ${ansText(m.final)}${state === 'wrong' && m.answer != null ? `, correct is ${ansText(m.answer)}` : ''}`));
    cell.append(el('span', 'qt', mmss(m.timeMs)));
    if (m.changes) cell.append(el('span', 'chg', `Changed answer ${m.changes} time${m.changes > 1 ? 's' : ''}`));
    cell.setAttribute('aria-label', `Question ${m.label}: ${res}, ${mmss(m.timeMs)}`);
    cell.onclick = () => showQuestion(r, m, q, lab);
    g.append(cell);
  }
  $('#qdetail').textContent = 'Click a question to see how you worked through it: how long you read before answering, every answer you picked, and the correct answer.';
}
function showQuestion(r, m, q, lab) {
  const d = $('#qdetail'); d.textContent = '';
  d.append(el('h3', null, `Question ${m.label}${lab.topic ? ' · ' + lab.topic : ''}${lab.subtopic ? ' · ' + lab.subtopic : ''}${alsoTags(q, lab.subtopic)}${lab.difficulty ? ' · ' + lab.difficulty : ''}`));
  const facts = [['Total time on this question', mmss(m.timeMs)], ['Time before your first answer', m.readMs == null ? '—' : mmss(m.readMs)], ['Times you opened it', m.visits], ['Answers you picked, in order', m.trail.length ? m.trail.map(ansText).join(' → ') : 'none'], ['Your final answer', ansText(m.final)], ['Correct answer', m.answer == null ? 'not known yet' : ansText(m.answer)], ['Options you paused on', m.hoverOpts.length ? m.hoverOpts.map(ansText).join(', ') : 'none'], ['Time away from the test window', mmss(m.focusLostMs)], ['Time with no activity', mmss(m.idleMs)]];
  const dl = el('dl'); for (const [k, v] of facts) dl.append(el('dt', null, k), el('dd', null, v)); d.append(dl);
  if (m.patterns.length) d.append(el('p', 'tags', m.patterns.map((p) => PATTERN[p] || p).join(' · ')));
  const v = q.fp ? H.verdicts.get(q.fp) : null;
  if (v) d.append(el('p', v.verdict === 'disagree' && (v.confidence ?? 1) >= 0.8 ? 'tags' : 'muted', v.verdict === 'disagree' ? `Answer key disputed by Claude (thinks ${ansText(v.claudeAnswer)}): ${v.note || ''}` : v.verdict === 'agree' ? `Claude agrees with the answer key. ${v.note || ''}` : `Claude could not check this key. ${v.note || ''}`));
  if (q.fp) {
    const row = el('div', 'edit'); const sel = el('select'); sel.setAttribute('aria-label', 'Correct topic');
    for (const t of ['', ...topicsFor(r.meta.exam || '', r.meta.section || '')]) { const o = el('option', null, t || 'Choose the right topic…'); o.value = t; if (t && t === lab.topic) o.selected = true; sel.append(o); }
    const btn = el('button', null, 'Save topic'); btn.type = 'button';
    btn.onclick = async () => { if (!sel.value) return; const l = { fp: q.fp, topic: sel.value, subtopic: null, difficulty: lab.difficulty, source: 'user', confidence: 1 }; H.setLabels([l]); await saveLabels([l]); render(); showQuestion(r, m, q, H.labelOf(q)); };
    const src = H.labels.get(q.fp)?.source; row.append(sel, btn, el('span', 'muted', src === 'user' ? 'set by you' : src ? `by Claude${H.labels.get(q.fp).confidence != null ? `, ${Math.round(H.labels.get(q.fp).confidence * 100)}% sure` : ''}` : ''));
    d.append(row);
  }
  if (q.stem) d.append(el('p', 'stem', q.stem));
  if (q.solution) { d.append(el('h4', null, 'Explanation')); d.append(el('p', 'muted sol', q.solution)); }
}
const SEC_NAME = { q: 'Quant', v: 'Verbal', di: 'Data Insights' };
function renderScores() {
  const target = H.target ?? DEFAULT_TARGET;
  if (document.activeElement !== $('#sc-target')) $('#sc-target').value = target;
  const live = H.liveScores(); const p = projection(live, target);
  const proj = $('#sc-proj'); proj.textContent = '';
  const official = 'Your expected exam score is worked out from official GMAT practice exams only, because only those are scored like the real exam.';
  if (!p) proj.append(live.length ? `No official GMAT practice exam yet. ${official} Tests from other companies are shown on the chart but not used.` : `Type in the score from each full practice test you take. ${official} Tests from other companies are shown on the chart but not used.`);
  else {
    const last = Math.min(3, p.n);
    proj.append('Expected exam score: ', el('b', null, p.projected));
    proj.append(el('br'), last === 1 ? 'This is based on your only official practice exam so far.' : `This is the average of your last ${last} official practice exams, which scored between ${p.low} and ${p.high}.`);
    proj.append(el('br'), p.gap > 0 ? `That is ${p.gap} points below your target of ${target}.` : `That meets your target of ${target}.`);
    if (p.n > 1) proj.append(` Recently your score has ${p.trendPerMock > 0 ? `gone up about ${p.trendPerMock}` : p.trendPerMock < 0 ? `gone down about ${-p.trendPerMock}` : 'stayed about the same,'}${p.trendPerMock ? ' points per test.' : ''}`);
    if (p.weakest) proj.append(el('br'), `Your lowest section in your latest full score report was ${SEC_NAME[p.weakest]}. All three sections count equally, so this one is holding your total down.`);
    if (p.other) proj.append(el('br'), el('span', 'muted', `${p.other} test${p.other > 1 ? 's' : ''} from another company ${p.other > 1 ? 'are' : 'is'} shown as ${p.other > 1 ? 'hollow dots' : 'a hollow dot'} and not used.`));
  }
  $('.sc-fig').hidden = !live.length;
  if (!live.length) $('#sc-add').open = true;
  const list = $('#sc-list'); list.textContent = '';
  for (const sc of live.slice().reverse()) {
    const row = el('div');
    const secs = ['q', 'v', 'di'].filter((k) => Number.isInteger(sc[k])).map((k) => `${SEC_NAME[k]} ${sc[k]}`).join(' · ');
    row.append(el('span', null, `${sc.date} · ${sc.kind === 'official' ? 'Official GMAT practice exam' : 'Other company'}${sc.provider ? ' (' + sc.provider + ')' : ''} · total ${sc.total}${secs ? ' · ' + secs : ''}`));
    const del = el('button', null, 'Delete'); del.type = 'button'; del.onclick = async () => { H.removeScore(sc.id); await saveScores(); render(); };
    row.append(del); list.append(row);
  }
  drawScores(live, target);
}
function drawScores(live, target) {
  const s = $('#sc-chart');
  const draw = () => {
    const W = s.clientWidth, Hh = s.clientHeight; if (!W) return;
    if (!live.length) { s.innerHTML = `<text x="16" y="40" class="axis">Your scores appear here as you add them.</text>`; return; }
    const ts = live.map((x) => Date.parse(x.date)); const t0 = Math.min(...ts), t1 = Math.max(...ts);
    const vals = [...live.map((x) => x.total), target]; const lo = Math.max(205, Math.floor((Math.min(...vals) - 40) / 50) * 50), hi = Math.min(805, Math.ceil((Math.max(...vals) + 40) / 50) * 50);
    const x = (d) => (t1 === t0 ? W / 2 : 48 + ((Date.parse(d) - t0) / (t1 - t0)) * (W - 72)), y = (v) => 14 + (1 - (v - lo) / (hi - lo)) * (Hh - 40);
    let out = '';
    for (let v = lo; v <= hi; v += 50) out += `<line x1="44" x2="${W - 16}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="40" y="${y(v) + 4}" class="axis" text-anchor="end">${v}</text>`;
    out += `<line x1="44" x2="${W - 16}" y1="${y(target)}" y2="${y(target)}" stroke="var(--right)" stroke-width="2" stroke-dasharray="6 4"/><text x="${W - 18}" y="${y(target) - 6}" class="axis" text-anchor="end">target ${target}</text>`;
    const off = live.filter((z) => z.kind === 'official');
    if (off.length > 1) out += `<polyline fill="none" stroke="var(--ink)" stroke-width="2.5" points="${off.map((z) => `${x(z.date)},${y(z.total)}`).join(' ')}"/>`;
    for (const z of live) out += z.kind === 'official'
      ? `<circle cx="${x(z.date)}" cy="${y(z.total)}" r="5" fill="var(--ink)"><title>${z.date}: ${z.total} official</title></circle>`
      : `<circle cx="${x(z.date)}" cy="${y(z.total)}" r="5" fill="var(--paper)" stroke="var(--muted)" stroke-width="2"><title>${z.date}: ${z.total} ${z.provider || 'other provider'}</title></circle>`;
    const dates = [...new Set(live.map((z) => z.date))]; const step = Math.ceil(dates.length / Math.max(2, Math.floor(W / 90)));
    out += dates.filter((_, i) => i % step === 0).map((d) => `<text x="${x(d)}" y="${Hh - 8}" class="axis" text-anchor="middle">${d.slice(5)}</text>`).join('');
    s.innerHTML = out;
  };
  s._draw = draw; draw();
  if (!s._ro) { s._ro = new ResizeObserver(() => s._draw()); s._ro.observe(s); }
}
function renderTiming() {
  const t = timing(timingRows()); const box = $('#timing'); box.textContent = '';
  const oneExam = new Set(Object.keys(t).map((k) => k.split('|')[0])).size <= 1;
  const keys = Object.keys(t).filter((k) => t[k].n >= 5).sort((a, b) => t[b].n - t[a].n);
  if (!keys.length) { box.append(el('p', 'muted', 'This appears after you have done a few questions.')); return; }
  for (const k of keys) {
    const v = t[k]; const [ex, sec] = k.split('|');
    const d = el('div', 'tm'); d.append(el('h3', null, `${oneExam ? '' : ex + ' '}${sec === 'na' ? 'Other' : sec} (${v.n} questions)`));
    const ul = el('ul'); const li = (text, flag) => { const e = el('li', flag ? 'flag' : null, text); ul.append(e); };
    const P = v.paceS;
    li(`Your typical time per question: ${mmss(v.medianS * 1000)}${P ? ` (the real exam allows about ${mmss(P * 1000)})` : ''}.`, P && v.medianS > P);
    if (v.overPace != null) li(`Questions where you took more than ${mmss(1.5 * P * 1000)}, well over the exam's time: ${pct(v.overPace)}.`, v.overPace > 0.15);
    if (v.fastAcc != null) li(`Right when you answered within the exam's time per question: ${pct(v.fastAcc)}.${v.slowAcc != null ? ` Right when you took more than ${mmss(1.5 * P * 1000)}: ${pct(v.slowAcc)}.` : ''}${v.slowAcc != null && v.slowAcc < v.fastAcc ? ' Taking longer did not help, so when you are stuck, guess and move on sooner.' : ''}`, v.slowAcc != null && v.slowAcc < v.fastAcc);
    if (v.sinks) { const right = Math.round((v.sinkAcc ?? 0) * v.sinks); li(`${v.sinks} question${v.sinks > 1 ? 's' : ''} took far longer than your usual time (over ${mmss(2.5 * v.medianS * 1000)}). You got ${right} of ${v.sinks} right.`, v.sinkAcc != null && v.sinkAcc < 0.5); }
    if (v.endAcc != null && v.restAcc != null) li(`Right in the last 5 questions of a section: ${pct(v.endAcc)}, compared with ${pct(v.restAcc)} earlier.${v.endAcc < v.restAcc - 0.1 ? ' A drop at the end usually means you were rushing.' : ''}`, v.endAcc < v.restAcc - 0.1);
    d.append(ul); box.append(d);
  }
}
const topicState = { q: '', sec: '', why: '', few: false, sort: 'priority', dir: -1 };
let lastAgg = null;
function topicRows(agg) {
  const why = causes([...H.rows()].map(({ rec, m, topic, subtopic }) => ({ key: `${rec.meta.exam || 'OTHER'}|${rec.meta.section || 'na'}|${topic || 'Unlabeled'}${subtopic ? '|' + subtopic : ''}`, m })));
  return Object.entries(agg.byTopic).map(([k, v]) => { const kk = k.split('|'); return { key: k, kk, section: kk[1] === 'na' ? 'Other' : kk[1], topic: kk.slice(2).join(' · '), c: why[k] || { wrong: 0, concept: 0, time: 0, careless: 0 }, ...v }; });
}
function timingRows() { const rows = []; for (const { rec, m } of H.rows()) rows.push({ key: `${rec.meta.exam || 'OTHER'}|${rec.meta.section || 'na'}`, sid: rec.meta.sid, i: m.i, nInSession: rec.metrics.length, m }); return rows; }
const notOnGmat = (t) => t.kk[0] === 'GMAT' && /^Sentence Correction/.test(t.topic); // removed from the current GMAT (Focus Edition)
function renderNext() {
  const agg = lastAgg || H.aggregates(); const all = H.sessions();
  const nQ = all.reduce((s, r) => s + r.questions.length, 0);
  const steps = nextSteps({ topics: topicRows(agg).filter((t) => t.topic !== 'Unlabeled' && !notOnGmat(t)), timing: timing(timingRows()), hasOfficial: H.liveScores().some((x) => x.kind === 'official' && validScore(x).ok), nQuestions: nQ });
  const ol = $('#next'); ol.textContent = '';
  const sc = topicRows(agg).filter(notOnGmat).reduce((a, t) => a + t.n, 0);
  $('#next-sub').textContent = (steps.length ? `Based on the ${nQ.toLocaleString()} questions you have practised. The first item is where you lose the most marks.` : 'Nothing stands out yet. Keep practising with the extension on, and suggestions appear here once there is enough to go on.') + (sc ? ` ${sc} Sentence Correction question${sc > 1 ? 's are' : ' is'} left out: that question type is no longer on the GMAT.` : '');
  for (const st of steps) { const li = el('li', st.kind); li.append(el('b', null, st.title), el('p', null, st.why), el('p', 'todo', 'What to do: ' + st.todo)); ol.append(li); }
}
function renderTopics(agg = lastAgg) {
  if (!agg) return; lastAgg = agg;
  const tb = $('#topics tbody'); tb.textContent = '';
  const oneExam = new Set(Object.keys(agg.byTopic).map((k) => k.split('|')[0])).size <= 1; // one exam: show just the section
  const why = causes([...H.rows()].map(({ rec, m, topic, subtopic }) => ({ key: `${rec.meta.exam || 'OTHER'}|${rec.meta.section || 'na'}|${topic || 'Unlabeled'}${subtopic ? '|' + subtopic : ''}`, m })));
  const secName = (k) => `${oneExam ? '' : k[0] + ' '}${k[1] === 'na' ? 'Other' : k[1]}`;
  const all = Object.entries(agg.byTopic).map(([k, v]) => { const kk = k.split('|'); const c = why[k] || { wrong: 0, concept: 0, time: 0, careless: 0 }; return { k: kk, sec: secName(kk), topic: kk.slice(2).join(' · '), c, wrong: c.wrong, ...v }; }).filter((r) => r.n >= 1);
  // section filter options, kept when the data changes
  const secSel = $('#t-sec'); const secs = [...new Set(all.map((r) => r.sec))].sort();
  if (secSel.dataset.opts !== secs.join('|')) { secSel.textContent = ''; secSel.append(new Option('All sections', '')); for (const x of secs) secSel.append(new Option(x, x)); secSel.dataset.opts = secs.join('|'); }
  secSel.value = secs.includes(topicState.sec) ? topicState.sec : '';
  const q = topicState.q.trim().toLowerCase();
  const main = (c) => (c.wrong ? ['concept', 'time', 'careless'].reduce((a, k) => (c[k] > c[a] ? k : a), 'concept') : null);
  const rows = all.filter((r) => (!secSel.value || r.sec === secSel.value) && (!q || r.topic.toLowerCase().includes(q)) && (!topicState.few || !r.lowData) && (!topicState.why || main(r.c) === topicState.why));
  const key = topicState.sort, dir = topicState.dir;
  const val = (r) => (key === 'sec' || key === 'topic' ? r[key] : r[key] ?? -Infinity);
  rows.sort((a, b) => { const x = val(a), y = val(b); const d = typeof x === 'string' ? x.localeCompare(y) : x - y; return d * dir || (b.priority - a.priority) || (b.n - a.n); });
  for (const th of document.querySelectorAll('#topics th[data-sort]')) { if (th.dataset.sort === key) th.setAttribute('aria-sort', dir > 0 ? 'ascending' : 'descending'); else th.removeAttribute('aria-sort'); }
  const shown = rows.slice(0, 80);
  const maxP = Math.max(1, ...shown.map((r) => r.priority));
  for (const r of shown) {
    const tr = el('tr');
    const name = el('td', null, r.topic); if (r.lowData) name.append(el('span', 'low', ' few questions')); if (r.k[0] === 'GMAT' && /^Sentence Correction/.test(r.topic)) name.append(el('span', 'low', ' no longer on the GMAT'));
    tr.append(el('td', null, r.sec), name, el('td', 'num', r.n), el('td', 'num', pct(r.accuracy)), el('td', 'num', pct(r.smoothed)), el('td', 'num', mmss(r.avgTimeS * 1000)));
    const c = r.c; const wtd = el('td');
    if (c.wrong) { const w = el('span', 'why'); for (const kind of ['concept', 'time', 'careless']) if (c[kind]) { const seg = el('i', 'c-' + kind); seg.style.width = (c[kind] / c.wrong) * 100 + '%'; w.append(seg); } w.title = `${c.wrong} wrong or left unanswered: ${c.concept} didn't know how to solve, ${c.time} ran out of time or rushed, ${c.careless} changed a right answer to a wrong one`; wtd.append(w); }
    tr.append(wtd);
    const bar = el('td'); const b = el('i', 'bar'); b.style.width = (r.priority / maxP) * 100 + '%'; bar.append(b); bar.title = `≈${r.priority} marks lost`; tr.append(bar);
    tb.append(tr);
  }
  $('#t-count').textContent = rows.length === all.length ? `${all.length} topics` : `${rows.length} of ${all.length} topics`;
  $('#topics-empty').hidden = all.length > 0;
}
function renderPatterns(agg) {
  const box = $('#patterns'); box.textContent = '';
  const total = Object.values(agg.byPattern).reduce((a, b) => a + b, 0) || 1;
  for (const [p, n] of Object.entries(agg.byPattern).sort((a, b) => b[1] - a[1])) {
    const row = el('div', 'prow'); row.append(el('span', null, PATTERN[p] || p), el('b', 'num', n));
    const b = el('i', 'bar'); b.style.width = (n / total) * 100 + '%'; row.append(b); box.append(row);
  }
}
function renderTrend(agg) {
  const s = $('#trend'); const draw = () => {
    const W = s.clientWidth, Hh = s.clientHeight; if (!W) return;
    const series = {}; for (const [k, v] of Object.entries(agg.trend)) { const [ex, wk] = k.split('|'); if (v.accuracy == null) continue; (series[ex] ||= []).push([wk, v.accuracy, v.n]); }
    const weeks = [...new Set(Object.values(series).flat().map((p) => p[0]))].sort();
    if (weeks.length < 2) { s.innerHTML = `<text x="16" y="40" class="axis">This chart appears once you have practised in two different weeks.</text>`; return; }
    const x = (w) => 40 + (weeks.indexOf(w) / (weeks.length - 1)) * (W - 60), y = (a) => 16 + (1 - a) * (Hh - 44);
    let out = [0, 0.25, 0.5, 0.75, 1].map((a) => `<line x1="40" x2="${W - 20}" y1="${y(a)}" y2="${y(a)}" class="grid"/><text x="34" y="${y(a) + 4}" class="axis" text-anchor="end">${a * 100}%</text>`).join('');
    const colors = { CAT: 'var(--ink)', GMAT: 'var(--omr)', OTHER: 'var(--muted)' };
    for (const [ex, pts] of Object.entries(series)) {
      pts.sort((a, b) => a[0].localeCompare(b[0]));
      out += `<polyline fill="none" stroke="${colors[ex] || 'var(--muted)'}" stroke-width="2.5" points="${pts.map((p) => `${x(p[0])},${y(p[1])}`).join(' ')}"/>`;
      out += pts.map((p) => `<circle cx="${x(p[0])}" cy="${y(p[1])}" r="3.5" fill="${colors[ex] || 'var(--muted)'}"><title>${ex} ${p[0]}: ${Math.round(p[1] * 100)}% of ${p[2]}</title></circle>`).join('');
      const last = pts.at(-1); out += `<text x="${Math.min(W - 24, x(last[0]) + 6)}" y="${y(last[1]) - 8}" class="axis" text-anchor="end">${ex}</text>`;
    }
    const step = Math.ceil(weeks.length / Math.max(2, Math.floor(W / 90)));
    out += weeks.filter((_, i) => i % step === 0).map((w) => `<text x="${x(w)}" y="${Hh - 8}" class="axis" text-anchor="middle">${w.slice(5)}</text>`).join('');
    s.innerHTML = out;
  };
  s._draw = draw; draw();
  if (!s._ro) { s._ro = new ResizeObserver(() => s._draw()); s._ro.observe(s); }
}
const REPO = 'chytushar07/mock-tracke';
function renderHealth(all, agg) {
  const box = $('#health'); box.textContent = '';
  const n = (f) => all.filter(f).length;
  const facts = [
    [n((r) => r.meta.recovered), 'section(s) recovered after Chrome closed'],
    [n((r) => r.level === 'core'), 'image(s) read from the backup strip (hidden data was stripped)'],
    [n((r) => r.meta.verifyFailed), 'image(s) failed their save check'],
    [n((r) => (r.meta.diag?.tickErrors || 0) > 0), 'section(s) with recorder errors'],
    [n((r) => r.questions.some((q) => !q.stem)), 'section(s) with a question whose text was not captured'],
    [agg.disputed || 0, 'answer key(s) disputed by Claude'],
  ].filter(([k]) => k > 0);
  $('#healthbox').hidden = !facts.length && !diagnostics.length; // shown only when there is something to fix
  if (!facts.length && !diagnostics.length) return;
  const ul = el('ul'); for (const [k, t] of facts) ul.append(el('li', null, `${k} ${t}`)); box.append(ul);
  for (const d of diagnostics) {
    const row = el('div', 'diag');
    row.append(el('span', null, `${new Date(d.at).toLocaleString()} · ${d.host} · ${d.reason}`));
    const b = el('button', null, 'Report on GitHub'); b.type = 'button';
    b.onclick = async () => {
      const body = JSON.stringify(d); let copied = false;
      try { await navigator.clipboard.writeText(body.slice(0, 60000)); copied = true; } catch { /* clipboard blocked */ }
      const title = encodeURIComponent(`[site] ${d.host}: ${d.reason}`.slice(0, 120));
      const text = encodeURIComponent(`Page outline from Mock Tracker (no question text). ${copied ? 'Paste it below with Ctrl+V:' : 'Paste the outline below:'}\n\n`);
      window.open(`https://github.com/${REPO}/issues/new?labels=diagnostic&title=${title}&body=${text}`, '_blank', 'noopener');
      $('#healthmsg').textContent = copied ? 'Outline copied. On the GitHub page, paste it into the box and press "Submit new issue". The daily fixer picks it up.' : 'Copy failed: use the Copy outline button, then paste it on GitHub.';
    };
    const c = el('button', null, 'Copy outline'); c.type = 'button';
    c.onclick = async () => { try { await navigator.clipboard.writeText(JSON.stringify(d).slice(0, 60000)); $('#healthmsg').textContent = 'Copied.'; } catch { $('#healthmsg').textContent = 'Your browser blocked copying here.'; } };
    row.append(b, c); box.append(row);
  }
}
function renderReports() {
  const list = $('#reports'); list.textContent = '';
  for (const r of H.reports.slice().reverse().slice(0, 12)) {
    const sess = H.byId.get(r.sid);
    const b = el('button', 'replink', `${new Date(r.at).toLocaleDateString()} · ${sess ? `${sess.meta.exam} ${sess.meta.section}` : 'section'}`); b.type = 'button';
    b.onclick = () => renderMarkdown($('#report'), r.text || r.summary); list.append(b);
  }
}

// ---------- wiring ----------
{
  const drop = $('#drop');
  const pickFiles = (inp) => inp.addEventListener('change', () => { ingestFiles([...inp.files]); inp.value = ''; });
  pickFiles($('#files')); pickFiles($('#folder'));
  for (const ev of ['dragenter', 'dragover']) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', async (e) => { e.preventDefault(); drop.classList.remove('over'); ingestFiles(await filesFromDrop(e.dataTransfer)); });
  $('#pick').addEventListener('change', (e) => { selected = e.target.value; renderSheet(); $('#report').textContent = ''; });
  $('#reportbtn').addEventListener('click', writeReport);
  $('#labelbtn').addEventListener('click', labelAll);
  $('#verifybtn').addEventListener('click', verifyKeys);
  { const d = new Date(); $('#sc-date').value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  { let t; $('#t-q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { topicState.q = $('#t-q').value; renderTopics(); }, 150); }); }
  $('#t-sec').addEventListener('change', () => { topicState.sec = $('#t-sec').value; renderTopics(); });
  $('#t-why').addEventListener('change', () => { topicState.why = $('#t-why').value; renderTopics(); });
  $('#t-few').addEventListener('change', () => { topicState.few = $('#t-few').checked; renderTopics(); });
  for (const th of document.querySelectorAll('#topics th[data-sort]')) th.addEventListener('click', () => {
    const k = th.dataset.sort; if (topicState.sort === k) topicState.dir *= -1; else { topicState.sort = k; topicState.dir = k === 'sec' || k === 'topic' || k === 'accuracy' || k === 'smoothed' ? 1 : -1; }
    renderTopics();
  });
  $('#sc-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const num = (id) => { const v = $(id).value.trim(); return v === '' ? undefined : Number(v); };
    const sc = { id: (crypto.randomUUID?.() || String(Date.now()) + Math.random()), date: $('#sc-date').value, kind: $('#sc-kind').value, total: num('#sc-total'), q: num('#sc-q'), v: num('#sc-v'), di: num('#sc-di'), at: new Date().toISOString() };
    const prov = $('#sc-provider').value.trim(); if (prov) sc.provider = prov.slice(0, 60);
    for (const k of ['q', 'v', 'di']) if (sc[k] === undefined) delete sc[k];
    const chk = validScore(sc); if (!chk.ok) { $('#sc-err').textContent = 'Not saved. ' + chk.errors.map((x) => x[0].toUpperCase() + x.slice(1)).join('. ') + '.'; return; }
    $('#sc-err').textContent = ''; H.setScore(sc); await saveScores();
    for (const id of ['#sc-total', '#sc-q', '#sc-v', '#sc-di', '#sc-provider']) $(id).value = '';
    note('info', `Score added: ${sc.date} ${sc.kind} ${sc.total}`); render();
  });
  $('#sc-target').addEventListener('change', async () => {
    const v = Number($('#sc-target').value);
    if (!isTotal(v)) { $('#sc-err').textContent = 'The target must be a real GMAT score: between 205 and 805, ending in 5 (for example 745).'; $('#sc-target').value = H.target ?? DEFAULT_TARGET; return; }
    $('#sc-err').textContent = ''; H.target = v; H.targetAt = new Date().toISOString(); await saveScores(); render();
  });
  // ---- remembered folder + auto-sync (GitHub Pages in Chrome/Edge; not possible inside the claude.ai frame) ----
  if (window.showDirectoryPicker && window === top) {
    $('#remember').hidden = false;
    const seen = new Map(); // path -> "size:lastModified" already given to the dashboard
    const readDir = async (dir, prefix = '', out = []) => {
      for await (const [name, h] of dir.entries()) {
        if (name.startsWith('_to_delete')) continue;
        if (h.kind === 'directory') await readDir(h, prefix + name + '/', out);
        else out.push({ path: prefix + name, file: await h.getFile() });
      }
      return out;
    };
    const permitted = async (dir, ask) => (await dir.queryPermission({ mode: 'read' })) === 'granted' || (ask && (await dir.requestPermission({ mode: 'read' })) === 'granted');
    let drive = null, syncing = false, currentDir = null; // currentDir: the folder chosen in this visit
    const skipped = new Set(); // odd files the person chose to skip in this visit
    $('#strangerskip').addEventListener('click', () => { for (const li of $('#strangerlist').children) skipped.add(li.textContent); $('#strangers').hidden = true; syncOnce({ interactive: true }); });
    const say = (t) => { $('#syncmsg').textContent = t; };
    async function syncOnce({ interactive = false } = {}) {
      if (syncing) return; syncing = true;
      try {
        const dir = currentDir || await idbGet('dir'); if (!dir) { say('Choose your MockTracker folder first.'); return; }
        if (!(await permitted(dir, interactive))) { say('Click "Sync now" to let this page read your folder again.'); return; }
        note('info', `Sync (${interactive ? 'by you' : 'automatic'}): reading folder "${dir.name}"`);
        const raw = await readDir(dir);
        const unnamed = PROFILES.some((p) => p.name === dir.name) ? [] : raw.filter((e) => isUnnamed(e.path));
        if (unnamed.length && !unnamedOwner()) { // first person to sync here: the older recordings are theirs
          try { localStorage.setItem('mt-unnamed-owner', PROFILE); } catch { /* ignore */ }
          note('info', `Sync: ${unnamed.length} older file(s) with no name on them are now ${PROFILE}'s on this computer (first person to sync here)`);
        } else if (unnamed.length) note('info', `Sync: ${unnamed.length} older file(s) with no name on them are ${unnamedOwner()}'s on this computer${unnamedOwner() === PROFILE ? '' : ', so they are left out'}`);
        const listed = raw.map((e) => ({ ...e, path: ownPath(e.path, dir.name) })).filter((e) => e.path); // only this person's files
        // only files Mock Tracker made: anything else stops the sync with a big warning, until renamed or skipped
        const { ok: all, strangers } = checkNames(listed);
        const unknown = strangers.filter((e) => !skipped.has(e.path));
        $('#strangers').hidden = !unknown.length;
        note('info', `Sync: ${listed.length} file(s) are ${PROFILE}'s, ${all.length} made by Mock Tracker${strangers.length ? `, ${strangers.length} not (${skipped.size} skipped by you)` : ''}`);
        if (unknown.length) {
          note('warn', 'Sync stopped: files Mock Tracker did not make: ' + unknown.slice(0, 20).map((e) => e.path).join(' | ') + (unknown.length > 20 ? ` …+${unknown.length - 20}` : ''));
          const ul = $('#strangerlist'); ul.textContent = '';
          for (const e of unknown.slice(0, 50)) ul.append(el('li', '', e.path));
          if (unknown.length > 50) ul.append(el('li', '', `…and ${unknown.length - 50} more`));
          say(`Sync stopped: ${unknown.length} file(s) not made by Mock Tracker (see the red box).`);
          $('#strangers').scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
        // dashboard: only files that are new or changed since the last scan
        const fresh = all.filter((e) => seen.get(e.path) !== `${e.file.size}:${e.file.lastModified}`);
        for (const e of fresh) seen.set(e.path, `${e.file.size}:${e.file.lastModified}`);
        const forDash = fresh.filter((e) => /\.(png|json)$/i.test(e.path)).map((e) => e.file);
        if (forDash.length) { note('info', `Dashboard: reading ${forDash.length} new or changed file(s)`); await ingestFiles(forDash); }
        // Drive: everything is checked against Drive's index (by content hash), so nothing is uploaded twice
        if (drive && (drive.connected || interactive || localStorage.getItem(pkey('mt-drive-ok')) || drive.kind === 'script')) {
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
    // Is this the MockTracker folder (or a person's folder inside it)? Looks at the first level only.
    async function looksLikeTracker(dir) {
      if (/^mocktracker$/i.test(dir.name) || PROFILES.some((p) => p.name === dir.name)) return true;
      for await (const [n, h] of dir.entries()) {
        if (h.kind === 'directory' && (/^\d{4}$/.test(n) || n === 'diagnostics' || PROFILES.some((p) => p.name === n))) return true;
      }
      return false;
    }
    function useFolder(dir) {
      currentDir = dir; seen.clear(); skipped.clear(); $('#strangers').hidden = true;
      $('#syncfolder').textContent = dir.name;
      $('#remember').hidden = true; $('#syncnow').hidden = false; $('#syncchange').hidden = false;
    }
    async function pickFolder() { // always lets you choose again; a wrong folder is not remembered
      let dir; try { dir = await window.showDirectoryPicker({ id: 'mocktracker-' + (PROFILE || 'me').toLowerCase(), mode: 'read' }); } catch { return null; }
      if (!(await looksLikeTracker(dir))) { note('warn', `Folder "${dir.name}" refused: not a MockTracker folder`); say(`"${dir.name}" doesn't look like your MockTracker folder (it's in Downloads › MockTracker). Nothing was read. Click "Change folder" and choose again.`); $('#syncmsg').scrollIntoView({ behavior: 'smooth', block: 'center' }); return null; }
      await idbSet('dir', dir); useFolder(dir); return dir;
    }
    $('#remember').addEventListener('click', async () => {
      const dir = (await idbGet('dir')) || await pickFolder(); if (!dir) return;
      useFolder(dir); syncOnce({ interactive: true });
    });
    for (const b of ['#changefolder', '#syncchange']) $(b).addEventListener('click', async () => { if (await pickFolder()) syncOnce({ interactive: true }); });
    $('#syncnow').addEventListener('click', () => syncOnce({ interactive: true }));
    idbGet('dir').then((d) => { if (d) { $('#remember').hidden = true; $('#syncfolder').textContent = d.name; $('#syncnow').hidden = false; $('#syncchange').hidden = false; } });
    import('./drive-config.js').then(async ({ GOOGLE_CLIENT_ID, AUTO_SYNC_MINUTES, UPLOAD_URL }) => {
      const mins = AUTO_SYNC_MINUTES || 5;
      $('#syncevery').textContent = String(mins);
      const showFolder = () => { const u = drive.folderUrl(); if (u) { $('#drivelink').href = u; $('#drivelink').hidden = false; } };
      if (UPLOAD_URL) { // owner's Apps Script: nobody signs in to Google, files land in MockTracker/<name>/
        const { createScriptSync } = await import('./uploader.js');
        drive = createScriptSync({ url: UPLOAD_URL, profile: PROFILE, code: currentCode(), onStatus: (st) => {
          if (st.state === 'syncing') say(`Backing up to Google Drive… ${st.done}/${st.total}`);
          if (st.state === 'checked') note('info', `Drive backup: ${st.total} file(s) checked, ${st.have} already in Drive, ${st.total - st.have} to send`);
          if (st.state === 'file') note(st.error ? 'error' : 'info', `Drive backup: ${st.path} → ${st.error || st.result}`);
        } });
        $('#driveconnect').hidden = true; // nothing to click: backup just happens; the Drive link appears once connected
        drive.connect().then(() => { showFolder(); note('info', `Drive: connected as ${PROFILE}`); }).catch((e) => { note('error', 'Drive: could not connect: ' + e.message); $('#storemsg').textContent = 'Google Drive not reachable: ' + e.message; });
      } else if (GOOGLE_CLIENT_ID) {
        const { createDriveSync } = await import('./drive.js');
        drive = createDriveSync({ clientId: GOOGLE_CLIENT_ID, profile: PROFILE, okKey: pkey('mt-drive-ok'), onStatus: (st) => { if (st.state === 'syncing') say(`Backing up to Google Drive… ${st.done}/${st.total}`); if (st.state === 'connected') { $('#driveconnect').textContent = 'Google Drive connected'; const u = drive.folderUrl(); if (u) { $('#drivelink').href = u; $('#drivelink').hidden = false; } } } });
        $('#driveconnect').hidden = false;
        $('#driveconnect').addEventListener('click', async () => { try { await drive.connect(); syncOnce({ interactive: true }); } catch (e) { say(e.message); } });
      } else $('#drivenote').hidden = false;
      // automatic: every few minutes while this tab is open and visible
      setInterval(() => { if (!document.hidden && $('#autosync').checked) syncOnce(); }, mins * 60000);
      idbGet('dir').then((d) => { if (d && $('#autosync').checked) syncOnce(); });
    });
  }
  renderLog();
  // ---------- laptops: the pulse each extension sends to Drive ----------
  let pulses = [];
  const ago = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} day(s) ago`; };
  // problems worth a banner: a laptop silent for a day, files waiting over an hour, failed or missing files, sections
  // kept as "skipped", or an old version. Shown at the top of the page after the Drive load.
  window.mtLaptopProblems = function laptopProblems(list) {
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
  };
  async function checkLaptops() {
    const box = $('#laptops'); box.textContent = '';
    if (!store) { box.append(el('p', 'muted', 'Laptop reports come through Google Drive, which this copy of the page cannot reach.')); return; }
    $('#pulsego').disabled = true; $('#pulsego').textContent = 'Checking…';
    try { pulses = await store.getPulses(); } catch (e) { box.append(el('p', 'bad', 'Could not ask Google Drive: ' + e.message)); pulses = []; }
    $('#pulsego').disabled = false; $('#pulsego').textContent = 'Check laptops';
    if (!pulses.length && !box.childElementCount) box.append(el('p', 'muted', `No laptop has reported for ${PROFILE} yet. It starts once the extension is v0.6.6 or later with Drive backup switched on.`));
    for (const p of pulses.sort((a, b) => String(b.data?.at).localeCompare(String(a.data?.at)))) {
      const d = p.data || {}; const stale = Date.now() - Date.parse(d.at) > 20 * 60000;
      const lap = el('div', 'lap');
      lap.append(el('b', null, `${d.browser || 'Laptop'} · ${p.device.slice(0, 8)}`), el('div', stale ? 'bad' : 'muted', `Last seen ${ago(d.at)}${stale ? ' (laptop off, offline, or Chrome closed)' : ''} · v${d.version} · ${d.paused ? 'Paused' : 'On'}`));
      const open = (d.open || []).filter((o) => o.status === 'recording');
      lap.append(el('div', null, open.length ? `Recording now: ${open.map((o) => `${o.section || 'section'} (last activity ${o.lastActivity ? ago(o.lastActivity) : '?'})`).join(', ')}` : 'No section open'));
      lap.append(el('div', d.outbox?.waiting ? 'bad' : null, d.outbox?.waiting ? `${d.outbox.waiting} file(s) waiting for Google Drive since ${ago(d.outbox.oldest)}${d.drive?.error ? ` · last error: ${d.drive.error}` : ''}` : 'Everything sent to Google Drive'));
      if (d.recentSaves?.length) lap.append(el('div', 'muted', 'Last saved: ' + d.recentSaves.slice(0, 3).map((x) => x.file.slice(0, 40)).join(' · ')));
      if (d.folder?.files) {
        const f = d.folder, days = Object.entries(f.byDay || {}).sort().reverse().slice(0, 5).map(([k, v]) => `${k.slice(5)}: ${v}`).join(' · ');
        lap.append(el('div', 'muted', `Folder ${f.root}: ${f.files} file(s), ${(f.bytes / 1e6).toFixed(1)} MB${days ? ` · by day ${days}` : ''}`));
        if (f.failed?.length || f.missing?.length) lap.append(el('div', 'bad', `${f.failed?.length || 0} file(s) failed to save, ${f.missing?.length || 0} no longer in the folder (deleted or moved)`));
        const det = el('details'); det.append(el('summary', 'muted', 'Show the folder\'s files'));
        const pre = el('pre'); pre.style.cssText = 'white-space:pre-wrap;font-size:12px;max-height:260px;overflow:auto';
        pre.textContent = [...(f.failed || []).map((x) => `FAILED  ${x.path} (${x.error || x.state})`), ...(f.missing || []).map((x) => `MISSING ${x.path}`), ...(f.recent || []).map((x) => `${(x.at || '').slice(0, 16).replace('T', ' ')}  ${String(Math.round(x.size / 1024)).padStart(5)} KB  ${x.path}`)].join('\n');
        det.append(pre); lap.append(det);
      }
      const probs = (d.log || []).filter((e) => e.level !== 'info').slice(-5).reverse();
      if (probs.length) { const ul = el('ul'); for (const e of probs) ul.append(el('li', 'bad', `${new Date(e.at).toLocaleString()} · ${e.msg}`)); lap.append(ul); }
      box.append(lap);
    }
    $('#pulsecopy').hidden = !pulses.length;
    note('info', `Laptops: ${pulses.length} report(s) for ${PROFILE}`);
  }
  $('#pulsego').addEventListener('click', checkLaptops);
  $('#lapwarnopen').addEventListener('click', () => { const d = $('#settings details'); d.open = true; checkLaptops(); $('#laptopsbox').scrollIntoView({ behavior: 'smooth' }); });
  $('#pulsecopy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(JSON.stringify(pulses, null, 1)); $('#pulsecopy').textContent = 'Copied ✓'; } catch { $('#pulsecopy').textContent = 'Could not copy'; } setTimeout(() => { $('#pulsecopy').textContent = 'Copy full report'; }, 2000); });
  $('#settings details').addEventListener('toggle', (e) => { if (e.target.open && !$('#laptops').childElementCount) checkLaptops(); });
  $('#logcopy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(actLog.join('\n')); $('#logcopy').textContent = 'Copied ✓'; setTimeout(() => { $('#logcopy').textContent = 'Copy log'; }, 2000); } catch { const r = document.createRange(); r.selectNodeContents($('#actlog')); getSelection().removeAllRanges(); getSelection().addRange(r); } });
  $('#logsave').addEventListener('click', () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([actLog.join('\r\n')], { type: 'text/plain' })); a.download = `mocktracker-log-${PROFILE}-${new Date().toISOString().slice(0, 10)}.txt`; a.click(); });
  $('#logclear').addEventListener('click', () => { actLog = []; try { localStorage.removeItem(pkey('mt-actlog')); } catch { /* ignore */ } note('info', 'Log cleared'); });
  window.addEventListener('error', (e) => note('error', 'Page error: ' + e.message));
  window.addEventListener('unhandledrejection', (e) => note('error', 'Page error: ' + (e.reason?.message || e.reason)));
  $('#copybtn').addEventListener('click', async () => {
    if (!selected) return;
    const p = reportPrompt(selected);
    try { await navigator.clipboard.writeText(p); $('#reportnote').textContent = `Prompt copied (${Math.round(p.length / 1024)} KB). Paste it into a new chat on claude.ai.`; }
    catch { const t = $('#report'); t.textContent = ''; const ta = el('textarea'); ta.value = p; ta.rows = 10; ta.style.width = '100%'; t.append(el('p', 'muted', 'Copy this text and paste it into a chat on claude.ai:'), ta); ta.select(); }
  });
  $('#keyin').value = apiKey(); $('#modelin').value = modelName();
  $('#keysave').addEventListener('click', () => { lsSet(pkey(LS.key), $('#keyin').value.trim()); lsSet(pkey(LS.model), $('#modelin').value.trim()); $('#keymsg').textContent = apiKey() ? 'Saved in this browser only.' : 'Removed.'; render(); });
  $('#keyforget').addEventListener('click', () => { lsSet(pkey(LS.key), ''); $('#keyin').value = ''; $('#keymsg').textContent = 'Key removed from this browser.'; render(); });
  render();
  (async () => {
    const use = window.claude?.use;
    if (!use) {
      const local = await idbGet('state');
      let cfg = {}; try { cfg = await import('./drive-config.js'); } catch { /* no config on this copy */ }
      if (!cfg.UPLOAD_URL) { applyState(local); $('#storemsg').textContent = 'Drop your whole MockTracker folder each visit (your images are the record). Topic labels and reports are remembered in this browser.'; render(); return; }
      // Drive is the record. Files come from this laptop's folder when it has them, else from this browser's copy,
      // else from Drive: sections (all the data) now, question pictures only when they come on screen.
      const { createDriveStore } = await import('./drivestore.js');
      store = createDriveStore({ url: cfg.UPLOAD_URL, profile: PROFILE, code: currentCode() });
      $('#storemsg').textContent = ''; setStatus('Loading from Google Drive…');
      const bar = $('#prog'); bar.hidden = false; bar.removeAttribute('value'); // moving bar until the size is known
      try {
        const ds = await store.getState();
        applyState(ds); applyState(local, true);
        if (local || ds) await saveLocal();
        note('info', 'Drive: asking what is stored…');
        const { files, monthsSent } = await store.list();
        note('info', `Drive: ${files.length} file(s) listed${monthsSent != null ? ` (${monthsSent} month(s) sent, the rest kept in this browser)` : ''}`);
        const wanted = files.filter((f) => /\.(png|json)$/i.test(f.path) && !/-answer\.(png|jpg)$/i.test(f.path));
        const onLaptop = await localPaths(); // the folder sync reads these itself
        const rest = wanted.filter((f) => !onLaptop.has(f.path));
        const kept = await store.fromCache(rest);
        const missing = rest.filter((f) => !kept.has(f.path));
        const isPicture = (f) => /\/Q[^/]+\.png$/.test(f.path);
        const now = await store.fetch(missing.filter((f) => !isPicture(f)), (d, n) => { setStatus(`Loading from Google Drive… ${d} of ${n} files`); bar.max = n; bar.value = d; });
        const got = [...kept.values(), ...now.values()];
        note('info', `Drive load: ${onLaptop.size} on this laptop, ${kept.size} from this browser, ${now.size} downloaded, ${missing.filter(isPicture).length} picture(s) left for scrolling`);
        if (got.length) await ingestFiles(got);
        noteLazyPictures(missing.filter(isPicture));
        const parts = [`${wanted.length} file(s) in Drive`];
        if (onLaptop.size) parts.push(`${wanted.filter((f) => onLaptop.has(f.path)).length} read from this laptop`);
        if (kept.size) parts.push(`${kept.size} kept from your last visit`);
        parts.push(`${now.size} downloaded now`);
        if (lazyPics.size) parts.push(`${lazyPics.size} picture(s) load as you scroll`);
        $('#storemsg').textContent = ''; $('#storemsg').dataset.info = `${PROFILE}'s history comes from Google Drive: ${parts.join(', ')}.`;
        note('info', $('#storemsg').dataset.info); setStatus('Up to date with Google Drive');
        store.getPulses().then((list) => {
          const probs = window.mtLaptopProblems ? window.mtLaptopProblems(list) : [];
          $('#lapwarn').hidden = !probs.length; const ul = $('#lapwarnlist'); ul.textContent = ''; for (const p of probs) ul.append(el('li', null, p));
          if (probs.length) note('warn', 'Laptops: ' + probs.join(' | '));
        }).catch(() => { /* older Drive script: no pulses yet */ });
      } catch (e) { setStatus(''); note('error', 'Drive load failed: ' + (e?.message || e)); applyState(local, true); $('#storemsg').textContent = `Google Drive could not be reached (${e.message}). Showing what this browser kept; try reloading.`; }
      $('#prog').hidden = true; render(); return;
    }
    const [d, u, s] = await Promise.all([use('db'), use('user'), use('sample')]);
    sample = s;
    if (d && u) {
      try { uid = await u.id(); db = d; col = db.collection(PROFILE === LEGACY ? 'data/users/' + uid : 'data/users/' + uid + '/people/' + PROFILE.toLowerCase()); await loadAll(); $('#storemsg').textContent = 'History for ' + PROFILE + ' is saved to your account.'; }
      catch (e) { $('#storemsg').textContent = 'History could not be loaded (' + e.message + '); uploads still work for this visit.'; col = null; }
    } else $('#storemsg').textContent = 'History is kept only while this tab is open.';
    render();
  })();
}


// ---------- Question bank: every question you've seen, filterable ----------
var bankState = { page: 0 }; // var: render() runs before this part of the file has executed
var STATUS = { right: 'Right', wrong: 'Wrong', skipped: 'Skipped', pending: 'No key yet', disputed: 'Key disputed' };
function bankRows() {
  const out = [], seen = new Set();
  for (const { rec, q, m, topic, subtopic, difficulty, disputed } of H.rows()) {
    const qid = `${rec.meta.sid}:${q.i}`; seen.add(qid);
    const status = m.final == null || m.final === '' ? 'skipped' : disputed ? 'disputed' : m.correct === true ? 'right' : m.correct === false ? 'wrong' : 'pending';
    out.push({ qid, rec, q, m, topic, subtopic, difficulty, status, exam: rec.meta.exam || 'OTHER', section: rec.meta.section || '', date: rec.meta.startUtc, img: qImages.get(qid)?.url || null, lazy: lazyPics.has(qid) ? qid : null });
  }
  // question images whose section image was not uploaded still belong in the bank
  for (const [qid, { url, data }] of qImages) {
    if (seen.has(qid)) continue;
    const m = data.metrics || {}, q = data.question || {};
    const status = m.final == null || m.final === '' ? 'skipped' : m.correct === true ? 'right' : m.correct === false ? 'wrong' : 'pending';
    out.push({ qid, rec: { meta: data.meta }, q: { ...q, i: data.i }, m: { trail: [], patterns: [], hoverOpts: [], ...m }, topic: q.topic, subtopic: q.subtopic, difficulty: q.difficulty, status, exam: data.meta?.exam || 'OTHER', section: data.meta?.section || '', date: data.meta?.startUtc, img: url });
  }
  return out;
}
function fillSelect(sel, values, label) {
  const cur = sel.value; sel.textContent = '';
  const all = el('option', null, label); all.value = ''; sel.append(all);
  for (const v of values) { const o = el('option', null, v); o.value = v; sel.append(o); }
  if (values.includes(cur)) sel.value = cur;
}
// recordings made before v0.3.1 on question-per-page sites counted the site's restored old answer as a
// new one and lost the answer key: they are hidden unless the owner asks to see them
const ver = (v) => String(v || '0').split('.').map((x) => +x || 0).reduce((a, x) => a * 1000 + x, 0);
const isEarlyTest = (r) => r.rec.meta?.ext && ver(r.rec.meta.ext) < ver('0.3.1');
const qKey = (r) => r.q.fp || (r.q.title ? 't:' + r.q.title : null) || (r.q.stem ? 's:' + r.q.stem.slice(0, 120) : r.qid);
const MARK = { right: '✓', wrong: '✗', skipped: '–', pending: '?', disputed: '!' };
function groupQuestions(rows) {
  const by = new Map();
  for (const r of rows) { const k = qKey(r); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  return [...by.values()].map((att) => {
    att.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.q.i - b.q.i);
    const last = att[att.length - 1];
    const answered = att.filter((a) => a.status !== 'skipped');
    const best = answered.length ? answered[answered.length - 1] : last; // latest real attempt decides the result
    const img = [...att].reverse().find((a) => a.img)?.img || null;
    const lazy = img ? null : [...att].reverse().find((a) => a.lazy)?.lazy || null;
    return { ...best, attempts: att, img, lazy, totalMs: att.reduce((s2, a) => s2 + (a.m.timeMs || 0), 0) };
  });
}
// GMAT Club titles end in " : Critical Reasoning (CR)" (often cut short); the type is already on the card
const cleanTitle = (q) => { const t = String(q.title || ''); const s = t.includes(' : ') ? t.slice(0, t.lastIndexOf(' : ')).trim() : t; return (s.length >= 25 ? s + '…' : '') || String(q.stem || t).slice(0, 160); };
function renderBank() {
  const showOld = $('#f-old').checked;
  const raw = bankRows();
  const hiddenOld = raw.filter(isEarlyTest).length;
  $('#f-old-wrap').hidden = hiddenOld === 0; $('#f-old-wrap').style.display = hiddenOld ? 'flex' : 'none';
  $('#f-old-label').textContent = `Show ${hiddenOld} early test recording(s) (before v0.3.1, answers unreliable)`;
  const rows = groupQuestions(showOld ? raw : raw.filter((r) => !isEarlyTest(r)));
  $('#bankband').hidden = raw.length === 0;
  const nAtt = rows.reduce((a, r) => a + r.attempts.length, 0);
  $('#bank-count').textContent = rows.length ? `${rows.length.toLocaleString()} question(s) · ${nAtt.toLocaleString()} attempt(s)` : '';
  const uniq = (f) => [...new Set(rows.map(f).filter(Boolean))].sort();
  fillSelect($('#f-exam'), uniq((r) => r.exam), 'All exams');
  fillSelect($('#f-section'), uniq((r) => r.section), 'All sections');
  fillSelect($('#f-topic'), uniq((r) => r.topic), 'All topics');
  fillSelect($('#f-diff'), uniq((r) => r.difficulty), 'Any difficulty');
  const f = { exam: $('#f-exam').value, section: $('#f-section').value, topic: $('#f-topic').value, diff: $('#f-diff').value, status: $('#f-status').value, q: $('#f-q').value.trim().toLowerCase(), sort: $('#f-sort').value };
  let list = rows.filter((r) => (!f.exam || r.exam === f.exam) && (!f.section || r.section === f.section) && (!f.topic || r.topic === f.topic) && (!f.diff || r.difficulty === f.diff) && (!f.status || r.status === f.status)
    && (!f.q || `${r.q.stem || ''} ${r.q.title || ''} ${(r.q.options || []).join(' ')} ${r.topic || ''} ${r.subtopic || ''}`.toLowerCase().includes(f.q)));
  const by = { newest: (a, b) => String(b.date).localeCompare(String(a.date)) || b.q.i - a.q.i, slowest: (a, b) => b.m.timeMs - a.m.timeMs, changes: (a, b) => (b.m.changes || 0) - (a.m.changes || 0), oldest: (a, b) => String(a.date).localeCompare(String(b.date)) };
  list.sort(by[f.sort] || by.newest);
  const counts = {}; for (const r of list) counts[r.status] = (counts[r.status] || 0) + 1;
  if (list.length !== rows.length) { const la = list.reduce((a, r) => a + r.attempts.length, 0); $('#bank-count').textContent = `${list.length.toLocaleString()} of ${rows.length.toLocaleString()} question(s) · ${la.toLocaleString()} of ${nAtt.toLocaleString()} attempt(s)`; }
  $('#bank-sum').textContent = list.length ? `${list.length} shown · ` + Object.entries(STATUS).filter(([k]) => counts[k]).map(([k, v]) => `${counts[k]} ${v.toLowerCase()}`).join(' · ') : 'No questions match.';
  const PAGE = 24, pages = Math.max(1, Math.ceil(list.length / PAGE));
  bankState.page = Math.min(bankState.page, pages - 1);
  const box = $('#bank'); box.textContent = '';
  for (const r of list.slice(bankState.page * PAGE, (bankState.page + 1) * PAGE)) {
    const card = el('button', 'qcard ' + r.status); card.type = 'button';
    if (r.img) { const im = el('img'); im.src = r.img; im.alt = ''; im.loading = 'lazy'; card.append(im); } else if (r.lazy) card.append(lazyImg(r.lazy, '', '')); else card.append(el('div', 'noimg', 'No screenshot (recorded before v0.3)'));
    const meta = el('div', 'qmeta');
    meta.append(el('span', 'pill ' + r.status, STATUS[r.status]), el('b', null, `${r.exam} ${r.section} · Q${r.q.label ?? r.q.i + 1}`));
    meta.append(el('span', 'muted', [r.topic, r.subtopic, r.difficulty].filter(Boolean).join(' · ') || 'No topic yet'));
    meta.append(el('span', 'muted', `${r.attempts.length > 1 ? `${r.attempts.length} attempts ${r.attempts.map((a) => MARK[a.status]).join(' ')} · ` : ''}${mmss(r.m.timeMs)} · ${r.m.changes || 0} change(s) · ${r.date ? new Date(r.date).toLocaleDateString() : ''}`));
    meta.append(el('span', 'qstem', cleanTitle(r.q) .slice(0, 160)));
    card.append(meta);
    card.onclick = () => openQuestion(r);
    box.append(card);
  }
  $('#bank-page').textContent = `Page ${bankState.page + 1} of ${pages}`;
  $('#bank-prev').disabled = bankState.page === 0; $('#bank-next').disabled = bankState.page >= pages - 1;
}
function openQuestion(r) {
  const dlg = $('#qdialog'), body = $('#qdialog-body'); body.textContent = '';
  body.append(el('h3', null, `${r.exam} ${r.section} · Q${r.q.label ?? r.q.i + 1} · ${STATUS[r.status]}`));
  body.append(el('p', 'muted', [r.topic, r.subtopic ? r.subtopic + alsoTags(r.q, r.subtopic) : null, r.difficulty, r.rec.meta?.mock, r.date ? new Date(r.date).toLocaleString() : ''].filter(Boolean).join(' · ')));
  if (r.img) { const im = el('img', 'shot'); im.src = r.img; im.alt = 'Screenshot of the question as you saw it'; body.append(im); }
  else if (r.lazy) body.append(lazyImg(r.lazy, 'shot', 'Screenshot of the question as you saw it'));
  const facts = [['Your final answer', ansText(r.m.final)], ['Correct answer', (r.m.answer ?? r.q.answer) == null ? 'not known yet' : ansText(r.m.answer ?? r.q.answer)], ['Answers you picked, in order', (r.m.trail || []).map(ansText).join(' → ') || 'none'], ['Total time on this question', mmss(r.m.timeMs)], ['Time before your first answer', r.m.readMs == null ? '—' : mmss(r.m.readMs)], ['Times you opened it', r.m.visits ?? '—']];
  const dl = el('dl'); for (const [k, v] of facts) dl.append(el('dt', null, k), el('dd', null, v)); body.append(dl);
  if ((r.m.patterns || []).length) body.append(el('p', 'tags', r.m.patterns.map((p) => PATTERN[p] || p).join(' · ')));
  const v = r.q.fp ? H.verdicts.get(r.q.fp) : null;
  if (v) body.append(el('p', 'muted', `Claude on the answer key: ${v.verdict}${v.claudeAnswer != null ? ` (thinks ${ansText(v.claudeAnswer)})` : ''}. ${v.note || ''}`));
  if (r.attempts && r.attempts.length > 1) {
    body.append(el('h4', null, `Your ${r.attempts.length} attempts`));
    const tb = el('table'); tb.append(Object.assign(el('tr'), {}));
    tb.firstChild.append(el('th', null, 'When'), el('th', null, 'Result'), el('th', null, 'Your answer'), el('th', 'num', 'Time'), el('th', null, 'Path'));
    for (const a of r.attempts) { const tr = el('tr'); tr.append(el('td', null, a.date ? new Date(a.date).toLocaleString() : ''), el('td', null, STATUS[a.status]), el('td', null, ansText(a.m.final)), el('td', 'num', mmss(a.m.timeMs)), el('td', null, (a.m.trail || []).map(ansText).join(' → ') || '—')); tb.append(tr); }
    body.append(tb);
  }
  if (r.q.passage) body.append(el('p', 'stem', r.q.passage));
  if (r.q.stem) body.append(el('p', 'stem', r.q.stem));
  if ((r.q.options || []).length) { const ol = el('ol', 'opts'); r.q.options.forEach((o) => ol.append(el('li', null, o))); body.append(ol); }
  if (r.q.solution) body.append(el('p', 'muted', 'Solution: ' + r.q.solution));
  if (r.q.url && /^https:\/\//.test(r.q.url)) { const a = el('a', null, 'Open the original page'); a.href = r.q.url; a.target = '_blank'; a.rel = 'noopener'; body.append(a); }
  dlg.hidden = false; $('#qdialog-close').focus();
}
{
  for (const id of ['#f-exam', '#f-section', '#f-topic', '#f-diff', '#f-status', '#f-sort', '#f-old']) $(id).addEventListener('change', () => { bankState.page = 0; renderBank(); });
  let t; $('#f-q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { bankState.page = 0; renderBank(); }, 200); });
  $('#bank-prev').addEventListener('click', () => { bankState.page--; renderBank(); $('#bankband').scrollIntoView(); });
  $('#bank-next').addEventListener('click', () => { bankState.page++; renderBank(); $('#bankband').scrollIntoView(); });
  const close = () => { $('#qdialog').hidden = true; };
  $('#qdialog-close').addEventListener('click', close);
  $('#qdialog').addEventListener('click', (e) => { if (e.target.id === 'qdialog') close(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  renderBank();
}

// ---------- Ask for a change: message + screen recording + files -> GitHub issue ----------
{
  const files = []; let rec = null, chunks = [];
  const list = () => { const ul = $('#fb-files'); ul.textContent = ''; for (const f of files) ul.append(el('li', null, `${f.name} (${Math.round(f.size / 1024)} KB)`)); };
  const canRecord = !!navigator.mediaDevices?.getDisplayMedia && window === top;
  $('#fb-rec').hidden = !canRecord;
  $('#fb-rec').addEventListener('click', async () => {
    if (rec) { rec.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
      chunks = []; rec = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm' });
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const f = new File(chunks, `mock-tracker-recording-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.webm`, { type: 'video/webm' });
        files.push(f); list(); rec = null; $('#fb-rec').textContent = 'Record my screen';
        const a = $('#fb-dl'); a.href = URL.createObjectURL(f); a.download = f.name; a.hidden = false;
        $('#fb-msg').textContent = 'Recording ready. Save it, then attach it on GitHub (it can’t be attached automatically).';
      };
      stream.getVideoTracks()[0].addEventListener('ended', () => rec?.state === 'recording' && rec.stop());
      rec.start(1000); $('#fb-rec').textContent = 'Stop recording';
    } catch { $('#fb-msg').textContent = 'Screen recording was cancelled or is not allowed here.'; }
  });
  $('#fb-attach').addEventListener('change', (e) => { files.push(...e.target.files); list(); e.target.value = ''; });
  $('#fb-send').addEventListener('click', async () => {
    const text = $('#fb-text').value.trim();
    if (!text) { $('#fb-msg').textContent = 'Write what you want first.'; $('#fb-text').focus(); return; }
    const kind = $('#fb-kind').value;
    const ctx = `\n\n---\nSent from the Mock Tracker website · ${H.sessions().length} sections, ${bankRows().length} questions loaded · ${navigator.userAgent.match(/(Chrome|Edg)\/[\d.]+/)?.[0] || ''}`;
    const fileNote = files.length ? `\n\nFiles to attach (drag them into this box):\n${files.map((f) => `- ${f.name}`).join('\n')}` : '';
    const body = text + fileNote + ctx;
    try { await navigator.clipboard.writeText(body); } catch { /* not allowed */ }
    const title = encodeURIComponent((kind === 'bug' ? '[bug] ' : '[feature] ') + text.split('\n')[0].slice(0, 90));
    window.open(`https://github.com/${REPO}/issues/new?labels=${kind === 'bug' ? 'bug' : 'feature'}&title=${title}&body=${encodeURIComponent(body.slice(0, 6000))}`, '_blank', 'noopener');
    $('#fb-msg').textContent = files.length ? 'GitHub opened with your message filled in. Drag the files listed into the box, then press "Submit new issue". The daily Claude job reads it.' : 'GitHub opened with your message filled in. Press "Submit new issue". The daily Claude job reads it.';
  });
}
