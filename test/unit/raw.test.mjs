import test from 'node:test';
import assert from 'node:assert/strict';
import { rawPrompt, sessionsFromRaw, screenTimes, leftWith, parseReply } from '../../codec/raw.js';
import { encodeSession, decode } from '../../codec/mtpng.js';
import { History } from '../../codec/history.js';

const T = Date.parse('2026-12-25T12:13:00Z');
const raw = {
  rid: 'r-1', host: 'gmatclub.com', url: 'https://gmatclub.com/gmat-focus-tests/test-1.html', startUtc: new Date(T).toISOString(), endUtc: new Date(T + 200e3).toISOString(), tzOffsetMin: 330,
  screens: [
    { n: 1, t: T, title: 'GMAT Club Test', text: 'Quant section. Click Start.', sel: [] },
    { n: 2, t: T + 10e3, title: 'GMAT Club Test', text: 'If 3x + 5 = 20, what is x? A 3 B 5 C 7', sel: [] },
    { n: 3, t: T + 100e3, title: 'GMAT Club Test', text: 'What is 12% of 250? A 20 B 25 C 30', sel: [] },
    { n: 4, t: T + 190e3, title: 'Results', text: 'Q1 correct, Q2 wrong. Answer: 30', sel: [] },
  ],
  events: [{ t: T + 50e3, n: 2, kind: 'sel', v: '5' }, { t: T + 60e3, n: 2, kind: 'click', v: 'Next' }, { t: T + 150e3, n: 3, kind: 'sel', v: '25' }],
};
const reply = '```json\n' + JSON.stringify({ exam: 'GMAT', mock: 'GMAT Club Tests Quant', questions: [
  { screens: [2], section: 'Quant', label: '1', stem: 'If 3x + 5 = 20, what is x?', options: ['3', '5', '7'], chosenIndex: 1, answerIndex: 1, correct: true },
  { screens: [3], section: 'Quant', label: '2', stem: 'What is 12% of 250?', options: ['20', '25', '30'], chosenIndex: 1, answerIndex: 2, correct: null },
] }) + '\n```';

test('screen times and what was picked on leaving', () => {
  assert.deepEqual(screenTimes(raw), [10, 90, 90, 10]);
  assert.equal(leftWith(raw)[2], '5'); assert.equal(leftWith(raw)[3], '25');
  const p = rawPrompt(raw); assert.match(p, /selectedWhenLeaving/); assert.match(p, /never solve the question yourself/);
});

test("Claude's reply becomes a normal session that the website reads", async () => {
  const [s] = sessionsFromRaw(raw, reply, 'Siddhi');
  assert.equal(s.meta.section, 'Quant'); assert.equal(s.meta.exam, 'GMAT'); assert.equal(s.meta.recoveredFrom, 'record-everything');
  assert.deepEqual(s.questions.map((q) => [q.final, q.answer, q.correct, q.timeMs]), [[1, 1, true, 90000], [1, 2, false, 90000]]);
  assert.equal(sessionsFromRaw(raw, reply, 'Siddhi')[0].meta.sid, s.meta.sid, 'same recording, same file');
  const d = await decode(await encodeSession(s));
  assert.equal(d.level, 'full'); assert.equal(d.questions.length, 2);
  const H = new History(); assert.equal(History.isNoise(d), false); H.ingest(d);
  const rows = [...H.rows()]; assert.deepEqual(rows.map((r) => [r.m.correct, r.m.timeMs]), [[true, 90000], [false, 90000]]);
});

test('a bad reply is refused plainly', () => {
  assert.throws(() => parseReply('sorry, I cannot'), /no JSON/);
  assert.throws(() => parseReply('{"exam":"GMAT"}'), /no questions/);
});
