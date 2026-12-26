import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { gctSessions, gctSid, completedAt } from '../../codec/gct.js';
import { encodeSession, decode } from '../../codec/mtpng.js';
import { History } from '../../codec/history.js';

const doc = { id: '1234567', title: 'Full Test - Dec 25, 2026', total: 655, completed: 'Dec 26, 2026 12:47 PM', tzOffsetMin: 330, usedMin: 10, url: 'https://gmatclub.com/gmat-focus-tests/results-1234567.html',
  sections: { Quant: [{ n: '1', qid: 'M10-14', topic: 'Probability · Problem Solving', result: 'I', difficulty: 'M', time: '1:10' }, { n: '2', qid: 'M02-37', topic: 'Word problems · Problem Solving', result: 'C', difficulty: 'H', time: '2:39' }],
    'Data Insights': [{ n: '1', qid: 'I12-29', topic: 'Two-Part Analysis Data Insights', result: 'C', difficulty: 'M', time: '2:59' }] } };

test('the time GMAT Club shows is read in its own zone', () => {
  assert.equal(new Date(completedAt('Dec 26, 2026 12:47 PM', 330)).toISOString(), '2026-12-26T07:17:00.000Z');
  assert.equal(new Date(completedAt('Dec 25, 2026 7:20 PM', 330)).toISOString(), '2026-12-25T13:50:00.000Z');
});
test('session ids match the tests rebuilt by hand (SHA-1 of gct|id|section)', async () => {
  const h = crypto.createHash('sha1').update('gct|2424483|Quant').digest('hex');
  assert.equal(await gctSid('2424483', 'Quant'), `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`);
});
test('a results table becomes one readable session per section', async () => {
  const S = await gctSessions(doc, 'Siddhi');
  assert.deepEqual(S.map((s) => [s.meta.section, s.questions.length, s.meta.mock]), [['Quant', 2, 'GMAT Club Tests · full mock 655'], ['Data Insights', 1, 'GMAT Club Tests · full mock 655']]);
  assert.equal(S[0].meta.startUtc, '2026-12-26T07:07:00.000Z', 'starts 10 min (time used) before it was completed');
  const H = new History(); for (const s of S) H.ingest(await decode(await encodeSession(s)));
  const rows = [...H.rows()];
  assert.deepEqual(rows.map((r) => [r.m.correct, r.m.timeMs]), [[false, 70000], [true, 159000], [true, 179000]]);
  assert.equal(H.sessions()[0].questions[0].url, History.gctLink('M10-14'));
  assert.match(History.gctLink('M10-14'), /google\.com\/search\?q=%22M10-14%22/);
});
