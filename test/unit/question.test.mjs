import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeQuestion, decode, fileName } from '../../codec/mtpng.js';

test('question image: screenshot picture + all data inside, round trip', async () => {
  const w = 400, h = 200, rgb = new Uint8Array(w * h * 3).fill(250);
  for (let x = 50; x < 150; x++) for (let y = 50; y < 100; y++) rgb.set([200, 30, 60], (y * w + x) * 3);
  const data = { meta: { sid: 'abc-123', exam: 'GMAT', platform: 'gmatclub.com', section: 'Verbal', startUtc: '2026-12-11T00:03:00Z', tzOffsetMin: 330 }, i: 4,
    question: { label: '5', stem: 'Editorialist: Some people argue… √2 ₹', options: ['A', 'B', 'C', 'D', 'E'], answer: 3, topic: 'Critical Reasoning', subtopic: 'Assumption', difficulty: 'hard' },
    metrics: { timeMs: 74000, readMs: 44000, trail: [0, 3], final: 3, correct: true, answer: 3, patterns: [] }, events: [{ t: 0, type: 1, q: 4 }] };
  const png = await encodeQuestion(data, { w, h, rgb });
  const d = await decode(png);
  assert.equal(d.kind, 'question'); assert.equal(d.level, 'full'); assert.deepEqual(d.errors, []);
  assert.equal(d.qdata.qid, 'abc-123:4'); assert.equal(d.qdata.question.stem, data.question.stem); assert.equal(d.qdata.metrics.timeMs, 74000);
  const bad = png.slice(); bad[bad.length - 30] ^= 0xff;
  const b = await decode(bad); assert.notEqual(b.level, 'full'); assert.ok(b.errors.length);
  assert.match(fileName({ ...data.meta, kind: 'question', label: '5', i: 4 }), /^MockTracker\/2026\/12\/questions\/2026-12-11_053300_GMAT_gmatclub.com_Verbal_Q5_abc123-4\.png$/);
  assert.ok(png.length < 60000);
});
test('question image without a screenshot still works', async () => {
  const d = await decode(await encodeQuestion({ meta: { sid: 's' }, i: 0, question: { label: '1' }, metrics: {} }));
  assert.equal(d.kind, 'question'); assert.equal(d.qdata.i, 0);
});
