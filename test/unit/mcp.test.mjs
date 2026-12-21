// MCP server (mcp/): tools against a fake Drive script holding made-up sessions (no real data).
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeSession, encodeQuestion, EV } from '../../codec/mtpng.js';
import { createStore } from '../../mcp/data.mjs';
import { makeTools } from '../../mcp/tools.mjs';
import { makeHandler, makeHttpServer, parsePeople } from '../../mcp/server.mjs';

const sha = async (b) => Buffer.from(await crypto.subtle.digest('SHA-256', b)).toString('hex');
async function session(sid, startUtc, section, qs) {
  const events = []; let t = 0;
  qs.forEach((q, i) => { events.push({ t, type: EV.Q_ENTER, q: i }); t += q.secs * 1000; if (q.final != null) events.push({ t: t - 500, type: EV.SELECT, q: i, arg: q.final }); events.push({ t, type: EV.Q_LEAVE, q: i }); });
  return encodeSession({
    meta: { sid, exam: 'GMAT', platform: 'gmatclub.com', mock: 'Fake practice', section, startUtc, tzOffsetMin: 330, durationMs: t, ext: '0.6.9' },
    questions: qs.map((q, i) => ({ i, label: String(i + 1), fp: q.fp, type: 'mcq', title: q.title, stem: q.stem, options: ['A\n10', 'B\n20', 'C\n30', 'D\n40', 'E\n50'], final: q.final ?? null, answer: q.answer, correct: q.final == null ? null : q.final === q.answer, solution: 'Made-up explanation', url: 'https://example.test/q' + i, tags: ['Probability'] })),
    events, cursor: [],
  });
}

async function fakeDrive() {
  const files = new Map(); // person -> Map(path -> bytes)
  const people = { Ann: '1111', Ben: '2222' };
  for (const p of Object.keys(people)) files.set(p, new Map());
  const A = files.get('Ann');
  A.set('2026/12/2026-12-15_100000_GMAT_gmatclub.com_Fake_Quant_aaaaaaaa.png', await session('aaaaaaaa-1', '2026-12-15T04:30:00Z', 'Quant', [
    { fp: 'f1', title: 'Fake probability question one', stem: 'Two fair coins are tossed. Probability of two heads?', final: 1, answer: 1, secs: 90 },
    { fp: 'f2', title: 'Fake ratio question two', stem: 'A ratio question about apples and pears.', final: 0, answer: 2, secs: 30 },
    { fp: 'f3', title: 'Fake question three', stem: 'Left unanswered question.', final: null, answer: 3, secs: 20 },
  ]));
  A.set('2026/12/2026-12-15_100000_GMAT_gmatclub.com_Fake_Quant_aaaaaaaa/Q1.png', await encodeQuestion({ meta: { sid: 'aaaaaaaa-1' }, i: 0, question: { label: '1' }, metrics: {} }));
  A.set('2026/12/2026-12-15_100000_GMAT_gmatclub.com_Fake_Quant_aaaaaaaa/Q1-answer.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
  const calls = []; const docs = new Map(Object.keys(people).map((p) => [p, new Map()])); const failNext = { n: 0 };
  const fetchImpl = async (url, init) => {
    const b = JSON.parse(init.body); calls.push(b.action);
    const json = (o) => ({ ok: true, status: 200, text: async () => JSON.stringify(o) });
    if (people[b.name] !== b.code) return json({ ok: false, error: 'wrong passcode' });
    const mine = files.get(b.name);
    if (b.action === 'getState') return json({ ok: true, state: b.name === 'Ann' ? { labels: [['f2', { topic: 'Problem Solving', subtopic: 'Ratios', difficulty: 'hard', source: 'user', confidence: 1 }]], scores: [{ id: 's1', date: '2026-12-10', kind: 'official', total: 655, at: '2026-12-10T00:00:00Z' }] } : null });
    if (b.action === 'list') { const list = await Promise.all([...mine].map(async ([path, bytes]) => ({ path, sha256: await sha(bytes), size: bytes.length }))); return json({ ok: true, revs: { '2026-12': mine.size }, months: { '2026-12': { rev: mine.size, files: list } } }); }
    if (b.action === 'docList') return json({ ok: true, keys: [...docs.get(b.name).keys()].filter((k) => k.startsWith(b.prefix || '')).sort() });
    if (b.action === 'docGet') return json({ ok: true, doc: docs.get(b.name).get(b.key) ?? null });
    if (b.action === 'docPut') { if (JSON.stringify(b.doc).length > 2e6) return json({ ok: false, error: 'document too large' }); docs.get(b.name).set(b.key, JSON.parse(JSON.stringify(b.doc))); return json({ ok: true }); }
    if (failNext.n > 0) { failNext.n--; return { ok: false, status: 500, text: async () => '<html><title>Service busy</title></html>' }; }
    if (b.action === 'get') return json({ ok: true, files: await Promise.all(b.paths.filter((p) => mine.has(p)).map(async (p) => ({ path: p, sha256: await sha(mine.get(p)), data: Buffer.from(mine.get(p)).toString('base64') }))), gone: [] });
    return json({ ok: false, error: 'unknown action' });
  };
  return { files, people, fetchImpl, calls, docs, failNext };
}

async function setup() {
  const d = await fakeDrive();
  const store = createStore({ url: 'https://script.test/exec', people: d.people, fetchImpl: d.fetchImpl, ttlMs: 60000, retryMs: 1 });
  const handle = makeHandler(makeTools(store));
  const call = async (name, args) => { const r = await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }); const c = r.result.content; return { r: r.result, json: c[0].type === 'text' && !r.result.isError ? (() => { try { return JSON.parse(c[0].text); } catch { return null; } })() : null, c }; };
  return { ...d, store, handle, call };
}

test('mcp: protocol basics', async () => {
  const { handle } = await setup();
  const init = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(init.result.protocolVersion, '2025-06-18'); assert.ok(init.result.capabilities.tools); assert.equal(init.result.serverInfo.name, 'mock-tracker');
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  const list = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.deepEqual(list.result.tools.map((t) => t.name), ['overview', 'topics', 'list_sessions', 'get_session', 'search_questions', 'get_question', 'get_question_picture', 'refresh']);
  for (const t of list.result.tools) { assert.equal(t.annotations.readOnlyHint, true); assert.deepEqual(t.inputSchema.properties.person.enum, ['Ann', 'Ben']); }
  assert.equal((await handle({ jsonrpc: '2.0', id: 3, method: 'nope' })).error.code, -32601);
  assert.deepEqual(parsePeople(' Ann:1111 , Ben:2222,bad'), { Ann: '1111', Ben: '2222' });
});

test('mcp: overview, sessions, bank and one question match the website logic', async () => {
  const { call } = await setup();
  const ov = (await call('overview', { person: 'Ann' })).json;
  assert.equal(ov.questionsPractised, 3); assert.equal(ov.sessions, 1); assert.equal(ov.percentRight, 50);
  assert.equal(ov.avgTimePerQuestion, '1:00'); assert.equal(ov.avgTimeCountsAnswered, 2); // unanswered left out, as on the Today tile
  assert.equal(ov.expectedScore.projected, 655);
  const ls = (await call('list_sessions', {})).json; // person defaults to the first one
  assert.equal(ls.total, 1); assert.equal(ls.sessions[0].sid, 'aaaaaaaa-1'); assert.equal(ls.sessions[0].date, '2026-12-15'); assert.equal(ls.sessions[0].right, 1);
  const gs = (await call('get_session', { sid: 'aaaaaaaa-1' })).json;
  assert.deepEqual(gs.items.map((x) => x.result), ['Right', 'Wrong', 'Left unanswered']); assert.equal(gs.items[1].correctAnswer, 'C'); assert.equal(gs.items[1].topic, 'Problem Solving');
  const wrong = (await call('search_questions', { result: 'wrong' })).json;
  assert.equal(wrong.total, 1); assert.equal(wrong.questions[0].qid, 'aaaaaaaa-1:1'); assert.equal(wrong.questions[0].yourAnswer, 'A'); assert.equal(wrong.questions[0].correctAnswer, 'C');
  assert.equal((await call('search_questions', { text: 'COINS' })).json.total, 1);
  assert.equal((await call('search_questions', { topic: 'ratio' })).json.total, 1);
  assert.equal((await call('search_questions', { from: '2026-12-16' })).json.total, 0);
  assert.equal((await call('search_questions', { section: 'verbal' })).json.total, 0);
  const q = (await call('get_question', { qid: 'aaaaaaaa-1:0' })).json;
  assert.equal(q.question, 'Two fair coins are tossed. Probability of two heads?'); assert.deepEqual(q.options, ['A. 10', 'B. 20', 'C. 30', 'D. 40', 'E. 50']);
  assert.equal(q.correctAnswer, 'B'); assert.equal(q.result, 'Right'); assert.equal(q.time, '1:30'); assert.equal(q.explanation, 'Made-up explanation'); assert.equal(q.attempts.length, 1);
  const tp = (await call('topics', { person: 'Ann' })).json; assert.ok(tp.some((t) => t.topic.includes('Ratios')));
  const bad = await call('get_question', { qid: 'zzz:9' }); assert.equal(bad.r.isError, true);
  const who = await call('overview', { person: 'Nobody' }); assert.equal(who.r.isError, true); assert.match(who.c[0].text, /Unknown person/);
  const ben = (await call('overview', { person: 'Ben' })).json; assert.equal(ben.questionsPractised, 0);
});

test('mcp: pictures and refresh download only what is new', async () => {
  const { call, files, calls } = await setup();
  const pic = await call('get_question_picture', { qid: 'aaaaaaaa-1:0' });
  assert.equal(pic.c[0].type, 'image'); assert.equal(pic.c[0].mimeType, 'image/png'); assert.match(pic.c[1].text, /Q1\.png$/);
  const ans = await call('get_question_picture', { qid: 'aaaaaaaa-1:0', which: 'answer' }); assert.equal(ans.c[0].mimeType, 'image/jpeg');
  const none = await call('get_question_picture', { qid: 'aaaaaaaa-1:1' }); assert.match(none.c[0].text, /No question picture/);
  files.get('Ann').set('2026/12/2026-12-16_100000_GMAT_gmatclub.com_Fake_Verbal_bbbbbbbb.png', await session('bbbbbbbb-2', '2026-12-16T04:30:00Z', 'Verbal', [{ fp: 'f9', title: 'Fake verbal', stem: 'A made-up argument.', final: 2, answer: 2, secs: 60 }]));
  const before = calls.filter((a) => a === 'get').length;
  const r = (await call('refresh', { person: 'Ann' })).json; assert.equal(r.sessions, 2);
  assert.equal(calls.filter((a) => a === 'get').length - before, 1); // only the new section image
  assert.equal((await call('list_sessions', {})).json.sessions[0].section, 'Verbal');
});

test('mcp: HTTP needs the secret path', async () => {
  const { handle } = await setup();
  assert.throws(() => makeHttpServer({ handle, token: 'short' }));
  const token = 'tok_' + 'x'.repeat(30);
  const srv = makeHttpServer({ handle, token }); await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const ping = { jsonrpc: '2.0', id: 7, method: 'ping' };
    assert.equal((await post('/mcp/wrong', ping)).status, 404);
    assert.equal((await post('/mcp', ping)).status, 404);
    assert.equal((await post('/mcp', ping, { authorization: 'Bearer ' + token })).status, 200);
    const ok = await post('/mcp/' + token, ping); assert.equal(ok.status, 200); assert.deepEqual(await ok.json(), { jsonrpc: '2.0', id: 7, result: {} });
    assert.equal((await post('/mcp/' + token, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
    const batch = await (await post('/mcp/' + token, [ping, { ...ping, id: 8 }])).json(); assert.deepEqual(batch.map((x) => x.id), [7, 8]);
    assert.equal((await fetch(base + '/mcp/' + token)).status, 405);
    assert.equal((await fetch(base + '/health')).status, 200);
  } finally { srv.close(); }
});

test('mcp: a restarted server reads its cached copy in Drive instead of every file; busy pages are retried', async () => {
  const d = await fakeDrive();
  const mk = () => createStore({ url: 'https://script.test/exec', people: d.people, fetchImpl: d.fetchImpl, retryMs: 1 });
  d.failNext.n = 1; // the first get answers with an HTML page
  const first = await mk().load('Ann');
  assert.equal(first.H.byId.size, 1);
  await new Promise((r) => setTimeout(r, 20)); // the copy is saved in the background
  assert.deepEqual([...d.docs.get('Ann').keys()], ['mcp-cache-0']);
  const gets = d.calls.filter((a) => a === 'get').length;
  const again = await mk().load('Ann');
  assert.equal(again.H.byId.size, 1); assert.equal(d.calls.filter((a) => a === 'get').length, gets, 'no file downloads after a restart');
  assert.equal(d.docs.get('Ben').size, 0, 'nothing saved for a person with no recordings');
});

test('mcp: older Reading Comprehension questions get their wording from the question picture, read once (SPEC §12)', async () => {
  const d = await fakeDrive();
  const A = d.files.get('Ann');
  const passage = 'A made-up passage about lighthouse keepers and their logbooks. '.repeat(6);
  const rc = await encodeSession({
    meta: { sid: 'cccccccc-3', exam: 'GMAT', platform: 'gmatclub.com', mock: 'Fake practice', section: 'Verbal', startUtc: '2026-12-17T08:00:00Z', tzOffsetMin: 330, durationMs: 90000, ext: '0.6.9', adapter: 'gmatclub', strings: ['B'] },
    questions: [{ i: 0, label: '1', fp: 'rc1', type: 'tita', title: 'Lighthouse keepers : Reading · Q1', topic: 'Reading Comprehension', tags: ['Long Passage'], stem: passage, options: [], final: 'B', answer: 'B', correct: true, passage: 'gmatclub\nFORUMS GMAT MBA RESOURCES DEALS' }],
    events: [{ t: 0, type: EV.Q_ENTER, q: 0 }, { t: 60000, type: EV.TEXT, q: 0, arg: 0 }, { t: 90000, type: EV.Q_LEAVE, q: 0 }], cursor: [],
  });
  const base = '2026/12/2026-12-17_133000_GMAT_gmatclub.com_Fake_Verbal_cccccccc';
  A.set(base + '.png', rc);
  const html = '<div class="gc-q-item gc-q-type-rc"><div class="gc-q-questions"><fieldset class="gc-q-question gc-q-active" data-question="1"><div class="gc-q-prompt">The primary purpose of the passage is to</div><ul><li><label class="gc-q-option"><span class="gc-q-key">A</span><span class="gc-q-option-text">praise</span></label></li><li><label class="gc-q-option"><span class="gc-q-key">B</span><span class="gc-q-option-text">correct a view</span></label></li></ul></fieldset></div></div>';
  A.set(base + '/Q1.png', await encodeQuestion({ meta: { sid: 'cccccccc-3' }, i: 0, question: { label: '1', title: 'Lighthouse keepers : Reading · Q1' }, metrics: {}, html: { question: html } }));
  const mk = () => createStore({ url: 'https://script.test/exec', people: d.people, fetchImpl: d.fetchImpl, retryMs: 1 });
  const call = async (store, name, args) => JSON.parse((await makeHandler(makeTools(store))({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result.content[0].text);
  const q = await call(mk(), 'get_question', { person: 'Ann', qid: 'cccccccc-3:0' });
  assert.equal(q.question, 'The primary purpose of the passage is to'); assert.deepEqual(q.options, ['A. praise', 'B. correct a view']);
  assert.equal(q.passage.slice(0, 20), 'A made-up passage ab'); assert.equal(q.subtopic, 'Main idea / Purpose');
  assert.ok(d.docs.get('Ann').get('mcp-prompts').prompts['cccccccc-3:0'], 'wording saved for the next start');
  const gets = d.calls.filter((a) => a === 'get').length;
  const again = await call(mk(), 'search_questions', { person: 'Ann', topic: 'Main idea' });
  assert.equal(again.total, 1); assert.equal(d.calls.filter((a) => a === 'get').length, gets, 'a restart reads neither the picture nor the section again');
});
