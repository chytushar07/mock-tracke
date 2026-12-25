// Unprocessed "record everything" recordings (SPEC §15) → normal Mock Tracker sessions.
// The extension keeps the screens' text, what was selected on each screen and every click; Claude reads that
// (rawPrompt) and names the questions, the student's answers and the keys it could see; sessionsFromRaw turns
// Claude's reply into sessions. Time per question comes from the screens' own clock, never from Claude.

const SECTION_RE = /data\s*insights|\bDI\b/i;
const clean = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Seconds spent on each screen (the last one runs to the end of the recording, at most 10 min). */
export function screenTimes(raw) {
  const S = raw.screens || []; const end = Date.parse(raw.endUtc || '') || (S.at(-1)?.t ?? 0);
  return S.map((s, k) => Math.max(0, Math.min(600, Math.round(((k + 1 < S.length ? S[k + 1].t : end) - s.t) / 1000))));
}
/** What was selected when the student left each screen (the last "sel" event while that screen was showing). */
export function leftWith(raw) {
  const out = {}; for (const s of raw.screens || []) out[s.n] = (s.sel || []).join(' | ');
  for (const e of raw.events || []) if (e.kind === 'sel' && e.n) out[e.n] = e.v || '';
  return out;
}

export function rawPrompt(raw, { maxText = 3500 } = {}) {
  const secs = screenTimes(raw), sel = leftWith(raw);
  const clicks = {}; for (const e of raw.events || []) if (e.kind === 'click') (clicks[e.n] ||= []).push(e.v);
  const screens = (raw.screens || []).map((s, k) => ({
    screen: s.n, seconds: secs[k], title: clean(s.title, 120), url: String(s.url || '').replace(/^https?:\/\/[^/]+/, '').slice(0, 120),
    selectedWhenLeaving: sel[s.n] || '', clicks: (clicks[s.n] || []).slice(0, 15), text: String(s.text || '').slice(0, maxText),
  }));
  return `A student practised on ${raw.host} and Mock Tracker kept everything they saw, because it doesn't know this site's screens yet. ` +
    `Below, in order, is each screen's visible text, what was selected when they left it, and their clicks. Work out the questions they answered.\n` +
    `Rules: one entry per question the student actually saw. A question can span several screens (e.g. a passage then the question). ` +
    `Ignore instructions, breaks, menus and summary pages — except that a results or review page can tell you the correct answers and which ones they got right: use it. ` +
    `"chosenIndex" is the 0-based index in "options" of what they picked (from selectedWhenLeaving or clicks), null if they left it blank or you can't tell. ` +
    `"answerIndex" is the 0-based correct option ONLY if a screen shows it (an answer key or review page), else null; never solve the question yourself. ` +
    `"correct" is true/false only if a screen says so or both indexes are known, else null. For Data Insights questions with several parts (drop-downs, Yes/No tables), give options [] and put the picks in "chosenText".\n` +
    `Reply with only JSON: {"exam":"GMAT"|"CAT"|"OTHER","mock":"short name of the test, e.g. GMAT Club Tests Quant #2","questions":[{"screens":[numbers],"section":"Quant"|"Verbal"|"Data Insights"|"VARC"|"DILR"|"QA"|"Other","label":"1","stem":"first 300 characters of the question","options":["..."],"chosenIndex":0,"chosenText":"","answerIndex":null,"correct":null,"difficulty":"easy"|"medium"|"hard"|null}]}\n` +
    `SCREENS:\n${JSON.stringify(screens)}`;
}

const hashHex = (s) => { let a = 0x811c9dc5, b = 0x9e3779b9; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 2246822519); } return ((a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0')); };
const uuidOf = (seed) => { const h = (hashHex(seed) + hashHex(seed + '#') + hashHex(seed + '##') + hashHex(seed + '###')); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
export function parseReply(text) {
  if (text && typeof text === 'object') return text;
  const m = String(text || '').match(/\{[\s\S]*\}/); if (!m) throw new Error("Claude's answer has no JSON in it");
  const j = JSON.parse(m[0]); if (!Array.isArray(j.questions)) throw new Error("Claude's answer has no questions list");
  return j;
}

/** Claude's reply → one session per section, in the order the sections were taken. Same input, same files (sids derive from the recording). */
export function sessionsFromRaw(raw, reply, person) {
  const j = parseReply(reply);
  const secs = screenTimes(raw); const byN = new Map((raw.screens || []).map((s, k) => [s.n, { s, sec: secs[k] }]));
  const groups = new Map();
  for (const q of j.questions) {
    const section = SECTION_RE.test(q.section || '') ? 'Data Insights' : clean(q.section, 30) || 'Other';
    (groups.get(section) || groups.set(section, []).get(section)).push(q);
  }
  return [...groups.entries()].map(([section, qs]) => {
    const firstN = Math.min(...qs.flatMap((q) => q.screens || []).filter(Number.isFinite));
    const t0 = byN.get(firstN)?.s.t ?? Date.parse(raw.startUtc);
    const durationMs = qs.reduce((a, q) => a + (q.screens || []).reduce((b, n) => b + (byN.get(n)?.sec || 0), 0), 0) * 1000;
    return {
      meta: {
        v: 1, sid: uuidOf(`raw|${raw.rid}|${section}`), exam: ['GMAT', 'CAT'].includes(j.exam) ? j.exam : 'OTHER', platform: raw.host, mock: clean(j.mock, 60) || raw.host, section,
        startUtc: new Date(t0).toISOString(), tzOffsetMin: raw.tzOffsetMin ?? 330, durationMs, deviceId: 'raw', ext: raw.ext || 'raw', adapter: 'raw',
        recovered: true, recoveredFrom: 'record-everything', rawId: raw.rid, person, url: raw.url || null, strings: [],
      },
      questions: qs.map((q, k) => {
        const options = Array.isArray(q.options) ? q.options.map((o) => clean(o, 300)) : [];
        const ok = (x) => Number.isInteger(x) && x >= 0 && x < options.length;
        const chosen = ok(q.chosenIndex) ? q.chosenIndex : null, key = ok(q.answerIndex) ? q.answerIndex : null;
        const parts = !options.length;
        const stem = clean(q.stem, 1200);
        return {
          i: k, label: clean(q.label, 12) || String(k + 1), fp: 'raw:' + hashHex(`${raw.host}|${stem}`), stem, options,
          type: parts ? 'tita' : 'mcq', final: parts ? (clean(q.chosenText, 200) || null) : chosen, answer: parts ? null : key,
          correct: typeof q.correct === 'boolean' ? q.correct : (chosen != null && key != null ? chosen === key : null),
          timeMs: (q.screens || []).reduce((b, n) => b + (byN.get(n)?.sec || 0), 0) * 1000, visits: (q.screens || []).length,
          difficulty: ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : null, url: raw.url || null, fromScreens: q.screens || [],
        };
      }),
      events: [], cursor: [],
    };
  }).sort((a, b) => a.meta.startUtc.localeCompare(b.meta.startUtc));
}
