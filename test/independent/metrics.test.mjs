// Persona scenarios 1, 2, 3, 5 and the auto patterns (SPEC §4), through encode -> decode -> computeMetrics.
//
// Interpretations used here (see AMBIGUITIES.md):
//  * question index `i` is the 0-based array index and event `q` refers to `i`.
//  * `t` includes wall-clock time of a sleep gap; the PAUSE event is emitted at resume with arg = gap seconds;
//    timeMs = sum(LEAVE.t - ENTER.t) - sum(PAUSE.arg*1000 for pauses inside that visit).
//  * readMs = t(first SELECT/TEXT) - t(first ENTER); null when never answered.
//  * trail = ordered list of answers (option index for MCQ, string for TITA); CLEAR is not an answer.
//  * changes = number of times the answer moved to a different value after the first selection
//    (CLEAR itself is not counted) = trail.length - 1 when consecutive duplicates are absent.
//  * timeMs is NOT reduced by FOCUS_LOST or IDLE (SPEC subtracts only pauses).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { encodeSession, decode } from '../../codec/mtpng.js';
import { computeMetrics } from '../../codec/metrics.js';
import {
  EVT, baseMeta, question, scriptToEvents, ev, makeSection, byI, sortedPatterns, flatten,
} from './fixtures.mjs';

async function roundTripMetrics(session) {
  const d = await decode(await encodeSession(session));
  assert.equal(d.level, 'full');
  const m = await computeMetrics(d);
  assert.ok(Array.isArray(m));
  return { d, m };
}

const S = 1000;

describe('scenario 1: plain CAT section, 22 MCQ + 4 TITA', async () => {
  // Hand-built so expected values are exact.
  const questions = [];
  const visits = [];
  const strings = ['42', '15', '150', '3.5'];
  const expect = [];
  for (let i = 0; i < 22; i++) {
    const ms = 40 * S + ((i * 7919) % 80) * S;
    const answered = i % 3 !== 2;
    const final = answered ? i % 4 : null;
    const answer = (i * 3) % 4;
    const at = Math.round(ms * 0.6);
    questions.push(question(i, { final, answer, correct: answered ? final === answer : null }));
    visits.push({ q: i, ms, actions: answered ? [{ at, type: EVT.SELECT, arg: final }] : [] });
    expect.push({ timeMs: ms, readMs: answered ? at : null, final, trail: answered ? [final] : [], changes: 0 });
  }
  const tita = [
    { texts: [0], final: '42', answer: '42' },
    { texts: [1, 2], final: '150', answer: '150' },
    { texts: [], final: null, answer: '7' },
    { texts: [3], final: '3.5', answer: '2.5' },
  ];
  tita.forEach((x, k) => {
    const i = 22 + k, ms = 120 * S;
    const actions = x.texts.map((s, j) => ({ at: 30 * S + j * 10 * S, type: EVT.TEXT, arg: s }));
    questions.push(question(i, { type: 'tita', options: [], final: x.final, answer: x.answer, correct: x.final == null ? null : x.final === x.answer }));
    visits.push({ q: i, ms, actions });
    expect.push({ timeMs: ms, readMs: x.texts.length ? 30 * S : null, final: x.final, trail: x.texts.map((s) => strings[s]), changes: Math.max(0, x.texts.length - 1) });
  });
  const { events, end } = scriptToEvents(visits);
  const session = { meta: baseMeta({ section: 'QA', durationMs: end, strings }), questions, events, cursor: [] };
  const { d, m } = await roundTripMetrics(session);

  test('one PNG decodes with all 26 questions', () => {
    assert.equal(d.questions.length, 26);
    assert.equal(m.length, 26);
    assert.deepEqual(d.questions.map((q) => q.i), [...Array(26).keys()]);
  });

  test('finals correct (MCQ index, TITA string) in decoded questions and metrics', () => {
    expect.forEach((e, i) => {
      assert.deepEqual(d.questions[i].final, e.final, `decoded q${i}.final`);
      assert.deepEqual(byI(m, i).final, e.final, `metrics q${i}.final`);
    });
    assert.equal(byI(m, 23).final, '150');
    assert.equal(typeof byI(m, 25).final, 'string');
  });

  test('per-question timeMs exact and sum == section time', () => {
    expect.forEach((e, i) => assert.equal(byI(m, i).timeMs, e.timeMs, `q${i}.timeMs`));
    const sum = m.reduce((a, x) => a + x.timeMs, 0);
    assert.equal(sum, end);
    assert.ok(Math.abs(sum - session.meta.durationMs) <= 0.01 * session.meta.durationMs);
  });

  test('readMs, visits, trail, changes, marked', () => {
    expect.forEach((e, i) => {
      const x = byI(m, i);
      if (e.readMs == null) assert.ok(x.readMs == null, `q${i}.readMs should be null when unanswered, got ${x.readMs}`);
      else assert.equal(x.readMs, e.readMs, `q${i}.readMs`);
      assert.equal(x.visits, 1, `q${i}.visits`);
      assert.deepEqual(x.trail, e.trail, `q${i}.trail`);
      assert.equal(x.changes, e.changes, `q${i}.changes`);
      assert.equal(x.marked, false);
      assert.equal(x.focusLostMs, 0);
      assert.equal(x.idleMs, 0);
    });
  });

  test('skipped questions are unattempted; answered ones are not', () => {
    expect.forEach((e, i) => {
      const has = byI(m, i).patterns.includes('unattempted');
      assert.equal(has, e.final == null, `q${i} unattempted=${has}`);
    });
  });

  test('correct flags carried through', () => {
    assert.equal(byI(m, 22).correct, true);
    assert.equal(byI(m, 25).correct, false);
    assert.equal(byI(m, 24).correct, null);
  });
});

describe('scenario 2: answer churn A->C->B->C, clear, D', async () => {
  const n = 6, ms = 90 * S;
  const questions = [], visits = [];
  for (let i = 0; i < n; i++) {
    if (i === 3) {
      questions.push(question(i, { final: 3, answer: 2, correct: false }));
      visits.push({ q: i, ms, actions: [
        { at: 10 * S, type: EVT.SELECT, arg: 0 }, { at: 20 * S, type: EVT.SELECT, arg: 2 },
        { at: 30 * S, type: EVT.SELECT, arg: 1 }, { at: 40 * S, type: EVT.SELECT, arg: 2 },
        { at: 50 * S, type: EVT.CLEAR }, { at: 60 * S, type: EVT.SELECT, arg: 3 },
      ] });
    } else if (i === 4) {
      // A -> C, correct C: changed to the right answer: NOT second_guess
      questions.push(question(i, { final: 2, answer: 2, correct: true }));
      visits.push({ q: i, ms, actions: [{ at: 10 * S, type: EVT.SELECT, arg: 0 }, { at: 20 * S, type: EVT.SELECT, arg: 2 }] });
    } else if (i === 5) {
      // B -> D, correct A: wrong, but correct never in trail: NOT second_guess
      questions.push(question(i, { final: 3, answer: 0, correct: false }));
      visits.push({ q: i, ms, actions: [{ at: 10 * S, type: EVT.SELECT, arg: 1 }, { at: 20 * S, type: EVT.SELECT, arg: 3 }] });
    } else {
      questions.push(question(i, { final: 1, answer: 1, correct: true }));
      visits.push({ q: i, ms, actions: [{ at: 30 * S, type: EVT.SELECT, arg: 1 }] });
    }
  }
  const { events, end } = scriptToEvents(visits);
  const { d, m } = await roundTripMetrics({ meta: baseMeta({ durationMs: end }), questions, events, cursor: [] });

  test('all SELECT/CLEAR events survive the round-trip in order', () => {
    const q3 = d.events.filter((e) => e.q === 3 && (e.type === EVT.SELECT || e.type === EVT.CLEAR));
    assert.deepEqual(q3.map((e) => [e.type, e.arg]), [[3, 0], [3, 2], [3, 1], [3, 2], [4, 0], [3, 3]]);
  });

  test('trail exact [A,C,B,C,D] and changes == 4 (clear not counted as a change)', () => {
    const x = byI(m, 3);
    assert.deepEqual(x.trail, [0, 2, 1, 2, 3]);
    assert.equal(x.changes, 4);
    assert.equal(x.final, 3);
    assert.equal(x.readMs, 10 * S);
  });

  test('second_guess fires when correct was C and final is D', () => {
    assert.deepEqual(sortedPatterns(byI(m, 3)), ['second_guess']);
  });

  test('second_guess does not fire for a change TO the correct answer, or when correct never chosen', () => {
    assert.equal(byI(m, 4).changes, 1);
    assert.ok(!byI(m, 4).patterns.includes('second_guess'));
    assert.equal(byI(m, 5).changes, 1);
    assert.ok(!byI(m, 5).patterns.includes('second_guess'));
  });
});

describe('answer churn edge cases', () => {
  test('re-selecting the same option is not a change; select then clear -> final null, unattempted', async () => {
    const questions = [question(0, { final: 2, answer: 2, correct: true }), question(1, { final: null, answer: 0, correct: null })];
    const { events, end } = scriptToEvents([
      { q: 0, ms: 60 * S, actions: [{ at: 5 * S, type: EVT.SELECT, arg: 2 }, { at: 9 * S, type: EVT.SELECT, arg: 2 }] },
      { q: 1, ms: 60 * S, actions: [{ at: 5 * S, type: EVT.SELECT, arg: 0 }, { at: 9 * S, type: EVT.CLEAR }] },
    ]);
    const { m } = await roundTripMetrics({ meta: baseMeta({ durationMs: end }), questions, events, cursor: [] });
    assert.equal(byI(m, 0).changes, 0);
    assert.equal(byI(m, 1).final, null);
    assert.ok(byI(m, 1).patterns.includes('unattempted'));
    // the cleared answer was correct (A) but final is empty: interpret as unattempted, not second_guess
    assert.ok(!byI(m, 1).patterns.includes('second_guess'));
  });

  test('changes across two visits are counted (A on visit 1, B on visit 2 -> 1 change)', async () => {
    const questions = [question(0, { final: 1, answer: 0, correct: false }), question(1, { final: 0, answer: 0, correct: true })];
    const { events, end } = scriptToEvents([
      { q: 0, ms: 50 * S, actions: [{ at: 20 * S, type: EVT.SELECT, arg: 0 }] },
      { q: 1, ms: 50 * S, actions: [{ at: 20 * S, type: EVT.SELECT, arg: 0 }] },
      { q: 0, ms: 30 * S, actions: [{ at: 10 * S, type: EVT.SELECT, arg: 1 }] },
    ]);
    const { m } = await roundTripMetrics({ meta: baseMeta({ durationMs: end }), questions, events, cursor: [] });
    const x = byI(m, 0);
    assert.deepEqual(x.trail, [0, 1]);
    assert.equal(x.changes, 1);
    assert.equal(x.visits, 2);
    assert.equal(x.timeMs, 80 * S);
    assert.ok(x.patterns.includes('second_guess'));
  });
});

describe('scenario 3: revisits 1->5->2->5, mark Q5, unmark', async () => {
  // Q1=i0, Q2=i1, Q5=i4 (labels are 1-based, i is 0-based)
  const questions = [0, 1, 2, 3, 4, 5].map((i) => question(i));
  questions[0].final = 0; questions[1].final = 1; questions[4].final = 1;
  const visits = [
    { q: 0, ms: 60 * S, actions: [{ at: 20 * S, type: EVT.SELECT, arg: 0 }, { at: 30 * S, type: EVT.MARK }] },
    { q: 4, ms: 60 * S, actions: [{ at: 30 * S, type: EVT.SELECT, arg: 1 }, { at: 40 * S, type: EVT.MARK }] },
    { q: 1, ms: 80 * S, actions: [{ at: 30 * S, type: EVT.SELECT, arg: 1 }] },
    { q: 4, ms: 30 * S, actions: [{ at: 10 * S, type: EVT.UNMARK }] },
  ];
  const { events, end } = scriptToEvents(visits);
  const { m } = await roundTripMetrics({ meta: baseMeta({ durationMs: end }), questions, events, cursor: [] });

  test('visits per question', () => {
    assert.equal(byI(m, 0).visits, 1);
    assert.equal(byI(m, 4).visits, 2);
    assert.equal(byI(m, 1).visits, 1);
    assert.equal(byI(m, 2).visits, 0);
  });

  test('time per visit adds up: Q5 = 60 s + 30 s; totals = section time', () => {
    assert.equal(byI(m, 4).timeMs, 90 * S);
    assert.equal(byI(m, 0).timeMs, 60 * S);
    assert.equal(byI(m, 1).timeMs, 80 * S);
    assert.equal(byI(m, 2).timeMs, 0);
    assert.equal(m.reduce((a, x) => a + x.timeMs, 0), end);
  });

  test('marked reflects final state: Q5 unmarked -> false, Q1 marked -> true', () => {
    assert.equal(byI(m, 4).marked, false);
    assert.equal(byI(m, 0).marked, true);
    assert.equal(byI(m, 1).marked, false);
  });

  test('readMs of Q5 measured from first enter', () => {
    assert.equal(byI(m, 4).readMs, 30 * S);
  });

  test('never-visited questions are unattempted with zero time', () => {
    for (const i of [2, 3, 5]) {
      assert.equal(byI(m, i).timeMs, 0);
      assert.deepEqual(byI(m, i).trail, []);
      assert.ok(byI(m, i).patterns.includes('unattempted'));
    }
  });
});

describe('scenario 5: laptop sleeps 40 minutes on Q7', async () => {
  const GAP = 40 * 60 * S;
  const questions = [], visits = [];
  for (let i = 0; i < 10; i++) {
    questions.push(question(i, { final: 0, answer: 0, correct: true }));
    if (i === 6) {
      // 30 s reading, sleep 40 min (PAUSE at resume), 30 s more, select, 30 s more
      visits.push({ q: 6, ms: 30 * S + GAP + 60 * S, actions: [
        { at: 30 * S + GAP, type: EVT.PAUSE, arg: GAP / S },
        { at: 30 * S + GAP + 30 * S, type: EVT.SELECT, arg: 0 },
      ] });
    } else {
      visits.push({ q: i, ms: 90 * S, actions: [{ at: 45 * S, type: EVT.SELECT, arg: 0 }] });
    }
  }
  const { events, end } = scriptToEvents(visits);
  const { d, m } = await roundTripMetrics({ meta: baseMeta({ durationMs: end }), questions, events, cursor: [] });

  test('PAUSE event with gap seconds survives', () => {
    const p = d.events.filter((e) => e.type === EVT.PAUSE);
    assert.equal(p.length, 1);
    assert.equal(p[0].arg, 2400);
    assert.equal(p[0].q, 6);
  });

  test('Q7 timeMs excludes the 40 minutes: exactly 90 s', () => {
    assert.equal(byI(m, 6).timeMs, 90 * S);
  });

  test('Q7 is not flagged sink because of the sleep; readMs not inflated beyond timeMs', () => {
    assert.ok(!byI(m, 6).patterns.includes('sink'));
    const r = byI(m, 6).readMs;
    assert.ok(r != null && r <= byI(m, 6).timeMs, `readMs ${r} must exclude the pause`);
  });

  test('section total = wall time minus pause; no other question affected', () => {
    assert.equal(m.reduce((a, x) => a + x.timeMs, 0), end - GAP);
    for (let i = 0; i < 10; i++) if (i !== 6) assert.equal(byI(m, i).timeMs, 90 * S);
  });

  test('PAUSE between visits (outside any enter->leave) does not reduce any question or go negative', async () => {
    const qs = [question(0), question(1), question(2)];
    const { events: evs } = scriptToEvents(
      [{ q: 0, ms: 60 * S }, { q: 1, ms: 60 * S }, { q: 2, ms: 60 * S }],
      { gapsBefore: { 2: { ms: GAP, pause: true, q: 1 } } },
    );
    const { m: mm } = await roundTripMetrics({ meta: baseMeta({ durationMs: 180 * S + GAP }), questions: qs, events: evs, cursor: [] });
    for (const i of [0, 1, 2]) assert.equal(byI(mm, i).timeMs, 60 * S, `q${i}`);
  });
});

describe('auto patterns (SPEC §4) with a median robust to unattempted handling', async () => {
  // times (s): q0..q4 100 correct, q5 20 wrong (rush), q6 300 correct (sink), q7 20 correct read 10 s (lucky),
  // q8 100 unattempted, q9 24 correct read 16 s (NOT lucky: readMs >= 15 s).
  // Median = 100 s whether or not unattempted/unvisited questions are included.
  const spec = [
    [100, 0, true, 50], [100, 0, true, 50], [100, 0, true, 50], [100, 0, true, 50], [100, 0, true, 50],
    [20, 1, false, 10], [300, 0, true, 150], [20, 0, true, 10], [100, null, null, null], [24, 0, true, 16],
  ];
  const questions = [], visits = [];
  spec.forEach(([sec, final, correct, read], i) => {
    questions.push(question(i, { final, correct, answer: 0 }));
    visits.push({ q: i, ms: sec * S, actions: final == null ? [] : [{ at: read * S, type: EVT.SELECT, arg: final }] });
  });
  const { events, end } = scriptToEvents(visits);
  const { m } = await roundTripMetrics({ meta: baseMeta({ durationMs: end }), questions, events, cursor: [] });
  const want = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: ['rush'], 6: ['sink'], 7: ['lucky'], 8: ['unattempted'], 9: [] };
  for (const [i, p] of Object.entries(want)) {
    test(`q${i} patterns = [${p}]`, () => assert.deepEqual(sortedPatterns(byI(m, Number(i))), p));
  }
});

describe('focus, idle, hover, scroll, calc', async () => {
  const questions = [question(0, { final: 2, answer: 2, correct: true }), question(1)];
  const visits = [{ q: 0, ms: 60 * S, actions: [
    { at: 10 * S, type: EVT.FOCUS_LOST }, { at: 25 * S, type: EVT.FOCUS_GAIN },
    { at: 30 * S, type: EVT.IDLE_START }, { at: 50 * S, type: EVT.IDLE_END },
    { at: 51 * S, type: EVT.SCROLL, arg: 100 }, { at: 51.5 * S, type: EVT.CALC, arg: 1 },
    { at: 52 * S, type: EVT.HOVER_OPT, arg: 1 }, { at: 53 * S, type: EVT.HOVER_OPT, arg: 3 },
    { at: 53.5 * S, type: EVT.CALC, arg: 0 },
    { at: 55 * S, type: EVT.SELECT, arg: 2 },
  ] }, { q: 1, ms: 10 * S }];
  const { events, end } = scriptToEvents(visits);
  const { m } = await roundTripMetrics({ meta: baseMeta({ durationMs: end }), questions, events, cursor: [] });

  test('focusLostMs = 15 s, idleMs = 20 s, both still counted in timeMs', () => {
    const x = byI(m, 0);
    assert.equal(x.focusLostMs, 15 * S);
    assert.equal(x.idleMs, 20 * S);
    assert.equal(x.timeMs, 60 * S);
    assert.equal(x.readMs, 55 * S);
  });

  test('hoverOpts records options 1 and 3 only', () => {
    const h = flatten(byI(m, 0).hoverOpts);
    assert.ok(h.includes(1) && h.includes(3), `hoverOpts=${JSON.stringify(byI(m, 0).hoverOpts)}`);
    assert.ok(!h.includes(0) && !h.includes(2));
    assert.deepEqual(flatten(byI(m, 1).hoverOpts), []);
  });

  test('question 1 is unaffected by question 0 focus/idle', () => {
    assert.equal(byI(m, 1).focusLostMs, 0);
    assert.equal(byI(m, 1).idleMs, 0);
  });
});

describe('metrics edge cases', () => {
  test('empty session (no questions, no events, no cursor) -> []', async () => {
    const { d, m } = await roundTripMetrics({ meta: baseMeta(), questions: [], events: [], cursor: [] });
    assert.deepEqual(d.questions, []);
    assert.deepEqual(d.events, []);
    assert.deepEqual(m, []);
  });

  test('questions but zero events -> zero times, visits 0, all unattempted, no NaN', async () => {
    const qs = [0, 1, 2].map((i) => question(i));
    const { m } = await roundTripMetrics({ meta: baseMeta(), questions: qs, events: [], cursor: [] });
    assert.equal(m.length, 3);
    for (const x of m) {
      assert.equal(x.timeMs, 0);
      assert.equal(x.visits, 0);
      assert.equal(x.changes, 0);
      assert.ok(x.readMs == null);
      assert.ok(x.patterns.includes('unattempted'));
      assert.ok(!x.patterns.includes('rush') && !x.patterns.includes('lucky'));
      for (const v of Object.values(x)) if (typeof v === 'number') assert.ok(Number.isFinite(v));
    }
  });

  test('events referencing a non-existent question do not create phantom questions or crash', async () => {
    const qs = [question(0), question(1)];
    const events = [ev(0, EVT.Q_ENTER, 0), ev(1000, EVT.Q_LEAVE, 0), ev(1000, EVT.Q_ENTER, 50), ev(5000, EVT.SELECT, 50, 2), ev(9000, EVT.Q_LEAVE, 50)];
    const { m } = await roundTripMetrics({ meta: baseMeta({ durationMs: 9000 }), questions: qs, events, cursor: [] });
    assert.equal(m.length, 2);
    assert.equal(byI(m, 0).timeMs, 1000);
  });

  test('open visit at SUBMIT (no LEAVE) still gets a sane finite time', async () => {
    const qs = [question(0, { final: 1 })];
    const events = [ev(0, EVT.Q_ENTER, 0), ev(10 * S, EVT.SELECT, 0, 1), ev(40 * S, EVT.SUBMIT, 0)];
    const { m } = await roundTripMetrics({ meta: baseMeta({ durationMs: 40 * S }), questions: qs, events, cursor: [] });
    const t = byI(m, 0).timeMs;
    assert.ok(Number.isFinite(t) && t >= 10 * S && t <= 40 * S, `timeMs=${t}`);
  });

  test('computeMetrics on a large generated section matches generator expectations', async () => {
    const { session, expect } = makeSection({ seed: 501, nMcq: 22, nTita: 4 });
    const { m } = await roundTripMetrics(session);
    expect.timeMs.forEach((t, i) => assert.equal(byI(m, i).timeMs, t));
    expect.readMs.forEach((r, i) => (r == null ? assert.ok(byI(m, i).readMs == null) : assert.equal(byI(m, i).readMs, r)));
    expect.final.forEach((f, i) => assert.deepEqual(byI(m, i).final, f));
  });
});
