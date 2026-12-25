// "Road to 705" (owner, 23 Dec 2026, for Siddhi): section targets that add up to the total she wants, how she does on
// hard questions in each section, and today's question mix aimed at the biggest gap. Pure: works out from the history.
import { GMAT_PACE_S } from '../../../codec/score.js';

export const SECTIONS = ['Quant', 'Verbal', 'Data Insights'];
const DAY = 86400e3;
const localDay = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const isSC = (topic) => /^Sentence Correction/i.test(topic || '');
/** GMAT Club's level, e.g. "655-705" or "805+": hard when it starts at `min` or above (655 for a 705, 705 for 755+). */
export const isHard = (q, min = 655) => { const m = String(q?.level || '').match(/(\d{3})/); return m ? +m[1] >= min : min <= 655 && /hard/i.test(q?.difficulty || ''); };
export const hardFrom = (target) => (target >= 755 ? 705 : 655);
/** Section scores (60–90 each) whose sum gives about this total: 705 → 255, 745 → 261 (the total moves ~6.7 per point). */
export const sumFor = (total) => 180 + Math.ceil(((total - 205) * 3) / 20);

/** Spread a needed sum over the three sections: start from the latest official section scores and raise the lowest first. */
export function sectionTargets(need, current) {
  if (!current) { const base = Math.floor(need / 3); const t = [base, base, base]; for (let i = 0; i < need - 3 * base; i++) t[i]++; return t.map((x) => Math.min(90, x)); }
  const t = SECTIONS.map((s) => current[s]);
  for (let left = need - t.reduce((a, b) => a + b, 0); left > 0; left--) { const i = t.indexOf(Math.min(...t.filter((x) => x < 90))); if (i < 0) break; t[i]++; }
  return t;
}

export function roadView(H, { target = 705, now = Date.now() } = {}) {
  const need = sumFor(target); const hardMin = hardFrom(target);
  const official = H.liveScores().filter((s) => s.kind === 'official').sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const last = official.at(-1) || null;
  const full = (s) => SECTIONS.every((x) => Number.isInteger(s[{ Quant: 'q', Verbal: 'v', 'Data Insights': 'di' }[x]]));
  // An official exam with section scores comes first; without one, the latest other mock (e.g. GMAT Club) with section scores.
  const mocks = H.liveScores().filter((s) => s.kind !== 'official' && full(s)).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const withSecs = [...official].reverse().find(full) || mocks.at(-1) || null;
  const current = withSecs ? { Quant: withSecs.q, Verbal: withSecs.v, 'Data Insights': withSecs.di } : null;
  const targets = sectionTargets(need, current);
  const today = localDay(now), since14 = now - 14 * DAY, since30 = now - 30 * DAY;
  const per = Object.fromEntries(SECTIONS.map((s) => [s, { n14: 0, today: 0, hardN: 0, hardRight: 0, hardJudged: 0, timeMs: 0, timed: 0 }]));
  const days = new Map(); let sc14 = 0;
  for (const { rec, q, m, topic } of H.rows()) {
    if ((rec.meta.exam || 'GMAT') !== 'GMAT') continue;
    const s = rec.meta.section; const at = Date.parse(rec.meta.startUtc); const p = per[s];
    if (!p || isNaN(at)) continue;
    if (isSC(topic || q.topic)) { if (at >= since14) sc14++; continue; } // no longer on the GMAT: not part of the road
    if (at >= since14) { p.n14++; const d = localDay(at); days.set(d, (days.get(d) || 0) + 1); }
    if (localDay(at) === today) p.today++;
    if (at >= since30 && isHard(q, hardMin) && m.final != null && m.final !== '') { p.hardN++; if (m.correct != null) { p.hardJudged++; if (m.correct) p.hardRight++; } }
    if (at >= since30 && !m.noTiming && m.timeMs > 0) { p.timeMs += m.timeMs; p.timed++; }
  }
  const n14 = SECTIONS.reduce((a, s) => a + per[s].n14, 0);
  // today's goal: what a normal practice day looks like for her lately (20–60), split toward the gap
  const dayCounts = [...days.entries()].filter(([d]) => d !== today).map(([, n]) => n).sort((a, b) => a - b);
  const median = dayCounts.length ? dayCounts[Math.floor(dayCounts.length / 2)] : 30;
  const goal = Math.max(20, Math.min(60, Math.round(median / 5) * 5));
  const weights = SECTIONS.map((s, i) => current ? Math.max(0, targets[i] - current[s]) + 1 : Math.max(0.15, 2 / 3 - (n14 ? per[s].n14 / n14 : 1 / 3)));
  const wsum = weights.reduce((a, b) => a + b, 0);
  const goals = weights.map((w) => Math.round((goal * w) / wsum));
  goals[goals.indexOf(Math.max(...goals))] += goal - goals.reduce((a, b) => a + b, 0); // rounding lands on the biggest
  const sections = SECTIONS.map((s, i) => {
    const p = per[s];
    return {
      name: s, target: targets[i], current: current ? current[s] : null, gap: current ? Math.max(0, targets[i] - current[s]) : null,
      share14: n14 ? p.n14 / n14 : 0, n14: p.n14,
      hard: { n: p.hardN, judged: p.hardJudged, acc: p.hardJudged ? p.hardRight / p.hardJudged : null },
      avgS: p.timed ? p.timeMs / p.timed / 1000 : null, paceS: Math.round(GMAT_PACE_S[s]),
      goal: goals[i], doneToday: p.today,
    };
  });
  const focus = current ? sections.reduce((a, b) => (b.gap > a.gap ? b : a)) : sections.reduce((a, b) => (b.share14 < a.share14 ? b : a));
  return {
    target, need, hardMin, sections, goal, doneToday: sections.reduce((a, s) => a + s.doneToday, 0), focus: focus.name,
    basis: current ? (withSecs.kind === 'official' ? 'official' : 'mock') : 'balance', last, lastSections: withSecs || null,
    daysSinceOfficial: last ? Math.floor((now - Date.parse(last.date)) / DAY) : null, sc14,
  };
}
