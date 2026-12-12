// Real data from Siddhi's first two days: Sentence Correction was recorded with no section, the "passage" was a
// forum profile box, and the tracker's own page / unanswered open tabs were recorded. History.tidy / isNoise fix that.
import test from 'node:test';
import assert from 'node:assert/strict';
import { History } from '../../codec/history.js';

test('tidy: GMAT type from a cut-off title or tags; section from its questions; profile box is not a passage', () => {
  const rec = History.tidy({ meta: { section: '' }, questions: [
    { title: 'In recent years cattle breeders have increasingly used crossbreeding, : Sentenc', passage: 'GMATNinja\nExpert\nGMAT 2:\n800 Q51 V51\nKudos: 72' },
    { title: 'Jane Austen has firmly joined Shakespeare : Sentenc', tags: ['Grammatical/Rhetorical Construction'] },
    { title: 'no type in title', tags: ['Modifiers', 'Parallelism'] },
    { title: 'Editorialist : Critical Reasoning (CR)' },
  ] });
  assert.deepEqual(rec.questions.map((q) => q.topic), ['Sentence Correction', 'Sentence Correction', 'Sentence Correction', 'Critical Reasoning']);
  assert.equal(rec.meta.section, 'Verbal'); assert.equal(rec.meta.sectionInferred, true);
  assert.equal(rec.questions[0].passage, undefined, 'profile box dropped');
  const q = History.tidy({ meta: { section: 'Quant' }, questions: [{ title: 'x : Problem Solving (PS)', tags: ['Arithmetic'] }] });
  assert.equal(q.meta.section, 'Quant'); assert.equal(q.questions[0].topic, 'Problem Solving');
  const quantTags = History.tidy({ meta: {}, questions: [{ title: 'no type', tags: ['Exponents', 'Comparisons'] }] });
  assert.equal(quantTags.questions[0].topic, undefined, 'a maths tag stops the Sentence Correction guess');
});

test('isNoise: the tracker page, blank frames and an unanswered open tab are not practice; a real section is', () => {
  const ev = (types) => types.map((type, k) => ({ t: k * 1000, type, q: 0, arg: 0 }));
  assert.ok(History.isNoise({ meta: { exam: 'OTHER', platform: '4ed915e4-0463-48cd-a968-ea62f9ab7bf7.frame.claudeusercontent.com' }, questions: [{}], events: ev([1, 3]) }));
  assert.ok(History.isNoise({ meta: { exam: 'OTHER', platform: '' }, questions: [{ url: 'about:blank' }], events: ev([1]) }));
  assert.ok(History.isNoise({ meta: { exam: 'GMAT', platform: 'gmatclub.com', endReason: 'paused' }, questions: [{ url: 'https://gmatclub.com/forum/pat-will-walk' }], events: ev([1, 2, 1]) }));
  assert.ok(!History.isNoise({ meta: { exam: 'GMAT', platform: 'gmatclub.com', endReason: 'paused' }, questions: [{ url: 'https://gmatclub.com/forum/x' }], events: ev([1, 3]) }), 'answered: kept');
  assert.ok(!History.isNoise({ meta: { exam: 'CAT', platform: 'mock.example' }, questions: [{}, {}, {}], events: ev([1]) }), 'three questions, none answered (a real mock read-through): kept');
  assert.ok(!History.isNoise({ meta: { exam: 'GMAT', platform: 'gmatclub.com', endReason: 'manual' }, questions: [{}], events: ev([1]) }), 'stopped by hand: kept');
});

test('tidy also fixes sessions saved before the fix (no title or tags kept, only the subtopic)', () => {
  const h = History.fromJSON({ sessions: [{ sid: 'a', meta: { sid: 'a', section: 'na', startUtc: '2026-12-11T10:00:00Z' }, level: 'full', questions: [{ i: 0, subtopic: 'Comparisons' }, { i: 1, subtopic: 'Modifiers' }], metrics: [], events: [] }] });
  const r = h.byId.get('a');
  assert.equal(r.meta.section, 'Verbal'); assert.deepEqual(r.questions.map((q) => q.topic), ['Sentence Correction', 'Sentence Correction']);
});
