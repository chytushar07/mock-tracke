// SPEC §2 / §6 conformance of the MTPNG container, raw body encoding, file naming.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { encodeSession, decode, fileName, EV } from '../../codec/mtpng.js';
import {
  EVT, makeSection, makeGmatDI, baseMeta, question, scriptToEvents, ev, parseChunks, splitMkSn,
  splitRawBody, parseEventsSection, parseCursorSection, sha256, decodePixels, indexOfBytes, crc32,
  UUID_V4_RE, cursorWalk, rng, fromU8,
} from './fixtures.mjs';

describe('EV constants (SPEC §2 event types)', () => {
  test('every event name maps to the SPEC number', () => {
    for (const [name, n] of Object.entries(EVT)) assert.equal(EV[name], n, `EV.${name}`);
  });
});

describe('PNG container validity', async () => {
  const { session } = makeSection({ seed: 11 });
  const bytes = await encodeSession(session);

  test('returns a Uint8Array starting with the PNG signature', () => {
    assert.ok(bytes instanceof Uint8Array);
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  });

  test('all chunk CRCs valid, IHDR first, IEND last and empty, nothing after IEND', () => {
    const chunks = parseChunks(bytes);
    for (const c of chunks) assert.ok(c.crcOk, `CRC of ${c.type}`);
    assert.equal(chunks[0].type, 'IHDR');
    const last = chunks[chunks.length - 1];
    assert.equal(last.type, 'IEND');
    assert.equal(last.data.length, 0);
    assert.equal(last.offset + 12, bytes.length, 'trailing bytes after IEND');
  });

  test('IDAT inflates to exactly height*(1+rowbytes) (viewer-openable)', () => {
    const p = decodePixels(bytes);
    assert.ok(p.width > 0 && p.height > 0);
    const chans = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[p.colorType];
    if (p.interlace === 0) {
      const rowBytes = Math.ceil((p.width * chans * p.bitDepth) / 8);
      assert.equal(p.inflatedLength, p.height * (1 + rowBytes));
    }
  });

  test('exactly one mkSn, no mkRv, private chunks are before IEND and after IHDR', () => {
    const chunks = parseChunks(bytes);
    const types = chunks.map((c) => c.type);
    assert.equal(types.filter((t) => t === 'mkSn').length, 1);
    assert.equal(types.filter((t) => t === 'mkRv').length, 0);
    const iSn = types.indexOf('mkSn');
    assert.ok(iSn > 0 && iSn < types.length - 1);
  });

  test('chunk names obey PNG property bits: ancillary, private, reserved-uppercase, safe-to-copy', () => {
    for (const name of ['mkSn', 'mkLb', 'mkRv']) {
      assert.ok(name.charCodeAt(0) & 0x20, 'ancillary');
      assert.ok(name.charCodeAt(1) & 0x20, 'private');
      assert.equal(name.charCodeAt(2) & 0x20, 0, 'reserved bit');
      assert.ok(name.charCodeAt(3) & 0x20, 'safe-to-copy');
    }
  });

  test('mkSn = "MKT1" + u8 version + SHA-256(raw) + deflate(raw); raw = 4 varint-length sections', () => {
    const sn = parseChunks(bytes).find((c) => c.type === 'mkSn');
    const { magic, version, hash, raw } = splitMkSn(sn.data);
    assert.equal(magic, 'MKT1');
    assert.equal(version, 1);
    assert.deepEqual([...hash], [...sha256(raw)]);
    const sections = splitRawBody(raw);
    assert.equal(sections.length, 4);
    const meta = JSON.parse(fromU8(sections[0]));
    assert.equal(meta.v, 1);
    assert.equal(meta.sid, session.meta.sid);
    assert.equal(meta.exam, 'CAT');
    assert.ok(Array.isArray(meta.strings));
    assert.deepEqual(meta.strings, session.meta.strings);
    const qs = JSON.parse(fromU8(sections[1]));
    assert.equal(qs.length, session.questions.length);
    assert.deepEqual(qs.map((q) => q.final), session.questions.map((q) => q.final));
    // events: u8 type, varint dt (since previous event), varint q, varint arg
    // SPEC §7: q stored as q+1 (0 = none), arg stored as arg+1 (0 = null)
    assert.deepEqual(parseEventsSection(sections[2]), session.events.map((e) => ({ ...e, q: (Number.isInteger(e.q) && e.q >= 0 ? e.q + 1 : 0), arg: (e.arg == null ? 0 : e.arg + 1) })));
    // cursor: varint dt, zigzag dx, zigzag dy, first delta from (0,0)
    assert.deepEqual(parseCursorSection(sections[3]), session.cursor);
  });

  test('pixel core: MKP1 + u32 length + u32 CRC32 present in RGB pixel bytes', (t) => {
    const p = decodePixels(bytes);
    if (!p.rgb) { t.skip(`pixel format bitDepth=${p.bitDepth} colorType=${p.colorType} not decodable by test helper`); return; }
    const at = indexOfBytes(p.rgb, [0x4d, 0x4b, 0x50, 0x31]);
    assert.ok(at >= 0, 'MKP1 magic not found in pixel RGB bytes');
    const dv = new DataView(p.rgb.buffer, p.rgb.byteOffset + at + 4, 8);
    // Endianness not stated in SPEC; accept big-endian (PNG convention) or little-endian.
    const ok = [false, true].some((le) => {
      const len = dv.getUint32(0, le), crc = dv.getUint32(4, le);
      if (at + 12 + len > p.rgb.length) return false;
      return crc32(p.rgb.subarray(at + 12, at + 12 + len)) === crc;
    });
    assert.ok(ok, 'core length/CRC32 does not match payload');
    // "bottom strip": core should start in the lower half of the image
    assert.ok(at >= (p.rgb.length / 2), 'core is expected in the bottom strip');
  });

  test('decode of a fresh session: level full, kind session, no errors, verifyFailed not set', async () => {
    const d = await decode(bytes);
    assert.equal(d.level, 'full');
    assert.equal(d.kind, 'session');
    assert.deepEqual(d.errors, []);
    assert.ok(!d.meta.verifyFailed);
  });
});

describe('round-trip of every field', async () => {
  test('meta, questions, events, cursor round-trip exactly (CAT QA)', async () => {
    const { session } = makeSection({ seed: 21, cursorSamples: 500 });
    const d = await decode(await encodeSession(session));
    for (const [k, v] of Object.entries(session.meta)) assert.deepEqual(d.meta[k], v, `meta.${k}`);
    assert.equal(d.questions.length, session.questions.length);
    session.questions.forEach((q, n) => {
      for (const [k, v] of Object.entries(q)) assert.deepEqual(d.questions[n][k], v, `q${n}.${k}`);
    });
    assert.deepEqual(d.events, session.events);
    assert.deepEqual(d.cursor, session.cursor);
    assert.deepEqual(d.labels, []);
  });

  test('GMAT DI (5 options) round-trips', async () => {
    const { session } = makeGmatDI({ seed: 22 });
    const d = await decode(await encodeSession(session));
    assert.equal(d.meta.exam, 'GMAT');
    assert.equal(d.questions.length, 20);
    assert.deepEqual(d.questions.map((q) => q.options.length), Array(20).fill(5));
    assert.deepEqual(d.events, session.events);
  });

  test('accepts a Node Buffer (Uint8Array subclass) as input to decode', async () => {
    const { session } = makeSection({ seed: 23 });
    const bytes = await encodeSession(session);
    const d = await decode(Buffer.from(bytes));
    assert.equal(d.level, 'full');
  });

  test('missing meta.sid -> a UUIDv4 is generated; two encodes get different sids', async () => {
    const a = makeSection({ seed: 24 }).session;
    delete a.meta.sid;
    const b = structuredClone(a);
    const da = await decode(await encodeSession(a));
    const db = await decode(await encodeSession(b));
    assert.match(da.meta.sid, UUID_V4_RE);
    assert.match(db.meta.sid, UUID_V4_RE);
    assert.notEqual(da.meta.sid, db.meta.sid);
  });

  test('varint handles dt values beyond 2^31 ms and large args (no 32-bit overflow)', async () => {
    const big = 2 ** 31 + 1000;
    const events = [ev(0, EVT.Q_ENTER, 0), ev(big, EVT.PAUSE, 0, 2 ** 31 / 1000 | 0), ev(big + 5, EVT.Q_LEAVE, 0), ev(big + 5, EVT.SCROLL, 0, 100)];
    const s = { meta: baseMeta({ durationMs: big + 5 }), questions: [question(0)], events, cursor: [{ t: 0, x: 10000, y: 0 }, { t: big, x: 0, y: 10000 }] };
    const d = await decode(await encodeSession(s));
    assert.deepEqual(d.events, events);
    assert.deepEqual(d.cursor, s.cursor);
  });

  test('huge cursor stream: 100,000 samples round-trip exactly, file stays compact', async () => {
    const { session } = makeSection({ seed: 25, cursorSamples: 0 });
    session.cursor = cursorWalk(rng(99), 100_000);
    const bytes = await encodeSession(session);
    assert.ok(bytes.length < 1_500_000, `PNG is ${bytes.length} bytes for 100k cursor samples`);
    const d = await decode(bytes);
    assert.equal(d.level, 'full');
    assert.equal(d.cursor.length, 100_000);
    assert.deepEqual(d.cursor, session.cursor);
  });
});

describe('fileName (SPEC §2 file naming)', () => {
  const NAME_RE = /^MockTracker\/(\d{4})\/(\d{2})\/(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})_([A-Za-z0-9._-]+)\.png$/;

  function candidateStamps(meta) {
    // Ambiguity: start vs end time, UTC vs local, sign of tzOffsetMin. Accept any.
    const out = new Set();
    const base = Date.parse(meta.startUtc);
    for (const t of [base, base + (meta.durationMs || 0)]) {
      for (const off of [0, meta.tzOffsetMin || 0, -(meta.tzOffsetMin || 0)]) {
        const iso = new Date(t + off * 60000).toISOString();
        out.add(`${iso.slice(0, 4)}/${iso.slice(5, 7)}/${iso.slice(0, 10)}_${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`);
      }
    }
    return out;
  }

  test('format, folder matches date, ends with sid first 8, contains exam', async () => {
    const meta = baseMeta({ durationMs: 40 * 60000 });
    const name = await fileName(meta);
    const m = name.match(NAME_RE);
    assert.ok(m, `bad name: ${name}`);
    assert.equal(m[1], m[3]);
    assert.equal(m[2], m[4]);
    const stamp = `${m[1]}/${m[2]}/${m[3]}-${m[4]}-${m[5]}_${m[6]}${m[7]}${m[8]}`;
    assert.ok(candidateStamps(meta).has(stamp), `timestamp ${stamp} not derived from startUtc`);
    assert.ok(name.endsWith(`_${meta.sid.slice(0, 8)}.png`));
    assert.ok(name.includes('_CAT_'));
    assert.ok(name.includes('VARC'));
  });

  test('hostile/long/unicode parts: only allowed chars, each part <= 24, no path traversal', async () => {
    const meta = baseMeta({
      platform: 'www.some-very-long-provider-hostname.example.co.in',
      mock: '../../Windows/System32 <SimCAT> "Full" Mock #12 मॉक ₹ ' + 'x'.repeat(200),
      section: 'Verbal Ability & Reading Comprehension / Part 1',
      durationMs: 1000,
    });
    const name = await fileName(meta);
    const parts = name.split('/');
    assert.equal(parts.length, 4, `path must be MockTracker/YYYY/MM/file: ${name}`);
    const base = parts[3];
    assert.match(base, /^[A-Za-z0-9._-]+$/);
    assert.ok(!base.startsWith('.'));
    assert.ok(base.endsWith(`_${meta.sid.slice(0, 8)}.png`));
    // 17 (date_time) + 5 underscores + 4 parts * 24 + 8 (sid) + 4 (.png)
    assert.ok(base.length <= 17 + 5 + 4 * 24 + 8 + 4, `too long (${base.length}): ${base}`);
    assert.ok(!base.includes('x'.repeat(25)), 'part not truncated to 24 chars');
  });

  test('null/undefined meta parts still give a valid file name', async () => {
    const meta = baseMeta({ mock: undefined, section: null, platform: '' });
    const name = await fileName(meta);
    assert.match(name, /^MockTracker\/\d{4}\/\d{2}\/[A-Za-z0-9._-]+\.png$/);
  });

  test('scenario 7: two sessions ending in the same second -> two different files', async () => {
    const a = makeSection({ seed: 71, section: 'DILR' }).session;
    const b = structuredClone(a);
    b.meta.sid = '9a7c5e3b-1d2f-4a6b-9c8d-7e6f5a4b3c2d';
    b.meta.section = 'DILR'; // identical everything except sid
    const na = await fileName(a.meta), nb = await fileName(b.meta);
    assert.notEqual(na, nb);
    const ba = await encodeSession(a), bb = await encodeSession(b);
    const [da, db] = [await decode(ba), await decode(bb)];
    assert.equal(da.meta.sid, a.meta.sid);
    assert.equal(db.meta.sid, b.meta.sid);
    // and with genuinely different sections ending the same second
    const c = structuredClone(a);
    c.meta.sid = 'c0ffee00-1111-4222-8333-444455556666';
    c.meta.section = 'QA';
    assert.notEqual(await fileName(c.meta), na);
  });
});
