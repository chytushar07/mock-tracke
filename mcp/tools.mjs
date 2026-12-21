// The MCP tools: read-only views of one person's history, built with the website's own logic
// (site/src/core/derive.js), so the numbers match the dashboard.
import { overview, topicRows, timingView, nextView, patternsView, trendView, sessionView, bankRows, groupQuestions, cleanTitle, computeStreak, ansText, mmss, STATUS } from '../site/src/core/derive.js';

const s = (ms) => (ms == null ? null : Math.round(ms / 1000));
const localDay = (meta) => { const t = Date.parse(meta?.startUtc); if (isNaN(t)) return null; return new Date(t + (meta.tzOffsetMin || 0) * 60000).toISOString().slice(0, 10); };
const sectionOf = (meta) => (meta?.section && meta.section !== 'na' ? meta.section : 'Other');
const norm = (x) => String(x || '').toLowerCase();
const clip = (t, n) => (t == null ? null : String(t).length > n ? String(t).slice(0, n) + '…' : String(t));
const noCore = { qImages: () => new Map() };
const key = (v) => (v == null || v === '' ? null : ansText(v)); // correct answer: option index → letter, typed answers as they are

function inRange(meta, a) {
  const d = localDay(meta);
  if (a.from && (!d || d < a.from)) return false;
  if (a.to && (!d || d > a.to)) return false;
  if (a.section && norm(sectionOf(meta)) !== norm(a.section)) return false;
  return true;
}

function questionSummary(r) {
  return {
    qid: r.qid, title: cleanTitle(r.q), section: sectionOf(r.rec.meta), topic: r.topic || null, subtopic: r.subtopic || null, difficulty: r.difficulty || null,
    result: STATUS[r.status] || r.status, yourAnswer: ansText(r.m.final), correctAnswer: key(r.m.answer ?? r.q.answer), time: mmss(r.m.timeMs), timeS: s(r.m.timeMs),
    changes: r.m.changes || 0, attempts: r.attempts?.length || 1, date: localDay(r.rec.meta), url: r.q.url || null,
  };
}

const PERSON = (people) => ({ type: 'string', enum: people, description: `Whose history: ${people.join(' or ')}. Defaults to ${people[0]}.` });
const RANGE = {
  section: { type: 'string', description: 'Quant, Verbal, Data Insights (GMAT) or a CAT section name' },
  from: { type: 'string', description: 'First day to include, YYYY-MM-DD (local date of the session)' },
  to: { type: 'string', description: 'Last day to include, YYYY-MM-DD' },
};
const PAGE = { limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 }, offset: { type: 'integer', minimum: 0, default: 0 } };

export function makeTools(store) {
  const people = store.people;
  const who = (a) => a.person || people[0];
  const ro = { readOnlyHint: true, openWorldHint: false };
  const tools = [
    {
      name: 'overview',
      description: "Where the person stands, as on the website's Today screen: questions practised, % right, average time per question (overall and per section, with the GMAT's pace), sessions, practice streak, expected score from official mocks, what to work on next, timing advice, common mistakes and week-by-week accuracy.",
      inputSchema: { type: 'object', properties: { person: PERSON(people) } },
      async run(a) {
        const { H, at, files } = await store.load(who(a));
        const agg = H.aggregates(); const ov = overview(H); const st = computeStreak(H.sessions());
        return {
          person: who(a), dataAsOf: new Date(at).toISOString(), filesInDrive: files.size,
          questionsPractised: ov.questions, sessions: ov.sessions, percentRight: ov.accuracy == null ? null : Math.round(ov.accuracy * 100),
          avgTimePerQuestion: ov.avgMs == null ? null : mmss(ov.avgMs), avgTimeCountsAnswered: ov.timedN,
          avgTimeBySection: ov.avgBySection.map((x) => ({ section: x.name, avg: mmss(x.avgS * 1000), questions: x.n, examPace: x.paceS ? mmss(x.paceS * 1000) : null })),
          bySection: ov.split.map((x) => ({ section: x.name, questions: x.n, percentRight: x.accuracy == null ? null : Math.round(x.accuracy * 100) })),
          streak: { current: st.current, best: st.best, practisedToday: st.doneToday, questionsToday: st.today, last14Days: st.last14 },
          expectedScore: ov.projection, target: ov.target, scores: H.liveScores(),
          nextSteps: nextView(H, agg), timing: timingView(H).map((t) => ({ section: t.name, questions: t.n, notes: t.lines.map((l) => l.text) })),
          commonMistakes: patternsView(agg).map((p) => ({ mistake: p.name, n: p.n })),
          weekByWeek: trendView(agg).series, disputedKeys: agg.disputed || 0,
        };
      },
    },
    {
      name: 'topics',
      description: 'Every topic with number of questions, % right, adjusted % right, average time, why answers were wrong (concept / time / careless) and estimated marks lost, sorted by marks lost (where to focus first).',
      inputSchema: { type: 'object', properties: { person: PERSON(people), section: RANGE.section, minQuestions: { type: 'integer', minimum: 1, default: 1 } } },
      async run(a) {
        const { H } = await store.load(who(a));
        return topicRows(H).filter((r) => (!a.section || norm(r.section) === norm(a.section)) && r.n >= (a.minQuestions || 1))
          .sort((x, y) => (y.priority || 0) - (x.priority || 0))
          .map((r) => ({ section: r.section, topic: r.topic, questions: r.n, percentRight: r.accuracy == null ? null : Math.round(r.accuracy * 100), adjustedPercentRight: r.smoothed == null ? null : Math.round(r.smoothed * 100), avgTime: mmss((r.avgTimeS || 0) * 1000), wrong: r.c, mainReasonWrong: r.main, marksLost: +(r.priority || 0).toFixed(1), fewQuestions: !!r.lowData, noLongerOnGmat: r.noLongerOnGmat || undefined }));
      },
    },
    {
      name: 'list_sessions',
      description: 'Recorded practice sessions (one per section, newest first): date, section, questions, answered, right, duration and the sid to open with get_session.',
      inputSchema: { type: 'object', properties: { person: PERSON(people), ...RANGE, ...PAGE } },
      async run(a) {
        const { H } = await store.load(who(a));
        const all = H.sessions().filter((r) => inRange(r.meta, a)).reverse();
        const off = a.offset || 0, lim = a.limit || 20;
        return {
          total: all.length,
          sessions: all.slice(off, off + lim).map((r) => {
            const m = r.metrics; const judged = m.filter((x) => x.correct != null).length;
            return { sid: r.meta.sid, date: localDay(r.meta), startUtc: r.meta.startUtc, exam: r.meta.exam, section: sectionOf(r.meta), mock: r.meta.mock, platform: r.meta.platform, questions: m.length, answered: m.filter((x) => x.final != null && x.final !== '').length, right: m.filter((x) => x.correct === true).length, judged, duration: mmss(r.meta.durationMs), endReason: r.meta.endReason || null, recovered: !!r.meta.recovered };
          }),
        };
      },
    },
    {
      name: 'get_session',
      description: 'One session question by question: result, your answer, correct answer, time, time before first answer, answer changes, mistake patterns and the qid to open with get_question.',
      inputSchema: { type: 'object', required: ['sid'], properties: { person: PERSON(people), sid: { type: 'string' } } },
      async run(a) {
        const { H } = await store.load(who(a));
        const v = sessionView(H, a.sid); if (!v) throw new Error(`No session ${a.sid}`);
        return {
          sid: a.sid, title: v.title, exam: v.exam, section: v.section || 'Other', platform: v.platform, when: v.when, questions: v.n, answered: v.answered, right: v.right, judged: v.judged, duration: mmss(v.durationMs),
          items: v.cells.map((c) => ({ qid: `${a.sid}:${c.m.i}`, label: c.m.label, title: cleanTitle(c.q), topic: c.lab.topic, subtopic: c.lab.subtopic, result: { right: 'Right', wrong: 'Wrong', skip: 'Left unanswered', pending: 'No key yet' }[c.state], yourAnswer: ansText(c.m.final), correctAnswer: key(c.m.answer), time: mmss(c.m.timeMs), beforeFirstAnswer: c.m.readMs == null ? null : mmss(c.m.readMs), changes: c.m.changes || 0, answerPath: (c.m.trail || []).map(ansText).join(' → ') || null, patterns: c.m.patterns || [] })),
        };
      },
    },
    {
      name: 'search_questions',
      description: "The question bank, one entry per question (repeat attempts grouped), as on the website's Questions screen. Filter by text (title, question text, options, tags), section, topic, result and dates; sort by newest, oldest, slowest or most answer changes.",
      inputSchema: {
        type: 'object', properties: {
          person: PERSON(people), text: { type: 'string', description: 'Words to find in the title, question text, options or tags' }, ...RANGE,
          topic: { type: 'string', description: 'Topic or sub-topic name (part of it is enough), e.g. "Assumption", "Probability"' },
          result: { type: 'string', enum: ['right', 'wrong', 'skipped', 'pending', 'disputed'] },
          sort: { type: 'string', enum: ['newest', 'oldest', 'slowest', 'changes'], default: 'newest' }, ...PAGE,
        },
      },
      async run(a) {
        const c = await store.load(who(a));
        let rows = bankRows(c.H, noCore).filter((r) => inRange(r.rec.meta, a));
        if (a.result) rows = rows.filter((r) => r.status === a.result);
        if (a.topic) rows = rows.filter((r) => norm(`${r.topic} ${r.subtopic}`).includes(norm(a.topic)));
        if (a.text) { const t = norm(a.text); rows = rows.filter((r) => { const f = c.full.get(r.qid) || r.q; return norm([f.title, f.stem, f.prompt, r.q.prompt, f.passage, ...(f.options || []), ...(f.tags || [])].join(' ')).includes(t); }); }
        const g = groupQuestions(rows);
        const by = { newest: (x, y) => String(y.date).localeCompare(String(x.date)), oldest: (x, y) => String(x.date).localeCompare(String(y.date)), slowest: (x, y) => (y.m.timeMs || 0) - (x.m.timeMs || 0), changes: (x, y) => (y.m.changes || 0) - (x.m.changes || 0) };
        g.sort(by[a.sort || 'newest']);
        const off = a.offset || 0, lim = a.limit || 20;
        return { total: g.length, questions: g.slice(off, off + lim).map(questionSummary) };
      },
    },
    {
      name: 'get_question',
      description: 'Everything about one question: full question text, passage, options, correct answer, your answer, the order you chose answers in, time, time before first answer, times opened, options you paused on, idle and away time, mistake patterns, topic, tags, explanation, link to the original page, Claude\'s answer-key check, and every attempt of the same question.',
      inputSchema: { type: 'object', required: ['qid'], properties: { person: PERSON(people), qid: { type: 'string', description: '"<sid>:<i>" from search_questions or get_session' } } },
      async run(a) {
        const c = await store.load(who(a));
        const rows = bankRows(c.H, noCore); const r = rows.find((x) => x.qid === a.qid); if (!r) throw new Error(`No question ${a.qid}`);
        const f = c.full.get(a.qid) || r.q; const fp = r.q.fp || null;
        const same = rows.filter((x) => (fp ? x.q.fp === fp : x.qid === a.qid)).sort((x, y) => String(x.date).localeCompare(String(y.date)));
        const m = r.m;
        return {
          qid: a.qid, title: f.title || null, exam: r.exam, section: sectionOf(r.rec.meta), type: f.type || null, topic: r.topic, subtopic: r.subtopic, difficulty: r.difficulty, tags: f.tags || [],
          question: f.prompt || r.q.prompt || f.stem || null, passage: f.prompt || r.q.prompt ? (f.stem || f.passage || null) : (r.q.passage || null), options: ((f.options || []).length ? f.options : r.q.options || []).map((o, i) => `${ansText(i)}. ${String(o).replace(new RegExp(`^\\(?${ansText(i)}[).:]?\\s+`), '')}`), parts: f.parts || undefined,
          yourAnswer: ansText(m.final), correctAnswer: key(m.answer ?? f.answer), result: STATUS[r.status] || r.status,
          time: mmss(m.timeMs), beforeFirstAnswer: m.readMs == null ? null : mmss(m.readMs), timesOpened: m.visits ?? null, answerPath: (m.trail || []).map(ansText), changes: m.changes || 0,
          optionsPausedOn: (m.hoverOpts || []).map(ansText), idle: mmss(m.idleMs), awayFromTest: mmss(m.focusLostMs), patterns: m.patterns || [], markedForReview: !!m.marked,
          siteSaysLastTime: f.previous || null, explanation: clip(f.solution, 12000), url: f.url || null,
          keyCheck: fp ? c.H.verdicts.get(fp) || null : null,
          attempts: same.map((x) => ({ qid: x.qid, date: localDay(x.rec.meta), result: STATUS[x.status] || x.status, yourAnswer: ansText(x.m.final), time: mmss(x.m.timeMs), answerPath: (x.m.trail || []).map(ansText).join(' → ') || null })),
          picture: 'get_question_picture shows the question as it looked on screen (which: "answer" for the picture after Submit).',
        };
      },
    },
    {
      name: 'get_question_picture',
      description: 'The picture of the question as it was on screen (which "question", taken before answering) or after Submit / Show answer (which "answer", may show the correct answer). Returned as an image.',
      inputSchema: { type: 'object', required: ['qid'], properties: { person: PERSON(people), qid: { type: 'string' }, which: { type: 'string', enum: ['question', 'answer'], default: 'question' } } },
      async run(a) {
        const pic = await store.picture(who(a), a.qid, a.which || 'question');
        if (!pic) return { content: [{ type: 'text', text: `No ${a.which || 'question'} picture was saved for ${a.qid}.` }] };
        return { content: [{ type: 'image', data: Buffer.from(pic.bytes).toString('base64'), mimeType: pic.mime }, { type: 'text', text: pic.path }] };
      },
    },
    {
      name: 'refresh',
      description: 'Reload the person\'s history from Google Drive now (normally refreshed at most every 5 minutes). Use after a practice session that just ended.',
      inputSchema: { type: 'object', properties: { person: PERSON(people) } },
      async run(a) {
        const c = await store.load(who(a), { force: true });
        return { person: who(a), dataAsOf: new Date(c.at).toISOString(), filesInDrive: c.files.size, sessions: c.H.byId.size };
      },
    },
  ];
  for (const t of tools) t.annotations = ro;
  return tools;
}

/** Runs a tool and wraps its result as MCP content. */
export async function callTool(tools, name, args = {}) {
  const t = tools.find((x) => x.name === name);
  if (!t) return { isError: true, content: [{ type: 'text', text: `Unknown tool ${name}` }] };
  try {
    const out = await t.run(args || {});
    if (out && Array.isArray(out.content)) return out;
    return { content: [{ type: 'text', text: JSON.stringify(out) }] };
  } catch (e) {
    return { isError: true, content: [{ type: 'text', text: String(e?.message || e) }] };
  }
}
