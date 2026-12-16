// Siddhi (16 Dec): "tagging is incorrect". GMAT Club lists tags A→Z, so the first tag was taken as the topic:
// a probability question became "Combinations", SC questions "Adjectives and Adverbs", and book names or notes slipped in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { History } from '../../codec/history.js';

test('the most specific topic tag is chosen, not the alphabetically first', () => {
  assert.equal(History.topicTags(['Combinations', 'Probability', 'Other'])[0], 'Probability');
  assert.equal(History.topicTags(['Geometry', 'Probability', 'GMAT Prep (Focus)'])[0], 'Probability');
  assert.equal(History.topicTags(['Fractions and Ratios', 'Mixture Problems', 'Other'])[0], 'Mixture Problems');
  assert.equal(History.topicTags(['Arithmetic', 'Number Properties', 'Official Guide'])[0], 'Number Properties');
  assert.equal(History.topicTags(['Adjectives and Adverbs', 'Idioms/Diction/Redundancy', 'Modifiers', 'Aristotle'])[0], 'Modifiers');
  assert.equal(History.topicTags(['Debatable OA', 'Inference', 'Kaplan'])[0], 'Inference');
  assert.equal(History.topicTags(['Math Related', 'Tables', 'Data Insights Review 2024-2025'])[0], 'Tables');
  assert.equal(History.topicTags(['Combinations', 'Jamboree'])[0], 'Combinations', 'a book name is never the topic');
  assert.deepEqual(History.topicTags(['Weaken', 'Competition Questions']), ['Weaken']);
});

test('tidy fixes old recordings, but keeps a topic a person or Claude chose', () => {
  const rec = { meta: { section: 'Quant' }, questions: [
    { topic: 'Problem Solving', subtopic: 'Combinations', tags: ['Combinations', 'Probability', 'Other'] },
    { topic: 'Problem Solving', subtopic: 'probability of draws', tags: ['Combinations', 'Probability'] }] };
  History.tidy(rec);
  assert.equal(rec.questions[0].subtopic, 'Probability');
  assert.equal(rec.questions[1].subtopic, 'probability of draws');
});
