// What each screen shows, worked out from the history. Pure functions (ported from web/app.js render* code).
import { History } from '../../../codec/history.js';
import { validScore, projection, causes, timing, nextSteps, DEFAULT_TARGET } from '../../../codec/score.js';
import { redoQueue, REDO_DAYS } from '../../../codec/redo.js';
export { REDO_DAYS };

export const pct = (x) => (x == null ? '–' : Math.round(x * 100) + '%');
export const mmss = (ms) => { const s = Math.round((ms || 0) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const LETTER = 'ABCDEF';
export const ansText = (v) => (v == null || v === '' ? '—' : typeof v === 'number' ? (LETTER[v] ?? String(v)) : String(v));
export const PATTERN = { second_guess: 'Changed a right answer to a wrong one', rush: 'Answered too fast and got it wrong', sink: 'Took far longer than usual', lucky: 'Very fast and right (possibly a guess)', unattempted: 'Left unanswered' };
export const STATUS = { right: 'Right', wrong: 'Wrong', skipped: 'Skipped', pending: 'No key yet', disputed: 'Key disputed' };
export const SEC_NAME = { q: 'Quant', v: 'Verbal', di: 'Data Insights' };
export const alsoTags = (q, main) => History.topicTags(q?.tags || []).filter((t) => t !== main).slice(0, 3);
const secLabel = (s) => (!s || s === 'na' ? 'Other' : s);

// ---------- streak ----------
const localDay = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const addDays = (key, n) => { const [y, m, d] = key.split('-').map(Number); return localDay(new Date(y, m - 1, d + n)); };
export function computeStreak(sessions, now = Date.now()) {
  const perDay = new Map();
  for (const r of sessions) { const n = (r.questions || []).length; if (!n || !r.meta?.startUtc) continue; const k = localDay(r.meta.startUtc); perDay.set(k, (perDay.get(k) || 0) + n); }
  const today = localDay(now), yesterday = addDays(today, -1), doneToday = perDay.has(today);
  let current = 0; for (let k = doneToday ? today : yesterday; perDay.has(k); k = addDays(k, -1)) current++;
  let best = 0, run = 0, prev = null;
  for (const k of [...perDay.keys()].sort()) { run = prev && addDays(prev, 1) === k ? run + 1 : 1; best = Math.max(best, run); prev = k; }
  const last14 = Array.from({ length: 14 }, (_, i) => { const k = addDays(today, i - 13); return { day: k, n: perDay.get(k) || 0 }; });
  const total = [...perDay.values()].reduce((a, b) => a + b, 0);
  return { current, best, doneToday, atRisk: !doneToday && current > 0, last14, total, today: perDay.get(today) || 0, beforeToday: total - (perDay.get(today) || 0), days: perDay.size };
}

// ---------- overview ----------
export function overview(H) {
  const all = H.sessions(); const agg = H.aggregates();
  const nQ = all.reduce((s, r) => s + r.questions.length, 0);
  const tot = Object.values(agg.byExamSection).reduce((a, v) => ({ acc: a.acc + (v.accuracy ?? 0) * v.n, w: a.w + (v.accuracy == null ? 0 : v.n) }), { acc: 0, w: 0 });
  const exams = new Set(Object.keys(agg.byExamSection).map((k) => k.split('|')[0]));
  const split = Object.entries(agg.byExamSection).filter(([, v]) => v.n).sort((a, b) => b[1].n - a[1].n).map(([k, v]) => { const [ex, sec] = k.split('|'); return { key: k, name: `${exams.size > 1 ? ex + ' ' : ''}${secLabel(sec)}`, n: v.n, accuracy: v.accuracy }; });
  const target = H.target ?? DEFAULT_TARGET;
  // average time on a question you answered (recovered rows have no timing; unanswered ones are left out)
  const times = [], bySec = {};
  for (const { rec, m } of H.rows()) if (!m.noTiming && m.final != null && m.final !== '' && m.timeMs > 0) { times.push(m.timeMs); const k = secLabel(rec.meta.section); (bySec[k] ||= []).push(m.timeMs); }
  const avgMs = times.length ? times.reduce((a, b) => a + b, 0) / times.length : null;
  // per section, against the exam's time per question (GMAT Focus: 45 min for 21 / 23 / 20 questions)
  const PACE = { Quant: 129, Verbal: 117, 'Data Insights': 135 };
  const avgBySection = Object.entries(bySec).sort((a, b) => b[1].length - a[1].length).map(([name, t]) => ({ name, n: t.length, avgS: t.reduce((a, b) => a + b, 0) / t.length / 1000, paceS: PACE[name] || null }));
  return { avgMs, timedN: times.length, avgBySection, sessions: all.length, questions: nQ, accuracy: tot.w ? tot.acc / tot.w : null, split, projection: projection(H.liveScores(), target), target, agg };
}

// ---------- topics, timing, next steps ----------
const whyMap = (H) => causes([...H.rows()].map(({ rec, m, topic, subtopic }) => ({ key: `${rec.meta.exam || 'OTHER'}|${rec.meta.section || 'na'}|${topic || 'Unlabeled'}${subtopic ? '|' + subtopic : ''}`, m })));
export function topicRows(H, agg = H.aggregates()) {
  const why = whyMap(H);
  const oneExam = new Set(Object.keys(agg.byTopic).map((k) => k.split('|')[0])).size <= 1;
  return Object.entries(agg.byTopic).map(([k, v]) => {
    const kk = k.split('|'); const c = why[k] || { wrong: 0, concept: 0, time: 0, careless: 0 };
    const main = c.wrong ? ['concept', 'time', 'careless'].reduce((a, x) => (c[x] > c[a] ? x : a), 'concept') : null;
    return { key: k, kk, sec: `${oneExam ? '' : kk[0] + ' '}${secLabel(kk[1])}`, section: secLabel(kk[1]), topic: kk.slice(2).join(' · '), c, main, noLongerOnGmat: kk[0] === 'GMAT' && /^Sentence Correction/.test(kk.slice(2).join(' · ')), ...v };
  }).filter((r) => r.n >= 1);
}
export const timingRows = (H) => { const rows = []; for (const { rec, m } of H.rows()) rows.push({ key: `${rec.meta.exam || 'OTHER'}|${rec.meta.section || 'na'}`, sid: rec.meta.sid, i: m.i, nInSession: rec.metrics.length, m }); return rows; };
export function timingView(H) {
  const t = timing(timingRows(H));
  const oneExam = new Set(Object.keys(t).map((k) => k.split('|')[0])).size <= 1;
  return Object.keys(t).filter((k) => t[k].n >= 5).sort((a, b) => t[b].n - t[a].n).map((k) => {
    const v = t[k]; const [ex, sec] = k.split('|'); const P = v.paceS; const lines = [];
    lines.push({ text: `Typical time per question: ${mmss(v.medianS * 1000)}${P ? ` (the exam allows about ${mmss(P * 1000)})` : ''}.`, flag: !!(P && v.medianS > P) });
    if (v.overPace != null) lines.push({ text: `Questions well over the exam's time (more than ${mmss(1.5 * P * 1000)}): ${pct(v.overPace)}.`, flag: v.overPace > 0.15 });
    if (v.fastAcc != null) lines.push({ text: `Right within the exam's time: ${pct(v.fastAcc)}.${v.slowAcc != null ? ` Right when you took longer: ${pct(v.slowAcc)}.` : ''}${v.slowAcc != null && v.slowAcc < v.fastAcc ? ' Taking longer did not help: when stuck, guess and move on.' : ''}`, flag: v.slowAcc != null && v.slowAcc < v.fastAcc });
    if (v.sinks) { const right = Math.round((v.sinkAcc ?? 0) * v.sinks); lines.push({ text: `${v.sinks} question${v.sinks > 1 ? 's' : ''} took far longer than usual (over ${mmss(2.5 * v.medianS * 1000)}); ${right} of ${v.sinks} right.`, flag: v.sinkAcc != null && v.sinkAcc < 0.5 }); }
    if (v.endAcc != null && v.restAcc != null) lines.push({ text: `Last 5 questions of a section: ${pct(v.endAcc)} right, ${pct(v.restAcc)} earlier.${v.endAcc < v.restAcc - 0.1 ? ' A drop at the end usually means rushing.' : ''}`, flag: v.endAcc < v.restAcc - 0.1 });
    return { key: k, name: `${oneExam ? '' : ex + ' '}${secLabel(sec)}`, n: v.n, medianS: v.medianS, paceS: P, lines };
  });
}
export function nextView(H, agg = H.aggregates()) {
  const all = H.sessions(); const nQ = all.reduce((s, r) => s + r.questions.length, 0);
  const rows = topicRows(H, agg);
  const steps = nextSteps({ topics: rows.filter((t) => t.topic !== 'Unlabeled' && !t.noLongerOnGmat), timing: timing(timingRows(H)), hasOfficial: H.liveScores().some((x) => x.kind === 'official' && validScore(x).ok), nQuestions: nQ });
  const sc = rows.filter((t) => t.noLongerOnGmat).reduce((a, t) => a + t.n, 0);
  const sub = (steps.length ? `Based on the ${nQ.toLocaleString()} questions you have practised. The first is where you lose the most marks.` : 'Nothing stands out yet. Keep practising with the extension on; suggestions appear once there is enough to go on.') + (sc ? ` ${sc} Sentence Correction question${sc > 1 ? 's are' : ' is'} left out: no longer on the GMAT.` : '');
  return { steps, sub };
}
export function patternsView(agg) {
  const total = Object.values(agg.byPattern).reduce((a, b) => a + b, 0) || 1;
  return Object.entries(agg.byPattern).sort((a, b) => b[1] - a[1]).map(([p, n]) => ({ key: p, name: PATTERN[p] || p, n, share: n / total }));
}
export function trendView(agg) {
  const series = {};
  for (const [k, v] of Object.entries(agg.trend)) { const [ex, wk] = k.split('|'); if (v.accuracy == null) continue; (series[ex] ||= []).push({ week: wk, accuracy: v.accuracy, n: v.n }); }
  for (const s of Object.values(series)) s.sort((a, b) => a.week.localeCompare(b.week));
  const weeks = [...new Set(Object.values(series).flat().map((p) => p.week))].sort();
  return { series, weeks };
}
export function healthView(H, agg, diagnostics) {
  const all = H.sessions(); const n = (f) => all.filter(f).length;
  return [
    [n((r) => r.meta.recovered), 'section(s) recovered after Chrome closed'],
    [n((r) => r.level === 'core'), 'image(s) read from the backup strip (hidden data was stripped)'],
    [n((r) => r.meta.verifyFailed), 'image(s) failed their save check'],
    [n((r) => (r.meta.diag?.tickErrors || 0) > 0), 'section(s) with recorder errors'],
    [n((r) => r.questions.some((q) => !q.stem)), 'section(s) with a question whose text was not captured'],
    [agg.disputed || 0, 'answer key(s) disputed by Claude'],
  ].filter(([k]) => k > 0).map(([k, t]) => `${k} ${t}`).concat(diagnostics.length ? [] : []);
}

// ---------- one session, question by question ----------
export function sessionView(H, sid) {
  const r = H.byId.get(sid); if (!r) return null;
  const right = r.metrics.filter((m) => m.correct === true).length, judged = r.metrics.filter((m) => m.correct != null).length;
  const att = r.metrics.filter((m) => m.final != null && m.final !== '').length;
  const sec = r.meta.section && r.meta.section !== 'na' ? r.meta.section : '';
  const st = new Date(r.meta.startUtc);
  const maxT = Math.max(1, ...r.metrics.map((m) => m.timeMs));
  const cells = r.metrics.map((m) => {
    const q = r.questions.find((x) => x.i === m.i) || {};
    const state = m.final == null || m.final === '' ? 'skip' : m.correct === true ? 'right' : m.correct === false ? 'wrong' : 'pending';
    return { m, q, lab: H.labelOf(q), state, t: m.timeMs / maxT };
  });
  return {
    r, title: `${r.meta.mock || 'Practice'}${sec ? ' — ' + sec : ''}`, exam: r.meta.exam, section: sec, platform: r.meta.platform, when: isNaN(st) ? null : st,
    n: r.metrics.length, answered: att, right, judged, durationMs: r.meta.durationMs, recovered: !!r.meta.recovered, cells,
  };
}
export function questionFacts(m) {
  return [['Total time', mmss(m.timeMs)], ['Before first answer', m.readMs == null ? '—' : mmss(m.readMs)], ['Times opened', m.visits ?? '—'], ['Answers, in order', (m.trail || []).length ? m.trail.map(ansText).join(' → ') : 'none'], ['Final answer', ansText(m.final)], ['Correct answer', m.answer == null ? 'not known yet' : ansText(m.answer)], ['Options you paused on', (m.hoverOpts || []).length ? m.hoverOpts.map(ansText).join(', ') : 'none'], ['Away from the test', mmss(m.focusLostMs)], ['No activity', mmss(m.idleMs)]];
}

// ---------- question bank ----------
const ver = (v) => String(v || '0').split('.').map((x) => +x || 0).reduce((a, x) => a * 1000 + x, 0);
export const isEarlyTest = (r) => r.rec.meta?.ext && ver(r.rec.meta.ext) < ver('0.3.1');
export const MARK = { right: '✓', wrong: '✗', skipped: '–', pending: '?', disputed: '!' };
export function bankRows(H, core) {
  const out = [], seen = new Set();
  for (const { rec, q, m, topic, subtopic, difficulty, disputed } of H.rows()) {
    const qid = `${rec.meta.sid}:${q.i}`; seen.add(qid);
    const status = m.final == null || m.final === '' ? 'skipped' : disputed ? 'disputed' : m.correct === true ? 'right' : m.correct === false ? 'wrong' : 'pending';
    out.push({ qid, rec, q, m, topic, subtopic, difficulty, status, exam: rec.meta.exam || 'OTHER', section: rec.meta.section || '', date: rec.meta.startUtc });
  }
  for (const [qid, { data }] of core.qImages()) {
    if (seen.has(qid)) continue;
    const m = data.metrics || {}, q = data.question || {};
    const status = m.final == null || m.final === '' ? 'skipped' : m.correct === true ? 'right' : m.correct === false ? 'wrong' : 'pending';
    out.push({ qid, rec: { meta: data.meta }, q: { ...q, i: data.i }, m: { trail: [], patterns: [], hoverOpts: [], ...m }, topic: q.topic, subtopic: q.subtopic, difficulty: q.difficulty, status, exam: data.meta?.exam || 'OTHER', section: data.meta?.section || '', date: data.meta?.startUtc });
  }
  return out;
}
const qKey = (r) => r.q.fp || (r.q.title ? 't:' + r.q.title : null) || (r.q.stem ? 's:' + r.q.stem.slice(0, 120) : r.qid);
export function groupQuestions(rows) {
  const by = new Map();
  for (const r of rows) { const k = qKey(r); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  return [...by.values()].map((att) => {
    att.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.q.i - b.q.i);
    const answered = att.filter((a) => a.status !== 'skipped');
    const best = answered.length ? answered[answered.length - 1] : att[att.length - 1];
    return { ...best, attempts: att, qids: att.map((a) => a.qid).reverse(), totalMs: att.reduce((s, a) => s + (a.m.timeMs || 0), 0) };
  });
}
export const cleanTitle = (q) => { const t = String(q.title || ''); const s = t.includes(' : ') ? t.slice(0, t.lastIndexOf(' : ')).trim() : t; return (s.length >= 25 ? s + '…' : '') || String(q.stem || t).slice(0, 160); };

// ---------- redo queue (SPEC §13) ----------
const pageUrl = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u.replace(/#.*$/, '') : null);
/** Mistakes to redo: the queue from codec/redo.js over the question bank (repeat attempts grouped by fingerprint). */
export function redoView(H, core, now = Date.now()) {
  const groups = groupQuestions(bankRows(H, core));
  const items = [];
  for (const g of groups) {
    if (g.exam === 'GMAT' && /^Sentence Correction/.test(g.topic || '')) continue; // no longer on the GMAT
    if (g.attempts.some((a) => a.status === 'disputed')) continue; // the key itself is in doubt
    const attempts = g.attempts.map((a) => ({ at: a.date, result: a.status }));
    // the page to redo it on: the question's own address, else its picture's, else the section's (one-question sections)
    let url = null;
    for (const a of [...g.attempts].reverse()) { url = pageUrl(a.q.url) || pageUrl(core?.qImages?.().get(a.qid)?.data?.question?.url) || (a.rec.questions?.length === 1 ? pageUrl(a.rec.meta?.url) : null); if (url) break; }
    const lab = H.labelOf(g.q);
    items.push({ key: g.qids[0], qid: g.qid, qids: g.qids, q: g.q, title: cleanTitle(g.q), section: g.section ? (g.section === 'na' ? '' : g.section) : '', exam: g.exam, topic: lab.topic || g.topic || null, subtopic: lab.subtopic || g.subtopic || null, url, attempts, tries: g.attempts.length });
  }
  return redoQueue(items, { now });
}
