#!/usr/bin/env node
// Developer export: turns a MockTracker folder (for example a Google Drive zip, unzipped) into flat files for analysis.
//   node scripts/export.mjs <folder> [outFolder]
// Writes: attempts.csv (one row per question attempt, with every metric), events.csv (every click, change, visit,
// focus and idle event with its time), sessions.csv, questions.jsonl (full question text, options, answer key,
// solution, links and the saved question/answer HTML), skipped.txt (files that could not be read, and why).
// Reads every .png (sections, question images, review images); answer keys from review pages and the website's
// topics and answer-key checks (dashboard-state.json, if it is in the folder) are applied.
import fs from 'node:fs'; import path from 'node:path';
import { decode } from '../codec/mtpng.js';
import { computeMetrics } from '../codec/metrics.js';
import { EV_NAME } from '../codec/events.js';

const [src, outArg] = process.argv.slice(2);
if (!src) { console.error('usage: node scripts/export.mjs <MockTracker folder> [out folder]'); process.exit(1); }
const out = outArg || path.join(src, '_export');
fs.mkdirSync(out, { recursive: true });

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.name.startsWith('_') ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const csv = (rows, cols) => [cols.join(','), ...rows.map((r) => cols.map((c) => { const v = r[c]; const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(','))].join('\n') + '\n';

const sessions = new Map(), questionImgs = new Map(), reviews = [], skipped = [];
for (const f of walk(src).filter((x) => /\.png$/i.test(x) && !/-answer\.png$/i.test(x))) {
  let d; try { d = await decode(new Uint8Array(fs.readFileSync(f))); } catch (e) { skipped.push(`${f}\t${e.message}`); continue; }
  if (!d || d.level === 'none') { skipped.push(`${f}\tnot a Mock Tracker image`); continue; }
  if (d.kind === 'question') questionImgs.set(d.qdata.qid, { ...d.qdata, file: path.relative(src, f) });
  else if (d.kind === 'review') reviews.push(d);
  else if (d.meta?.sid) { const prev = sessions.get(d.meta.sid); if (!prev || (prev.level !== 'full' && d.level === 'full')) sessions.set(d.meta.sid, { ...d, file: path.relative(src, f) }); }
  else skipped.push(`${f}\tno session id`);
}
// answer keys found later on solution pages
for (const r of reviews) for (const p of r.review?.patches || []) {
  const s = sessions.get(p.sid); const q = s?.questions.find((x) => x.i === p.q); if (!q || !p.set) continue;
  Object.assign(q, p.set); if ('answer' in p.set && !('correct' in p.set)) delete q.correct; // re-derived from the new key
}

// what the website worked out (Claude's topics, your corrections, answer-key checks), from dashboard-state.json in the zip
const stFile = walk(src).find((f) => path.basename(f) === 'dashboard-state.json');
const st = stFile ? JSON.parse(fs.readFileSync(stFile, 'utf8')) : {};
const labels = new Map(st.labels || []), verdicts = new Map(st.verdicts || []);
const attempts = [], events = [], sess = [], qjson = [];
for (const s of [...sessions.values()].sort((a, b) => String(a.meta.startUtc).localeCompare(String(b.meta.startUtc)))) {
  const m = s.meta, rows = computeMetrics(s);
  sess.push({ sid: m.sid, person: m.person || '', exam: m.exam, platform: m.platform, mock: m.mock, section: m.section, startUtc: m.startUtc, durationMs: m.durationMs, questions: s.questions.length, endReason: m.endReason, recovered: m.recovered, ext: m.ext, level: s.level, file: s.file });
  for (const q of s.questions) {
    const r = rows.find((x) => x.i === q.i) || {}; const qi = questionImgs.get(`${m.sid}:${q.i}`);
    attempts.push({ sid: m.sid, person: m.person || '', exam: m.exam, mock: m.mock, section: m.section, date: m.startUtc, i: q.i, label: q.label, fp: q.fp, topic: labels.get(q.fp)?.topic ?? q.topic, subtopic: labels.get(q.fp)?.subtopic ?? q.subtopic, difficulty: labels.get(q.fp)?.difficulty ?? q.difficulty, topicBy: labels.get(q.fp)?.source || (q.topic ? 'site' : ''), keyCheck: verdicts.get(q.fp)?.verdict || '',
      final: r.final, answer: r.answer, correct: r.correct, timeMs: r.timeMs, readMs: r.readMs, visits: r.visits, changes: r.changes, trail: r.trail, hoverOpts: r.hoverOpts, focusLostMs: r.focusLostMs, idleMs: r.idleMs, marked: r.marked, patterns: r.patterns,
      prefilled: q.prefilled, url: q.url, hasPicture: !!qi, hasQuestionHtml: !!qi?.html?.question, hasAnswerHtml: !!qi?.html?.answer });
    qjson.push(JSON.stringify({ sid: m.sid, i: q.i, label: q.label, fp: q.fp, stem: q.stem, options: q.options, answer: q.answer, answerSource: q.answerSource, solution: q.solution, url: q.url, title: q.title, html: qi?.html || null, picture: qi?.file || null }));
  }
  for (const e of s.events) events.push({ sid: m.sid, t: e.t, type: EV_NAME[e.type] || e.type, q: e.q, arg: e.arg });
}
fs.writeFileSync(path.join(out, 'attempts.csv'), csv(attempts, Object.keys(attempts[0] || { sid: 0 })));
fs.writeFileSync(path.join(out, 'events.csv'), csv(events, ['sid', 't', 'type', 'q', 'arg']));
fs.writeFileSync(path.join(out, 'sessions.csv'), csv(sess, Object.keys(sess[0] || { sid: 0 })));
fs.writeFileSync(path.join(out, 'questions.jsonl'), qjson.join('\n') + (qjson.length ? '\n' : ''));
fs.writeFileSync(path.join(out, 'skipped.txt'), skipped.join('\n') + (skipped.length ? '\n' : ''));
console.log(`${sessions.size} section(s), ${attempts.length} attempt(s), ${events.length} event(s), ${questionImgs.size} question image(s), ${skipped.length} skipped → ${out}`);
