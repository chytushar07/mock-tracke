// Loads one person's Mock Tracker history from Drive through the Apps Script (apps-script/Code.gs),
// the same way the website does (site/src/core/core.js): dashboard state first, then the section and
// review images. Question pictures are fetched only when a tool asks for one.
// Everything stays in memory; files are immutable by sha256, so a refresh downloads only new ones.
import { decode } from '../codec/mtpng.js';
import { History } from '../codec/history.js';
import { promptFromStencil } from '../codec/stencil.js';

const fromB64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
const isSectionFile = (p) => /^\d{4}\/\d\d\/[^/]+\.png$/i.test(p); // section + review images sit straight in YYYY/MM
const isNoiseQuestionUrl = (u) => /claudeusercontent\.com|chytushar07\.github\.io|^about:|^chrome/i.test(String(u || ''));

export function createStore({ url, people, fetchImpl = fetch, ttlMs = 5 * 60 * 1000, parallel = 1, retryMs = 3000, driveCache = true, log = () => {} }) {
  const cache = new Map(); // person -> {H, full, files, decoded, months, pathBySid, at}
  const inflight = new Map(); // person -> Promise of a refresh

  async function post(person, body) {
    const code = people[person];
    if (!code) throw new Error(`Unknown person "${person}". Known: ${Object.keys(people).join(', ')}`);
    // Apps Script sometimes answers a busy moment with an HTML error page: wait and try again (3 tries).
    let last;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, retryMs * attempt));
      try {
        const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ name: person, code, ...body }), redirect: 'follow' });
        const text = await r.text(); let j;
        try { j = JSON.parse(text); } catch { throw new Error(`Drive script answered ${r.status} with a page instead of data: ${(text.match(/<title>([^<]*)/i)?.[1] || text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).trim().slice(0, 160)}`); }
        if (!j.ok) { const e = new Error(j.error || 'Drive script refused'); e.final = true; throw e; }
        return j;
      } catch (e) { last = e; if (e.final) break; log(`${person}: ${body.action} try ${attempt + 1} failed: ${e.message}`); }
    }
    throw last;
  }

  async function getFiles(person, paths) { // batches of 10 files, `parallel` at a time (the script takes ~10 s per call)
    const out = new Map(); const batches = [];
    for (let i = 0; i < paths.length; i += 10) batches.push(paths.slice(i, i + 10));
    let next = 0;
    const worker = async () => { while (next < batches.length) { const b = batches[next++]; const j = await post(person, { action: 'get', paths: b }); for (const f of j.files || []) if (f.data) out.set(f.path, fromB64(f.data)); } };
    await Promise.all(Array.from({ length: Math.min(parallel, batches.length) }, worker));
    return out;
  }

  function applyState(H, st) {
    if (!st) return;
    H.setLabels((st.labels || []).map(([fp, l]) => ({ fp, ...l })));
    H.setVerdicts((st.verdicts || []).map(([fp, v]) => ({ fp, ...v })));
    H.reports = [...(st.reports || [])].sort((a, b) => String(a.at).localeCompare(String(b.at)));
    H.mergeScores(st.scores);
    if (st.target && Number.isInteger(st.target.value)) { H.target = st.target.value; H.targetAt = st.target.at || null; }
  }

  // The cached copy: section images as base64 in documents `mcp-cache-<n>` (≤ ~1.8 MB each, the script allows 2 MB)
  // in MockTracker/<Name>/data/. Files never change for the same sha256, so chunks are only appended to.
  const CHUNK = 1.8e6;
  async function readPack(person) {
    const keys = (await post(person, { action: 'docList', prefix: 'mcp-cache-' })).keys || [];
    const chunks = [];
    for (const key of keys.filter((k) => /^mcp-cache-\d+$/.test(k)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
      const doc = (await post(person, { action: 'docGet', key })).doc;
      if (doc?.v === 1 && doc.files) chunks.push({ key, files: doc.files, size: JSON.stringify(doc).length });
    }
    const index = new Map(); for (const ch of chunks) for (const [p, f] of Object.entries(ch.files)) index.set(p, f);
    return { chunks, index };
  }
  async function savePack(person, pack, got, files) {
    const changed = new Set();
    for (const [p, bytes] of got) {
      const f = { sha256: files.get(p).sha256, b64: Buffer.from(bytes).toString('base64') };
      const need = p.length + f.b64.length + 100;
      let ch = pack.chunks[pack.chunks.length - 1];
      if (!ch || ch.size + need > CHUNK) { ch = { key: `mcp-cache-${pack.chunks.length}`, files: {}, size: 20 }; pack.chunks.push(ch); }
      ch.files[p] = f; ch.size += need; pack.index.set(p, f); changed.add(ch);
    }
    for (const ch of changed) await post(person, { action: 'docPut', key: ch.key, doc: { v: 1, files: ch.files } });
    log(`${person}: cached copy saved (${changed.size} document(s), ${pack.index.size} files)`);
  }

  async function refresh(person, old) {
    const c = old || { files: new Map(), decoded: new Map(), months: {}, revs: {} };
    const known = {}; for (const [k, m] of Object.entries(c.months)) known[k] = m.rev;
    const [st, j] = await Promise.all([post(person, { action: 'getState' }), post(person, { action: 'list', known })]);
    const months = { ...c.months };
    if (j.revs) { for (const [k, m] of Object.entries(j.months || {})) months[k] = m; for (const k of Object.keys(months)) if (!(k in j.revs)) delete months[k]; }
    const list = j.revs ? Object.values(months).flatMap((m) => m.files) : (j.files || []);
    const files = new Map(list.map((f) => [f.path, f]));
    const wanted = list.filter((f) => isSectionFile(f.path));
    let missing = wanted.filter((f) => c.decoded.get(f.path)?.sha256 !== f.sha256);
    const decoded = new Map([...c.decoded].filter(([p]) => files.has(p)));
    const add = async (p, bytes) => { try { decoded.set(p, { sha256: files.get(p).sha256, d: await decode(bytes) }); } catch (e) { log(`decode failed ${p}: ${e.message}`); } };
    // after a restart: read the copy this server keeps in Drive (a few calls) instead of every file (one call per ~10)
    let pack = c.pack; let fromPack = 0;
    if (driveCache && !pack && missing.length) {
      try { pack = await readPack(person); } catch (e) { log(`${person}: could not read the cached copy: ${e.message}`); pack = { chunks: [], index: new Map(), unreadable: true }; }
      for (const f of missing) { const hit = pack.index.get(f.path); if (hit?.sha256 === f.sha256) { await add(f.path, fromB64(hit.b64)); fromPack++; } }
      missing = missing.filter((f) => !decoded.has(f.path) || decoded.get(f.path).sha256 !== f.sha256);
    }
    const got = await getFiles(person, missing.map((f) => f.path));
    for (const [p, bytes] of got) await add(p, bytes);
    if (driveCache && got.size && !pack?.unreadable) { pack ||= { chunks: [], index: new Map() }; savePack(person, pack, got, files).catch((e) => log(`${person}: could not save the cached copy: ${e.message}`)); }
    // rebuild the history from every decoded file (cheap: a few thousand questions)
    const H = new History(); const full = new Map(); const pathBySid = new Map(); const noise = new Set();
    const ordered = [...decoded].sort((a, b) => a[0].localeCompare(b[0]));
    for (const [p, { d }] of ordered) {
      if (!d || d.level === 'none') continue;
      if (d.kind !== 'review' && d.meta?.sid && History.isNoise(d)) { noise.add(d.meta.sid); continue; }
      H.ingest(d);
      if (d.kind === 'session') { pathBySid.set(d.meta.sid, p); for (const q of d.questions || []) full.set(`${d.meta.sid}:${q.i}`, { ...q, images: undefined, nImages: (q.images || []).length }); }
    }
    applyState(H, st.state);
    // older Reading Comprehension / MSR recordings: wording from the question pictures' page copies (SPEC §12),
    // remembered in memory and in one small document in Drive, so the pictures are read only once
    const prompts = c.prompts || new Map();
    if (driveCache && !c.prompts) { try { const doc = (await post(person, { action: 'docGet', key: 'mcp-prompts' })).doc; for (const [k, v] of Object.entries(doc?.prompts || {})) prompts.set(k, v); } catch (e) { log(`${person}: could not read saved wordings: ${e.message}`); } }
    const need = H.missingPrompts();
    const toFetch = new Map();
    for (const x of need) {
      if (prompts.has(x.qid)) continue;
      const sp = pathBySid.get(x.sid); if (!sp) continue;
      const pic = `${sp.replace(/\.png$/i, '')}/Q${String(x.label).replace(/[^A-Za-z0-9._-]/g, '-')}.png`;
      if (files.has(pic)) toFetch.set(pic, x);
    }
    let newPrompts = 0;
    if (toFetch.size) {
      const pics = await getFiles(person, [...toFetch.keys()]);
      for (const [p, bytes] of pics) {
        try { const d = await decode(bytes); const x = toFetch.get(p); if (d.kind !== 'question' || d.qdata?.qid !== x.qid) continue; const pf = promptFromStencil(d.qdata.html?.question, x.n); prompts.set(x.qid, pf || null); newPrompts++; } catch (e) { log(`picture ${p}: ${e.message}`); }
      }
      if (driveCache && newPrompts) post(person, { action: 'docPut', key: 'mcp-prompts', doc: { v: 1, prompts: Object.fromEntries([...prompts].filter(([, v]) => v)) } }).catch((e) => log(`${person}: could not save wordings: ${e.message}`));
    }
    for (const x of need) { const pf = prompts.get(x.qid); if (pf && H.fillPrompt(x.qid, pf)) { const f = full.get(x.qid); if (f) { f.prompt = pf.prompt; if (!f.options?.length) f.options = pf.options; } } }
    log(`${person}: ${files.size} files in Drive, ${wanted.length} section/review images, ${fromPack} from the cached copy, ${got.size} downloaded, ${H.byId.size} sessions, ${need.length} question wording(s) from pictures (${newPrompts} read now)`);
    return { H, full, files, decoded, months, revs: j.revs || {}, pathBySid, noise, pack, prompts, at: Date.now(), folderUrl: j.folderUrl };
  }

  return {
    people: Object.keys(people),
    /** The person's history, refreshed from Drive when older than ttlMs (or when forced). */
    // A copy older than ttlMs is returned at once and refreshed in the background; `force` waits for Drive.
    // The first load can take a while (every section image is downloaded once): after waitMs it answers
    // with a "still loading" error and keeps going, so the next call is instant.
    async load(person, { force = false, waitMs = 40000 } = {}) {
      if (!people[person]) throw new Error(`Unknown person "${person}". Known: ${Object.keys(people).join(', ')}`);
      const c = cache.get(person);
      const stale = !c || Date.now() - c.at >= ttlMs;
      let p = inflight.get(person);
      if (!p && (stale || force)) {
        p = refresh(person, c)
          .then((n) => { cache.set(person, n); return n; })
          .catch((e) => { if (c) { log(`${person}: refresh failed, keeping the copy from ${new Date(c.at).toISOString()}: ${e.message}`); return c; } throw e; })
          .finally(() => inflight.delete(person));
        p.catch(() => {}); inflight.set(person, p);
      }
      if (c && !force) return c;
      if (!p) return c;
      let timer; const slow = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`Still downloading ${person}'s recordings from Google Drive (first load after a restart takes about a minute). Try again in a minute.`)), waitMs); });
      try { return await Promise.race([p, slow]); } finally { clearTimeout(timer); }
    },
    /** Question picture (or the answer picture after Submit) for "<sid>:<i>", as {mime, bytes, path} or null. */
    async picture(person, qid, which = 'question') {
      const c = await this.load(person);
      const [sid, iStr] = String(qid).split(':'); const i = Number(iStr);
      const secPath = c.pathBySid.get(sid); if (!secPath) return null;
      const folder = secPath.replace(/\.png$/i, '') + '/';
      const q = c.full.get(qid); const label = String(q?.label ?? i + 1).replace(/[^A-Za-z0-9._-]/g, '-');
      const inFolder = [...c.files.keys()].filter((p) => p.startsWith(folder));
      const want = which === 'answer' ? [`Q${label}-answer.jpg`, `Q${label}-answer.png`] : [`Q${label}.png`];
      let path = inFolder.find((p) => want.includes(p.slice(folder.length)));
      if (!path && which !== 'answer') { // labels can differ from the file name: look inside the folder's question images
        for (const p of inFolder.filter((x) => /\/Q[^/]*\.png$/i.test(x) && !/-answer\./i.test(x))) {
          const b = (await getFiles(person, [p])).get(p); if (!b) continue;
          const d = await decode(b); if (d.kind === 'question' && d.qdata?.qid === qid && !isNoiseQuestionUrl(d.qdata.question?.url)) { path = p; break; }
        }
      }
      if (!path) return null;
      const bytes = (await getFiles(person, [path])).get(path); if (!bytes) return null;
      return { path, bytes, mime: /\.jpe?g$/i.test(path) ? 'image/jpeg' : 'image/png' };
    },
  };
}
