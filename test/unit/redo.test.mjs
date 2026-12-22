// Redo queue (SPEC §13): wrong questions come back after 1, 3, 7 and 21 days; a right redo moves one on,
// a wrong one starts it again, and the queue is worked out from the recorded attempts only.
process.env.TZ = 'Asia/Kolkata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redoState, redoQueue, REDO_DAYS, dayOf } from '../../codec/redo.js';

const at = (day, hh = 10) => new Date(`${day}T${String(hh).padStart(2, '0')}:00:00+05:30`).toISOString();
const A = (day, result, hh) => ({ at: at(day, hh), result });
const NOW = new Date('2026-12-22T18:00:00+05:30').getTime();

test('never wrong: not in the queue', () => {
  assert.equal(redoState([A('2026-12-10', 'right'), A('2026-12-12', 'right')]), null);
  assert.equal(redoState([]), null);
  assert.equal(redoState([A('2026-12-10', 'skipped'), A('2026-12-11', 'pending')]), null);
});

test('a mistake is due the next day, then 3, 7 and 21 days after each right redo, then learnt', () => {
  assert.deepEqual(REDO_DAYS, [1, 3, 7, 21]);
  let s = redoState([A('2026-12-10', 'wrong', 23)]);
  assert.equal(s.stage, 'queued'); assert.equal(s.step, 0); assert.equal(s.dueDay, '2026-12-11', 'next calendar day, even late at night');
  s = redoState([A('2026-12-10', 'wrong'), A('2026-12-11', 'right')]);
  assert.equal(s.step, 1); assert.equal(s.dueDay, '2026-12-14');
  s = redoState([A('2026-12-10', 'wrong'), A('2026-12-11', 'right'), A('2026-12-14', 'right')]);
  assert.equal(s.step, 2); assert.equal(s.dueDay, '2026-12-21');
  s = redoState([A('2026-12-10', 'wrong'), A('2026-12-11', 'right'), A('2026-12-14', 'right'), A('2026-12-21', 'right')]);
  assert.equal(s.step, 3); assert.equal(s.dueDay, '2027-01-11');
  s = redoState([A('2026-12-10', 'wrong'), A('2026-12-11', 'right'), A('2026-12-14', 'right'), A('2026-12-21', 'right'), A('2027-01-11', 'right')]);
  assert.equal(s.stage, 'learnt'); assert.equal(s.dueDay, undefined);
});

test('wrong again starts it again; a right answer straight after seeing the answer does not count', () => {
  let s = redoState([A('2026-12-10', 'wrong'), A('2026-12-11', 'right'), A('2026-12-14', 'wrong')]);
  assert.equal(s.step, 0); assert.equal(s.wrongs, 2); assert.equal(s.dueDay, '2026-12-15');
  s = redoState([A('2026-12-10', 'wrong', 10), A('2026-12-10', 'right', 11)]); // same sitting: just saw the answer
  assert.equal(s.step, 0); assert.equal(s.dueDay, '2026-12-11');
  s = redoState([A('2026-12-11', 'right'), A('2026-12-10', 'wrong')]); // order of the input does not matter
  assert.equal(s.step, 1);
  s = redoState([A('2026-12-10', 'wrong'), A('2026-12-12', 'skipped'), A('2026-12-13', 'pending')]); // neither moves it
  assert.equal(s.step, 0); assert.equal(s.dueDay, '2026-12-11');
  s = redoState([A('2026-12-10', 'right'), A('2026-12-11', 'wrong')]); // right before the mistake: irrelevant
  assert.equal(s.step, 0); assert.equal(s.wrongs, 1);
});

test('queue: due, upcoming and learnt; most progress first; today = 10 minus those done today', () => {
  const items = [
    { key: 'old', attempts: [A('2026-12-01', 'wrong')] },
    { key: 'new', attempts: [A('2026-12-21', 'wrong')] },
    { key: 'step2', attempts: [A('2026-12-01', 'wrong'), A('2026-12-02', 'right'), A('2026-12-05', 'right')] }, // due 12-12
    { key: 'later', attempts: [A('2026-12-20', 'wrong'), A('2026-12-21', 'right')] }, // due 12-24
    { key: 'fine', attempts: [A('2026-12-20', 'right')] },
    { key: 'done-today', attempts: [A('2026-12-20', 'wrong'), A('2026-12-22', 'right')] }, // redone today → due 12-25
    { key: 'learnt', attempts: [A('2026-11-01', 'wrong'), A('2026-11-02', 'right'), A('2026-11-05', 'right'), A('2026-11-12', 'right'), A('2026-12-03', 'right')] },
  ];
  const q = redoQueue(items, { now: NOW });
  assert.deepEqual(q.due.map((x) => x.key), ['step2', 'old', 'new']);
  assert.deepEqual(q.upcoming.map((x) => x.key), ['later', 'done-today']);
  assert.deepEqual(q.learnt.map((x) => x.key), ['learnt']);
  assert.equal(q.doneToday, 1);
  assert.equal(q.today.length, 3, 'fewer than 9 due: all of them');
  const many = Array.from({ length: 30 }, (_, k) => ({ key: 'm' + k, attempts: [A('2026-12-1' + (k % 9), 'wrong')] }));
  const q2 = redoQueue([...many, items[5]], { now: NOW });
  assert.equal(q2.due.length, 30); assert.equal(q2.today.length, 9, '10 a day, one already done');
  assert.equal(q2.today[0].redo.dueDay, '2026-12-11', 'longest waiting first');
  assert.equal(redoQueue(many, { now: NOW, perDay: 5 }).today.length, 5);
  assert.equal(dayOf(NOW), '2026-12-22');
});
