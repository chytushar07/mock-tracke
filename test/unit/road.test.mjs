// "Road to 705" (owner, 23 Dec 2026, for Siddhi): section targets, hard-question accuracy, today's mix.
import test from 'node:test';
import assert from 'node:assert/strict';
import { roadView, sumFor, sectionTargets, isHard, hardFrom } from '../../site/src/core/road.js';

const NOW = Date.parse('2026-12-23T18:00:00');
const day = (n, h = 10) => new Date(NOW - n * 86400e3 + (h - 18) * 3600e3).toISOString();
function fakeH(rows, scores = []) {
  return { rows: () => rows, liveScores: () => scores };
}
const row = (section, n, opts = {}) => ({ rec: { meta: { exam: 'GMAT', section, startUtc: day(opts.ago ?? 1) } }, q: { level: opts.level || '605-655', topic: opts.topic }, topic: opts.topic, m: { final: 'A', correct: opts.right ?? true, timeMs: opts.ms ?? 90000 } });

test('section scores needed for a total', () => {
  assert.equal(sumFor(705), 255);
  assert.equal(sumFor(745), 261);
  assert.equal(sumFor(805), 270);
  assert.deepEqual(sectionTargets(255, null), [85, 85, 85]);
  assert.deepEqual(sectionTargets(256, null), [86, 85, 85]);
  // from an official exam Q84 V80 DI78 (242): raise the lowest first until 255
  assert.deepEqual(sectionTargets(255, { Quant: 84, Verbal: 80, 'Data Insights': 78 }), [85, 85, 85]);
  assert.deepEqual(sectionTargets(255, { Quant: 90, Verbal: 82, 'Data Insights': 75 }), [90, 83, 82]);
});

test('hard means GMAT Club level 655 and up', () => {
  assert.equal(isHard({ level: '655-705' }), true);
  assert.equal(isHard({ level: '805+' }), true);
  assert.equal(isHard({ level: '605-655' }), false);
  assert.equal(isHard({ difficulty: 'hard' }), true);
});

test('without an official exam: practice is pushed toward balance; Sentence Correction is left out', () => {
  const rows = [
    ...Array.from({ length: 60 }, (_, i) => row('Verbal', i, { ago: 1 + (i % 5) })),
    ...Array.from({ length: 40 }, (_, i) => row('Verbal', i, { ago: 2, topic: 'Sentence Correction' })),
    ...Array.from({ length: 30 }, (_, i) => row('Quant', i, { ago: 1 + (i % 5), level: '705-805', right: i % 2 === 0 })),
    ...Array.from({ length: 6 }, (_, i) => row('Data Insights', i, { ago: 1 })),
    ...Array.from({ length: 4 }, (_, i) => row('Data Insights', i, { ago: 0 })),
  ];
  const v = roadView(fakeH(rows), { target: 705, now: NOW });
  assert.equal(v.basis, 'balance');
  assert.equal(v.sc14, 40, 'Sentence Correction counted apart');
  assert.equal(v.focus, 'Data Insights', 'the least-practised section is the focus');
  const s = Object.fromEntries(v.sections.map((x) => [x.name, x]));
  assert.ok(s['Data Insights'].goal > s.Quant.goal && s.Quant.goal > s.Verbal.goal, JSON.stringify(v.sections.map((x) => [x.name, x.goal])));
  assert.equal(v.sections.reduce((a, x) => a + x.goal, 0), v.goal, 'the split adds up to the day');
  assert.equal(s['Data Insights'].doneToday, 4);
  assert.equal(s.Quant.hard.judged, 30); assert.equal(Math.round(s.Quant.hard.acc * 100), 50);
});

test('with an official exam: targets and the mix follow the gaps', () => {
  const rows = SECTIONS_ROWS();
  const v = roadView(fakeH(rows, [{ kind: 'official', date: '2026-12-10', total: 655, q: 84, v: 85, di: 78 }]), { target: 705, now: NOW });
  assert.equal(v.basis, 'official');
  const s = Object.fromEntries(v.sections.map((x) => [x.name, x]));
  assert.deepEqual([s.Quant.target, s.Verbal.target, s['Data Insights'].target], [85, 85, 85]);
  assert.equal(s['Data Insights'].gap, 7);
  assert.equal(v.focus, 'Data Insights');
  assert.ok(s['Data Insights'].goal > s.Quant.goal);
  assert.equal(v.daysSinceOfficial, 13);
});
function SECTIONS_ROWS() { return ['Quant', 'Verbal', 'Data Insights'].flatMap((s) => Array.from({ length: 10 }, (_, i) => row(s, i, { ago: 1 + (i % 3) }))); }

test('Road to 805: a perfect 90 in each section, and hard means the 705+ band', () => {
  assert.equal(sumFor(805), 270);
  assert.deepEqual(sectionTargets(270, null), [90, 90, 90]);
  assert.equal(hardFrom(805), 705); assert.equal(hardFrom(705), 655);
  assert.equal(isHard({ level: '655-705' }, 705), false);
  assert.equal(isHard({ level: '705-805' }, 705), true);
  const rows = [row('Quant', 0, { level: '655-705' }), row('Quant', 1, { level: '705-805', right: false })];
  const v = roadView(fakeH(rows), { target: 805, now: NOW });
  assert.equal(v.hardMin, 705);
  assert.equal(v.sections[0].hard.judged, 1, 'only the 705+ question counts');
});

test('without an official exam, the latest mock with section scores sets the gaps', () => {
  const H = fakeH([]); H.liveScores = () => [{ id: 'm', date: '2026-12-25', kind: 'other', provider: 'Mock A', total: 655, q: 86, v: 84, di: 79 }];
  const v = roadView(H, { target: 805, now: NOW });
  assert.equal(v.basis, 'mock');
  assert.equal(v.focus, 'Data Insights', 'DI 79 is furthest from 90');
});
