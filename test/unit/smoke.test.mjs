import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeSession, decode, addLabels, stripPrivateChunks, fileName, encodeReview, EV } from '../../codec/mtpng.js';
import { computeMetrics } from '../../codec/metrics.js';
import { History } from '../../codec/history.js';

const S = () => ({
  meta: { exam: 'CAT', platform: 'www.imsindia.com', mock: 'SimCAT 07', section: 'VARC', startUtc: '2026-12-10T14:00:00Z', tzOffsetMin: 330, durationMs: 300000, strings: ['42'] },
  questions: [
    { i: 0, label: '1', fp: 'aa', stem: 'If ₹500 √2 π नमस्ते', options: ['A', 'B', 'C', 'D'], type: 'mcq', final: 3, answer: 2 },
    { i: 1, label: '2', fp: 'bb', stem: 'TITA', type: 'tita', final: '42', answer: '42' },
    { i: 2, label: '3', fp: 'cc', stem: 'skip', type: 'mcq', final: null },
  ],
  events: [
    { t: 0, type: EV.Q_ENTER, q: 0 }, { t: 20000, type: EV.SELECT, q: 0, arg: 0 }, { t: 30000, type: EV.SELECT, q: 0, arg: 2 },
    { t: 40000, type: EV.SELECT, q: 0, arg: 1 }, { t: 50000, type: EV.SELECT, q: 0, arg: 2 }, { t: 55000, type: EV.CLEAR, q: 0 },
    { t: 60000, type: EV.SELECT, q: 0, arg: 3 }, { t: 70000, type: EV.Q_LEAVE, q: 0 },
    { t: 70000, type: EV.Q_ENTER, q: 1 }, { t: 80000, type: EV.TEXT, q: 1, arg: 0 }, { t: 2500000, type: EV.PAUSE, q: 1, arg: 2400 },
    { t: 2520000, type: EV.Q_LEAVE, q: 1 }, { t: 2520000, type: EV.Q_ENTER, q: 2 }, { t: 2530000, type: EV.SUBMIT, q: 2 },
  ],
  cursor: Array.from({ length: 1000 }, (_, k) => ({ t: k * 50, x: (k * 37) % 10000, y: (k * 91) % 10000 })),
});

test('round trip + metrics', async () => {
  const png = await encodeSession(S());
  const d = await decode(png);
  assert.equal(d.level, 'full'); assert.equal(d.questions.length, 3);
  assert.equal(d.questions[0].stem, 'If ₹500 √2 π नमस्ते');
  assert.equal(d.cursor.length, 1000); assert.deepEqual(d.cursor[999], { t: 999 * 50, x: (999 * 37) % 10000, y: (999 * 91) % 10000 });
  const m = computeMetrics(d);
  assert.equal(m[0].changes, 5); assert.deepEqual(m[0].trail, [0, 2, 1, 2, null, 3]);
  assert.ok(m[0].patterns.includes('second_guess')); assert.equal(m[0].readMs, 20000);
  assert.equal(m[1].timeMs, 2450000 - 2400000); assert.equal(m[1].correct, true);
  assert.ok(m[2].patterns.includes('unattempted'));
  console.log('bytes', png.length);
});
test('strip -> core, corrupt -> core, labels', async () => {
  const png = await encodeSession(S());
  const c = await decode(stripPrivateChunks(png)); assert.equal(c.level, 'core'); assert.equal(c.questions[1].timeMs, 50000);
  const bad = png.slice(); const d0 = await decode(png); bad[bad.length - 40] ^= 0xff;
  const b = await decode(bad); assert.equal(b.level, 'core'); assert.ok(b.errors.length);
  let l = await addLabels(png, { by: 't', patches: [{ q: 0, set: { topic: 'RC' } }] });
  l = await addLabels(l, { by: 't', patches: [{ q: 0, set: { topic: 'Para jumble' } }] });
  const dl = await decode(l); assert.equal(dl.questions[0].topic, 'Para jumble'); assert.equal(dl.labels.length, 2);
  assert.match(fileName(d0.meta), /^MockTracker\/2026\/12\/2026-12-10_193000_CAT_imsindia.com_SimCAT-07_VARC_[0-9a-f]{8}\.png$/);
  assert.equal((await decode(new Uint8Array([1, 2, 3]))).errors[0].code, 'NOT_PNG');
});
test('history + review + dedupe', async () => {
  const h = new History(); const s = S(); s.questions[0].answer = null; s.questions[0].correct = null;
  const d = await decode(await encodeSession(s));
  assert.equal(h.ingest(d), 'added'); assert.equal(h.ingest(d), 'duplicate');
  const rv = await decode(await encodeReview({ meta: { exam: 'CAT' }, targets: [d.meta.sid], patches: [{ q: 0, set: { answer: 3 } }] }));
  assert.equal(h.ingest(rv), 'patched');
  assert.equal(h.sessions()[0].metrics[0].correct, true);
  const inp = h.reportInput(); assert.ok(JSON.stringify(inp).length < 100000);
  const h2 = History.fromJSON(JSON.parse(JSON.stringify(h))); assert.equal(h2.sessions().length, 1);
});
