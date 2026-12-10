// Independent black-box tests for SPEC §8.1 (History API additions, v0.2).
// Written from SPEC.md + persona only; see AMBIGUITIES.md "Round 2" for assumptions.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { encodeSession, decode } from '../../codec/mtpng.js';
import { History } from '../../codec/history.js';
import { baseMeta, question, scriptToEvents, EVT, rng, uuidV4, words } from './fixtures.mjs';

// ---------------------------------------------------------------- helpers
const DAY = 86400000;
let seedCounter = 1000;

/**
 * Build, encode and decode one session.
 * q spec: {stem, passage, final, correct, answer, options, solution, trail (answers selected in order), ms, type}
 */
async function makeDecoded({ exam = 'CAT', section = 'QA', daysAgo = 1, qs, sid } = {}) {
  const r = rng(seedCounter++);
  const questions = qs.map((s, i) => {
    const over = { ...s };
    delete over.trail; delete over.ms;
    if (over.passage === undefined) delete over.passage;
    return question(i, over);
  });
  // recompute fp from the stem unless given explicitly (question() already did that via over.stem)
  const visits = qs.map((s, i) => {
    const trail = s.trail ?? (s.final != null && (s.type ?? 'mcq') === 'mcq' ? [s.final] : []);
    const ms = s.ms ?? 60000;
    const actions = trail.map((a, k) => ({ at: 1000 + k * 1000, type: EVT.SELECT, arg: a }));
    return { q: i, ms, actions };
  });
  const { events, end } = scriptToEvents(visits);
  const meta = baseMeta({
    sid: sid ?? uuidV4(r), exam, section,
    startUtc: new Date(Date.now() - daysAgo * DAY).toISOString(),
    durationMs: end, strings: [],
  });
  const d = await decode(await encodeSession({ meta, questions, events, cursor: [] }));
  assert.equal(d.level, 'full', 'fixture session must decode at full level');
  return d;
}

const fpOfItem = (x) => (typeof x === 'string' ? x : x?.fp);
const lowFps = (h, limit = 1000, below) => (below === undefined ? h.lowConfidence(limit) : h.lowConfidence(limit, below)).map(fpOfItem);

/** byTopic entry whose key has exactly these parts (exam, section, topic[, subtopic]) */
function topicEntry(agg, exam, section, topic) {
  const keys = Object.keys(agg.byTopic).filter((k) => {
    const p = k.split('|');
    return p.includes(exam) && p.includes(section) && p.includes(topic);
  });
  assert.equal(keys.length, 1, `expected one byTopic key for ${exam}/${section}/${topic}, got ${JSON.stringify(Object.keys(agg.byTopic))}`);
  return { key: keys[0], ...agg.byTopic[keys[0]] };
}
const topicsSeen = (h) => Object.keys(h.aggregates().byTopic).join('\n');
const hasTopic = (h, t) => Object.keys(h.aggregates().byTopic).some((k) => k.split('|').includes(t));

/** Collect every array in obj that looks like a table of topic rows [string, number, ...] of length 6. */
function findTopicRowTables(obj, out = []) {
  if (Array.isArray(obj)) {
    if (obj.length && obj.every((r) => Array.isArray(r) && r.length === 6 && typeof r[0] === 'string' && r[0].includes('|'))) out.push(obj);
    else for (const x of obj) findTopicRowTables(x, out);
  } else if (obj && typeof obj === 'object') for (const v of Object.values(obj)) findTopicRowTables(v, out);
  return out;
}
const near = (a, b, tol = 0.006) => Math.abs(a - b) <= tol;
const nearAcc = (a, frac) => near(a, frac, 0.006) || near(a, frac * 100, 0.6); // accuracy as 0..1 or %

const LONG_A = 'Passage A. ' + 'The author argues that urban migration reshapes cultural memory across generations. '.repeat(8);
const LONG_B = 'Passage B. ' + 'Critics contend that technology reshapes labour markets while historians disagree. '.repeat(8);
const SHORT = 'Directions: answer the questions that follow.'; // < 200 chars

// ---------------------------------------------------------------- unlabeled(): set / passage / options / solution
describe('§8.1 unlabeled() new fields', () => {
  test('items carry set, passage, options, solution within limits', async () => {
    const h = new History();
    const longOpts = Array.from({ length: 9 }, (_, k) => `Option ${k} ` + 'x'.repeat(200));
    h.ingest(await makeDecoded({ section: 'VARC', qs: [
      { stem: 'u1 stem', passage: LONG_A + 'y'.repeat(500), options: longOpts, solution: 's'.repeat(1000) },
      { stem: 'u2 stem' },
    ] }));
    const items = h.unlabeled(10);
    assert.equal(items.length, 2);
    for (const it of items) {
      for (const k of ['fp', 'exam', 'section', 'stem', 'set', 'passage', 'options', 'solution']) assert.ok(k in it, `missing ${k}`);
      if (it.passage != null) assert.ok(it.passage.length <= 300, `passage ${it.passage.length} > 300`);
      if (it.solution != null) assert.ok(it.solution.length <= 300, `solution ${it.solution.length} > 300`);
      assert.ok(Array.isArray(it.options));
      assert.ok(it.options.length <= 6, `options count ${it.options.length} > 6`);
      for (const o of it.options) assert.ok(String(o).length <= 80, `option length ${String(o).length} > 80`);
    }
    const a = items.find((x) => x.stem === 'u1 stem');
    assert.ok(a.passage.length > 0 && LONG_A.startsWith(a.passage.slice(0, 200)), 'passage must be a prefix of the real passage');
    assert.ok(a.options[0].startsWith('Option 0'));
    assert.ok(a.solution.startsWith('sss'));
    const b = items.find((x) => x.stem === 'u2 stem');
    assert.equal(b.set, null, 'no passage -> set null');
    assert.ok(b.passage == null || b.passage === '', 'no passage -> passage empty/null');
    assert.equal(b.solution ?? null, null);
  });

  test('short values pass through unchanged', async () => {
    const h = new History();
    h.ingest(await makeDecoded({ qs: [{ stem: 'short-fields', passage: 'P'.repeat(150), options: ['a', 'b'], solution: 'because' }] }));
    const [it] = h.unlabeled(5);
    assert.equal(it.passage, 'P'.repeat(150));
    assert.deepEqual(it.options, ['a', 'b']);
    assert.equal(it.solution, 'because');
  });

  test('set: same passage -> same non-null set (within and across sessions); different -> different', async () => {
    const h = new History();
    h.ingest(await makeDecoded({ section: 'VARC', qs: [
      { stem: 'A1', passage: LONG_A }, { stem: 'A2', passage: LONG_A }, { stem: 'B1', passage: LONG_B }, { stem: 'N1' },
    ] }));
    h.ingest(await makeDecoded({ section: 'VARC', daysAgo: 3, qs: [{ stem: 'A3', passage: LONG_A }, { stem: 'B2', passage: LONG_B }] }));
    const by = Object.fromEntries(h.unlabeled(50).map((x) => [x.stem, x]));
    assert.equal(Object.keys(by).length, 6);
    assert.ok(by.A1.set != null, 'questions sharing a long passage must have a set');
    assert.equal(by.A1.set, by.A2.set);
    assert.equal(by.A1.set, by.A3.set, 'same passage in another session -> same set');
    assert.ok(by.B1.set != null);
    assert.equal(by.B1.set, by.B2.set);
    assert.notEqual(by.A1.set, by.B1.set, 'different passages -> different sets');
    assert.equal(by.N1.set, null);
  });

  test('set: passage under 200 chars is handled consistently (same passage -> equal set value)', async () => {
    const h = new History();
    h.ingest(await makeDecoded({ qs: [{ stem: 'S1', passage: SHORT }, { stem: 'S2', passage: SHORT }, { stem: 'S3', passage: LONG_A }] }));
    const by = Object.fromEntries(h.unlabeled(50).map((x) => [x.stem, x]));
    assert.equal(by.S1.set, by.S2.set, 'two questions with the same short passage must get the same set value');
    assert.notEqual(by.S1.set ?? 'null', by.S3.set, 'short and long passage must not share a set');
    assert.equal(by.S1.passage, SHORT, 'short passage itself is still returned');
  });
});

// ---------------------------------------------------------------- setLabels source precedence + lowConfidence
async function oneQ(stem = 'label-target') {
  const h = new History();
  const d = await makeDecoded({ qs: [{ stem, final: 0, correct: true, answer: 0 }] });
  h.ingest(d);
  return { h, fp: d.questions[0].fp };
}

describe('§8.1 setLabels source precedence', () => {
  const cases = [
    // [first, second, expectedTopic]
    ['user', 'claude', 'T_first'],
    ['user', 'claude-strong', 'T_first'],
    ['user', undefined, 'T_first'], // default source = claude
    ['claude', 'user', 'T_second'],
    ['claude-strong', 'user', 'T_second'],
    ['claude', 'claude-strong', 'T_second'],
    ['claude', 'claude', 'T_second'],
    ['user', 'user', 'T_second'],
  ];
  for (const [s1, s2, want] of cases) {
    test(`${s1} then ${s2 ?? '(default)'} -> ${want}`, async () => {
      const { h, fp } = await oneQ();
      h.setLabels([{ fp, topic: 'T_first', subtopic: null, difficulty: 1, confidence: 0.9, ...(s1 ? { source: s1 } : {}) }]);
      h.setLabels([{ fp, topic: 'T_second', subtopic: null, difficulty: 1, confidence: 0.9, ...(s2 ? { source: s2 } : {}) }]);
      assert.ok(hasTopic(h, want), `expected topic ${want}, have:\n${topicsSeen(h)}`);
      assert.ok(!hasTopic(h, want === 'T_first' ? 'T_second' : 'T_first'));
    });
  }

  test('user label survives a claude label for the same fp in the same batch (either order)', async () => {
    const { h, fp } = await oneQ();
    h.setLabels([{ fp, topic: 'UserT', source: 'user', confidence: 1 }, { fp, topic: 'ClaudeT', source: 'claude', confidence: 0.99 }]);
    assert.ok(hasTopic(h, 'UserT'), topicsSeen(h));
    const { h: h2, fp: fp2 } = await oneQ();
    h2.setLabels([{ fp: fp2, topic: 'ClaudeT', source: 'claude', confidence: 0.99 }, { fp: fp2, topic: 'UserT', source: 'user', confidence: 1 }]);
    assert.ok(hasTopic(h2, 'UserT'), topicsSeen(h2));
  });

  test('a rejected claude label does not leak its low confidence onto the user label', async () => {
    const { h, fp } = await oneQ();
    h.setLabels([{ fp, topic: 'UserT', source: 'user', confidence: 1 }]);
    h.setLabels([{ fp, topic: 'ClaudeT', source: 'claude', confidence: 0.1 }]);
    assert.ok(!lowFps(h).includes(fp));
  });

  test('claude-strong then claude: either kept, but consistent with lowConfidence', async () => {
    const { h, fp } = await oneQ();
    h.setLabels([{ fp, topic: 'Strong', source: 'claude-strong', confidence: 0.95 }]);
    h.setLabels([{ fp, topic: 'Weak', source: 'claude', confidence: 0.3 }]);
    const strongKept = hasTopic(h, 'Strong');
    assert.ok(strongKept !== hasTopic(h, 'Weak'), topicsSeen(h));
    assert.equal(lowFps(h).includes(fp), !strongKept, 'lowConfidence must describe the label actually kept');
  });
});

describe('§8.1 lowConfidence', () => {
  async function labelled(entries) {
    const h = new History();
    const d = await makeDecoded({ qs: entries.map((_, k) => ({ stem: `lc-${k}`, final: 0, correct: true, answer: 0 })) });
    h.ingest(d);
    const fps = d.questions.map((q) => q.fp);
    h.setLabels(entries.map((e, k) => ({ fp: fps[k], topic: `Topic${k}`, subtopic: null, difficulty: 2, ...e })));
    return { h, fps };
  }

  test('boundary: exactly 0.6 is not low, just below is; only source claude (incl. default)', async () => {
    const { h, fps } = await labelled([
      { confidence: 0.6, source: 'claude' },      // 0 not low (boundary)
      { confidence: 0.5999, source: 'claude' },   // 1 low
      { confidence: 0.1 },                        // 2 low (default source claude)
      { confidence: 0.1, source: 'claude-strong' }, // 3 not (source)
      { confidence: 0.1, source: 'user' },        // 4 not (source)
      { confidence: 0 },                          // 5 low
      { confidence: 1, source: 'claude' },        // 6 not
    ]);
    const got = new Set(lowFps(h));
    assert.deepEqual([...got].sort(), [fps[1], fps[2], fps[5]].sort());
  });

  test('custom threshold and limit', async () => {
    const { h, fps } = await labelled([{ confidence: 0.6 }, { confidence: 0.7 }, { confidence: 0.85 }, { confidence: 0.9 }]);
    assert.deepEqual(new Set(lowFps(h, 100, 0.9)), new Set([fps[0], fps[1], fps[2]]));
    assert.deepEqual(lowFps(h, 100, 0.6), []);
    assert.equal(h.lowConfidence(2, 0.9).length, 2);
  });

  test('missing confidence is not reported as low (confidence < below is false)', async () => {
    const { h, fps } = await labelled([{ source: 'claude' }, {}]);
    const got = lowFps(h);
    assert.ok(!got.includes(fps[0]) && !got.includes(fps[1]), `got ${JSON.stringify(got)}`);
  });

  test('relabelling with higher confidence removes it; a user label removes it', async () => {
    const { h, fps } = await labelled([{ confidence: 0.2 }, { confidence: 0.2 }]);
    assert.equal(lowFps(h).length, 2);
    h.setLabels([{ fp: fps[0], topic: 'Better', confidence: 0.95, source: 'claude' }]);
    h.setLabels([{ fp: fps[1], topic: 'Mine', source: 'user' }]);
    assert.deepEqual(lowFps(h), []);
  });

  test('one entry per fp even if the fp occurs in several sessions', async () => {
    const h = new History();
    const d1 = await makeDecoded({ qs: [{ stem: 'dup-lc', final: 0, correct: true, answer: 0 }] });
    const d2 = await makeDecoded({ daysAgo: 2, qs: [{ stem: 'dup-lc', final: 1, correct: false, answer: 0 }] });
    h.ingest(d1); h.ingest(d2);
    h.setLabels([{ fp: d1.questions[0].fp, topic: 'X', confidence: 0.3 }]);
    assert.deepEqual(lowFps(h), [d1.questions[0].fp]);
  });
});

// ---------------------------------------------------------------- toVerify
describe('§8.1 toVerify', () => {
  async function mixed() {
    const h = new History();
    const d = await makeDecoded({ section: 'VARC', qs: [
      { stem: 'wrong-key', passage: LONG_A, final: 1, correct: false, answer: 2, solution: 'sol-1', options: ['a', 'b', 'c', 'd'] }, // 0 in
      { stem: 'right', final: 2, correct: true, answer: 2 },                     // 1 out (correct)
      { stem: 'wrong-nokey', final: 1, correct: false, answer: null },           // 2 out (no key)
      { stem: '', final: 1, correct: false, answer: 3 },                         // 3 out (no stem)
      { stem: 'unatt-null', final: null, correct: null, answer: 2 },             // 4 out (unattempted)
      { stem: 'unatt-false', final: null, correct: false, answer: 2 },           // 5 out (unattempted is never wrong)
      { stem: 'unjudged', final: 1, correct: null, answer: null },               // 6 out
      { stem: 'tita-wrong', type: 'tita', options: [], final: '42', correct: false, answer: '24' }, // 7 in
    ] });
    h.ingest(d);
    return { h, d };
  }

  test('only wrong + key + stem; item shape', async () => {
    const { h, d } = await mixed();
    const items = h.toVerify(50);
    const stems = items.map((x) => x.stem).sort();
    assert.deepEqual(stems, ['tita-wrong', 'wrong-key']);
    const it = items.find((x) => x.stem === 'wrong-key');
    for (const k of ['fp', 'exam', 'section', 'stem', 'passage', 'options', 'key', 'yours', 'solution']) assert.ok(k in it, `missing ${k}`);
    assert.equal(it.fp, d.questions[0].fp);
    assert.equal(it.exam, 'CAT');
    assert.equal(it.section, 'VARC');
    assert.equal(it.key, 2);
    assert.equal(it.yours, 1);
    assert.equal(it.solution, 'sol-1');
    assert.deepEqual(it.options, ['a', 'b', 'c', 'd']);
    assert.ok(it.passage && LONG_A.startsWith(it.passage.slice(0, 100)));
    const t = items.find((x) => x.stem === 'tita-wrong');
    assert.equal(t.key, '24');
    assert.equal(t.yours, '42');
  });

  test('one item per fp across sessions; limit respected', async () => {
    const h = new History();
    for (let s = 0; s < 3; s++) {
      h.ingest(await makeDecoded({ daysAgo: s + 1, qs: [
        { stem: 'repeat-wrong', final: 0, correct: false, answer: 1 },
        { stem: `other-${s}`, final: 0, correct: false, answer: 1 },
      ] }));
    }
    const items = h.toVerify(50);
    const fps = items.map((x) => x.fp);
    assert.equal(new Set(fps).size, fps.length, 'duplicate fp in toVerify');
    assert.equal(items.filter((x) => x.stem === 'repeat-wrong').length, 1);
    assert.equal(items.length, 4);
    assert.equal(h.toVerify(2).length, 2);
  });

  test('fp that is wrong in one session and right in another is still listed once', async () => {
    const h = new History();
    h.ingest(await makeDecoded({ qs: [{ stem: 'mixed-fp', final: 1, correct: true, answer: 1 }] }));
    h.ingest(await makeDecoded({ daysAgo: 2, qs: [{ stem: 'mixed-fp', final: 0, correct: false, answer: 1 }] }));
    const items = h.toVerify(10);
    assert.equal(items.length, 1);
    assert.equal(items[0].yours, 0);
  });

  for (const verdict of ['agree', 'disagree', 'unsure']) {
    test(`excludes fps already verified (${verdict}, low confidence too)`, async () => {
      const { h, d } = await mixed();
      h.setVerdicts([{ fp: d.questions[0].fp, verdict, confidence: 0.3, claudeAnswer: 2, note: 'n' }]);
      assert.deepEqual(h.toVerify(50).map((x) => x.stem), ['tita-wrong']);
    });
  }
});

// ---------------------------------------------------------------- verdicts / disputed
describe('§8.1 setVerdicts and disputed', () => {
  // Topic "Disp": q0 wrong (second_guess + rush), q1..q4 correct, q5 wrong plain. All 60 s except q0 (5 s).
  async function setup() {
    const h = new History();
    const d = await makeDecoded({ qs: [
      { stem: 'disp-0', final: 1, correct: false, answer: 0, trail: [0, 1], ms: 5000 },
      { stem: 'disp-1', final: 0, correct: true, answer: 0 },
      { stem: 'disp-2', final: 0, correct: true, answer: 0 },
      { stem: 'disp-3', final: 0, correct: true, answer: 0 },
      { stem: 'disp-4', final: 0, correct: true, answer: 0 },
      { stem: 'disp-5', final: 2, correct: false, answer: 0 },
      { stem: 'disp-6', final: null, correct: null, answer: 0 },
    ] });
    h.ingest(d);
    h.setLabels(d.questions.map((q) => ({ fp: q.fp, topic: 'Disp', subtopic: null, difficulty: 2, confidence: 0.9, source: 'user' })));
    return { h, d, fp0: d.questions[0].fp };
  }
  const pat = (obj, name) => obj?.[name] ?? 0;

  test('baseline (no verdicts): second_guess and rush present, disputed 0', async () => {
    const { h } = await setup();
    const a = h.aggregates();
    assert.equal(a.disputed, 0);
    assert.ok(pat(a.byPattern, 'second_guess') >= 1, JSON.stringify(a.byPattern));
    assert.ok(pat(a.byPattern, 'rush') >= 1, JSON.stringify(a.byPattern));
    assert.ok(nearAcc(topicEntry(a, 'CAT', 'QA', 'Disp').accuracy, 4 / 6));
  });

  const verdictCases = [
    [{ verdict: 'disagree', confidence: 0.8 }, true, 'confidence exactly 0.8'],
    [{ verdict: 'disagree', confidence: 0.79 }, false, 'confidence 0.79'],
    [{ verdict: 'disagree' }, true, 'missing confidence counts as 1'],
    [{ verdict: 'disagree', confidence: 1 }, true, 'confidence 1'],
    [{ verdict: 'unsure', confidence: 1 }, false, 'unsure'],
    [{ verdict: 'agree', confidence: 1 }, false, 'agree'],
  ];
  for (const [v, disputed, name] of verdictCases) {
    test(`${name} -> ${disputed ? 'disputed' : 'not disputed'}`, async () => {
      const { h, fp0 } = await setup();
      h.setVerdicts([{ fp: fp0, claudeAnswer: 1, note: 'x', ...v }]);
      const a = h.aggregates();
      assert.equal(a.disputed, disputed ? 1 : 0);
      const t = topicEntry(a, 'CAT', 'QA', 'Disp');
      if (disputed) {
        assert.ok(nearAcc(t.accuracy, 4 / 5), `accuracy ${t.accuracy}, expected 4/5 with q0 not judged`);
        assert.equal(pat(a.byPattern, 'second_guess'), 0, 'second_guess must be dropped');
        assert.equal(pat(a.byPattern, 'rush'), 0, 'rush must be dropped');
        assert.equal(pat(t.patterns, 'second_guess'), 0);
        assert.equal(pat(t.patterns, 'rush'), 0);
        assert.equal(pat(a.byPattern, 'unattempted'), 1, 'other patterns unaffected');
        assert.ok(nearAcc(a.byExamSection[Object.keys(a.byExamSection).find((k) => k.includes('QA'))].accuracy, 4 / 5), 'exam-section accuracy also excludes it');
      } else {
        assert.ok(nearAcc(t.accuracy, 4 / 6));
        assert.ok(pat(a.byPattern, 'second_guess') >= 1);
      }
    });
  }

  test('later verdict replaces earlier (disagree -> agree, then agree -> disagree)', async () => {
    const { h, fp0 } = await setup();
    h.setVerdicts([{ fp: fp0, verdict: 'disagree', confidence: 0.95, claudeAnswer: 1, note: '' }]);
    assert.equal(h.aggregates().disputed, 1);
    h.setVerdicts([{ fp: fp0, verdict: 'agree', confidence: 0.95, claudeAnswer: 0, note: '' }]);
    assert.equal(h.aggregates().disputed, 0);
    assert.ok(pat(h.aggregates().byPattern, 'second_guess') >= 1);
    h.setVerdicts([{ fp: fp0, verdict: 'disagree', confidence: 0.9, claudeAnswer: 1, note: '' }]);
    assert.equal(h.aggregates().disputed, 1);
    h.setVerdicts([{ fp: fp0, verdict: 'disagree', confidence: 0.5, claudeAnswer: 1, note: '' }]);
    assert.equal(h.aggregates().disputed, 0, 'a later low-confidence disagree replaces the earlier strong one');
  });

  test('disputing a wrong answer that is the only wrong one in its topic gives 100% accuracy', async () => {
    const { h, d } = await setup();
    h.setVerdicts([
      { fp: d.questions[0].fp, verdict: 'disagree', confidence: 0.9 },
      { fp: d.questions[5].fp, verdict: 'disagree', confidence: 0.9 },
    ]);
    const a = h.aggregates();
    assert.equal(a.disputed, 2);
    assert.ok(nearAcc(topicEntry(a, 'CAT', 'QA', 'Disp').accuracy, 1));
  });

  test('verdict on an unknown fp does not throw and changes nothing', async () => {
    const { h } = await setup();
    h.setVerdicts([{ fp: 'ffffffffffffffff', verdict: 'disagree', confidence: 1 }]);
    assert.equal(h.aggregates().disputed, 0);
  });
});

// ---------------------------------------------------------------- smoothing / priority with hand-computed numbers
describe('§8.1 smoothed / priority / lowData / reportInput rows', () => {
  // CAT QA (two sessions):
  //   Arithmetic: 4 judged (3 right, 1 wrong) + 1 unattempted; one right answer with trail [0,1,0] (2 changes)
  //   Algebra:    2 judged (0 right) + 1 wrong question that gets DISPUTED (not judged)
  //   Geometry:   0 judged (2 unattempted)
  //   NumSys:     8 judged (6 right)
  // QA judged = 4 + 2 + 0 + 8 = 14, right = 3 + 0 + 6 = 9, p = 9/14
  // CAT VARC: RCtopic 2 judged 2 right -> p = 1, smoothed 1, priority 0
  const p = 9 / 14;
  const expectQA = {
    Arithmetic: { judged: 4, correct: 3, n: 5 },
    Algebra: { judged: 2, correct: 0, n: 3 },
    Geometry: { judged: 0, correct: 0, n: 2 },
    NumSys: { judged: 8, correct: 6, n: 8 },
  };
  // hand-computed:
  // Arithmetic smoothed (3 + 5p)/9 = 0.690476, priority 0.309524*4 = 1.238095
  // Algebra    smoothed (0 + 5p)/7 = 0.459184, priority 0.540816*2 = 1.081633
  // Geometry   smoothed p = 0.642857,           priority 0
  // NumSys     smoothed (6 + 5p)/13 = 0.708791, priority 0.291209*8 = 2.329670
  const HAND = {
    Arithmetic: { smoothed: 0.690476, priority: 1.238095, lowData: true, accuracy: 0.75, changesPerQ: 0.4 },
    Algebra: { smoothed: 0.459184, priority: 1.081633, lowData: true, accuracy: 0 },
    Geometry: { smoothed: 0.642857, priority: 0, lowData: true },
    NumSys: { smoothed: 0.708791, priority: 2.329670, lowData: false, accuracy: 0.75 },
    RCtopic: { smoothed: 1, priority: 0, lowData: true, accuracy: 1 },
  };
  // sanity of the hand numbers against the formula
  for (const [t, e] of Object.entries(expectQA)) {
    const s = (e.correct + 5 * p) / (e.judged + 5);
    assert.ok(Math.abs(s - HAND[t].smoothed) < 1e-5 && Math.abs((1 - s) * e.judged - HAND[t].priority) < 1e-5, t);
  }

  async function build() {
    const h = new History();
    const s1 = await makeDecoded({ section: 'QA', daysAgo: 2, qs: [
      { stem: 'ar-1', final: 0, correct: true, answer: 0, trail: [0, 1, 0] },
      { stem: 'ar-2', final: 0, correct: true, answer: 0 },
      { stem: 'ar-3', final: 1, correct: true, answer: 1 },
      { stem: 'ar-4', final: 1, correct: false, answer: 2 },
      { stem: 'ar-5', final: null, correct: null, answer: 2 },
      { stem: 'al-1', final: 1, correct: false, answer: 2 },
      { stem: 'al-2', final: 3, correct: false, answer: 2 },
      { stem: 'al-disp', final: 0, correct: false, answer: 2 },
      { stem: 'ge-1', final: null, correct: null, answer: 2 },
      { stem: 'ge-2', final: null, correct: null, answer: 1 },
    ] });
    const s2 = await makeDecoded({ section: 'QA', daysAgo: 1, qs: Array.from({ length: 8 }, (_, k) => (
      k < 6 ? { stem: `ns-${k}`, final: 1, correct: true, answer: 1 } : { stem: `ns-${k}`, final: 0, correct: false, answer: 1 }
    )) });
    const s3 = await makeDecoded({ section: 'VARC', daysAgo: 1, qs: [
      { stem: 'rc-1', final: 0, correct: true, answer: 0 }, { stem: 'rc-2', final: 3, correct: true, answer: 3 },
    ] });
    for (const d of [s1, s2, s3]) assert.equal(h.ingest(d), 'added');
    const topicOf = (stem) => ({ ar: 'Arithmetic', al: 'Algebra', ge: 'Geometry', ns: 'NumSys', rc: 'RCtopic' })[stem.slice(0, 2)];
    const labels = [];
    for (const d of [s1, s2, s3]) for (const q of d.questions) labels.push({ fp: q.fp, topic: topicOf(q.stem), subtopic: null, difficulty: 2, confidence: 0.95, source: 'claude' });
    h.setLabels(labels);
    h.setVerdicts([{ fp: s1.questions[7].fp, verdict: 'disagree', confidence: 0.85, claudeAnswer: 0, note: 'key looks wrong' }]);
    return { h, s1, s2, s3 };
  }

  test('byTopic smoothed / priority / lowData match the hand-computed values', async () => {
    const { h } = await build();
    const a = h.aggregates();
    assert.equal(a.disputed, 1);
    for (const [topic, e] of Object.entries(HAND)) {
      const section = topic === 'RCtopic' ? 'VARC' : 'QA';
      const t = topicEntry(a, 'CAT', section, topic);
      assert.ok(near(t.smoothed, e.smoothed), `${topic} smoothed ${t.smoothed} != ${e.smoothed}`);
      assert.ok(near(t.priority, e.priority), `${topic} priority ${t.priority} != ${e.priority}`);
      assert.equal(t.lowData, e.lowData, `${topic} lowData`);
      if (e.accuracy !== undefined) assert.ok(nearAcc(t.accuracy, e.accuracy), `${topic} accuracy ${t.accuracy}`);
    }
  });

  test('topic with zero judged questions: smoothed = section p, priority 0, lowData true, no NaN', async () => {
    const { h } = await build();
    const t = topicEntry(h.aggregates(), 'CAT', 'QA', 'Geometry');
    assert.ok(Number.isFinite(t.smoothed) && Number.isFinite(t.priority));
    assert.ok(near(t.smoothed, p));
    assert.equal(t.priority, 0);
    assert.equal(t.lowData, true);
  });

  test('lowData boundary: exactly 8 judged is not lowData, 7 is', async () => {
    const h = new History();
    const d = await makeDecoded({ qs: Array.from({ length: 15 }, (_, k) => ({ stem: `lb-${k}`, final: 0, correct: k % 2 === 0, answer: k % 2 === 0 ? 0 : 1 })) });
    h.ingest(d);
    h.setLabels(d.questions.map((q, k) => ({ fp: q.fp, topic: k < 8 ? 'Eight' : 'Seven', confidence: 1, source: 'user' })));
    const a = h.aggregates();
    assert.equal(topicEntry(a, 'CAT', 'QA', 'Eight').lowData, false);
    assert.equal(topicEntry(a, 'CAT', 'QA', 'Seven').lowData, true);
  });

  test('reportInput topic rows: shape [key, n, accuracy, smoothed, avgTimeS, changesPerQ], sorted by priority desc', async () => {
    const { h, s2 } = await build();
    const a = h.aggregates();
    const ri = h.reportInput(s2.meta.sid);
    const tables = findTopicRowTables(ri);
    assert.ok(tables.length >= 1, 'no topic row table found in reportInput');
    const allRows = tables.flat();
    for (const r of allRows) {
      assert.equal(r.length, 6);
      assert.equal(typeof r[0], 'string');
      // accuracy (col 2) may be null for a topic with no judged questions (0/0); every other column is a number
      for (let k = 1; k < 6; k++) if (!(k === 2 && r[k] === null)) assert.equal(typeof r[k], 'number', `row ${JSON.stringify(r)} col ${k}`);
    }
    // ordering inside each table by aggregates() priority (all sessions are within 30 days)
    for (const tbl of tables) {
      const pr = tbl.map((r) => a.byTopic[r[0]]?.priority);
      assert.ok(pr.every((x) => typeof x === 'number'), `row keys must be byTopic keys: ${JSON.stringify(tbl.map((r) => r[0]))}`);
      for (let k = 1; k < pr.length; k++) assert.ok(pr[k - 1] >= pr[k], `rows not sorted by priority: ${JSON.stringify(tbl.map((r) => [r[0], a.byTopic[r[0]].priority]))}`);
    }
    // the main table contains every topic; order of the non-tied ones is NumSys, Arithmetic, Algebra
    const main = tables.find((t) => t.length >= 5);
    assert.ok(main, 'a table with all five topics');
    const order = main.map((r) => r[0].split('|').find((x) => x in HAND));
    assert.deepEqual(order.slice(0, 3), ['NumSys', 'Arithmetic', 'Algebra']);
    assert.deepEqual(new Set(order.slice(3)), new Set(['Geometry', 'RCtopic']));
    // row contents
    const row = (topic) => main.find((r) => r[0].split('|').includes(topic));
    const ar = row('Arithmetic');
    assert.equal(ar[1], 5, 'n = questions in topic');
    assert.ok(nearAcc(ar[2], 0.75));
    assert.ok(near(ar[3], HAND.Arithmetic.smoothed));
    assert.ok(near(ar[4], 60, 0.6), `avgTimeS ${ar[4]}`);
    assert.ok(near(ar[5], 0.4, 0.01), `changesPerQ ${ar[5]}`);
    const ns = row('NumSys');
    assert.equal(ns[1], 8);
    assert.ok(near(ns[3], HAND.NumSys.smoothed));
    assert.ok(near(row('Geometry')[3], p));
  });
});

// ---------------------------------------------------------------- toJSON / fromJSON
describe('§8.1 toJSON/fromJSON keep verdicts and label source/confidence', () => {
  test('round trip preserves all new state and behaviour', async () => {
    const h = new History();
    const d = await makeDecoded({ section: 'VARC', qs: [
      { stem: 'rt-0', passage: LONG_A, final: 1, correct: false, answer: 0, trail: [0, 1], ms: 5000 },
      { stem: 'rt-1', passage: LONG_A, final: 2, correct: false, answer: 0 },
      { stem: 'rt-2', final: 0, correct: true, answer: 0 },
      { stem: 'rt-3', final: 3, correct: false, answer: 1 },
      { stem: 'rt-4', final: null, correct: null, answer: 1 },
    ] });
    h.ingest(d);
    const fp = d.questions.map((q) => q.fp);
    h.setLabels([
      { fp: fp[0], topic: 'UserTopic', subtopic: 'u', difficulty: 3, confidence: 0.2, source: 'user' },
      { fp: fp[1], topic: 'WeakTopic', subtopic: null, difficulty: 2, confidence: 0.4 },
      { fp: fp[2], topic: 'StrongTopic', subtopic: null, difficulty: 1, confidence: 0.3, source: 'claude-strong' },
    ]);
    h.setVerdicts([
      { fp: fp[0], verdict: 'disagree', confidence: 0.8, claudeAnswer: 1, note: 'n0' },
      { fp: fp[1], verdict: 'unsure', confidence: 0.5, claudeAnswer: null, note: 'n1' },
    ]);
    const before = {
      low: h.lowConfidence(100), ver: h.toVerify(100), un: h.unlabeled(100), agg: h.aggregates(), ri: h.reportInput(d.meta.sid),
    };
    const json = JSON.parse(JSON.stringify(h.toJSON()));
    const h2 = History.fromJSON(json);
    assert.deepEqual(h2.lowConfidence(100), before.low);
    assert.deepEqual(h2.toVerify(100), before.ver);
    assert.deepEqual(h2.unlabeled(100), before.un);
    assert.deepEqual(h2.aggregates(), before.agg);
    assert.equal(h2.aggregates().disputed, 1);
    assert.deepEqual(h2.reportInput(d.meta.sid), before.ri);
    assert.deepEqual(h2.toVerify(100).map((x) => x.stem), ['rt-3']);
    assert.deepEqual(lowFps(h2), [fp[1]]);
    // source survives: user label still protected, claude-strong still not "low"
    h2.setLabels([{ fp: fp[0], topic: 'ClaudeOverwrite', confidence: 0.99, source: 'claude' }]);
    assert.ok(hasTopic(h2, 'UserTopic') && !hasTopic(h2, 'ClaudeOverwrite'), topicsSeen(h2));
    // verdict survives a second round trip after an update
    h2.setVerdicts([{ fp: fp[0], verdict: 'agree', confidence: 1 }]);
    const h3 = History.fromJSON(JSON.parse(JSON.stringify(h2.toJSON())));
    assert.equal(h3.aggregates().disputed, 0);
    assert.deepEqual(h3.toVerify(100).map((x) => x.stem), ['rt-3']);
  });

  test('fromJSON of an empty History works and new methods return empty', () => {
    const h = History.fromJSON(JSON.parse(JSON.stringify(new History().toJSON())));
    assert.deepEqual(h.lowConfidence(10), []);
    assert.deepEqual(h.toVerify(10), []);
    assert.equal(h.aggregates().disputed, 0);
  });
});

// ---------------------------------------------------------------- scale
describe('§6/§8.1 reportInput stays ≤ 100 KB', () => {
  test('300 sessions with passages, labels (many distinct topics), verdicts', { timeout: 300000 }, async () => {
    const h = new History();
    const r = rng(77);
    const passages = Array.from({ length: 40 }, () => words(r, 1500));
    let lastSid;
    const allFps = [];
    for (let s = 0; s < 300; s++) {
      const qs = Array.from({ length: 22 }, (_, k) => {
        const answer = k % 4;
        const final = r() < 0.2 ? null : (r() < 0.6 ? answer : (answer + 1) % 4);
        return {
          stem: `[scale s${s} q${k}] ` + words(r, 60),
          passage: k < 8 ? passages[(s + (k >> 2)) % passages.length] : undefined,
          options: ['A ' + words(r, 30), 'B ' + words(r, 30), 'C ' + words(r, 30), 'D ' + words(r, 30)],
          solution: words(r, 300),
          final, correct: final == null ? null : final === answer, answer,
          trail: final == null ? [] : [answer, (answer + 2) % 4, final],
          ms: 20000 + Math.floor(r() * 150000),
        };
      });
      const d = await makeDecoded({ exam: s % 3 === 0 ? 'GMAT' : 'CAT', section: ['QA', 'VARC', 'DILR'][s % 3], daysAgo: 300 - s, qs });
      assert.equal(h.ingest(d), 'added');
      lastSid = d.meta.sid;
      for (const q of d.questions) allFps.push(q.fp);
    }
    // many distinct topic/subtopic pairs, mixed sources and confidences
    h.setLabels(allFps.map((fp, k) => ({
      fp, topic: `Topic ${k % 60}`, subtopic: `Sub ${k % 97}`, difficulty: (k % 5) + 1,
      confidence: (k % 10) / 10, source: k % 7 === 0 ? 'user' : (k % 11 === 0 ? 'claude-strong' : 'claude'),
    })));
    const tv = h.toVerify(5000);
    h.setVerdicts(tv.map((x, k) => ({ fp: x.fp, verdict: ['agree', 'disagree', 'unsure'][k % 3], confidence: 0.5 + (k % 6) / 10, claudeAnswer: 0, note: words(r, 30) })));
    assert.ok(h.aggregates().disputed > 0);
    const size = Buffer.byteLength(JSON.stringify(h.reportInput(lastSid)), 'utf8');
    assert.ok(size <= 100 * 1024, `reportInput is ${size} bytes`);
    // persisted state also round-trips at scale
    const h2 = History.fromJSON(JSON.parse(JSON.stringify(h.toJSON())));
    assert.equal(h2.aggregates().disputed, h.aggregates().disputed);
  });
});
