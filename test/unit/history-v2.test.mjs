import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeSession, decode, EV } from '../../codec/mtpng.js';
import { History } from '../../codec/history.js';

const passage = 'A long reading passage about monsoon economics. '.repeat(10);
async function sess({ sid, start = '2026-12-01T10:00:00Z', answers, keys, topics = [] }) {
  const questions = answers.map((a, i) => ({ i, label: String(i + 1), fp: `${sid}-fp${i}`, stem: `Q${i} stem text`, options: ['A', 'B', 'C', 'D'], type: 'mcq', final: a, answer: keys[i], passage: i < 2 ? passage : undefined, solution: 'Because.', topic: topics[i] }));
  const events = []; let t = 0;
  answers.forEach((a, i) => { events.push({ t, type: EV.Q_ENTER, q: i }); t += 30000; if (a != null) events.push({ t, type: EV.SELECT, q: i, arg: a }); t += 1000; events.push({ t, type: EV.Q_LEAVE, q: i }); });
  return decode(await encodeSession({ meta: { sid, exam: 'CAT', section: 'QA', startUtc: start }, questions, events, cursor: [] }));
}

test('unlabeled carries set, passage, options, solution; same passage -> same set', async () => {
  const h = new History(); h.ingest(await sess({ sid: 's1', answers: [0, 1, 2], keys: [0, 1, 2] }));
  const u = h.unlabeled(10);
  assert.equal(u.length, 3); assert.ok(u[0].set && u[0].set === u[1].set); assert.equal(u[2].set, null);
  assert.ok(u[0].passage.length <= 300); assert.deepEqual(u[0].options, ['A', 'B', 'C', 'D']); assert.equal(u[0].solution, 'Because.');
});

test('owner labels always win over Claude; low-confidence queue', async () => {
  const h = new History(); h.ingest(await sess({ sid: 's1', answers: [0, 1], keys: [0, 1] }));
  h.setLabels([{ fp: 's1-fp0', topic: 'Algebra', confidence: 0.4 }, { fp: 's1-fp1', topic: 'Geometry', confidence: 0.9 }]);
  assert.deepEqual(h.lowConfidence().map((x) => x.fp), ['s1-fp0']);
  h.setLabels([{ fp: 's1-fp0', topic: 'Number System', source: 'user' }]);
  h.setLabels([{ fp: 's1-fp0', topic: 'Algebra', source: 'claude-strong', confidence: 0.95 }]);
  assert.equal(h.labels.get('s1-fp0').topic, 'Number System');
  assert.equal(h.lowConfidence().length, 0);
});

test('answer-key verification: disputed keys leave accuracy and patterns', async () => {
  const h = new History(); h.ingest(await sess({ sid: 's1', answers: [0, 1, 2, 3], keys: [1, 1, 2, 3] }));
  const tv = h.toVerify(); assert.deepEqual(tv.map((x) => x.fp), ['s1-fp0']); assert.equal(tv[0].key, 1); assert.equal(tv[0].yours, 0);
  const before = h.aggregates().byExamSection['CAT|QA'].accuracy;
  h.setVerdicts([{ fp: 's1-fp0', verdict: 'disagree', confidence: 0.9, claudeAnswer: 0, note: 'Key looks wrong' }]);
  const a = h.aggregates();
  assert.equal(before, 0.75); assert.equal(a.byExamSection['CAT|QA'].accuracy, 1); assert.equal(a.disputed, 1);
  assert.equal(h.toVerify().length, 0);
  h.setVerdicts([{ fp: 's1-fp0', verdict: 'disagree', confidence: 0.5 }]);
  assert.equal(h.aggregates().disputed, 0, 'an unsure disagreement does not change scoring');
});

test('ranking: small samples are shrunk; priority = estimated marks lost', async () => {
  const h = new History();
  // topic X: 1 of 1 wrong (tiny sample), topic Y: 6 of 12 wrong
  h.ingest(await sess({ sid: 'a', answers: [0], keys: [1], topics: ['X'] }));
  h.ingest(await sess({ sid: 'b', answers: Array(12).fill(0), keys: Array.from({ length: 12 }, (_, i) => (i < 6 ? 0 : 1)), topics: Array(12).fill('Y') }));
  const t = h.aggregates().byTopic;
  const X = t['CAT|QA|X'], Y = t['CAT|QA|Y'];
  assert.equal(X.accuracy, 0); assert.ok(X.smoothed > 0.3, 'one question cannot make a topic look hopeless');
  assert.equal(X.lowData, true); assert.equal(Y.lowData, false);
  assert.ok(Y.priority > X.priority, 'the topic losing more marks ranks first');
  const ri = h.reportInput('b');
  assert.equal(ri.history.last30Days.byTopic[0][0], 'CAT|QA|Y');
});

test('toJSON/fromJSON keeps verdicts and label sources', async () => {
  const h = new History(); h.ingest(await sess({ sid: 's1', answers: [0], keys: [1] }));
  h.setLabels([{ fp: 's1-fp0', topic: 'T', source: 'user' }]); h.setVerdicts([{ fp: 's1-fp0', verdict: 'agree' }]);
  const h2 = History.fromJSON(JSON.parse(JSON.stringify(h)));
  assert.equal(h2.labels.get('s1-fp0').source, 'user'); assert.equal(h2.verdicts.get('s1-fp0').verdict, 'agree');
});
