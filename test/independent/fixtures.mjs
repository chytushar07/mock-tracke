// Independent test fixtures for Mock Tracker (written from SPEC.md + persona only).
// No dependency on the implementation: this file must never import from codec/.
import { createHash } from 'node:crypto';
import zlib from 'node:zlib';

// ---- Event type numbers, copied from SPEC §2 (used to cross-check the module's EV) ----
export const EVT = Object.freeze({
  Q_ENTER: 1, Q_LEAVE: 2, SELECT: 3, CLEAR: 4, TEXT: 5, MARK: 6, UNMARK: 7,
  FOCUS_LOST: 8, FOCUS_GAIN: 9, IDLE_START: 10, IDLE_END: 11, HOVER_OPT: 12,
  SCROLL: 13, SUBMIT: 14, PAUSE: 15, CALC: 16,
});

export const ERROR_CODES = new Set(['NOT_PNG', 'BAD_CRC', 'HASH_MISMATCH', 'BAD_VERSION', 'NO_PAYLOAD', 'BAD_CORE', 'TRUNCATED', 'DUPLICATE_PAYLOAD', 'BAD_LABEL', 'INTERNAL']); // SPEC §7 adds the last four
export const LEVELS = new Set(['full', 'core', 'none']);

// ---- deterministic PRNG ----
export function rng(seed = 1) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const randInt = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));

export function uuidV4(r) {
  const h = [];
  for (let i = 0; i < 16; i++) h.push(Math.floor(r() * 256));
  h[6] = (h[6] & 0x0f) | 0x40;
  h[8] = (h[8] & 0x3f) | 0x80;
  const s = h.map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}
export const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const ev = (t, type, q, arg = 0) => ({ t, type, q, arg });
export const fpOf = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);
export const sha256 = (u8) => new Uint8Array(createHash('sha256').update(u8).digest());

// ---- text generators (synthetic, no real mock content) ----
const WORDS = ('the argument author suggests economic policy urban migration evidence however critics ' +
  'contend that technology reshapes labour markets while historians note cultural memory persists ' +
  'across generations scientists observed data trends indicate significant growth in renewable ' +
  'energy adoption which implies structural change passage claims assumption inference tone').split(' ');
export function words(r, n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(WORDS[Math.floor(r() * WORDS.length)]);
  return out.join(' ');
}

export const CAT_TOPICS = {
  VARC: ['Reading Comprehension', 'Para Jumbles', 'Para Summary', 'Odd Sentence Out'],
  DILR: ['Arrangements', 'Tables & Caselets', 'Games & Tournaments', 'Venn Diagrams'],
  QA: ['Arithmetic', 'Algebra', 'Geometry', 'Number Systems', 'Modern Math'],
};
export const GMAT_TOPICS = {
  'Quantitative Reasoning': ['Word Problems', 'Number Properties', 'Algebra'],
  'Verbal Reasoning': ['Critical Reasoning', 'Reading Comprehension'],
  'Data Insights': ['Data Sufficiency', 'Multi-Source Reasoning', 'Table Analysis', 'Graphics Interpretation', 'Two-Part Analysis'],
};

export function baseMeta(over = {}) {
  return {
    v: 1,
    sid: '3f2b8c1e-9d4a-4e6b-8a1c-0f5e7d2c9b10',
    exam: 'CAT',
    platform: 'www.imsindia.com',
    mock: 'SimCAT 12',
    section: 'VARC',
    startUtc: '2026-11-29T04:30:00.000Z',
    tzOffsetMin: 330,
    durationMs: 0,
    deviceId: 'dev-test-0001',
    ext: '1.0.0',
    adapter: 'ims',
    recovered: false,
    strings: [],
    ...over,
  };
}

export function question(i, over = {}) {
  const stem = over.stem ?? `Synthetic question ${i + 1}: which of the following best describes the passage claim ${i}?`;
  return {
    i,
    label: String(i + 1),
    fp: fpOf(stem),
    stem,
    options: ['Option A', 'Option B', 'Option C', 'Option D'],
    type: 'mcq',
    final: null,
    correct: null,
    answer: null,
    solution: null,
    images: [],
    topic: null,
    subtopic: null,
    difficulty: null,
    platformTimeMs: null,
    ...over,
  };
}

/**
 * Build events from a list of visits laid end to end (LEAVE of one visit at the same t as next ENTER).
 * visit = {q, ms, actions:[{at (ms offset inside visit), type, arg}]}
 * opts.gapsBefore: {visitIndex: ms} inserts dead time (outside any visit) before that visit,
 *   with optional PAUSE event (opts.pauseInGap).
 */
export function scriptToEvents(visits, { start = 0, submit = true, gapsBefore = {} } = {}) {
  let t = start;
  const events = [];
  visits.forEach((v, idx) => {
    const g = gapsBefore[idx];
    if (g) {
      t += g.ms;
      if (g.pause) events.push(ev(t, EVT.PAUSE, g.q ?? v.q, Math.round(g.ms / 1000)));
    }
    events.push(ev(t, EVT.Q_ENTER, v.q));
    const acts = (v.actions || []).slice().sort((a, b) => a.at - b.at);
    for (const a of acts) events.push(ev(t + a.at, a.type, v.q, a.arg ?? 0));
    t += v.ms;
    events.push(ev(t, EVT.Q_LEAVE, v.q));
  });
  if (submit) events.push(ev(t, EVT.SUBMIT, visits.length ? visits[visits.length - 1].q : 0));
  return { events, end: t };
}

/** cursor random walk, absolute t, x,y in 0..10000 (with occasional big jumps). */
export function cursorWalk(r, n, { start = 0, dt = 16 } = {}) {
  const out = [];
  let t = start, x = randInt(r, 0, 10000), y = randInt(r, 0, 10000);
  for (let k = 0; k < n; k++) {
    t += randInt(r, 1, dt * 2);
    if (r() < 0.01) { x = r() < 0.5 ? 0 : 10000; y = r() < 0.5 ? 10000 : 0; }
    else {
      x = Math.min(10000, Math.max(0, x + randInt(r, -150, 150)));
      y = Math.min(10000, Math.max(0, y + randInt(r, -150, 150)));
    }
    out.push({ t, x, y });
  }
  return out;
}

/**
 * Realistic-ish CAT section (or GMAT section) with linear navigation, one visit per question.
 * Returns { session, expect: { timeMs[], readMs[], final[], correct[] } }
 */
export function makeSection({
  seed = 1, exam = 'CAT', section = 'QA', nMcq = 18, nTita = 4, nOptions = 4,
  startUtc = '2026-11-29T04:30:00.000Z', platform = 'cracku.in', mock = 'CAT Mock 07',
  cursorSamples = 50, stemWords = 40, topicsPreset = false,
} = {}) {
  const r = rng(seed);
  const n = nMcq + nTita;
  const questions = [];
  const visits = [];
  const strings = [];
  const expect = { timeMs: [], readMs: [], final: [], correct: [] };
  const topicPool = (exam === 'CAT' ? CAT_TOPICS[section] : GMAT_TOPICS[section]) || ['General'];
  for (let i = 0; i < n; i++) {
    const tita = i >= nMcq;
    const stem = `[${exam} ${section} s${seed} q${i}] ` + words(r, stemWords);
    const ms = randInt(r, 25, 200) * 1000;
    const answered = r() < 0.75;
    const opts = tita ? [] : Array.from({ length: nOptions }, (_, k) => `${String.fromCharCode(65 + k)}) ${words(r, 4)}`);
    let final = null, answer, correct = null;
    const actions = [];
    const readAt = Math.round(ms * 0.6);
    if (tita) {
      answer = String(randInt(r, 1, 500));
      if (answered) {
        final = r() < 0.6 ? answer : String(randInt(r, 501, 900));
        strings.push(final);
        actions.push({ at: readAt, type: EVT.TEXT, arg: strings.length - 1 });
        correct = final === answer;
      }
    } else {
      answer = randInt(r, 0, nOptions - 1);
      if (answered) {
        final = r() < 0.6 ? answer : (answer + 1) % nOptions;
        actions.push({ at: readAt, type: EVT.SELECT, arg: final });
        correct = final === answer;
      }
    }
    questions.push(question(i, {
      stem, fp: fpOf(stem), options: opts, type: tita ? 'tita' : 'mcq', final, correct, answer,
      topic: topicsPreset ? topicPool[i % topicPool.length] : null,
    }));
    visits.push({ q: i, ms, actions });
    expect.timeMs.push(ms);
    expect.readMs.push(answered ? readAt : null);
    expect.final.push(final);
    expect.correct.push(correct);
  }
  const { events, end } = scriptToEvents(visits);
  const meta = baseMeta({
    sid: uuidV4(r), exam, platform, mock, section, startUtc, durationMs: end, strings,
    adapter: platform.split('.')[0],
  });
  const cursor = cursorWalk(r, cursorSamples);
  return { session: { meta, questions, events, cursor }, expect };
}

export function makeGmatDI(opts = {}) {
  return makeSection({ exam: 'GMAT', section: 'Data Insights', platform: 'mba.com', mock: 'Official Practice Exam 3', nMcq: 20, nTita: 0, nOptions: 5, ...opts });
}

// ---- PNG helpers (independent re-implementation of the PNG container rules) ----
export const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(...parts) {
  let c = 0xffffffff;
  for (const p of parts) for (let i = 0; i < p.length; i++) c = CRC_TABLE[(c ^ p[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const te = new TextEncoder();
const td = new TextDecoder();

/** Parse chunks; does not throw on bad CRC (reports crcOk). Throws on structural truncation. */
export function parseChunks(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < 8; i++) if (u8[i] !== PNG_SIG[i]) throw new Error('not a PNG');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const chunks = [];
  let off = 8;
  while (off < u8.length) {
    const len = dv.getUint32(off);
    const typeBytes = u8.subarray(off + 4, off + 8);
    const type = td.decode(typeBytes);
    const data = u8.slice(off + 8, off + 8 + len);
    if (off + 12 + len > u8.length) throw new Error('truncated chunk');
    const crc = dv.getUint32(off + 8 + len);
    chunks.push({ type, data, crc, crcOk: crc32(typeBytes, data) === crc, offset: off });
    off += 12 + len;
  }
  return chunks;
}

/** Rebuild a PNG from [{type, data}] with freshly computed CRCs (unless keepCrc and crc given). */
export function buildPng(chunks) {
  const parts = [PNG_SIG];
  for (const c of chunks) {
    const head = new Uint8Array(8);
    new DataView(head.buffer).setUint32(0, c.data.length);
    const tb = te.encode(c.type);
    head.set(tb, 4);
    const tail = new Uint8Array(4);
    new DataView(tail.buffer).setUint32(0, c.keepCrc ? c.crc : crc32(tb, c.data));
    parts.push(head, c.data, tail);
  }
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Inflate either zlib-wrapped or raw deflate (SPEC says "deflate" without saying which). */
export function inflateAny(data) {
  try { return new Uint8Array(zlib.inflateSync(data)); } catch { /* fallthrough */ }
  return new Uint8Array(zlib.inflateRawSync(data));
}

export function deflateZ(u8) { return new Uint8Array(zlib.deflateSync(u8)); }

export function readVarint(u8, pos) {
  // unsigned LEB128, arbitrary size (uses Number arithmetic, safe to 2^53)
  let result = 0, mul = 1, b;
  do {
    if (pos.p >= u8.length) throw new Error('varint past end');
    b = u8[pos.p++];
    result += (b & 0x7f) * mul;
    mul *= 128;
  } while (b & 0x80);
  return result;
}
export const unzigzag = (n) => (n % 2 === 0 ? n / 2 : -(n + 1) / 2);

/** Split an mkSn chunk per SPEC: "MKT1", u8 version, 32-byte SHA-256 of raw body, deflate(raw body). */
export function splitMkSn(data) {
  const magic = td.decode(data.subarray(0, 4));
  const version = data[4];
  const hash = data.slice(5, 37);
  const raw = inflateAny(data.subarray(37));
  return { magic, version, hash, raw };
}

/** Raw body: 4 sections, each varint length + bytes. */
export function splitRawBody(raw) {
  const pos = { p: 0 };
  const sections = [];
  while (pos.p < raw.length) {
    const len = readVarint(raw, pos);
    sections.push(raw.slice(pos.p, pos.p + len));
    pos.p += len;
  }
  return sections;
}

export function parseEventsSection(u8) {
  const pos = { p: 0 };
  const out = [];
  let t = 0;
  while (pos.p < u8.length) {
    const type = u8[pos.p++];
    t += readVarint(u8, pos);
    const q = readVarint(u8, pos);
    const arg = readVarint(u8, pos);
    out.push({ t, type, q, arg });
  }
  return out;
}

export function parseCursorSection(u8) {
  const pos = { p: 0 };
  const out = [];
  let t = 0, x = 0, y = 0;
  while (pos.p < u8.length) {
    t += readVarint(u8, pos);
    x += unzigzag(readVarint(u8, pos));
    y += unzigzag(readVarint(u8, pos));
    out.push({ t, x, y });
  }
  return out;
}

/** Decode IHDR + IDAT to unfiltered scanlines. Supports 8-bit RGB/RGBA, non-interlaced; else returns null. */
export function decodePixels(bytes) {
  const chunks = parseChunks(bytes);
  const ihdr = chunks.find((c) => c.type === 'IHDR').data;
  const dv = new DataView(ihdr.buffer, ihdr.byteOffset, ihdr.byteLength);
  const width = dv.getUint32(0), height = dv.getUint32(4);
  const bitDepth = ihdr[8], colorType = ihdr[9], interlace = ihdr[12];
  const idat = chunks.filter((c) => c.type === 'IDAT').map((c) => c.data);
  const total = idat.reduce((a, d) => a + d.length, 0);
  const z = new Uint8Array(total);
  let o = 0;
  for (const d of idat) { z.set(d, o); o += d.length; }
  const inflated = new Uint8Array(zlib.inflateSync(z));
  const info = { width, height, bitDepth, colorType, interlace, inflatedLength: inflated.length };
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) return { ...info, rgb: null };
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const px = new Uint8Array(stride * height);
  let prev = new Uint8Array(stride);
  for (let yy = 0; yy < height; yy++) {
    const f = inflated[yy * (stride + 1)];
    const line = inflated.subarray(yy * (stride + 1) + 1, (yy + 1) * (stride + 1));
    const cur = new Uint8Array(stride);
    for (let xx = 0; xx < stride; xx++) {
      const a = xx >= bpp ? cur[xx - bpp] : 0, b = prev[xx], c = xx >= bpp ? prev[xx - bpp] : 0;
      let v = line[xx];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[xx] = v & 0xff;
    }
    px.set(cur, yy * stride);
    prev = cur;
  }
  let rgb = px;
  if (bpp === 4) {
    rgb = new Uint8Array(width * height * 3);
    for (let k = 0, j = 0; k < px.length; k += 4) { rgb[j++] = px[k]; rgb[j++] = px[k + 1]; rgb[j++] = px[k + 2]; }
  }
  return { ...info, rgb };
}

export function indexOfBytes(hay, needle, from = 0) {
  outer: for (let i = from; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

export const flatten = (h) => {
  // hoverOpts shape is not fixed by SPEC: accept array of numbers, array of objects, or {opt: count/ms}
  if (h == null) return [];
  if (Array.isArray(h)) return h.map((x) => (typeof x === 'object' && x ? (x.opt ?? x.option ?? x.arg ?? x.i) : x)).map(Number);
  if (typeof h === 'object') return Object.keys(h).map(Number);
  return [];
};

export const byI = (metrics, i) => {
  const m = metrics.find((x) => x.i === i);
  if (!m) throw new Error(`no metrics for question i=${i}`);
  return m;
};

export const sortedPatterns = (m) => [...(m.patterns || [])].sort();

export function assertDecodedShape(assert, d) {
  assert.equal(typeof d, 'object');
  assert.ok(d !== null);
  assert.ok(LEVELS.has(d.level), `level must be full|core|none, got ${d.level}`);
  assert.ok(Array.isArray(d.errors), 'errors must be an array');
  for (const e of d.errors) {
    assert.ok(ERROR_CODES.has(e.code), `unknown error code ${e && e.code}`);
    assert.equal(typeof e.message, 'string');
  }
}

/** Find question list inside a History session doc (shape not fixed by SPEC). */
export function docQuestions(doc) {
  return doc.questions ?? doc.metrics ?? doc.q ?? doc.items ?? [];
}
export function docSid(doc) {
  return doc.sid ?? doc.meta?.sid;
}

export const toU8 = (s) => te.encode(s);
export const fromU8 = (u) => td.decode(u);
