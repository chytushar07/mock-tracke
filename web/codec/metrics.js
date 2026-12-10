// Derived per-question metrics and automatic error patterns. See SPEC §4.
import { EV } from './events.js';

const isEmpty = (v) => v === null || v === undefined || v === '';
const same = (a, b) => (isEmpty(a) && isEmpty(b)) || String(a) === String(b);

export function median(xs) {
  const a = xs.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return 0;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/**
 * computeMetrics(decoded) — works on full decodes (events present) and on
 * core-level decodes (questions already carry timeMs/changes/readMs).
 */
export function computeMetrics(decoded) {
  const questions = Array.isArray(decoded?.questions) ? decoded.questions : [];
  const events = Array.isArray(decoded?.events) ? [...decoded.events] : [];
  const strings = decoded?.meta?.strings || [];
  const durationMs = Number(decoded?.meta?.durationMs) || 0;

  const st = new Map();
  const get = (i) => {
    if (!st.has(i)) st.set(i, {
      timeMs: 0, activeBeforeAnswer: 0, answered: false, readMs: null, visits: 0,
      changes: 0, trail: [], hoverOpts: [], focusLostMs: 0, idleMs: 0, marked: false,
      pauseMs: 0, cur: undefined,
    });
    return st.get(i);
  };
  for (const q of questions) if (q && Number.isInteger(q.i)) get(q.i);

  // Stable sort by time; events with equal t keep recorded order.
  events.forEach((e, k) => (e._k = k));
  events.sort((a, b) => (a.t - b.t) || (a._k - b._k));

  let cur = null, enterT = 0, focusQ = null, focusT = 0, idleQ = null, idleT = 0, lastT = 0;
  const close = (t) => {
    if (cur === null) return;
    const s = get(cur);
    const d = Math.max(0, t - enterT);
    s.timeMs += d;
    if (!s.answered) s.activeBeforeAnswer += d;
    cur = null;
  };
  const answer = (q, value, t) => {
    const s = get(q);
    if (!s.answered) {
      // reading time = active time on this question until its first answer
      s.answered = true;
      const open = cur === q ? Math.max(0, t - enterT) : 0;
      s.readMs = Math.max(0, s.activeBeforeAnswer + open - s.pauseMs);
      s.trail.push(value); s.cur = value;
      return;
    }
    const lastAns = s.trail[s.trail.length - 1];
    s.cur = value;
    if (same(value, lastAns)) return;
    s.changes += 1; s.trail.push(value);
  };

  for (const e of events) {
    const t = Number(e.t) || 0; lastT = Math.max(lastT, t);
    const q = Number.isInteger(e.q) && e.q >= 0 ? e.q : null;
    switch (e.type) {
      case EV.Q_ENTER:
        if (q === null) break;
        close(t); cur = q; enterT = t; get(q).visits += 1; break;
      case EV.Q_LEAVE:
        if (cur !== null && (q === null || q === cur)) close(t); break;
      case EV.SUBMIT: close(t); break;
      case EV.SELECT: if (q !== null) answer(q, e.arg, t); break;
      case EV.TEXT: if (q !== null) answer(q, strings[e.arg] ?? null, t); break;
      case EV.CLEAR: if (q !== null) get(q).cur = null; break; // not an answer: no trail entry, no change
      case EV.MARK: if (q !== null) get(q).marked = true; break;
      case EV.UNMARK: if (q !== null) get(q).marked = false; break;
      case EV.HOVER_OPT: if (q !== null) get(q).hoverOpts.push(e.arg); break;
      case EV.PAUSE: {
        const target = cur; // a pause between visits belongs to no question
        if (target !== null) get(target).pauseMs += (Number(e.arg) || 0) * 1000;
        break;
      }
      case EV.FOCUS_LOST: focusQ = cur ?? q; focusT = t; break;
      case EV.FOCUS_GAIN:
        if (focusQ !== null) get(focusQ).focusLostMs += Math.max(0, t - focusT);
        focusQ = null; break;
      case EV.IDLE_START: idleQ = cur ?? q; idleT = t; break;
      case EV.IDLE_END:
        if (idleQ !== null) get(idleQ).idleMs += Math.max(0, t - idleT);
        idleQ = null; break;
      default: break;
    }
  }
  close(Math.max(lastT, durationMs || lastT));

  const rows = [];
  const byI = new Map(questions.filter(Boolean).map((q) => [q.i, q]));
  for (const [i, s] of [...st.entries()].sort((a, b) => a[0] - b[0])) {
    if (byI.size && !byI.has(i)) continue; // events for unknown questions don't create phantom rows
    const q = byI.get(i) || {};
    const hasEvents = events.length > 0;
    const timeMs = hasEvents ? Math.max(0, s.timeMs - s.pauseMs) : (Number(q.timeMs) || 0);
    const final = q.final !== undefined && q.final !== null ? q.final : (hasEvents ? (s.cur ?? null) : null);
    let correct = q.correct ?? null;
    if (correct === null && !isEmpty(q.answer) && !isEmpty(final)) correct = same(final, q.answer);
    rows.push({
      i, label: q.label ?? String(i + 1),
      timeMs,
      readMs: hasEvents ? (s.readMs ?? null) : (q.readMs ?? null),
      visits: hasEvents ? s.visits : (q.visits ?? 0),
      changes: hasEvents ? s.changes : (Number(q.changes) || 0),
      trail: s.trail, hoverOpts: s.hoverOpts,
      focusLostMs: s.focusLostMs, idleMs: s.idleMs, marked: s.marked,
      final, correct, answer: q.answer ?? null, patterns: [],
    });
  }

  const med = median(rows.filter((r) => r.timeMs > 0).map((r) => r.timeMs));
  for (const r of rows) {
    const p = r.patterns;
    if (isEmpty(r.final)) { r.correct = null; p.push('unattempted'); continue; }
    if (r.correct === false && !isEmpty(r.answer) && r.trail.some((v) => same(v, r.answer))) p.push('second_guess');
    if (med > 0 && r.correct === false && r.timeMs < 0.3 * med) p.push('rush');
    if (med > 0 && r.timeMs > 2.5 * med) p.push('sink');
    if (med > 0 && r.correct === true && r.timeMs < 0.25 * med && (r.readMs ?? Infinity) < 15000) p.push('lucky');
  }
  return rows;
}
