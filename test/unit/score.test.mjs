import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validScore, projection, causes, timing, snapTotal, GMAT_PACE_S } from '../../codec/score.js';
import { History } from '../../codec/history.js';

const S = (date, total, kind = 'official', extra = {}) => ({ id: date + total, date, kind, total, ...extra });

test('validScore: GMAT Focus scale', () => {
  assert.ok(validScore(S('2026-12-01', 655)).ok);
  assert.ok(validScore(S('2026-12-01', 805, 'other', { q: 90, v: 60, di: 75 })).ok);
  for (const bad of [S('2026-12-01', 850), S('2026-12-01', 650), S('2026-12-01', 195), S('2026-13-40', 655), S('2026-12-01', 655, 'x'), S('2026-12-01', 655, 'official', { q: 91 }), S('2026-12-01', 655, 'official', { v: 80.5 })])
    assert.equal(validScore(bad).ok, false, JSON.stringify(bad));
  assert.equal(validScore(null).ok, false);
});

test('snapTotal rounds to a real score', () => {
  assert.equal(snapTotal(661.7), 665); assert.equal(snapTotal(900), 805); assert.equal(snapTotal(100), 205); assert.equal(snapTotal(655), 655);
});

test('projection: official only, last 3, trend, gap, weakest section', () => {
  assert.equal(projection([S('2026-12-01', 655, 'other')]), null);
  const p = projection([
    S('2026-10-01', 605), S('2026-10-15', 625, 'official', { q: 80, v: 78, di: 75 }), S('2026-11-01', 645),
    S('2026-11-20', 665, 'official', { q: 84, v: 80, di: 79 }), S('2026-12-01', 685), S('2026-12-05', 805, 'other'),
  ], 745);
  assert.equal(p.projected, 665); // mean(645,665,685)
  assert.equal(p.low, 645); assert.equal(p.high, 685); assert.equal(p.n, 5); assert.equal(p.other, 1);
  assert.equal(p.trendPerMock, 20); assert.equal(p.gap, 80); assert.equal(p.weakest, 'di');
  const one = projection([S('2026-12-01', 705)]);
  assert.equal(one.trendPerMock, 0); assert.equal(one.weakest, null); assert.equal(one.gap, 40);
});

test('causes: time beats careless beats concept; unattempted is time', () => {
  const rows = [
    { key: 'T', m: { correct: false, patterns: ['sink'] } },
    { key: 'T', m: { correct: false, patterns: ['rush', 'second_guess'] } },
    { key: 'T', m: { correct: false, patterns: ['second_guess'] } },
    { key: 'T', m: { correct: false, patterns: [] } },
    { key: 'T', m: { correct: null, patterns: ['unattempted'] } },
    { key: 'T', m: { correct: true, patterns: ['sink'] } },
    { key: 'U', m: { correct: null, patterns: [] } },
  ];
  assert.deepEqual(causes(rows), { T: { wrong: 5, concept: 1, time: 3, careless: 1 } });
});

test('timing: pace, over-pace, fast vs slow, sinks, end of section', () => {
  const pace = GMAT_PACE_S.Quant; // ~128.6 s
  const rows = [];
  for (let i = 0; i < 12; i++) {
    const slow = i === 3 || i === 4; const end = i >= 7;
    rows.push({ key: 'GMAT|Quant', sid: 'a', i, nInSession: 12, m: { timeMs: (slow ? 250 : 100) * 1000, correct: end ? false : true, patterns: slow ? ['sink'] : [] } });
  }
  rows.push({ key: 'CAT|QA', sid: 'b', i: 0, nInSession: 1, m: { timeMs: 60000, correct: true, patterns: [] } });
  const t = timing(rows);
  const q = t['GMAT|Quant'];
  assert.equal(q.paceS, Math.round(pace)); assert.equal(q.n, 12); assert.equal(q.medianS, 100);
  assert.equal(q.overPace, +(2 / 12).toFixed(3));
  assert.equal(q.fastAcc, +(5 / 10).toFixed(3)); assert.equal(q.slowAcc, 1);
  assert.equal(q.sinks, 2); assert.equal(q.sinkAcc, 1);
  assert.equal(q.endAcc, 0); assert.equal(q.restAcc, 1);
  assert.equal(t['CAT|QA'].paceS, null); assert.equal(t['CAT|QA'].overPace, null); assert.equal(t['CAT|QA'].endAcc, null);
});

test('History keeps scores and target through JSON', () => {
  const h = new History(); h.setScore(S('2026-12-02', 665)); h.setScore(S('2026-12-01', 645)); h.setScore({ ...S('2026-12-02', 665), q: 85 }); h.target = 755;
  const back = History.fromJSON(JSON.parse(JSON.stringify(h.toJSON())));
  assert.deepEqual(back.scores.map((s) => s.total), [645, 665]); assert.equal(back.scores[1].q, 85); assert.equal(back.target, 755);
  back.removeScore('2026-12-01645', '2026-12-12T10:00:00Z'); assert.equal(back.liveScores().length, 1);
  back.mergeScores([{ ...S('2026-12-01', 645), at: '2026-12-11T00:00:00Z' }]); assert.equal(back.liveScores().length, 1, 'an older copy does not undo a delete');
  back.mergeScores([{ ...S('2026-12-01', 655), id: '2026-12-01645', at: '2026-12-13T00:00:00Z' }]); assert.equal(back.liveScores().length, 2, 'a newer edit wins');
  assert.equal(projection(back.scores).n, 2, 'deleted markers never count');
  assert.deepEqual(History.fromJSON({}).scores, []);
});

import { nextSteps } from '../../codec/score.js';
test('nextSteps: top topics by marks lost with their main reason, then timing, then an official test', () => {
  const topics = [
    { section: 'Verbal', topic: 'Sentence Correction · Comparisons', judged: 9, correct: 4, priority: 4, lowData: false, c: { wrong: 5, concept: 4, time: 1, careless: 0 } },
    { section: 'Quant', topic: 'Problem Solving · Arithmetic', judged: 6, correct: 3, priority: 3, lowData: true, c: { wrong: 3, concept: 0, time: 3, careless: 0 } },
    { section: 'Verbal', topic: 'Critical Reasoning · Weaken', judged: 17, correct: 13, priority: 3.5, lowData: false, c: { wrong: 4, concept: 1, time: 0, careless: 3 } },
    { section: 'Verbal', topic: 'One miss', judged: 9, correct: 8, priority: 9, lowData: false, c: { wrong: 1, concept: 1, time: 0, careless: 0 } },
  ];
  const s = nextSteps({ topics, timing: { 'GMAT|Quant': { n: 40, paceS: 129, overPace: 0.1, fastAcc: 0.8, slowAcc: 0.4, endAcc: null, restAcc: null } }, hasOfficial: false, nQuestions: 200 });
  assert.equal(s.length, 3);
  assert.equal(s[0].title, 'Sentence Correction · Comparisons (Verbal): 4 of 9 right'); assert.match(s[0].why, /did not know how to solve/); assert.match(s[0].why, /^Of the 5 you got wrong,/);
  assert.match(s[1].title, /Weaken/); assert.match(s[1].todo, /Keep your first answer/);
  assert.equal(s[2].kind, 'timing'); assert.match(s[2].why, /more than 3:14/); assert.match(s[2].todo, /2:09/);
  const t = nextSteps({ topics: [topics[1]], timing: {}, hasOfficial: false, nQuestions: 200 });
  assert.match(t[0].todo, /timer, aiming for about 2:09/); assert.equal(t[1].kind, 'score');
  assert.deepEqual(nextSteps({ topics: [], timing: {}, hasOfficial: true, nQuestions: 500 }), []);
  assert.deepEqual(nextSteps({ topics: [], timing: {}, hasOfficial: false, nQuestions: 10 }), [], 'too little practice to suggest a test');
});
