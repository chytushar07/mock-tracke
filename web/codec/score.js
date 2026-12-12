// Score dashboard logic: typed-in mock scores, projection, why answers were wrong, timing. See SPEC §10.
const r3 = (x) => +x.toFixed(3);
const acc = (list) => { const j = list.filter((m) => m.correct === true || m.correct === false); return j.length ? r3(j.filter((m) => m.correct).length / j.length) : null; };
const med = (xs) => { const a = xs.filter(Number.isFinite).sort((x, y) => x - y); if (!a.length) return 0; const k = a.length >> 1; return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2; };

export const DEFAULT_TARGET = 745;
export const GMAT_PACE_S = { Quant: 2700 / 21, Verbal: 2700 / 23, 'Data Insights': 2700 / 20 };
const SECTIONS = { q: 'Quant', v: 'Verbal', di: 'Data Insights' };

export const isTotal = (t) => Number.isInteger(t) && t >= 205 && t <= 805 && t % 10 === 5;
export const snapTotal = (x) => Math.min(805, Math.max(205, Math.round((x - 5) / 10) * 10 + 5));

export function validScore(s) {
  const errors = [];
  if (!s || typeof s !== 'object') return { ok: false, errors: ['no score'] };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s.date || '')) || isNaN(Date.parse(s.date))) errors.push('the date is missing or not valid');
  if (s.kind !== 'official' && s.kind !== 'other') errors.push('choose the type of test');
  if (!isTotal(s.total)) errors.push('the total score must be between 205 and 805 and end in 5 (for example 655)');
  for (const k of Object.keys(SECTIONS)) {
    if (s[k] == null || s[k] === '') continue;
    if (!Number.isInteger(s[k]) || s[k] < 60 || s[k] > 90) errors.push(`the ${SECTIONS[k]} score must be a whole number between 60 and 90`);
  }
  return { ok: errors.length === 0, errors };
}

export function projection(scores, target = DEFAULT_TARGET) {
  const all = (scores || []).filter((s) => validScore(s).ok);
  const off = all.filter((s) => s.kind === 'official').sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)));
  if (!off.length) return null;
  const last3 = off.slice(-3).map((s) => s.total);
  const projected = snapTotal(last3.reduce((a, b) => a + b, 0) / last3.length);
  const ys = off.slice(-5).map((s) => s.total);
  let trendPerMock = 0;
  if (ys.length > 1) {
    const n = ys.length, mx = (n - 1) / 2, my = ys.reduce((a, b) => a + b, 0) / n;
    let num = 0, den = 0; ys.forEach((y, x) => { num += (x - mx) * (y - my); den += (x - mx) ** 2; });
    trendPerMock = +(num / den).toFixed(1);
  }
  const full = [...off].reverse().find((s) => ['q', 'v', 'di'].every((k) => Number.isInteger(s[k])));
  const weakest = full ? ['q', 'v', 'di'].reduce((a, k) => (full[k] < full[a] ? k : a), 'q') : null;
  return { projected, low: Math.min(...last3), high: Math.max(...last3), n: off.length, trendPerMock, gap: target - projected, weakest, other: all.length - off.length };
}

export function causes(rows) {
  const out = {};
  for (const { key, m } of rows) {
    const unatt = (m.patterns || []).includes('unattempted');
    if (m.correct !== false && !unatt) continue;
    const o = (out[key] ??= { wrong: 0, concept: 0, time: 0, careless: 0 });
    o.wrong++;
    const p = m.patterns || [];
    if (unatt || p.includes('sink') || p.includes('rush')) o.time++;
    else if (p.includes('second_guess')) o.careless++;
    else o.concept++;
  }
  return out;
}

export function timing(rows) {
  const by = {};
  for (const r of rows) (by[r.key] ??= []).push(r);
  const out = {};
  for (const [key, list] of Object.entries(by)) {
    const [exam, section] = key.split('|');
    const paceS = exam === 'GMAT' ? GMAT_PACE_S[section] ?? null : null;
    const ms = list.map((r) => r.m);
    const sec = (m) => (m.timeMs || 0) / 1000;
    const end = list.filter((r) => r.nInSession >= 10 && r.i >= r.nInSession - 5).map((r) => r.m);
    const rest = list.filter((r) => r.nInSession >= 10 && r.i < r.nInSession - 5).map((r) => r.m);
    const sinks = ms.filter((m) => (m.patterns || []).includes('sink'));
    out[key] = {
      n: ms.length, medianS: Math.round(med(ms.map(sec))), paceS: paceS == null ? null : Math.round(paceS),
      overPace: paceS == null || !ms.length ? null : r3(ms.filter((m) => sec(m) > 1.5 * paceS).length / ms.length),
      fastAcc: paceS == null ? null : acc(ms.filter((m) => sec(m) <= paceS)),
      slowAcc: paceS == null ? null : acc(ms.filter((m) => sec(m) > 1.5 * paceS)),
      sinks: sinks.length, sinkAcc: acc(sinks), endAcc: acc(end), restAcc: acc(rest),
    };
  }
  return out;
}
