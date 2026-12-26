// GMAT Club Tests results (SPEC §15.2): the review table the extension read (extension/gct.js) → sessions.
// One session per section; right/wrong, difficulty, topic and time per question come from GMAT Club's own review.
// Session ids derive from the test id and section (SHA-1, as for the tests rebuilt by hand on 26 Dec), so a test
// is the same file however many times it is read.
const DIFF = { E: 'easy', M: 'medium', H: 'hard' };
const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
const secs = (s) => { const m = String(s || '').match(/^(\d+):(\d{2})$/); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; };

/** "Dec 26, 2026 12:47 PM" in a zone tzOffsetMin minutes ahead of UTC → epoch ms. */
export function completedAt(text, tzOffsetMin) {
  const m = String(text || '').match(/^([A-Z][a-z]{2}) (\d{1,2}), (\d{4}) (\d{1,2}):(\d{2}) ([AP])M$/); if (!m) return NaN;
  const h = (Number(m[4]) % 12) + (m[6] === 'P' ? 12 : 0);
  return Date.UTC(Number(m[3]), MONTHS[m[1]], Number(m[2]), h, Number(m[5])) - tzOffsetMin * 60e3;
}
export async function gctSid(id, section) {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(`gct|${id}|${section}`)));
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function gctSessions(doc, person) {
  const tz = Number.isFinite(doc.tzOffsetMin) ? doc.tzOffsetMin : 330;
  const entries = Object.entries(doc.sections || {}).filter(([, r]) => r.length);
  const totalMs = entries.reduce((a, [, r]) => a + r.reduce((b, q) => b + secs(q.time) * 1000, 0), 0);
  const end = completedAt(doc.completed, tz);
  let t = end - (doc.usedMin ? doc.usedMin * 60e3 : totalMs + (entries.length - 1) * 60e3);
  const full = entries.length > 1;
  const out = [];
  for (const [section, rows] of entries) {
    const questions = rows.map((r, k) => {
      const [sub, kind] = String(r.topic).split(/ · | (?=Data Insights$)/);
      return {
        i: k, label: String(r.n || k + 1), fp: 'gct:' + r.qid, stem: `${r.qid} · ${r.topic}`, options: [], type: 'tita',
        final: r.result === 'C' ? 'right' : r.result === 'I' ? 'wrong' : null, correct: r.result === 'C' ? true : r.result === 'I' ? false : null, answer: null,
        title: `${r.qid} : ${r.topic}`, url: null, // History.tidy links the question's forum thread (the review page locks) difficulty: DIFF[r.difficulty] || null, tags: [kind?.trim(), sub?.trim()].filter(Boolean),
        timeMs: secs(r.time) * 1000, visits: 1,
      };
    });
    const durationMs = questions.reduce((a, q) => a + q.timeMs, 0);
    out.push({
      meta: {
        v: 1, sid: await gctSid(doc.id, section), exam: 'GMAT', platform: 'gmatclub.com',
        mock: full ? `GMAT Club Tests · full mock${doc.total ? ' ' + doc.total : ''}` : `GMAT Club Tests · ${section} section`, section,
        startUtc: new Date(t).toISOString(), tzOffsetMin: tz, durationMs, deviceId: 'recovered', ext: 'recovered', adapter: 'gmatclub',
        recovered: true, recoveredFrom: 'gmatclub-tests-review', gctId: doc.id, person, strings: [],
      },
      questions, events: [], cursor: [],
    });
    t += durationMs + 60e3;
  }
  return out;
}
