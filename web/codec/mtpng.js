// MTPNG v1 codec — see SPEC.md §2 and §6. Runs in browsers (incl. MV3 service
// workers) and Node 18+. No dependencies: uses CompressionStream + WebCrypto.
import { EV } from './events.js';
import { computeMetrics } from './metrics.js';
export { EV };

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
const MAGIC = 'MKT1', PIX_MAGIC = 'MKP1', QMAGIC = 'MKQ1', VERSION = 1;
const enc = new TextEncoder(), dec = new TextDecoder();

// ---------- primitives ----------
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(bytes, start = 0, end = bytes.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_T[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
class Writer {
  constructor() { this.buf = new Uint8Array(1024); this.n = 0; }
  ensure(k) { if (this.n + k > this.buf.length) { let s = this.buf.length * 2; while (s < this.n + k) s *= 2; const b = new Uint8Array(s); b.set(this.buf.subarray(0, this.n)); this.buf = b; } }
  u8(v) { this.ensure(1); this.buf[this.n++] = v & 0xff; }
  bytes(b) { this.ensure(b.length); this.buf.set(b, this.n); this.n += b.length; }
  varint(v) { v = Math.max(0, Math.floor(Number(v) || 0)); while (v >= 128) { this.u8((v % 128) | 128); v = Math.floor(v / 128); } this.u8(v); }
  zz(v) { v = Math.round(Number(v) || 0); this.varint(v >= 0 ? v * 2 : -v * 2 - 1); }
  out() { return this.buf.slice(0, this.n); }
}
class Reader {
  constructor(b) { this.b = b; this.p = 0; }
  eof() { return this.p >= this.b.length; }
  varint() { let v = 0, m = 1, k = 0; for (;;) { if (this.p >= this.b.length || k++ > 8) throw new Error('varint'); const x = this.b[this.p++]; v += (x & 127) * m; if (x < 128) return v; m *= 128; } }
  zz() { const v = this.varint(); return v % 2 ? -(v + 1) / 2 : v / 2; }
  take(n) { if (this.p + n > this.b.length) throw new Error('short'); const s = this.b.subarray(this.p, this.p + n); this.p += n; return s; }
}
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const putU32 = (b, o, v) => { b[o] = v >>> 24; b[o + 1] = v >>> 16; b[o + 2] = v >>> 8; b[o + 3] = v; };

async function pipe(bytes, stream) {
  const s = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(s).arrayBuffer());
}
export const deflate = (b) => pipe(b, new CompressionStream('deflate'));
export const inflate = (b) => pipe(b, new DecompressionStream('deflate'));
async function sha256(b) { return new Uint8Array(await crypto.subtle.digest('SHA-256', b)); }
const eqBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));

// ---------- PNG chunks ----------
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  putU32(out, 0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  putU32(out, 8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}
/** Parse chunks; never throws. Returns {chunks:[{type,data,ok}], errors, truncated} */
export function parseChunks(bytes) {
  const errors = [];
  if (!(bytes instanceof Uint8Array) || bytes.length < 8 || !SIG.every((v, i) => bytes[i] === v)) {
    return { chunks: [], errors: [{ code: 'NOT_PNG', message: 'Not a PNG file' }], notPng: true };
  }
  const chunks = []; let p = 8;
  while (p < bytes.length) {
    if (p + 12 > bytes.length) { errors.push({ code: 'TRUNCATED', message: `File ends inside a chunk header at ${p}` }); break; }
    const len = u32(bytes, p);
    const type = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    if (p + 12 + len > bytes.length) { errors.push({ code: 'TRUNCATED', message: `Chunk ${type} runs past end of file` }); break; }
    const data = bytes.subarray(p + 8, p + 8 + len);
    const ok = crc32(bytes, p + 4, p + 8 + len) === u32(bytes, p + 8 + len);
    if (!ok) errors.push({ code: 'BAD_CRC', message: `CRC mismatch in ${type}` });
    chunks.push({ type, data, ok, start: p, end: p + 12 + len });
    p += 12 + len;
    if (type === 'IEND') break;
  }
  return { chunks, errors };
}
function assemble(parts) {
  const n = parts.reduce((s, b) => s + b.length, 0); const out = new Uint8Array(n); let o = 0;
  for (const b of parts) { out.set(b, o); o += b.length; } return out;
}
function insertBeforeIEND(bytes, newChunks) {
  const { chunks } = parseChunks(bytes);
  const iend = chunks.find((c) => c.type === 'IEND');
  const at = iend ? iend.start : bytes.length;
  return assemble([bytes.subarray(0, at), ...newChunks, iend ? bytes.subarray(iend.start, iend.end) : chunk('IEND', new Uint8Array(0))]);
}
export function stripPrivateChunks(bytes) {
  const { chunks } = parseChunks(bytes);
  return assemble([Uint8Array.from(SIG), ...chunks.filter((c) => !/^mk/.test(c.type)).map((c) => bytes.subarray(c.start, c.end))]);
}

// ---------- raster: tiny bitmap font + RGB image ----------
const FONT = {
  '0': '0E11131519110E', '1': '040C040404040E', '2': '0E11010204081F', '3': '1F02040201110E',
  '4': '02060A121F0202', '5': '1F101E0101110E', '6': '0608101E11110E', '7': '1F010204080808',
  '8': '0E11110E11110E', '9': '0E11110F01020C', A: '0E11111F111111', B: '1E11111E11111E',
  C: '0E11101010110E', D: '1C12111111121C', E: '1F10101E10101F', F: '1F10101E101010',
  G: '0E11101711110F', H: '1111111F111111', I: '0E04040404040E', J: '0702020202120C',
  K: '11121418141211', L: '1010101010101F', M: '111B1515111111', N: '11111915131111',
  O: '0E11111111110E', P: '1E11111E101010', Q: '0E11111115120D', R: '1E11111E141211',
  S: '0F10100E01011E', T: '1F040404040404', U: '1111111111110E', V: '11111111110A04',
  W: '1111111515150A', X: '11110A040A1111', Y: '1111110A040404', Z: '1F01020408101F',
  ':': '000C0C000C0C00', '.': '00000000000C0C', '-': '0000001F000000', '/': '00010204081000',
  '%': '18190204081303', '(': '02040808080402', ')': '08040202020408', '_': '0000000000001F',
  '+': '0004041F040400', '=': '00001F001F0000', ',': '000000000C0408', '?': '0E110102040004', ' ': '00000000000000',
};
class Img {
  constructor(w, h, bg = [250, 250, 247]) { this.w = w; this.h = h; this.px = new Uint8Array(w * h * 3); for (let i = 0; i < w * h; i++) this.px.set(bg, i * 3); }
  rect(x, y, w, h, c) { for (let j = Math.max(0, y); j < Math.min(this.h, y + h); j++) for (let i = Math.max(0, x); i < Math.min(this.w, x + w); i++) this.px.set(c, (j * this.w + i) * 3); }
  text(x, y, s, c = [30, 30, 30], k = 2) {
    for (const ch of String(s).toUpperCase()) {
      const g = FONT[ch] ?? FONT['?'];
      for (let r = 0; r < 7; r++) { const bits = parseInt(g.substr(r * 2, 2), 16); for (let b = 0; b < 5; b++) if (bits & (16 >> b)) this.rect(x + b * k, y + r * k, k, k, c); }
      x += 6 * k;
    }
  }
}
async function encodePNG(img) {
  const { w, h, px } = img; const raw = new Uint8Array(h * (w * 3 + 1));
  // filter 2 ("Up") on every row: much smaller files for page screenshots, still trivial to decode
  for (let y = 0; y < h; y++) {
    const o = y * (w * 3 + 1); raw[o] = 2;
    const cur = px.subarray(y * w * 3, (y + 1) * w * 3);
    if (y === 0) raw.set(cur, o + 1);
    else { const prev = px.subarray((y - 1) * w * 3, y * w * 3); for (let i = 0; i < cur.length; i++) raw[o + 1 + i] = (cur[i] - prev[i]) & 255; }
  }
  const ihdr = new Uint8Array(13); putU32(ihdr, 0, w); putU32(ihdr, 4, h); ihdr[8] = 8; ihdr[9] = 2;
  return [Uint8Array.from(SIG), chunk('IHDR', ihdr), chunk('IDAT', await deflate(raw))];
}
/** Decode an 8-bit RGB/RGBA non-interlaced PNG to RGB pixels (for the pixel fallback). */
async function decodePixels(chunks) {
  const ih = chunks.find((c) => c.type === 'IHDR'); if (!ih || !ih.ok) throw new Error('no IHDR');
  const w = u32(ih.data, 0), h = u32(ih.data, 4), depth = ih.data[8], ct = ih.data[9], il = ih.data[12];
  if (depth !== 8 || (ct !== 2 && ct !== 6) || il !== 0) throw new Error('unsupported pixel format');
  const bpp = ct === 2 ? 3 : 4, stride = w * bpp;
  const raw = await inflate(assemble(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data)));
  if (raw.length < h * (stride + 1)) throw new Error('short image data');
  const cur = new Uint8Array(stride), prev = new Uint8Array(stride), rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v = row[i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[i] = v & 0xff;
    }
    for (let x = 0; x < w; x++) rgb.set(cur.subarray(x * bpp, x * bpp + 3), (y * w + x) * 3);
    prev.set(cur);
  }
  return { w, h, rgb };
}

// ---------- body (de)serialisation ----------
function packBody(meta, questions, events, cursor) {
  const W = new Writer();
  const sec = (b) => { W.varint(b.length); W.bytes(b); };
  sec(enc.encode(JSON.stringify(meta)));
  sec(enc.encode(JSON.stringify(questions)));
  const E = new Writer(); let last = 0;
  const evs = events.map((e, k) => ({ ...e, _k: k })).sort((a, b) => (a.t - b.t) || (a._k - b._k));
  for (const e of evs) {
    const t = Math.max(0, Math.round(Number(e.t) || 0));
    E.u8(e.type); E.varint(Math.max(0, t - last)); last = Math.max(last, t);
    E.varint(Number.isInteger(e.q) && e.q >= 0 ? e.q + 1 : 0);
    E.varint(Number.isFinite(e.arg) && e.arg >= 0 ? Math.round(e.arg) + 1 : 0);
  }
  sec(E.out());
  const C = new Writer(); let lt = 0, lx = 0, ly = 0;
  const cur = cursor.map((c, k) => ({ ...c, _k: k })).sort((a, b) => (a.t - b.t) || (a._k - b._k));
  for (const c of cur) {
    const t = Math.max(0, Math.round(Number(c.t) || 0));
    const x = Math.min(10000, Math.max(0, Math.round(Number(c.x) || 0))), y = Math.min(10000, Math.max(0, Math.round(Number(c.y) || 0)));
    C.varint(Math.max(0, t - lt)); C.zz(x - lx); C.zz(y - ly); lt = Math.max(lt, t); lx = x; ly = y;
  }
  sec(C.out());
  return W.out();
}
function unpackBody(body) {
  const R = new Reader(body);
  const sec = () => R.take(R.varint());
  const meta = JSON.parse(dec.decode(sec()));
  const questions = JSON.parse(dec.decode(sec()));
  const E = new Reader(sec()), events = []; let t = 0;
  while (!E.eof()) { const type = E.take(1)[0]; t += E.varint(); const q = E.varint() - 1; const a = E.varint(); events.push({ t, type, q, arg: a === 0 ? null : a - 1 }); }
  const C = new Reader(sec()), cursor = []; let ct = 0, x = 0, y = 0;
  while (!C.eof()) { ct += C.varint(); x += C.zz(); y += C.zz(); cursor.push({ t: ct, x, y }); }
  return { meta, questions, events, cursor };
}

// ---------- card + pixel core ----------
const W_CARD = 960;
function coreOf(meta, rows) {
  const m = { ...meta }; delete m.strings;
  return { meta: m, q: rows.map((r) => [r.label, r.final, r.correct, Math.round(r.timeMs), r.changes, r.readMs === null ? null : Math.round(r.readMs), r.visits]) };
}
const fmtDur = (ms) => { const s = Math.round((ms || 0) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
async function renderCard(meta, rows, coreBytes) {
  const cell = 44, perRow = Math.floor((W_CARD - 32) / cell);
  const gridRows = Math.max(1, Math.ceil(rows.length / perRow));
  const header = 120, gridH = gridRows * (cell + 26) + 20, legend = 40;
  const payload = new Uint8Array(12 + coreBytes.length);
  payload.set(enc.encode(PIX_MAGIC), 0); putU32(payload, 4, coreBytes.length); putU32(payload, 8, crc32(coreBytes)); payload.set(coreBytes, 12);
  const stripRows = Math.ceil(payload.length / 3 / W_CARD);
  const H = header + gridH + legend + stripRows;
  const img = new Img(W_CARD, H);
  img.rect(0, 0, W_CARD, 6, [40, 70, 140]);
  const done = rows.filter((r) => r.final !== null && r.final !== undefined && r.final !== '').length;
  const right = rows.filter((r) => r.correct === true).length, judged = rows.filter((r) => r.correct !== null).length;
  img.text(16, 20, `MOCK TRACKER  ${meta.exam || ''}  ${meta.platform || ''}`.slice(0, 74), [40, 70, 140], 2);
  img.text(16, 46, `${meta.mock || ''}  ${meta.section || ''}`.slice(0, 74), [30, 30, 30], 2);
  img.text(16, 72, `${String(meta.startUtc || '').slice(0, 16).replace('T', ' ')} UTC  DUR ${fmtDur(meta.durationMs)}  ATT ${done}/${rows.length}  ${judged ? `CORRECT ${right}/${judged}` : 'RESULT PENDING'}`.slice(0, 74), [30, 30, 30], 2);
  img.text(16, 96, `SID ${String(meta.sid).slice(0, 8)}${meta.recovered ? '  RECOVERED' : ''}`, [120, 120, 120], 1);
  const maxT = Math.max(1, ...rows.map((r) => r.timeMs));
  rows.forEach((r, k) => {
    const x = 16 + (k % perRow) * cell, y = header + Math.floor(k / perRow) * (cell + 26);
    const col = (r.final === null || r.final === undefined || r.final === '') ? [190, 190, 190] : r.correct === true ? [60, 160, 90] : r.correct === false ? [210, 70, 60] : [80, 120, 200];
    const bh = Math.max(2, Math.round((r.timeMs / maxT) * (cell - 6)));
    img.rect(x, y, cell - 6, cell - 6, [232, 232, 228]);
    img.rect(x, y + (cell - 6 - bh), cell - 6, bh, col);
    if (r.changes > 0) img.rect(x + cell - 14, y, 8, 8, [240, 150, 30]);
    img.text(x, y + cell - 2, String(r.label).slice(0, 3), [50, 50, 50], 1);
    img.text(x, y + cell + 8, fmtDur(r.timeMs), [110, 110, 110], 1);
  });
  img.text(16, header + gridH + 8, 'GREEN RIGHT  RED WRONG  BLUE PENDING  GREY SKIPPED  ORANGE = ANSWER CHANGED  BAR = TIME', [110, 110, 110], 1);
  const base = (H - stripRows) * W_CARD * 3; img.px.set(payload, base);
  return encodePNG(img);
}
async function readPixelCore(chunks) {
  const { w, h, rgb } = await decodePixels(chunks);
  const sig = enc.encode(PIX_MAGIC);
  for (let y = h - 1; y >= 0; y--) {
    const o = y * w * 3;
    if (sig.every((v, i) => rgb[o + i] === v)) {
      const len = u32(rgb, o + 4), crc = u32(rgb, o + 8);
      if (o + 12 + len > rgb.length) throw new Error('core length');
      const core = rgb.subarray(o + 12, o + 12 + len);
      if (crc32(core) !== crc) throw new Error('core crc');
      return JSON.parse(dec.decode(await inflate(core)));
    }
  }
  throw new Error('no core strip');
}

// ---------- public API ----------
function normalise(session) {
  const meta = { v: VERSION, ...(session?.meta || {}) };
  if (!meta.sid) meta.sid = uuid();
  meta.strings = Array.isArray(meta.strings) ? meta.strings : [];
  const questions = (Array.isArray(session?.questions) ? session.questions : []).filter(Boolean).map((q, k) => ({ ...q, i: Number.isInteger(q.i) ? q.i : k }));
  const events = (Array.isArray(session?.events) ? session.events : []).filter((e) => e && Number.isInteger(e.type) && e.type > 0 && e.type < 256);
  const cursor = (Array.isArray(session?.cursor) ? session.cursor : []).filter(Boolean);
  if (!Number.isFinite(meta.durationMs)) meta.durationMs = Math.max(0, ...events.map((e) => Number(e.t) || 0));
  return { meta, questions, events, cursor };
}
async function buildPayload(body) {
  const z = await deflate(body);
  const out = new Uint8Array(5 + 32 + z.length);
  out.set(enc.encode(MAGIC), 0); out[4] = VERSION; out.set(await sha256(body), 5); out.set(z, 37);
  return out;
}

export async function encodeSession(session) {
  const s = normalise(session);
  const body = packBody(s.meta, s.questions, s.events, s.cursor);
  const decodedForMetrics = unpackBody(body);
  const rows = computeMetrics(decodedForMetrics);
  const core = await deflate(enc.encode(JSON.stringify(coreOf(s.meta, rows))));
  const png = [...(await renderCard(s.meta, rows, core)), chunk('mkSn', await buildPayload(body)), chunk('IEND', new Uint8Array(0))];
  let bytes = assemble(png);
  // verify by decoding what we just produced
  const back = await decode(bytes);
  const hash = await sha256(body);
  const okHash = back.level === 'full' && back._hash && eqBytes(back._hash, hash);
  if (!okHash || back.questions.length !== s.questions.length) {
    s.meta.verifyFailed = true;
    bytes = assemble([...(await renderCard(s.meta, rows, core)), chunk('mkSn', await buildPayload(packBody(s.meta, s.questions, s.events, s.cursor))), chunk('IEND', new Uint8Array(0))]);
  }
  return bytes;
}

async function readLabels(chunks, errors) {
  const labels = [];
  for (const c of chunks.filter((c) => c.type === 'mkLb')) {
    if (!c.ok) continue;
    try { labels.push(JSON.parse(dec.decode(await inflate(c.data)))); } catch { errors.push({ code: 'BAD_LABEL', message: 'Unreadable label chunk' }); }
  }
  return labels.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
}
function applyPatches(questions, patchSets, errors) {
  for (const ps of patchSets) for (const p of ps.patches || []) {
    const q = questions.find((x) => x.i === p.q);
    if (!q) { errors.push({ code: 'BAD_LABEL', message: `Label for missing question ${p.q}` }); continue; }
    Object.assign(q, p.set || {});
  }
}

export async function decode(bytes) {
  const res = { level: 'none', kind: 'session', meta: null, questions: [], events: [], cursor: [], labels: [], review: null, errors: [] };
  try {
    const { chunks, errors, notPng } = parseChunks(bytes);
    res.errors.push(...errors);
    if (notPng) return res;
    const sn = chunks.filter((c) => c.type === 'mkSn');
    if (sn.length > 1) res.errors.push({ code: 'DUPLICATE_PAYLOAD', message: 'More than one mkSn chunk; using the first valid one' });
    const rv = chunks.find((c) => c.type === 'mkRv');
    const qn = chunks.find((c) => c.type === 'mkQn');
    if (qn && qn.ok) {
      const d = qn.data;
      try {
        if (dec.decode(d.subarray(0, 4)) !== QMAGIC) throw new Error('magic');
        const body = await inflate(d.subarray(36));
        if (!eqBytes(await sha256(body), d.subarray(4, 36))) { res.errors.push({ code: 'HASH_MISMATCH', message: 'Question payload hash mismatch' }); return res; }
        const q = JSON.parse(dec.decode(body));
        res.kind = 'question'; res.level = 'full'; res.meta = q.meta || null; res.qdata = q;
        return res;
      } catch (e) { res.errors.push({ code: 'NO_PAYLOAD', message: 'Unreadable question chunk: ' + e.message }); return res; }
    }
    res.labels = await readLabels(chunks, res.errors);
    if (rv && rv.ok) {
      try {
        res.review = JSON.parse(dec.decode(await inflate(rv.data)));
        res.kind = 'review'; res.level = 'full'; res.meta = res.review.meta || null;
        return res;
      } catch { res.errors.push({ code: 'NO_PAYLOAD', message: 'Unreadable review chunk' }); }
    }
    for (const c of sn) {
      if (!c.ok) continue;
      const d = c.data;
      if (d.length < 37 || dec.decode(d.subarray(0, 4)) !== MAGIC) { res.errors.push({ code: 'NO_PAYLOAD', message: 'Bad payload header' }); continue; }
      if (d[4] !== VERSION) { res.errors.push({ code: 'BAD_VERSION', message: `Unsupported version ${d[4]}` }); continue; }
      let body;
      try { body = await inflate(d.subarray(37)); } catch { res.errors.push({ code: 'HASH_MISMATCH', message: 'Payload does not decompress' }); continue; }
      const h = await sha256(body);
      if (!eqBytes(h, d.subarray(5, 37))) { res.errors.push({ code: 'HASH_MISMATCH', message: 'Payload hash mismatch' }); continue; }
      const u = unpackBody(body);
      Object.assign(res, u); res.level = 'full'; res._hash = h;
      applyPatches(res.questions, res.labels, res.errors);
      return res;
    }
    if (!sn.length && !rv) res.errors.push({ code: 'NO_PAYLOAD', message: 'No Mock Tracker data chunk' });
    try {
      const core = await readPixelCore(chunks);
      res.level = 'core'; res.meta = { ...core.meta, strings: [] };
      res.questions = core.q.map(([label, final, correct, timeMs, changes, readMs, visits], i) => ({ i, label, final, correct, timeMs, changes, readMs, visits }));
      applyPatches(res.questions, res.labels, res.errors);
    } catch (e) { res.errors.push({ code: 'BAD_CORE', message: `Pixel fallback failed: ${e.message}` }); }
  } catch (e) {
    res.errors.push({ code: 'INTERNAL', message: String(e?.message || e) });
  }
  return res;
}

export async function addLabels(bytes, { by = 'unknown', patches = [] } = {}) {
  const { chunks, notPng } = parseChunks(bytes);
  if (notPng) throw new Error('NOT_PNG');
  const existing = await readLabels(chunks, []);
  const seq = existing.reduce((m, l) => Math.max(m, l.seq ?? 0), 0) + 1;
  const sn = chunks.find((c) => c.type === 'mkSn');
  let sid = null;
  if (sn) { try { sid = unpackBody(await inflate(sn.data.subarray(37))).meta.sid; } catch { /* keep null */ } }
  const data = await deflate(enc.encode(JSON.stringify({ seq, at: new Date().toISOString(), by, sid, patches })));
  return insertBeforeIEND(bytes, [chunk('mkLb', data)]);
}

/**
 * One image per question: the picture is the page screenshot(s) the student saw, with a strip of
 * numbers at the bottom; every detail for that question is stored inside (chunk mkQn).
 * data = {meta:{sid, exam, platform, mock, section, startUtc, tzOffsetMin}, i, question, metrics, events}
 * shot = {w, h, rgb} (RGB bytes) or null.
 */
export async function encodeQuestion(data, shot = null) {
  const W = shot?.w || W_CARD, footer = 64;
  const H = (shot?.h || 0) + footer;
  const img = new Img(W, H, [255, 255, 255]);
  if (shot) img.px.set(shot.rgb.subarray(0, shot.w * shot.h * 3), 0);
  const m = data.metrics || {}, q = data.question || {};
  const y0 = (shot?.h || 0);
  img.rect(0, y0, W, footer, [27, 29, 38]);
  const ans = (v) => (v == null || v === '' ? '-' : typeof v === 'number' ? 'ABCDEF'[v] ?? String(v) : String(v).slice(0, 8));
  const state = m.final == null || m.final === '' ? 'SKIPPED' : m.correct === true ? 'RIGHT' : m.correct === false ? 'WRONG' : 'KEY PENDING';
  const col = state === 'RIGHT' ? [90, 200, 120] : state === 'WRONG' ? [255, 110, 110] : [200, 200, 200];
  img.text(12, y0 + 10, `Q${q.label ?? (data.i + 1)}  ${data.meta?.exam || ''} ${data.meta?.section || ''}  ${q.topic || ''}${q.difficulty ? '  ' + q.difficulty : ''}`.slice(0, Math.floor((W - 24) / 12)), [240, 240, 240], 2);
  img.text(12, y0 + 36, `${state}  YOU ${ans(m.final)}  KEY ${ans(m.answer ?? q.answer)}  TIME ${fmtDur(m.timeMs)}  READ ${fmtDur(m.readMs)}  PATH ${(m.trail || []).map(ans).join('>') || '-'}`.slice(0, Math.floor((W - 24) / 12)), col, 2);
  const payload = { v: VERSION, kind: 'question', ...data, qid: `${data.meta?.sid}:${data.i}` };
  const body = enc.encode(JSON.stringify(payload));
  const z = await deflate(body);
  const chunkData = new Uint8Array(4 + 32 + z.length);
  chunkData.set(enc.encode(QMAGIC), 0); chunkData.set(await sha256(body), 4); chunkData.set(z, 36);
  return assemble([...(await encodePNG(img)), chunk('mkQn', chunkData), chunk('IEND', new Uint8Array(0))]);
}

export async function encodeReview({ meta = {}, targets = [], patches = [] } = {}) {
  const m = { v: VERSION, kind: 'review', ...meta };
  if (!m.sid) m.sid = uuid();
  const img = new Img(W_CARD, 80);
  img.rect(0, 0, W_CARD, 6, [140, 70, 140]);
  img.text(16, 20, `MOCK TRACKER REVIEW  ${m.exam || ''}  ${m.mock || ''}`.slice(0, 74), [140, 70, 140], 2);
  img.text(16, 50, `FOR ${targets.length} SECTION(S)  ${patches.length} ANSWERS`, [60, 60, 60], 2);
  const data = await deflate(enc.encode(JSON.stringify({ meta: m, targets, patches })));
  return assemble([...(await encodePNG(img)), chunk('mkRv', data), chunk('IEND', new Uint8Array(0))]);
}

const clean = (s, n = 24) => (String(s ?? '').replace(/^www\./, '').replace(/[^A-Za-z0-9.-]+/g, '-').replace(/-+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, n)) || 'na';
export function fileName(meta = {}) {
  const t = Date.parse(meta.startUtc); const base = Number.isFinite(t) ? t : Date.now();
  const d = new Date(base + (Number(meta.tzOffsetMin) || 0) * 60000);
  const p = (n) => String(n).padStart(2, '0');
  const Y = d.getUTCFullYear(), M = p(d.getUTCMonth() + 1);
  const stamp = `${Y}-${M}-${p(d.getUTCDate())}_${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
  const kind = meta.kind === 'review' ? 'REVIEW' : clean(meta.kind === 'question' ? (meta.exam || 'OTHER') : (meta.exam || 'OTHER'), 8);
  if (meta.kind === 'question') {
    const sid8q = clean(String(meta.sid || uuid()).replace(/-/g, ''), 8);
    return `MockTracker/${Y}/${M}/questions/${stamp}_${kind}_${clean(meta.platform)}_${clean(meta.section)}_Q${clean(meta.label, 6)}_${sid8q}-${Number(meta.i) || 0}.png`;
  }
  const sid8 = clean(String(meta.sid || uuid()).replace(/-/g, ''), 8);
  return `MockTracker/${Y}/${M}/${stamp}_${kind}_${clean(meta.platform)}_${clean(meta.mock)}_${clean(meta.section)}_${sid8}.png`;
}
