#!/usr/bin/env node
// Recover attempts the extension missed, from GMAT Club's own Error Log (right/wrong, category, difficulty, link;
// no timing or answer changes). Writes normal Mock Tracker section images marked recovered, and can upload them
// to the person's Drive through the Drive script.
//   node scripts/recover-gmatclub.mjs rows.json <Name> [--out dir] [--upload <script URL> <passcode>]
// rows.json: [{ "title", "url", "category", "difficulty", "result": "right"|"wrong", "date": "YYYY-MM-DD" }, ...]
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { encodeSession, fileName } from '../codec/mtpng.js';

export const SECTION_OF = (cat = '') =>
  /Graphs|Tables|G&T|Multi-Source|MSR|Two-Part|TPA|Data Sufficiency|\bDS\b/i.test(cat) ? 'Data Insights'
    : /Critical|\bCR\b|Reading|\bRC\b|Sentence|\bSC\b/i.test(cat) ? 'Verbal'
      : /Problem Solving|\bPS\b|Quant/i.test(cat) ? 'Quant' : 'Other';
const uuid = (seed) => { const h = crypto.createHash('sha256').update(seed).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };

/** Rows → sessions (one per day and section). The sid is derived from the rows, so running it twice gives the same files. */
export function sessionsFromRows(rows, person, tzOffsetMin = 330) {
  const groups = new Map();
  for (const r of rows) {
    if (!r?.title || !/^\d{4}-\d{2}-\d{2}$/.test(r.date || '') || !/^(right|wrong)$/.test(r.result || '')) throw new Error('bad row: ' + JSON.stringify(r).slice(0, 120));
    const k = `${r.date}|${SECTION_OF(r.category)}`; (groups.get(k) || groups.set(k, []).get(k)).push(r);
  }
  return [...groups.entries()].map(([k, list]) => {
    const [date, section] = k.split('|');
    const sid = uuid(`recovered|${person}|${k}|${list.map((r) => r.url || r.title).sort().join('|')}`);
    return {
      meta: { v: 1, sid, exam: 'GMAT', platform: 'gmatclub.com', mock: 'GMAT Club error log', section, startUtc: `${date}T23:59:00.000Z`, tzOffsetMin, durationMs: 0, deviceId: 'recovered', ext: 'recovered', adapter: 'gmatclub', recovered: true, recoveredFrom: 'gmatclub-errorlog', person, strings: [] },
      questions: list.map((r, k2) => ({
        i: k2, label: String(k2 + 1), fp: 'gc:' + (String(r.url || '').match(/(\d{5,})\.html/)?.[1] || crypto.createHash('sha1').update(r.title).digest('hex').slice(0, 12)),
        stem: r.title, options: [], type: 'tita', final: r.result, correct: r.result === 'right', answer: null,
        title: `${r.title} : ${r.category || ''}`.trim(), url: r.url || null, level: r.difficulty || null, tags: r.category ? r.category.split(/,\s*/) : [],
        noTiming: true,
      })),
      events: [], cursor: [],
    };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [rowsFile, person, ...rest] = process.argv.slice(2);
  if (!rowsFile || !person) { console.error('usage: node scripts/recover-gmatclub.mjs rows.json <Name> [--out dir] [--upload <script URL> <passcode>]'); process.exit(1); }
  const out = rest.includes('--out') ? rest[rest.indexOf('--out') + 1] : 'recovered';
  const up = rest.includes('--upload') ? { url: rest[rest.indexOf('--upload') + 1], code: rest[rest.indexOf('--upload') + 2] } : null;
  const files = [];
  for (const s of sessionsFromRows(JSON.parse(fs.readFileSync(rowsFile, 'utf8')), person)) {
    const bytes = await encodeSession(s); const rel = fileName(s.meta).replace(/^MockTracker\//, '');
    fs.mkdirSync(path.dirname(path.join(out, rel)), { recursive: true }); fs.writeFileSync(path.join(out, rel), bytes);
    files.push({ path: rel, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), data: Buffer.from(bytes).toString('base64') });
    console.log(`${rel}: ${s.questions.length} question(s), ${s.questions.filter((q) => q.correct).length} right`);
  }
  if (up) {
    const r = await fetch(up.url, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ name: person, code: up.code, action: 'put', files }) }).then((x) => x.json());
    console.log('Drive:', JSON.stringify(r.results || r));
  }
}
