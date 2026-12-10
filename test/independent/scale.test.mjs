// Scenario 13 (2,000 PNGs decode < 60 s, memory bounded with batches of 25)
// Scenario 17 (report input for a 2,000-session history stays <= ~100 KB JSON, and includes old history).
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { encodeSession, decode } from '../../codec/mtpng.js';
import { computeMetrics } from '../../codec/metrics.js';
import { History } from '../../codec/history.js';
import { makeSection, CAT_TOPICS, GMAT_TOPICS } from './fixtures.mjs';

const N = 2000;
const DAY = 86_400_000;
const LATEST = Date.parse('2026-12-08T04:30:00.000Z');
const SHAPES = [
  { exam: 'CAT', section: 'VARC', platform: 'www.imsindia.com', nMcq: 20, nTita: 4 },
  { exam: 'CAT', section: 'DILR', platform: 'www.time4education.com', nMcq: 14, nTita: 6 },
  { exam: 'CAT', section: 'QA', platform: 'cracku.in', nMcq: 14, nTita: 8 },
  { exam: 'GMAT', section: 'Quantitative Reasoning', platform: 'mba.com', nMcq: 21, nTita: 0, nOptions: 5 },
  { exam: 'GMAT', section: 'Verbal Reasoning', platform: 'e-gmat.com', nMcq: 23, nTita: 0, nOptions: 5 },
  { exam: 'GMAT', section: 'Data Insights', platform: 'targettestprep.com', nMcq: 20, nTita: 0, nOptions: 5 },
];
const OLD_ONLY_TOPIC = 'Venn Diagrams (legacy set)';

let files = [];         // encoded PNG bytes
let oldFps = new Set(); // fingerprints that only occur in sessions > 300 days old
let latestSid;
let decodeMs;
let history;
let heapPeakMB = 0;

describe('scale: 2,000 synthetic section PNGs', { timeout: 20 * 60_000 }, () => {
  before(async () => {
    for (let k = 0; k < N; k++) {
      const shape = SHAPES[k % SHAPES.length];
      // spread over a year, newest last
      const start = new Date(LATEST - (N - 1 - k) * (365 * DAY / N)).toISOString();
      const { session } = makeSection({ seed: 50_000 + k, startUtc: start, cursorSamples: 300, stemWords: 60, mock: `Mock ${Math.floor(k / 3)}`, ...shape });
      const ageDays = (LATEST - Date.parse(start)) / DAY;
      if (ageDays > 300) for (const q of session.questions) oldFps.add(q.fp);
      if (k === N - 1) latestSid = session.meta.sid;
      files.push(await encodeSession(session));
    }
  }, { timeout: 20 * 60_000 });

  test('scenario 13: decode all 2,000 in batches of 25 in < 60 s, memory bounded', async () => {
    history = new History();
    const heap0 = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    let full = 0;
    for (let b = 0; b < files.length; b += 25) {
      const batch = files.slice(b, b + 25);
      const decoded = await Promise.all(batch.map((f) => decode(f)));
      for (const d of decoded) {
        if (d.level === 'full') full++;
        const r = await history.ingest(d);
        assert.equal(r, 'added');
      }
      heapPeakMB = Math.max(heapPeakMB, process.memoryUsage().heapUsed / 2 ** 20);
    }
    decodeMs = performance.now() - t0;
    assert.equal(full, N);
    assert.equal((await history.sessions()).length, N);
    assert.ok(decodeMs < 60_000, `decode+ingest took ${Math.round(decodeMs)} ms`);
    const growthMB = (process.memoryUsage().heapUsed - heap0) / 2 ** 20;
    // History keeps compact docs only (no cursor, no images): ~23 questions * 2,000 sessions.
    assert.ok(growthMB < 400, `heap grew ${growthMB.toFixed(0)} MB during ingest`);
    assert.ok(heapPeakMB < 1024, `heap peak ${heapPeakMB.toFixed(0)} MB`);
  });

  test('decode + computeMetrics over all 2,000 files < 90 s', async () => {
    const t0 = performance.now();
    for (let b = 0; b < files.length; b += 25) {
      for (const f of files.slice(b, b + 25)) {
        const m = await computeMetrics(await decode(f));
        assert.ok(m.length >= 20);
      }
    }
    assert.ok(performance.now() - t0 < 90_000, 'decode + metrics for 2,000 sessions too slow');
  });

  test('History JSON for 2,000 sessions is storable (well under 100 MB)', async () => {
    const json = JSON.stringify(history.toJSON());
    assert.ok(json.length < 100 * 2 ** 20, `history JSON ${json.length} bytes`);
  });

  test('scenario 17: label everything 40 at a time; never re-asked', async () => {
    const all = [...Object.values(CAT_TOPICS), ...Object.values(GMAT_TOPICS)].flat();
    const seen = new Set();
    let rounds = 0;
    for (;;) {
      const batch = await history.unlabeled(40);
      if (!batch.length) break;
      assert.ok(batch.length <= 40);
      for (const x of batch) {
        assert.ok(!seen.has(x.fp), `fp ${x.fp} asked twice`);
        seen.add(x.fp);
      }
      await history.setLabels(batch.map((x, n) => ({
        fp: x.fp,
        topic: oldFps.has(x.fp) && n % 7 === 0 ? OLD_ONLY_TOPIC : all[(x.fp.charCodeAt(0) + n) % all.length],
        subtopic: null,
        difficulty: ['easy', 'medium', 'hard'][n % 3],
      })));
      rounds++;
      assert.ok(rounds < 5000, 'labelling never converges');
    }
    assert.ok(seen.size > 0);
  });

  test('scenario 17: reportInput(latest) <= 100 KB JSON and still reflects year-old history', async () => {
    const t0 = performance.now();
    const ri = await history.reportInput(latestSid);
    const json = JSON.stringify(ri);
    assert.ok(json.length <= 100 * 1024, `reportInput is ${json.length} bytes`);
    assert.ok(json.length / 4 <= 25_000 * 1.05, 'over ~25k tokens');
    assert.ok(json.includes(latestSid), 'latest mock not included');
    assert.ok(json.includes(OLD_ONLY_TOPIC), 'topic seen only >300 days ago missing: report ignores old history');
    assert.ok(performance.now() - t0 < 10_000);
  });

  test('aggregates over 2,000 sessions cover all exams/sections and patterns', async () => {
    const agg = await history.aggregates();
    const es = JSON.stringify(agg.byExamSection);
    for (const s of SHAPES) assert.ok(es.includes(s.section), `missing ${s.section}`);
    assert.ok(JSON.stringify(agg.byPattern).includes('unattempted'));
    assert.ok(agg.trend != null);
  });

  test('reportInput for an older sid also stays under the budget', async () => {
    const docs = await history.sessions();
    const mid = docs[Math.floor(docs.length / 2)];
    const sid = mid.sid ?? mid.meta?.sid;
    const json = JSON.stringify(await history.reportInput(sid));
    assert.ok(json.length <= 100 * 1024);
  });
});
