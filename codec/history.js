// History store + aggregation used by the website. Pure logic, no I/O. See SPEC §5, §6.
import { computeMetrics } from './metrics.js';

const STEM_MAX = 600;
const fnv = (str) => { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, '0'); };
const SHRINK_K = 5; // pseudo-questions pulling a topic's accuracy toward the section average
const isEmpty = (v) => v === null || v === undefined || v === '';
const weekKey = (iso) => {
  const d = new Date(iso); if (isNaN(d)) return 'unknown';
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return `${t.getUTCFullYear()}-W${String(Math.ceil(((t - y0) / 864e5 + 1) / 7)).padStart(2, '0')}`;
};
const bump = (o, k, init) => (o[k] ??= init());
const stat = () => ({ n: 0, tn: 0, attempted: 0, judged: 0, correct: 0, timeMs: 0, changes: 0, patterns: {} });
function add(s, r) {
  s.n++; if (!r.noTiming) { s.tn++; s.timeMs += r.timeMs || 0; s.changes += r.changes || 0; } // recovered attempts have no timing
  if (!isEmpty(r.final)) s.attempted++;
  if (r.correct !== null && r.correct !== undefined) { s.judged++; if (r.correct) s.correct++; }
  for (const p of r.patterns || []) s.patterns[p] = (s.patterns[p] || 0) + 1;
}
const finish = (s) => ({ n: s.n, attempted: s.attempted, judged: s.judged, correct: s.correct, accuracy: s.judged ? +(s.correct / s.judged).toFixed(3) : null, avgTimeS: s.tn ? Math.round(s.timeMs / s.tn / 1000) : 0, changesPerQ: s.tn ? +(s.changes / s.tn).toFixed(2) : 0, patterns: s.patterns });

export class History {
  constructor() { this.byId = new Map(); this.labels = new Map(); this.pending = new Map(); this.reports = []; this.verdicts = new Map(); this.scores = []; this.target = null; }

  /** Compact a full or core decode into a stored session record. */
  static compact(decoded) {
    const metrics = computeMetrics(decoded);
    const qs = decoded.questions.map((q) => ({
      i: q.i, label: q.label ?? String(q.i + 1), fp: q.fp ?? null, type: q.type ?? null,
      stem: typeof q.stem === 'string' ? q.stem.slice(0, STEM_MAX) : null,
      options: Array.isArray(q.options) ? q.options.map((o) => String(o).slice(0, 120)) : null,
      final: q.final ?? null, correct: q.correct ?? null, _givenCorrect: q.correct ?? null, answer: q.answer ?? null,
      solution: typeof q.solution === 'string' ? q.solution.slice(0, 3000) : null,
      // questions of one RC passage / DILR set share a setKey so they get labelled together
      setKey: typeof q.passage === 'string' && q.passage.length > 200 ? fnv(q.passage.slice(0, 400)) : null,
      passage: typeof q.passage === 'string' ? q.passage.slice(0, 300) : null,
      topic: q.topic ?? null, subtopic: q.subtopic ?? null, difficulty: q.difficulty ?? null, section: q.section ?? null,
      prompt: typeof q.prompt === 'string' ? q.prompt.slice(0, 2000) : null,
      url: typeof q.url === 'string' && /^https?:\/\//.test(q.url) ? q.url.slice(0, 300) : null, // the page it was on: the redo queue opens it again (SPEC §13)
      title: typeof q.title === 'string' ? q.title.slice(0, 120) : null, tags: Array.isArray(q.tags) ? q.tags.slice(0, 8).map((t) => String(t).slice(0, 40)) : null,
      timeMs: q.timeMs, changes: q.changes, readMs: q.readMs, visits: q.visits, noTiming: q.noTiming || undefined,
    }));
    const meta = { ...decoded.meta }; delete meta.strings;
    const rec = { sid: meta.sid, meta, level: decoded.level, questions: qs, metrics, strings: decoded.meta?.strings || [], events: decoded.level === 'full' ? decoded.events : [] };
    History.merge(rec);
    return rec;
  }
  /** Copy derived metrics onto each stored question so a doc is self-explanatory. */
  static merge(rec) {
    for (const m of rec.metrics) {
      const q = rec.questions.find((x) => x.i === m.i); if (!q) continue;
      Object.assign(q, { timeMs: m.timeMs, readMs: m.readMs, visits: m.visits, changes: m.changes, trail: m.trail, hoverOpts: m.hoverOpts, focusLostMs: m.focusLostMs, idleMs: m.idleMs, marked: m.marked, patterns: m.patterns, correct: m.correct });
    }
  }

  recompute(rec) {
    // metrics need events; stored records keep their events so a late answer key can re-score them.
    const questions = rec.questions.map((q) => ({ ...q, correct: q._givenCorrect ?? null }));
    rec.metrics = computeMetrics({ meta: { ...rec.meta, strings: rec.strings }, questions, events: rec.events });
    History.merge(rec);
  }

  applyReview(rec, patches) {
    for (const p of patches) {
      const q = rec.questions.find((x) => x.i === p.q); if (!q) continue;
      Object.assign(q, p.set || {});
      if (p.set && 'correct' in p.set) q._givenCorrect = p.set.correct;
      else if (p.set && 'answer' in p.set) q._givenCorrect = null; // re-derive from the new key
    }
    this.recompute(rec);
  }

  ingest(decoded) {
    if (!decoded || decoded.level === 'none') return 'rejected';
    if (decoded.kind === 'review') {
      const r = decoded.review || {}; let any = false;
      for (const sid of r.targets || []) {
        const patches = (r.patches || []).filter((p) => !p.sid || p.sid === sid);
        const rec = this.byId.get(sid);
        if (rec) { this.applyReview(rec, patches); any = true; } else { if (!this.pending.has(sid)) this.pending.set(sid, []); this.pending.get(sid).push(...patches); any = true; }
      }
      return any ? 'patched' : 'rejected';
    }
    const sid = decoded.meta?.sid; if (!sid) return 'rejected';
    const old = this.byId.get(sid);
    if (old && !(old.level === 'core' && decoded.level === 'full')) {
      for (const q of decoded.questions || []) { const o = old.questions.find((x) => x.i === q.i); if (o && o.url == null && typeof q.url === 'string' && /^https?:\/\//.test(q.url)) o.url = q.url.slice(0, 300); } // records stored before urls were kept
      return 'duplicate';
    }
    const rec = History.compact(History.tidy({ ...decoded, meta: { ...decoded.meta }, questions: decoded.questions.map((q) => ({ ...q })) }));
    this.byId.set(sid, rec);
    const pend = this.pending.get(sid);
    if (pend) { this.applyReview(rec, pend); this.pending.delete(sid); }
    return old ? 'patched' : 'added';
  }

  /** Not practice: the tracker's own pages, blank frames, or one or two questions left open with nothing answered. */
  static isNoise(d) {
    const m = d.meta || {};
    if (m.recoveredFrom) return false; // recovered from GMAT Club's error log: no events by nature
    const url = String(d.questions?.[0]?.url || m.url || '');
    if (/claudeusercontent\.com|chytushar07\.github\.io|^about:|^chrome/i.test(url) || /claudeusercontent\.com/i.test(m.platform || '')) return true;
    if (m.exam === 'OTHER' && !m.platform) return true;
    const answered = (d.events || []).some((e) => e.type === 3 || e.type === 5);
    return !answered && (d.questions || []).length <= 2 && m.endReason !== 'manual';
  }

  /** Fills what the page did not say clearly: GMAT question type from the title ("… : Sentence Correction (SC)",
   *  even when cut short) or its tags, the section from its questions, and drops a "passage" that is a forum profile box. */
  /** A question's GMAT Club tags without sources and notes ("Kaplan", "OG 2024", "Other", "Debatable OA"…), most specific first:
   *  "Combinations, Probability" → Probability; "Geometry, Probability" → Probability; "Fractions and Ratios, Mixture Problems" → Mixture. */
  static topicTags(tags) {
    const META = /^(Other|Kaplan|Manhattan|Veritas|Princeton|Magoosh|Math Revolution|e-?GMAT|Target Test Prep|LSAT|Experts' Global|Questions from Experts|Competition Questions|GMAT Club Tests|GMAT Prep|GMAT Paper Tests|GMATPrep|Official Guide|OG\b|Quant Review|Verbal Review|Data Insights Review|\d+ Series|Debatable OA|Math Related|Non-Math Related|Must or Could be True|Fresh Meat|Retired|Source|Level)/i;
    const SPECIFIC = /^(Absolute Values?|Combinations?|Coordinate (Plane|Geometry)|Distance and Speed|Work and Rate|Min-Max|Mixture|Overlapping Sets|Probability|Remainders|Roots|Sequences|Inequalities|Exponents|Functions|Graphs and Illustrations|Multiples and Factors|Percent|Fractions and Ratios|Statistics|Interest|Profit|Digits|Primes?|Divisibility|Decimals|Quadratic|Polygons|Triangles|Circles|Lines|Rectangles|Solid Geometry|Even|Odd|Positive|Ages?|Weighted Averages?|Venn|Number Line|Simple|Compound|Weaken|Strengthen|Assumption|Inference|Conclusion|Evaluate|Bold ?Face|Resolve|Paradox|Method of Reasoning|Logical Flaw|Must be True|Similar Reasoning|Complete the Passage|Cause and Effect|Modifiers|Parallelism|Pronouns|Subject Verb|Verb Tense|Comparisons|Punctuation|Subjunctive|Use of Being|Idioms|Meaning|Grammatical|Adjectives|Clauses|Conjunctions|Word Problems|Algebra|Number Properties|Geometry|Arithmetic|Tables|Graphs|Main Idea|Detail|Tone|Application|Two-?Part|Multi-Source|Table Analysis|Graphics)/i;
    const BROAD = [/^(Arithmetic)$/i, /^(Word Problems|Algebra|Number Properties|Geometry|Grammatical\/Rhetorical Construction|Idioms\/Diction\/Redundancy|Meaning\/Logical Predication|Tables|Graphs)$/i,
      /^(Statistics and Sets Problems|Fractions and Ratios|Percent and Interest Problems|Exponents|Roots|Inequalities|Multiples and Factors|Combinations|Functions and Custom Characters|Adjectives and Adverbs|Clauses|Conjunctions)/i];
    const rank = (t) => { if (!SPECIFIC.test(t)) return 9; for (let i = 0; i < BROAD.length; i++) if (BROAD[i].test(t)) return [3, 2, 1][i]; return 0; }; // unknown words (book names…) last
    const seen = new Set(), out = [];
    for (const t of tags) { const x = String(t || '').trim(); if (!x || META.test(x) || seen.has(x.toLowerCase())) continue; seen.add(x.toLowerCase()); out.push(x); }
    return out.map((t, i) => [t, rank(t), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map((x) => x[0]);
  }

  static gctLink(id) { return 'https://www.google.com/search?q=' + encodeURIComponent(`"${id}" GMAT Club Tests site:gmatclub.com`); }
  static tidy(rec) {
    const TYPES = [[/^Sentenc|\(SC\)/, 'Sentence Correction', 'Verbal'], [/^Critical|\(CR\)/, 'Critical Reasoning', 'Verbal'], [/^Reading|\(RC\)/, 'Reading Comprehension', 'Verbal'],
      [/^Problem|\(PS\)/, 'Problem Solving', 'Quant'], [/^Data Suf|\(DS\)/, 'Data Sufficiency', 'Data Insights'], [/^(Multi-Source|Table Analysis|Graphics|Two-Part|Graphs and Tables)|\((MSR|TA|GI|TPA|G&T)\)/i, 'Data Insights', 'Data Insights']];
    const SC_TAGS = /^(Modifiers|Parallelism|Idioms\/Diction|Comparisons|Pronouns|Subject Verb Agreement|Verb Tense\/Form|Grammatical\/Rhetorical|Adjectives and Adverbs|Meaning\/Logical Predication|Conjunctions|Clauses|Punctuation)/;
    const votes = {};
    for (const q of rec.questions || []) { // GMAT Club Tests: the review page is locked once access ends; the question's public forum thread is found by its ID
      const g = /^gct:([A-Z]\d{2}-\d+)$/.exec(q.fp || '');
      if (g && (!q.url || /\/gmat-focus-tests\/results-\d+\.html/.test(q.url))) q.url = History.gctLink(g[1]);
    }
    for (const q of rec.questions || []) {
      if (Array.isArray(q.tags) && q.tags.length && (!q.subtopic || q.tags.includes(q.subtopic))) { // GMAT Club lists tags A→Z: the first is not the main one
        const subs = History.topicTags(q.tags); q.subtopic = subs[0] || null; if (subs.length > 1) q.subtopics = subs;
      }
      if (q.passage && /\bKudos:|\bJoined:|\bPosts:|\bExpert\b[\s\S]{0,40}\bGMAT\b/.test(q.passage)) delete q.passage;
      if (q.passage && /^[^\n]{0,40}\n?\s*FORUMS\s+GMAT\s+MBA\s+RESOURCES/.test(q.passage)) delete q.passage; // GMAT Club's menu bar
      let sec = null;
      const suffix = String(q.title || '').split(' : ').pop();
      const hit = TYPES.find(([re]) => re.test(q.topic || '') ) || (q.title && q.title.includes(' : ') && TYPES.find(([re]) => re.test(suffix)));
      if (hit) { if (!q.topic || /^\(?(SC|CR|RC|PS|DS)\)?$/.test(q.topic)) q.topic = hit[1]; sec = hit[2]; }
      else if (!q.topic && [...(q.tags || []), ...(q.subtopic ? [q.subtopic] : [])].filter((t) => SC_TAGS.test(t)).length >= 1 && ![...(q.tags || []), q.subtopic || ''].some((t) => /Arithmetic|Algebra|Geometry|Number|Statistics|Probability|Inequal|Exponent|Percent|Rates|Combinations/.test(t))) { q.topic = 'Sentence Correction'; sec = 'Verbal'; }
      if (sec) { q.section = q.section || sec; votes[sec] = (votes[sec] || 0) + 1; }
      const shared = q.topic === 'Reading Comprehension' || q.topic === 'Data Insights' || / · Q\d+$/.test(q.title || '');
      if (rec.meta?.adapter === 'gmatclub' && q.passage && !shared) delete q.passage; // GMAT Club's own question box holds the whole question: anything else is a forum post
      if (shared && !q.passage && typeof q.stem === 'string' && q.stem.length > 200) q.passage = q.stem; // the passage sits in the stem (SPEC §12)
      if (q.topic === 'Reading Comprehension' && q.prompt) q.subtopic = History.rcType(q.prompt);
    }
    if (!rec.meta.section || rec.meta.section === 'na') {
      const best = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
      if (best) { rec.meta.section = best[0]; rec.meta.sectionInferred = true; }
    }
    return rec;
  }

  /** Reading Comprehension question type from its wording (SPEC §12). */
  static rcType(prompt) {
    const p = String(prompt || '').toLowerCase().replace(/\s+/g, ' ');
    const T = [
      ['Strengthen / Weaken', /\b(strengthen|weaken|undermine|cast(s)? doubt|call(s)? into question|most seriously)\b|\bif true\b|\bsupport(s)? the (author.s )?(claim|argument|hypothesis|conclusion|view)\b/],
      ['Main idea / Purpose', /\b(primary purpose|main (idea|point|purpose|concern)|mainly concerned|primarily concerned|chiefly concerned|(appropriate|best) title|title for the passage|primarily interested in|central (idea|point|theme)|topic of (the|this) passage|primarily (about|discusses|deals)|best (summarizes|expresses the main))\b/],
      ['Function / Structure', /\bin order to\b|\bserves? to\b|\b(purpose|function|role) of (the|this)\b|\bprimarily to\b|\b(mentions?|cites?|refers? to|discusses|includes|describes|uses) .{0,120}\bto (illustrate|show|support|emphasize|suggest|indicate|provide|demonstrate|explain|highlight|introduce|argue|point out|make|establish|question|challenge|counter)\b|\bdevelops? (his|her|its|the|this) (topic|argument|thesis)\b|\borganization of\b|\bperforms? .{0,40}\bfunctions?\b|\b(structure|organized)\b/],
      ['Tone / Attitude', /\b(attitude|tone)\b|\bexpress(es)? (uncertainty|doubt|skepticism|approval|reservations?)\b|\bregard(s|ed)? .{0,80}\b(as|with)\b|\bauthor('s)? (view|opinion) of\b/],
      ['Application', /\banalogous\b|\bmost similar\b|\ban example of\b|\bwould (also )?apply\b|\bparallel\b|\bcontinue the (discussion|passage)\b/],
      ['Inference', /\binfer|\bimpl(y|ies|ied)\b|\bsuggests?\b|\bmost likely\b|\bsupported by .{0,40}\bpassage\b|\bpassage supports\b|\bprovides? support for\b|\bwould (dis)?agree\b|\bdisagrees? with\b|\bmust (also )?be true\b|\bcould be true\b|\bwould agree\b|\bassume|\bcan be concluded\b|\bconsistent with\b|\bif the claims\b|\bbased on (the )?information in\b|\b(meaning|sense) of\b|\brefers to\b|\bin the context of\b/],
      ['Detail', /\baccording to (the|this) passage\b|\bthe passage (states|mentions|indicates|identifies|describes|provides|asserts|cites)\b|\bstated in the passage\b|\bmentioned in the passage\b|\bthe author (states|mentions?|identifies|asserts|cites|names|lists|expressly)\b|\bexpressly\b|\b(each|all) of the following\b|\bpassage does not state\b|\bdesignates?\b|\bon which .{0,30}grounds\b|\bin [a-z'’]+ view\b|\bwhich of the following (is|are) (true|stated)\b/],
    ];
    for (const [name, re] of T) if (re.test(p)) return name;
    return 'Other';
  }
  /** Adds the wording and options read from a question picture's page copy to an older recording (SPEC §12). */
  fillPrompt(qid, { prompt, options } = {}) {
    const [sid, i] = String(qid).split(':'); const rec = this.byId.get(sid); if (!rec || !prompt) return false;
    const q = rec.questions.find((x) => x.i === +i); if (!q || q.prompt) return false;
    q.prompt = String(prompt).slice(0, 2000);
    if ((!q.options || !q.options.length) && Array.isArray(options) && options.length) q.options = options.map((o) => String(o).slice(0, 120));
    History.tidy(rec); return true;
  }
  /** Questions that should have a wording but don't: [{qid, sid, i, label, n}] (n = the question number on its page). */
  missingPrompts() {
    const out = [];
    for (const rec of this.sessions()) for (const q of rec.questions) {
      const n = (String(q.title || '').match(/ · Q(\d+)$/) || [])[1];
      if (!q.prompt && n && (q.topic === 'Reading Comprehension' || q.topic === 'Data Insights')) out.push({ qid: `${rec.meta.sid}:${q.i}`, sid: rec.meta.sid, i: q.i, label: q.label, n: +n });
    }
    return out;
  }

  sessions() { return [...this.byId.values()].sort((a, b) => String(a.meta.startUtc).localeCompare(String(b.meta.startUtc))); }

  labelOf(q) { const l = q.fp ? this.labels.get(q.fp) : null; return { topic: l?.topic ?? q.topic ?? null, subtopic: l?.subtopic ?? q.subtopic ?? null, difficulty: l?.difficulty ?? q.difficulty ?? null }; }

  unlabeled(limit = 40) {
    const out = [], seen = new Set();
    for (const rec of this.sessions()) for (const q of rec.questions) {
      if (!q.fp || seen.has(q.fp) || this.labels.has(q.fp) || q.topic || !q.stem) continue;
      seen.add(q.fp);
      out.push({ fp: q.fp, exam: rec.meta.exam, section: rec.meta.section, stem: q.stem, set: q.setKey || null, passage: q.passage || null, options: (q.options || []).slice(0, 6).map((o) => String(o).slice(0, 80)), solution: q.solution ? q.solution.slice(0, 300) : null });
      if (out.length >= limit) return out;
    }
    return out;
  }
  /** Labels from Claude with low confidence, for a second look with a stronger model. */
  lowConfidence(limit = 20, below = 0.6) {
    const out = [];
    for (const [fp, l] of this.labels) {
      if (l.source !== 'claude' || l.confidence == null || l.confidence >= below) continue;
      const hit = this.findQuestion(fp); if (!hit) continue;
      out.push({ fp, exam: hit.rec.meta.exam, section: hit.rec.meta.section, stem: hit.q.stem, set: hit.q.setKey || null, passage: hit.q.passage || null, options: (hit.q.options || []).slice(0, 6), solution: hit.q.solution || null, current: l.topic });
      if (out.length >= limit) break;
    }
    return out;
  }
  findQuestion(fp) { for (const rec of this.byId.values()) { const q = rec.questions.find((x) => x.fp === fp); if (q) return { rec, q }; } return null; }
  /** source: 'claude' | 'claude-strong' | 'user'. A label set by the owner is never overwritten by Claude. */
  setLabels(list) {
    for (const l of list || []) {
      if (!l || !l.fp) continue;
      const old = this.labels.get(l.fp);
      const source = l.source || 'claude';
      const rank = { claude: 1, 'claude-strong': 2, user: 3 };
      if (old && (rank[old.source] || 1) > (rank[source] || 1)) continue; // a weaker source never replaces a stronger one
      this.labels.set(l.fp, { topic: l.topic ?? null, subtopic: l.subtopic ?? null, difficulty: l.difficulty ?? null, confidence: Number.isFinite(l.confidence) ? l.confidence : null, source });
    }
  }
  /** Wrong answers whose official key has not been checked by Claude yet. */
  toVerify(limit = 10) {
    const out = [], seen = new Set();
    for (const rec of this.sessions()) for (const m of rec.metrics) {
      const q = rec.questions.find((x) => x.i === m.i);
      if (!q?.fp || seen.has(q.fp) || this.verdicts.has(q.fp) || m.correct !== false || q.answer == null || !q.stem) continue;
      seen.add(q.fp);
      out.push({ fp: q.fp, exam: rec.meta.exam, section: rec.meta.section, stem: q.stem, passage: q.passage || null, options: q.options || [], key: q.answer, yours: m.final, solution: q.solution || null });
      if (out.length >= limit) return out;
    }
    return out;
  }
  /** verdict: 'agree' | 'disagree' | 'unsure'. A confident 'disagree' marks the key as disputed. */
  setVerdicts(list) { for (const v of list || []) if (v && v.fp) this.verdicts.set(v.fp, { verdict: v.verdict, confidence: v.confidence ?? null, claudeAnswer: v.claudeAnswer ?? null, note: v.note ? String(v.note).slice(0, 300) : null }); }
  isDisputed(q) { const v = q?.fp ? this.verdicts.get(q.fp) : null; return !!v && v.verdict === 'disagree' && (v.confidence ?? 1) >= 0.8; }

  *rows(filter = () => true) {
    for (const rec of this.sessions()) {
      if (!filter(rec)) continue;
      for (const m of rec.metrics) {
        const q = rec.questions.find((x) => x.i === m.i) || {};
        const disputed = this.isDisputed(q);
        let mm = disputed ? { ...m, correct: null, patterns: m.patterns.filter((p) => p !== 'second_guess' && p !== 'rush') } : m;
        if (q.noTiming) mm = { ...mm, noTiming: true, patterns: [] }; // recovered from GMAT Club's error log: right/wrong only, no time patterns
        yield { rec, q, m: mm, disputed, ...this.labelOf(q) };
      }
    }
  }

  aggregates(filter) {
    const byTopic = {}, byPattern = {}, byExamSection = {}, trend = {}; let disputed = 0;
    for (const { rec, m, topic, subtopic, disputed: d } of this.rows(filter)) {
      if (d) disputed++;
      const ex = rec.meta.exam || 'OTHER', sec = rec.meta.section || 'na';
      add(bump(byTopic, `${ex}|${sec}|${topic || 'Unlabeled'}${subtopic ? '|' + subtopic : ''}`, stat), m);
      add(bump(byExamSection, `${ex}|${sec}`, stat), m);
      add(bump(trend, `${ex}|${weekKey(rec.meta.startUtc)}`, stat), m);
      for (const p of m.patterns) byPattern[p] = (byPattern[p] || 0) + 1;
    }
    const fin = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, finish(v)]));
    const sections = fin(byExamSection);
    const topics = fin(byTopic);
    // shrink small samples toward the section average, then rank by estimated marks lost
    for (const [k, v] of Object.entries(topics)) {
      const raw = byTopic[k]; const [ex, sec] = k.split('|'); const prior = sections[`${ex}|${sec}`]?.accuracy ?? 0.5;
      v.smoothed = +((raw.correct + SHRINK_K * prior) / (raw.judged + SHRINK_K)).toFixed(3); // no judged questions -> the section average
      v.priority = +((1 - v.smoothed) * raw.judged).toFixed(2);
      v.lowData = raw.judged < 8;
    }
    return { byTopic: topics, byPattern, byExamSection: sections, trend: fin(trend), disputed };
  }

  /** Typed-in mock scores (SPEC §10): add or replace by id; remove by id. */
  setScore(sc) { this.scores = this.scores.filter((x) => x.id !== sc.id); this.scores.push(sc); this.scores.sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))); }
  removeScore(id, at = new Date().toISOString()) { this.setScore({ id, deleted: true, at }); } // kept as a marker so other devices drop it too
  liveScores() { return this.scores.filter((x) => !x.deleted); }
  /** Merge saved scores: newest edit (`at`) wins per id. */
  mergeScores(list) { for (const x of list || []) { if (!x?.id) continue; const o = this.scores.find((y) => y.id === x.id); if (!o || String(x.at || '') >= String(o.at || '')) this.setScore(x); } }

  addReport(sid, text, summary) { this.reports.push({ sid, at: new Date().toISOString(), summary: String(summary || text || '').slice(0, 1500) }); }

  /** Compact, bounded JSON for Claude. */
  reportInput(sid) {
    const all = this.sessions();
    const rec = (sid && this.byId.get(sid)) || all[all.length - 1];
    if (!rec) return { mock: null, history: { sessions: 0 }, previousReports: [] };
    const mock = {
      meta: { sid: rec.meta.sid, exam: rec.meta.exam, platform: rec.meta.platform, mock: rec.meta.mock, section: rec.meta.section, startUtc: rec.meta.startUtc, durationMin: Math.round((rec.meta.durationMs || 0) / 60000), recovered: !!rec.meta.recovered },
      questions: rec.metrics.map((m) => {
        const q = rec.questions.find((x) => x.i === m.i) || {}; const l = this.labelOf(q);
        return { n: m.label, topic: l.topic, sub: l.subtopic, diff: l.difficulty, tS: Math.round(m.timeMs / 1000), readS: m.readMs === null ? null : Math.round(m.readMs / 1000), visits: m.visits, changes: m.changes, trail: m.trail.slice(0, 8), final: m.final, key: m.answer, ok: m.correct, pat: m.patterns, stem: q.stem ? q.stem.slice(0, 160) : null };
      }),
    };
    const cutoff = Date.parse(rec.meta.startUtc) - 30 * 864e5;
    const recent = this.aggregates((r) => Date.parse(r.meta.startUtc) >= cutoff);
    const older = this.aggregates((r) => !(Date.parse(r.meta.startUtc) >= cutoff));
    const top = (o, n) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1].n - a[1].n).slice(0, n));
    // every topic ever seen, as compact rows: [key, n, accuracy, avgTimeS, changesPerQ]
    const rowsOf = (o) => Object.entries(o).sort((a, b) => (b[1].priority - a[1].priority) || (b[1].n - a[1].n)).map(([k, v]) => [k, v.n, v.accuracy, v.smoothed, v.avgTimeS, v.changesPerQ]);
    const trendKeys = Object.keys(this.aggregates().trend).sort().slice(-26);
    const fullTrend = this.aggregates().trend;
    const input = {
      mock,
      history: {
        sessions: all.length, questions: all.reduce((s, r) => s + r.questions.length, 0),
        topicColumns: ['exam|section|topic|subtopic', 'n', 'accuracy', 'accuracyAdjustedForSmallSamples', 'avgTimeS', 'changesPerQ'],
        disputedAnswerKeys: this.aggregates().disputed,
        last30Days: { byTopic: rowsOf(recent.byTopic), byPattern: recent.byPattern },
        before: { byTopic: rowsOf(older.byTopic), byPattern: older.byPattern },
        byExamSection: this.aggregates().byExamSection,
        weeklyTrend: Object.fromEntries(trendKeys.map((k) => [k, fullTrend[k]])),
      },
      previousReports: this.reports.slice(-5).map((r) => ({ at: r.at, summary: r.summary })),
    };
    // hard bound: 100 KB
    let s = JSON.stringify(input);
    if (s.length > 100_000) { for (const q of input.mock.questions) q.stem = null; s = JSON.stringify(input); }
    if (s.length > 100_000) { input.history.before.byTopic = input.history.before.byTopic.slice(0, 200); input.history.last30Days.byTopic = input.history.last30Days.byTopic.slice(0, 200); s = JSON.stringify(input); }
    if (s.length > 100_000) input.mock.questions = input.mock.questions.slice(0, 150);
    return input;
  }

  toJSON() { return { v: 1, sessions: [...this.byId.values()], labels: [...this.labels.entries()], pending: [...this.pending.entries()], reports: this.reports, verdicts: [...this.verdicts.entries()], scores: this.scores, target: this.target, targetAt: this.targetAt || null }; }
  static fromJSON(o) {
    const h = new History(); if (!o) return h;
    for (const r of o.sessions || []) h.byId.set(r.meta.sid, History.tidy(r)); // saved before a fix: tidy again
    h.labels = new Map(o.labels || []); h.pending = new Map(o.pending || []); h.reports = o.reports || []; h.verdicts = new Map(o.verdicts || []);
    h.scores = Array.isArray(o.scores) ? o.scores : []; h.target = Number.isInteger(o.target) ? o.target : null; h.targetAt = o.targetAt || null;
    return h;
  }
}
