// Redo queue (SPEC §13): every question you got wrong comes back after 1, 3, 7 and 21 days.
// Pure functions over a question's attempts, so the queue is always rebuilt from the recordings
// (hard rule 1): redoing a question with the extension on records a new attempt with the same
// fingerprint, and that attempt is what moves it along. Nothing is stored.

export const REDO_DAYS = [1, 3, 7, 21];
export const SAME_SITTING_MS = 12 * 3600 * 1000; // a right answer within 12 h of the last attempt is not a redo (it was just seen)
export const PER_DAY = 10;

const pad = (n) => String(n).padStart(2, '0');
/** Local calendar day "YYYY-MM-DD" of a time (ms). */
export const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const addDays = (t, n) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12).getTime(); };

/**
 * Where one question stands. attempts: [{at: ISO string, result: 'right'|'wrong'|other}] in any order.
 * Returns null when it was never got wrong, else
 * {stage: 'queued'|'learnt', step (0..4 right redos since the last mistake), wrongs, wrongAt, lastAt,
 *  dueDay ("YYYY-MM-DD", queued only), redoneDays: Set of days with a redo (right or wrong)}.
 */
export function redoState(attempts) {
  const list = (attempts || []).map((a) => ({ t: Date.parse(a.at), r: a.result })).filter((a) => !isNaN(a.t)).sort((a, b) => a.t - b.t);
  let wrongAt = null, lastAt = null, step = 0, wrongs = 0; const redoneDays = new Set();
  for (const a of list) {
    if (a.r !== 'right' && a.r !== 'wrong') continue; // skipped, no key yet, disputed: neither moves it
    const redo = wrongAt != null && a.t - lastAt >= SAME_SITTING_MS;
    if (a.r === 'wrong') { if (redo) redoneDays.add(dayOf(a.t)); wrongAt = a.t; lastAt = a.t; step = 0; wrongs++; }
    else if (redo) { step++; lastAt = a.t; redoneDays.add(dayOf(a.t)); }
  }
  if (wrongAt == null) return null;
  if (step >= REDO_DAYS.length) return { stage: 'learnt', step, wrongs, wrongAt, lastAt, redoneDays };
  return { stage: 'queued', step, wrongs, wrongAt, lastAt, dueDay: dayOf(addDays(lastAt, REDO_DAYS[step])), redoneDays };
}

/**
 * The queue. items: [{key, attempts, ...anything}] (one per question, attempts as for redoState).
 * Returns {due, upcoming, learnt, today, doneToday, perDay}: `due` = queued with dueDay ≤ today, most progress
 * first (a question on its 3rd redo is closer to learnt), then the longest waiting; `today` = the first
 * (perDay − doneToday) of them; `doneToday` = questions redone today; each item gets `.redo` (its state).
 */
export function redoQueue(items, { now = Date.now(), perDay = PER_DAY } = {}) {
  const today = dayOf(now);
  const due = [], upcoming = [], learnt = []; let doneToday = 0;
  for (const it of items || []) {
    const s = redoState(it.attempts); if (!s) continue;
    const x = { ...it, redo: s };
    if (s.redoneDays.has(today)) doneToday++;
    if (s.stage === 'learnt') learnt.push(x);
    else if (s.dueDay <= today) due.push(x);
    else upcoming.push(x);
  }
  due.sort((a, b) => b.redo.step - a.redo.step || a.redo.dueDay.localeCompare(b.redo.dueDay) || a.redo.wrongAt - b.redo.wrongAt);
  upcoming.sort((a, b) => a.redo.dueDay.localeCompare(b.redo.dueDay) || b.redo.step - a.redo.step);
  learnt.sort((a, b) => b.redo.lastAt - a.redo.lastAt);
  return { due, upcoming, learnt, today: due.slice(0, Math.max(0, perDay - doneToday)), doneToday, perDay };
}
