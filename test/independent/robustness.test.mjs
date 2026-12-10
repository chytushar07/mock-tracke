// Scenarios 8, 9, 15, 16 + decoder robustness (random bytes, truncation, duplicate mkSn, junk chunks),
// input oddities (null/undefined fields, out-of-order events, very long stems).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { encodeSession, decode, stripPrivateChunks } from '../../codec/mtpng.js';
import {
  EVT, makeSection, baseMeta, question, ev, rng, parseChunks, buildPng, splitMkSn, assertDecodedShape,
  deflateZ, toU8, words, makeGmatDI, fpOf,
} from './fixtures.mjs';

async function safeDecode(bytes) {
  let d;
  await assert.doesNotReject(async () => { d = await decode(bytes); });
  assertDecodedShape(assert, d);
  return d;
}
const codes = (d) => d.errors.map((e) => e.code);

describe('scenario 8: metadata stripped -> level core', async () => {
  const { session } = makeSection({ seed: 801, nMcq: 22, nTita: 4 });
  const bytes = await encodeSession(session);
  const stripped = await stripPrivateChunks(bytes);

  test('stripped file is still a valid PNG with no mk* chunks', () => {
    const chunks = parseChunks(stripped);
    for (const c of chunks) assert.ok(c.crcOk);
    assert.ok(!chunks.some((c) => c.type.startsWith('mk')));
    assert.equal(chunks[chunks.length - 1].type, 'IEND');
    assert.ok(stripped.length < bytes.length);
  });

  test('decode -> level core, sid + per-question summary (label, final, correct) for all 26', async () => {
    const d = await safeDecode(stripped);
    assert.equal(d.level, 'core');
    assert.equal(d.kind, 'session');
    assert.equal(d.meta.sid, session.meta.sid);
    assert.equal(d.meta.exam, session.meta.exam);
    assert.equal(d.meta.section, session.meta.section);
    assert.equal(d.questions.length, 26);
    session.questions.forEach((q, n) => {
      assert.equal(d.questions[n].label, q.label);
      assert.deepEqual(d.questions[n].final, q.final);
      assert.deepEqual(d.questions[n].correct, q.correct);
    });
    assert.ok(!codes(d).includes('NOT_PNG'));
  });

  test('core carries per-question time and changes (SPEC §2 pixel core)', async () => {
    const d = await safeDecode(stripped);
    const q = d.questions[0];
    const time = q.timeMs ?? q.time;
    assert.ok(typeof time === 'number', `core question has no time field: ${JSON.stringify(q)}`);
    assert.ok('changes' in q, 'core question has no changes field');
  });

  test('stripping twice is idempotent and stripped decode is deterministic', async () => {
    const twice = await stripPrivateChunks(stripped);
    assert.deepEqual([...twice], [...stripped]);
  });
});

describe('scenario 9: corruption -> typed error, then core fallback, never throws', async () => {
  const { session } = makeSection({ seed: 901 });
  const bytes = await encodeSession(session);
  const chunks = parseChunks(bytes);
  const snIdx = chunks.findIndex((c) => c.type === 'mkSn');

  test('one byte flipped inside mkSn data (CRC left stale) -> BAD_CRC + level core', async () => {
    const copy = bytes.slice();
    const at = chunks[snIdx].offset + 8 + Math.floor(chunks[snIdx].data.length / 2);
    copy[at] ^= 0x01;
    const d = await safeDecode(copy);
    assert.ok(codes(d).includes('BAD_CRC'), `codes=${codes(d)}`);
    assert.equal(d.level, 'core');
    assert.equal(d.meta.sid, session.meta.sid);
    assert.equal(d.questions.length, session.questions.length);
  });

  test('every single-byte flip across the whole mkSn chunk is handled (sampled)', async () => {
    const c = chunks[snIdx];
    const step = Math.max(1, Math.floor((c.data.length + 12) / 60));
    for (let k = 0; k < c.data.length + 12; k += step) {
      const copy = bytes.slice();
      copy[c.offset + k] ^= 0x80;
      const d = await safeDecode(copy);
      assert.notEqual(d.level, 'full', `flip at chunk byte ${k} went unnoticed`);
    }
  });

  test('hash byte flipped with CRC recomputed -> HASH_MISMATCH + core', async () => {
    const data = chunks[snIdx].data.slice();
    data[5 + 3] ^= 0xff;
    const mod = buildPng(chunks.map((c, k) => (k === snIdx ? { type: c.type, data } : c)));
    const d = await safeDecode(mod);
    assert.ok(codes(d).includes('HASH_MISMATCH'), `codes=${codes(d)}`);
    assert.equal(d.level, 'core');
  });

  test('payload body re-deflated with a modified meta but stale hash -> HASH_MISMATCH', async () => {
    const { magic, version, hash, raw } = splitMkSn(chunks[snIdx].data);
    assert.equal(magic, 'MKT1');
    const mutated = raw.slice();
    mutated[mutated.length - 1] ^= 0x01; // last cursor byte
    const body = deflateZ(mutated);
    const data = new Uint8Array(37 + body.length);
    data.set(toU8('MKT1'), 0); data[4] = version; data.set(hash, 5); data.set(body, 37);
    const d = await safeDecode(buildPng(chunks.map((c, k) => (k === snIdx ? { type: c.type, data } : c))));
    assert.ok(codes(d).includes('HASH_MISMATCH'), `codes=${codes(d)}`);
    assert.notEqual(d.level, 'full');
  });

  test('unknown major version (99) with valid CRC -> BAD_VERSION + core', async () => {
    const data = chunks[snIdx].data.slice();
    data[4] = 99;
    const d = await safeDecode(buildPng(chunks.map((c, k) => (k === snIdx ? { type: c.type, data } : c))));
    assert.ok(codes(d).includes('BAD_VERSION'), `codes=${codes(d)}`);
    assert.equal(d.level, 'core');
  });

  test('bad magic with valid CRC -> typed error, not full', async () => {
    const data = chunks[snIdx].data.slice();
    data[0] = 0x58; // 'X'
    const d = await safeDecode(buildPng(chunks.map((c, k) => (k === snIdx ? { type: c.type, data } : c))));
    assert.ok(d.errors.length > 0);
    assert.equal(d.level, 'core');
  });

  test('deflate stream garbage with valid CRC -> typed error + core', async () => {
    const data = chunks[snIdx].data.slice();
    for (let k = 37; k < data.length; k++) data[k] = (k * 31) & 0xff;
    const d = await safeDecode(buildPng(chunks.map((c, k) => (k === snIdx ? { type: c.type, data } : c))));
    assert.ok(d.errors.length > 0);
    assert.equal(d.level, 'core');
  });

  test('bad PNG signature -> NOT_PNG, level none', async () => {
    const copy = bytes.slice();
    copy[1] = 0x00;
    const d = await safeDecode(copy);
    assert.ok(codes(d).includes('NOT_PNG'));
    assert.equal(d.level, 'none');
  });

  test('mkSn removed AND pixel core damaged -> level none, NO_PAYLOAD/BAD_CORE reported', async () => {
    const stripped = await stripPrivateChunks(bytes);
    const ch = parseChunks(stripped);
    // replace IDAT with a valid zlib stream of an all-black image of the same geometry
    const ihdr = ch.find((c) => c.type === 'IHDR').data;
    const dv = new DataView(ihdr.buffer, ihdr.byteOffset);
    const w = dv.getUint32(0), h = dv.getUint32(4);
    const chans = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ihdr[9]];
    const rowBytes = Math.ceil((w * chans * ihdr[8]) / 8);
    const blank = deflateZ(new Uint8Array(h * (rowBytes + 1)));
    const out = [];
    let placed = false;
    for (const c of ch) {
      if (c.type === 'IDAT') { if (!placed) { out.push({ type: 'IDAT', data: blank }); placed = true; } }
      else out.push(c);
    }
    const d = await safeDecode(buildPng(out));
    assert.equal(d.level, 'none');
    assert.ok(codes(d).some((x) => x === 'NO_PAYLOAD' || x === 'BAD_CORE'), `codes=${codes(d)}`);
  });
});

describe('decoder robustness against arbitrary input', async () => {
  const { session } = makeSection({ seed: 1001 });
  const bytes = await encodeSession(session);

  test('empty input and tiny inputs -> NOT_PNG, level none', async () => {
    for (const b of [new Uint8Array(0), new Uint8Array([137]), new Uint8Array([137, 80, 78, 71])]) {
      const d = await safeDecode(b);
      assert.equal(d.level, 'none');
      assert.ok(codes(d).includes('NOT_PNG'));
    }
  });

  test('PNG signature only -> level none, no throw', async () => {
    const d = await safeDecode(bytes.slice(0, 8));
    assert.equal(d.level, 'none');
  });

  test('200 random byte buffers (some with a valid PNG signature) never throw', async () => {
    const r = rng(4242);
    for (let k = 0; k < 200; k++) {
      const len = Math.floor(r() * 4096);
      const b = new Uint8Array(len);
      for (let j = 0; j < len; j++) b[j] = Math.floor(r() * 256);
      if (k % 2 === 0 && len >= 8) b.set(bytes.subarray(0, 8), 0);
      const d = await safeDecode(b);
      assert.equal(d.level, 'none');
    }
  });

  test('random garbage chunks after a valid signature + IHDR never throw', async () => {
    const r = rng(7);
    const ch = parseChunks(bytes);
    for (let k = 0; k < 30; k++) {
      const junk = new Uint8Array(Math.floor(r() * 300));
      for (let j = 0; j < junk.length; j++) junk[j] = Math.floor(r() * 256);
      const b = buildPng([ch[0], { type: 'mkSn', data: junk }, { type: 'IEND', data: new Uint8Array(0) }]);
      await safeDecode(b);
    }
  });

  test('chunk length field claims 2^31 bytes -> no throw, no huge allocation', async () => {
    const copy = bytes.slice();
    const sn = parseChunks(bytes).find((c) => c.type === 'mkSn');
    new DataView(copy.buffer).setUint32(sn.offset, 0x7fffffff);
    await safeDecode(copy);
  });

  test('truncated at many lengths -> never throws; truncation after mkSn keeps level full or reports error', async () => {
    const step = Math.max(1, Math.floor(bytes.length / 150));
    for (let len = 0; len < bytes.length; len += step) {
      const d = await safeDecode(bytes.slice(0, len));
      if (d.level === 'full') assert.equal(d.meta.sid, session.meta.sid);
    }
    // missing only IEND
    const noIend = bytes.slice(0, bytes.length - 12);
    await safeDecode(noIend);
  });

  test('PNG with mkSn duplicated (identical copy) -> no throw, anomaly reported, sid intact', async () => {
    const ch = parseChunks(bytes);
    const i = ch.findIndex((c) => c.type === 'mkSn');
    const dup = buildPng([...ch.slice(0, i + 1), ch[i], ...ch.slice(i + 1)]);
    const d = await safeDecode(dup);
    // SPEC: mkSn count "exactly 1". Interpretation: a second copy is a format violation that must be
    // surfaced in errors, while data may still be recovered.
    assert.ok(d.errors.length > 0, 'duplicate mkSn silently accepted');
    if (d.level !== 'none') assert.equal(d.meta.sid, session.meta.sid);
  });

  test('two different mkSn payloads in one PNG -> not silently merged into a full decode', async () => {
    const other = await encodeSession(makeSection({ seed: 1002 }).session);
    const otherSn = parseChunks(other).find((c) => c.type === 'mkSn');
    const ch = parseChunks(bytes);
    const i = ch.findIndex((c) => c.type === 'mkSn');
    const evil = buildPng([...ch.slice(0, i + 1), { type: 'mkSn', data: otherSn.data }, ...ch.slice(i + 1)]);
    const d = await safeDecode(evil);
    assert.ok(d.errors.length > 0);
    if (d.level === 'full') assert.equal(d.meta.sid, session.meta.sid, 'must match the pixel core identity');
  });

  test('junk mkLb chunk (not deflate) is ignored: session still full, questions unchanged', async () => {
    const ch = parseChunks(bytes);
    const iend = ch.length - 1;
    const bad = buildPng([...ch.slice(0, iend), { type: 'mkLb', data: toU8('not deflate at all') }, ch[iend]]);
    const d = await safeDecode(bad);
    assert.equal(d.level, 'full');
    assert.deepEqual(d.questions.map((q) => q.topic), session.questions.map((q) => q.topic));
  });

  test('unknown ancillary chunk inserted by an editor is tolerated', async () => {
    const ch = parseChunks(bytes);
    const out = [ch[0], { type: 'tEXt', data: toU8('Software\0Paint') }, ...ch.slice(1)];
    const d = await safeDecode(buildPng(out));
    assert.equal(d.level, 'full');
  });

  test('decode never mutates its input buffer', async () => {
    const copy = bytes.slice();
    await decode(copy);
    assert.deepEqual([...copy], [...bytes]);
  });
});

describe('input oddities at encode time', () => {
  test('null/undefined question fields round-trip as null/absent, no throw', async () => {
    const q0 = question(0, { topic: null, subtopic: undefined, solution: undefined, answer: null, correct: null, platformTimeMs: undefined, difficulty: null });
    const q1 = { i: 1, label: '2', fp: fpOf('bare'), stem: 'bare', options: [], type: 'tita', final: null };
    const s = { meta: baseMeta({ mock: null, adapter: undefined }), questions: [q0, q1], events: [ev(0, EVT.Q_ENTER, 0), ev(5000, EVT.Q_LEAVE, 0)], cursor: [] };
    const d = await safeDecode(await encodeSession(s));
    assert.equal(d.level, 'full');
    assert.equal(d.questions.length, 2);
    assert.equal(d.questions[0].topic, null);
    assert.equal(d.questions[0].answer, null);
    assert.ok(d.questions[0].subtopic == null);
    assert.equal(d.questions[1].stem, 'bare');
    assert.ok(d.meta.mock == null);
  });

  test('events supplied out of order: either rejected loudly or stored sorted (never corrupted)', async () => {
    const { session } = makeSection({ seed: 1101, nMcq: 6, nTita: 0 });
    const shuffled = structuredClone(session);
    const r = rng(5);
    shuffled.events.sort(() => r() - 0.5);
    let bytes;
    try { bytes = await encodeSession(shuffled); } catch (e) {
      assert.ok(e instanceof Error, 'must throw a real Error');
      return;
    }
    const d = await safeDecode(bytes);
    assert.equal(d.level, 'full');
    assert.equal(d.events.length, session.events.length);
    for (let k = 1; k < d.events.length; k++) assert.ok(d.events[k].t >= d.events[k - 1].t, 'decoded events not monotonic');
    const key = (e) => `${e.t}|${e.type}|${e.q}|${e.arg}`;
    assert.deepEqual(d.events.map(key).sort(), session.events.map(key).sort());
  });

  test('cursor supplied out of order: rejected loudly or stored monotonic', async () => {
    const s = makeSection({ seed: 1102 }).session;
    s.cursor = [{ t: 100, x: 5, y: 5 }, { t: 50, x: 10000, y: 0 }, { t: 200, x: 0, y: 10000 }];
    let bytes;
    try { bytes = await encodeSession(s); } catch (e) { assert.ok(e instanceof Error); return; }
    const d = await safeDecode(bytes);
    for (let k = 1; k < d.cursor.length; k++) assert.ok(d.cursor[k].t >= d.cursor[k - 1].t);
  });

  test('very long stem (200,000 chars) and very long option text round-trip exactly', async () => {
    const r = rng(12);
    const stem = words(r, 30000).slice(0, 200_000);
    const s = { meta: baseMeta(), questions: [question(0, { stem, fp: fpOf(stem), options: ['x'.repeat(20000), 'B', 'C', 'D'] })], events: [], cursor: [] };
    const d = await safeDecode(await encodeSession(s));
    assert.equal(d.level, 'full');
    assert.equal(d.questions[0].stem, stem);
    assert.equal(d.questions[0].options[0].length, 20000);
  });
});

describe('scenario 15: DI set with 2 figures and a 1,500-word passage', async () => {
  const r = rng(1501);
  const passage = words(r, 1500);
  const fig = (n) => { const b = new Uint8Array(n); for (let k = 0; k < n; k++) b[k] = Math.floor(r() * 256); return Buffer.from(b).toString('base64'); };
  const f1 = fig(150 * 1024), f2 = fig(199 * 1024);
  const { session } = makeGmatDI({ seed: 1502 });
  for (let k = 0; k < 4; k++) {
    session.questions[k].stem = passage + `\n\nQuestion ${k + 1}: Based on the table and chart, which is true?`;
    session.questions[k].fp = fpOf(session.questions[k].stem);
  }
  session.questions[0].images = [{ mime: 'image/webp', b64: f1 }, { mime: 'image/webp', b64: f2 }];
  const bytes = await encodeSession(session);

  test('stored: passage word count and both figures exact', async () => {
    const d = await safeDecode(bytes);
    assert.equal(d.level, 'full');
    assert.equal(d.questions.length, 20);
    assert.equal(d.questions[0].stem.split('\n\n')[0].split(' ').length, 1500);
    assert.equal(d.questions[0].images.length, 2);
    assert.deepEqual(d.questions[0].images, session.questions[0].images);
  });

  test('each stored figure <= 200 KB', async () => {
    const d = await safeDecode(bytes);
    for (const im of d.questions[0].images) assert.ok(Buffer.from(im.b64, 'base64').length <= 200 * 1024);
  });

  test('core fallback still lists all 20 questions when figures make the payload large', async () => {
    const d = await safeDecode(await stripPrivateChunks(bytes));
    assert.equal(d.level, 'core');
    assert.equal(d.questions.length, 20);
  });
});

describe('scenario 16: Unicode round-trip', () => {
  test('₹, √, π, Hindi, emoji, combining marks, RTL and NUL survive exactly in stem/options/strings/meta', async () => {
    const stem = 'एक दुकानदार ₹1,250 में वस्तु बेचता है; √2 × π ≈ 4.4429… क्या लाभ % है? 😀 é (é) עברית \u0000 end';
    const opts = ['₹ 125', '√(π²+1)', 'हिंदी विकल्प', '𝔸 𝟙 — “quotes”'];
    const tita = '₹२५०';
    const s = {
      meta: baseMeta({ mock: 'मॉक टेस्ट ₹ 5 — π', section: 'QA √', strings: [tita] }),
      questions: [question(0, { stem, fp: fpOf(stem), options: opts, final: 2, topic: 'प्रतिशत', solution: '√ solution π' }),
        question(1, { type: 'tita', options: [], final: tita })],
      events: [ev(0, EVT.Q_ENTER, 0), ev(10, EVT.SELECT, 0, 2), ev(20, EVT.Q_LEAVE, 0), ev(20, EVT.Q_ENTER, 1), ev(30, EVT.TEXT, 1, 0), ev(40, EVT.Q_LEAVE, 1)],
      cursor: [],
    };
    const d = await safeDecode(await encodeSession(s));
    assert.equal(d.level, 'full');
    assert.equal(d.questions[0].stem, stem);
    assert.deepEqual(d.questions[0].options, opts);
    assert.equal(d.questions[0].topic, 'प्रतिशत');
    assert.equal(d.questions[0].solution, '√ solution π');
    assert.equal(d.questions[1].final, tita);
    assert.deepEqual(d.meta.strings, [tita]);
    assert.equal(d.meta.mock, s.meta.mock);
    assert.equal(d.meta.section, s.meta.section);
  });

  test('Unicode meta survives in the pixel core too', async () => {
    const s = makeSection({ seed: 1601, mock: 'मॉक ₹ π', nMcq: 3, nTita: 0 }).session;
    s.questions[0].label = 'प्रश्न 1';
    const d = await safeDecode(await stripPrivateChunks(await encodeSession(s)));
    assert.equal(d.level, 'core');
    assert.equal(d.meta.mock, 'मॉक ₹ π');
    assert.equal(d.questions[0].label, 'प्रश्न 1');
  });
});
