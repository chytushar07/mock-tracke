// Developer export: a folder of images becomes flat tables with every metric, event, question text and HTML.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
import { encodeSession, encodeQuestion, decode, fileName } from '../../codec/mtpng.js';
import { makeSection } from '../independent/fixtures.mjs';

test('export: attempts, events, sessions and questions with HTML come out of a Drive zip folder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-export-'));
  const { session } = makeSection({ seed: 3, exam: 'CAT', section: 'QA', nMcq: 3, nTita: 1, topicsPreset: true });
  const bytes = await encodeSession(session); const d = await decode(bytes);
  const put = (rel, b) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), b); };
  put(fileName(d.meta).replace(/^MockTracker\//, ''), bytes);
  const q = d.questions[0];
  put(fileName({ ...d.meta, kind: 'question', label: q.label }).replace(/^MockTracker\//, ''), await encodeQuestion({ meta: d.meta, i: q.i, question: q, metrics: {}, html: { question: '<div class="q">What is 2+2?</div>', answer: '<div class="q">What is 2+2? <b>4</b></div>' } }));
  put('2026/12/broken.png', 'not a png');
  put('dashboard-state.json', JSON.stringify({ labels: [[q.fp, { topic: 'Number systems', source: 'user' }]], verdicts: [[q.fp, { verdict: 'agree' }]] }));
  const outDir = path.join(dir, '_export');
  const msg = execFileSync(process.execPath, [new URL('../../scripts/export.mjs', import.meta.url).pathname, dir, outDir], { encoding: 'utf8' });
  assert.match(msg, /1 section\(s\), 4 attempt\(s\), \d+ event\(s\), 1 question image\(s\), 1 skipped/);
  const attempts = fs.readFileSync(path.join(outDir, 'attempts.csv'), 'utf8').trim().split('\n');
  assert.equal(attempts.length, 5);
  assert.match(attempts[0], /timeMs,readMs,visits,changes,trail/);
  assert.match(attempts[1], /Number systems,.*,user,agree,/, 'website topics and answer checks are in the export');
  assert.ok(fs.readFileSync(path.join(outDir, 'events.csv'), 'utf8').split('\n').length > 5);
  const qs = fs.readFileSync(path.join(outDir, 'questions.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(qs[0].html.answer, '<div class="q">What is 2+2? <b>4</b></div>', 'the saved HTML is in the export');
  assert.match(fs.readFileSync(path.join(outDir, 'skipped.txt'), 'utf8'), /broken\.png/);
  fs.rmSync(dir, { recursive: true, force: true });
});
