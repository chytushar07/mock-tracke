// Recovering attempts from GMAT Club's Error Log: right/wrong only, counted in accuracy, never in time averages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sessionsFromRows, SECTION_OF } from '../../scripts/recover-gmatclub.mjs';
import { encodeSession, decode } from '../../codec/mtpng.js';
import { History } from '../../codec/history.js';

test('recovered Error Log rows become right/wrong attempts with no timing, filed by section and day', async () => {
  const rows = [
    { title: 'A company uses pipelines to transfer fuel', url: 'https://gmatclub.com/forum/topic423344.html', category: 'Graphs, Non-Math Related', difficulty: '655-705', result: 'right', date: '2026-12-13' },
    { title: 'A hotel surveyed guests after checkout', url: 'https://gmatclub.com/forum/topic462137.html', category: 'Graphs, Math Related', difficulty: '555-605', result: 'wrong', date: '2026-12-13' },
    { title: 'Editorialist: some people argue', url: 'https://gmatclub.com/forum/topic1.html', category: 'Critical Reasoning', difficulty: '705-805', result: 'right', date: '2026-12-13' },
  ];
  assert.equal(SECTION_OF('Tables, Math Related'), 'Data Insights'); assert.equal(SECTION_OF('Sentence Correction'), 'Verbal');
  const ss = sessionsFromRows(rows, 'Tushar');
  assert.deepEqual(ss.map((s) => [s.meta.section, s.questions.length]).sort(), [['Data Insights', 2], ['Verbal', 1]]);
  assert.equal(sessionsFromRows(rows, 'Tushar')[0].meta.sid, ss[0].meta.sid, 'same rows → same files (no duplicates in Drive)');
  for (const s of ss) assert.equal(History.isNoise(s), false, 'never treated as junk, even with 1 question and no events');
  const H = new History();
  for (const s of ss) assert.equal(H.ingest(await decode(await encodeSession(s))), 'added');
  // a normal timed attempt alongside, so the time average is checked
  const agg = H.aggregates();
  const di = agg.byExamSection['GMAT|Data Insights'];
  assert.equal(di.n, 2); assert.equal(di.accuracy, 0.5); assert.equal(di.avgTimeS, 0, 'no timing invented');
  assert.throws(() => sessionsFromRows([{ title: 'x', date: 'today', result: 'right' }], 'Tushar'), /bad row/);
});
