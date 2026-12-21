// SPEC §12: question wording on shared-passage pages (made-up texts; markup as GMAT Club's on 21 Dec 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { promptFromStencil, htmlText } from '../../codec/stencil.js';
import { History } from '../../codec/history.js';

const fieldset = (n, active, prompt, opts) => `<fieldset class="gc-q-question gc-q-layout-choice ${active ? 'gc-q-active' : 'gc-q-part-off'}" id="gcq-1-q${n}" data-question="${n}"><legend class="gc-q-number">Question ${n}</legend><div class="gc-q-prompt">${prompt}</div><ul class="gc-q-options" role="radiogroup">${opts.map((o, i) => `<li data-option="${'ABCDE'[i]}"><label class="gc-q-option"><input type="radio" class="gc-q-tick" name="q${n}[s1]" value="${'ABCDE'[i]}">\n<span class="gc-q-key">${'ABCDE'[i]}</span><span class="gc-q-option-text">${o}</span></label></li>`).join('')}</ul><div data-gcw-slot="after-question-${n}"><div class="gc-qw"><button type="button">Submit</button></div></div></fieldset>`;
export const stencil = (activeN) => `<div class="gc-q-item gc-q-section-verbal gc-q-type-rc"><div class="gc-q-stimulus gc-q-stimulus-text">A made-up passage about lighthouse keepers.</div><div class="gc-q-questions"><div class="gc-qw-partnav">Question ${activeN} of 2</div>`
  + fieldset(1, activeN === 1, 'The primary purpose of the passage is to', ['praise keepers', 'correct a view &amp; note a use', 'explain <i>lamps</i>', 'compare islands', 'describe birds'])
  + fieldset(2, activeN === 2, 'Which of the following statements is supported by this passage?<br>I.&nbsp;Keepers wrote logs.<br>II. Keepers were historians.', ['I only', 'II only', 'I and II', 'Neither', 'Both <span><b>nested</b> text</span>'])
  + '</div></div>';

test('promptFromStencil: the asked question, its options; the active one when no number', () => {
  const a = promptFromStencil(stencil(1), 1);
  assert.equal(a.prompt, 'The primary purpose of the passage is to');
  assert.deepEqual(a.options, ['praise keepers', 'correct a view & note a use', 'explain lamps', 'compare islands', 'describe birds']);
  const b = promptFromStencil(stencil(1), 2);
  assert.equal(b.prompt, 'Which of the following statements is supported by this passage?\nI. Keepers wrote logs.\nII. Keepers were historians.');
  assert.equal(b.options[4], 'Both nested text');
  assert.equal(promptFromStencil(stencil(2)).prompt.slice(0, 18), 'Which of the follo'); // no number: the active one
  assert.equal(promptFromStencil('<div class="gc-q-item"><div class="gc-q-stimulus">CR argument</div></div>'), null);
  assert.equal(promptFromStencil(''), null); assert.equal(promptFromStencil(null), null);
  assert.equal(htmlText('a&#39;b &#x2014; c&nbsp;d &lt;e&gt;'), "a'b — c d <e>");
});

test('rcType: question type from the wording', () => {
  const cases = {
    'Which of the following can be inferred from the passage?': 'Inference',
    'The author would most likely not agree with which of the following?': 'Inference',
    'It can be inferred from the passage that the author would most likely agree with which of the following?': 'Inference',
    'Which of the following statements is supported by this passage?': 'Inference',
    'The passage provides support for which of the following assertions?': 'Inference',
    'In the context of the passage, the phrase "external degradation" refers to': 'Inference',
    'The primary purpose of the passage is to': 'Main idea / Purpose',
    'Which of the following would be the most appropriate title for the passage?': 'Main idea / Purpose',
    'What is the topic of this passage?': 'Main idea / Purpose',
    'The author of the passage is primarily concerned with': 'Main idea / Purpose',
    'The author mentions the high cost of energy in order to': 'Function / Structure',
    'The author develops his topic by': 'Function / Structure',
    'Which of the following best describes the organization of the passage?': 'Function / Structure',
    'According to the passage, which of the following is true of the keepers?': 'Detail',
    'The passage cites each of the following as contributing to the change EXCEPT': 'Detail',
    'The author expressly names each of the following places EXCEPT': 'Detail',
    "The author's attitude toward the reforms can best be described as": 'Tone / Attitude',
    'The idea that the gene pool can be replenished is regarded by the author with': 'Tone / Attitude',
    'Which of the following presents a situation most analogous to that described in the passage?': 'Application',
    'Which of the following, if true, would most weaken the argument in the second paragraph?': 'Strengthen / Weaken',
    'Which of the following assertions would most strengthen the author’s claim that historians erred?': 'Strengthen / Weaken',
    'Select the sentence in the passage that is the hardest': 'Other',
  };
  for (const [p, t] of Object.entries(cases)) assert.equal(History.rcType(p), t, p);
});

const rcRec = (adapter = 'gmatclub') => ({
  meta: { sid: 's1', adapter, exam: 'GMAT', section: 'Verbal', startUtc: '2026-12-17T08:00:00Z' },
  questions: [
    { i: 0, label: '1', title: 'Lighthouse keepers in the nineteenth : Reading · Q1', topic: 'Reading Comprehension', tags: ['Long Passage', 'Social Science'], subtopic: 'Social Science', stem: 'A made-up passage about lighthouse keepers. '.repeat(8), passage: 'gmatclub\nFORUMS GMAT MBA RESOURCES DEALS REVIEWS CHAT and the rest of the page' },
    { i: 1, label: '2', title: 'An argument : Critical Reasoning (CR)', topic: 'Critical Reasoning', stem: 'Argument. Which of the following most weakens it?', passage: 'SomeUser\nA long forum reply that is not a passage at all. '.repeat(10) },
  ],
});

test('tidy: menu bar and forum posts are not passages; RC passage = stem; RC sub-topic = question type once there is a wording', () => {
  const r = History.tidy(rcRec());
  assert.equal(r.questions[0].passage, r.questions[0].stem, 'RC passage is the stem');
  assert.equal(r.questions[1].passage, undefined, 'forum post dropped on a GMAT Club CR question');
  assert.equal(r.questions[0].subtopic, History.topicTags(['Long Passage', 'Social Science'])[0], 'no wording yet: picked from the tags as before');
  r.questions[0].prompt = 'It can be inferred from the passage that the keepers'; History.tidy(r);
  assert.equal(r.questions[0].subtopic, 'Inference'); assert.deepEqual(r.questions[0].tags, ['Long Passage', 'Social Science'], 'subject kept in tags');
  History.tidy(r); assert.equal(r.questions[0].subtopic, 'Inference', 'tidy twice: same');
  const other = History.tidy({ meta: { sid: 's2' }, questions: [{ i: 0, stem: 'x', passage: 'A real passage from another site. '.repeat(20) }] });
  assert.ok(other.questions[0].passage, 'other sites keep their passage');
});

test('missingPrompts + fillPrompt: older recordings get the wording and options, topic table follows', () => {
  const H = new History();
  const d = rcRec(); d.level = 'full'; d.events = [{ t: 0, type: 1, q: 0 }, { t: 60000, type: 5, q: 0, arg: 0 }, { t: 70000, type: 2, q: 0 }]; d.meta.strings = ['B']; d.cursor = [];
  d.questions[0].final = 'B'; d.questions[0].answer = 'B'; d.questions[0].fp = 'fpA';
  assert.equal(H.ingest(d), 'added');
  assert.deepEqual(H.missingPrompts().map((x) => [x.qid, x.n]), [['s1:0', 1]]);
  assert.equal(H.fillPrompt('s1:0', promptFromStencil(stencil(1), 1)), true);
  assert.equal(H.fillPrompt('s1:0', { prompt: 'again' }), false, 'filled once');
  assert.equal(H.fillPrompt('nope:0', { prompt: 'x' }), false);
  const q = H.byId.get('s1').questions[0];
  assert.equal(q.prompt, 'The primary purpose of the passage is to'); assert.equal(q.options.length, 5); assert.equal(q.subtopic, 'Main idea / Purpose');
  assert.deepEqual(H.missingPrompts(), []);
  assert.ok(Object.keys(H.aggregates().byTopic).some((k) => k.endsWith('Reading Comprehension|Main idea / Purpose')), Object.keys(H.aggregates().byTopic).join());
  const back = History.fromJSON(JSON.parse(JSON.stringify(H.toJSON())));
  assert.equal(back.byId.get('s1').questions[0].prompt, 'The primary purpose of the passage is to', 'kept when saved');
});
