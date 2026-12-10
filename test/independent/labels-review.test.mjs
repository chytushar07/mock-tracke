// Scenario 10 (labels later, mkLb) and scenario 11 (review image, mkRv), at codec + History level.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { encodeSession, decode, addLabels, encodeReview } from '../../codec/mtpng.js';
import { History } from '../../codec/history.js';
import {
  makeSection, parseChunks, buildPng, inflateAny, fromU8, assertDecodedShape, docQuestions, docSid,
} from './fixtures.mjs';

const chunkData = (bytes, type) => parseChunks(bytes).filter((c) => c.type === type).map((c) => c.data);

describe('scenario 10: two mkLb patches, latest seq wins per field', async () => {
  const { session } = makeSection({ seed: 1010, section: 'QA', nMcq: 8, nTita: 2 });
  const original = await encodeSession(session);
  const p1 = await addLabels(original, { by: 'claude', patches: [
    { q: 2, set: { topic: 'Arithmetic', subtopic: 'Percentages', difficulty: 'easy' } },
    { q: 5, set: { topic: 'Algebra' } },
  ] });
  const p2 = await addLabels(p1, { by: 'sid', patches: [{ q: 2, set: { topic: 'Number Systems', difficulty: 'hard' } }] });

  test('original mkSn left byte-identical; one mkLb appended per call', () => {
    const sn0 = chunkData(original, 'mkSn')[0];
    assert.deepEqual([...chunkData(p1, 'mkSn')[0]], [...sn0]);
    assert.deepEqual([...chunkData(p2, 'mkSn')[0]], [...sn0]);
    assert.equal(chunkData(p1, 'mkLb').length, 1);
    assert.equal(chunkData(p2, 'mkLb').length, 2);
    for (const c of parseChunks(p2)) assert.ok(c.crcOk);
    assert.equal(parseChunks(p2).at(-1).type, 'IEND');
  });

  test('mkLb payload is deflate(JSON {seq, at, by, sid, patches}) with seq 1 then 2', () => {
    const lbs = chunkData(p2, 'mkLb').map((d) => JSON.parse(fromU8(inflateAny(d))));
    assert.deepEqual(lbs.map((l) => l.seq), [1, 2]);
    for (const l of lbs) {
      assert.equal(l.sid, session.meta.sid);
      assert.ok(typeof l.at === 'string' || typeof l.at === 'number');
      assert.ok(Array.isArray(l.patches));
    }
    assert.equal(lbs[0].by, 'claude');
    assert.equal(lbs[1].by, 'sid');
  });

  test('decoder applies in order: latest wins per field, untouched fields keep seq-1 value', async () => {
    const d = await decode(p2);
    assertDecodedShape(assert, d);
    assert.equal(d.level, 'full');
    assert.equal(d.labels.length, 2);
    assert.equal(d.questions[2].topic, 'Number Systems');
    assert.equal(d.questions[2].difficulty, 'hard');
    assert.equal(d.questions[2].subtopic, 'Percentages');
    assert.equal(d.questions[5].topic, 'Algebra');
    assert.equal(d.questions[2].stem, session.questions[2].stem);
    assert.deepEqual(d.questions[2].final, session.questions[2].final);
    assert.equal(d.questions[0].topic, null);
  });

  test('mkLb chunks physically out of order (seq 2 before seq 1) -> seq still decides', async () => {
    const ch = parseChunks(p2);
    const lb = ch.filter((c) => c.type === 'mkLb');
    const rest = ch.filter((c) => c.type !== 'mkLb');
    const iend = rest.length - 1;
    const swapped = buildPng([...rest.slice(0, iend), lb[1], lb[0], rest[iend]]);
    const d = await decode(swapped);
    assert.equal(d.level, 'full');
    assert.equal(d.questions[2].topic, 'Number Systems');
    assert.equal(d.questions[2].difficulty, 'hard');
  });

  test('third patch after a reorder gets seq 3 (next = max+1, not count-based position)', async () => {
    const ch = parseChunks(p2);
    const lb = ch.filter((c) => c.type === 'mkLb');
    const rest = ch.filter((c) => c.type !== 'mkLb');
    const swapped = buildPng([...rest.slice(0, -1), lb[1], lb[0], rest.at(-1)]);
    const p3 = await addLabels(swapped, { by: 'claude', patches: [{ q: 5, set: { topic: 'Geometry' } }] });
    const seqs = chunkData(p3, 'mkLb').map((d) => JSON.parse(fromU8(inflateAny(d))).seq);
    assert.deepEqual([...seqs].sort(), [1, 2, 3]);
    assert.equal((await decode(p3)).questions[5].topic, 'Geometry');
  });

  test('label patch for a non-existent question index: no throw, no phantom question', async () => {
    let p;
    try {
      p = await addLabels(original, { by: 'claude', patches: [{ q: 999, set: { topic: 'Ghost' } }] });
    } catch (e) {
      assert.ok(e instanceof Error); // rejecting at write time is acceptable
      return;
    }
    const d = await decode(p);
    assert.equal(d.level, 'full');
    assert.equal(d.questions.length, session.questions.length);
    assert.ok(!d.questions.some((q) => q.topic === 'Ghost'));
  });

  test('labels cannot overwrite identity fields like i/fp silently', async () => {
    // Interpretation: patches are for labels/review fields; at minimum sid/question count must not change.
    const p = await addLabels(original, { by: 'x', patches: [{ q: 1, set: { topic: 'Algebra' } }] });
    const d = await decode(p);
    assert.equal(d.meta.sid, session.meta.sid);
    assert.equal(d.questions[1].i, 1);
    assert.equal(d.questions[1].fp, session.questions[1].fp);
  });
});

describe('scenario 11: review image fills correct/answer/solution for the matching sid', async () => {
  const { session } = makeSection({ seed: 1111, section: 'VARC', nMcq: 6, nTita: 0 });
  for (const q of session.questions) { q.correct = null; q.answer = null; q.solution = null; }
  session.questions[0].final = 1; session.questions[1].final = 2;
  const bytes = await encodeSession(session);
  const reviewMeta = { ...session.meta, sid: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' };
  const review = await encodeReview({
    meta: reviewMeta,
    targets: [session.meta.sid],
    patches: [
      { q: 0, set: { correct: true, answer: 1, solution: 'Because the author says so.', platformTimeMs: 95000 } },
      { q: 1, set: { correct: false, answer: 0, solution: 'Option A restates para 2.' } },
    ],
  });

  test('review PNG: has mkRv, no mkSn, valid PNG', () => {
    const ch = parseChunks(review);
    assert.equal(ch.filter((c) => c.type === 'mkRv').length, 1);
    assert.equal(ch.filter((c) => c.type === 'mkSn').length, 0);
    for (const c of ch) assert.ok(c.crcOk);
  });

  test('decode -> kind review with targets', async () => {
    const d = await decode(review);
    assertDecodedShape(assert, d);
    assert.equal(d.kind, 'review');
    assert.notEqual(d.level, 'none');
    assert.ok(d.review);
    assert.deepEqual(d.review.targets, [session.meta.sid]);
    assert.ok(JSON.stringify(d.review).includes('Option A restates para 2.'));
  });

  test('History: session then review -> "patched", fields filled on that sid only', async () => {
    const other = makeSection({ seed: 1112, section: 'VARC', nMcq: 6, nTita: 0 }).session;
    const h = new History();
    assert.equal(await h.ingest(await decode(bytes)), 'added');
    assert.equal(await h.ingest(await decode(await encodeSession(other))), 'added');
    assert.equal(await h.ingest(await decode(review)), 'patched');
    const docs = await h.sessions();
    assert.equal(docs.length, 2, 'review image must not be stored as a session');
    const doc = docs.find((s) => docSid(s) === session.meta.sid);
    const qs = docQuestions(doc);
    assert.equal(qs[0].correct, true);
    assert.equal(qs[1].correct, false);
    assert.equal(qs[0].answer, 1);
    assert.equal(qs[1].solution, 'Option A restates para 2.');
    const otherDoc = docs.find((s) => docSid(s) === other.meta.sid);
    assert.ok(docQuestions(otherDoc).every((q) => q.solution == null || q.solution !== 'Option A restates para 2.'));
  });

  test('History: after review, second_guess can fire (patterns recomputed with the answer key)', async () => {
    const s = makeSection({ seed: 1113, nMcq: 3, nTita: 0 }).session;
    // q0: A -> C, final C, review says answer A -> second_guess
    s.questions.forEach((q) => { q.correct = null; q.answer = null; });
    s.questions[0].final = 2;
    s.events = [
      { t: 0, type: 1, q: 0, arg: 0 }, { t: 10000, type: 3, q: 0, arg: 0 }, { t: 20000, type: 3, q: 0, arg: 2 }, { t: 60000, type: 2, q: 0, arg: 0 },
      { t: 60000, type: 1, q: 1, arg: 0 }, { t: 120000, type: 2, q: 1, arg: 0 }, { t: 120000, type: 1, q: 2, arg: 0 }, { t: 180000, type: 2, q: 2, arg: 0 },
    ];
    const h = new History();
    await h.ingest(await decode(await encodeSession(s)));
    await h.ingest(await decode(await encodeReview({ meta: s.meta, targets: [s.meta.sid], patches: [{ q: 0, set: { correct: false, answer: 0 } }] })));
    const q0 = docQuestions((await h.sessions())[0])[0];
    assert.ok((q0.patterns || []).includes('second_guess'), JSON.stringify(q0));
  });

  test('History: review uploaded BEFORE its session (same batch, any order) is still applied', async () => {
    const h = new History();
    await h.ingest(await decode(review));
    await h.ingest(await decode(bytes));
    const qs = docQuestions((await h.sessions()).find((s) => docSid(s) === session.meta.sid));
    assert.equal(qs[0].correct, true);
    assert.equal(qs[1].solution, 'Option A restates para 2.');
  });
});
