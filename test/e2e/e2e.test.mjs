// End-to-end: real Chrome + real extension + fake mock site. Run: node --test test/e2e/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { serve, launch, listPngs } from './harness.mjs';
import { decode, EV } from '../../codec/mtpng.js';
import { computeMetrics } from '../../codec/metrics.js';
import { History } from '../../codec/history.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let srv;
test.before(async () => { srv = await serve(); });
test.after(() => srv.close());

// question images (one per question, v0.3) are checked separately; most tests look at section/review images
async function decodedAll(dir, withQuestions = false) { const out = []; for (const f of listPngs(dir)) { const b = new Uint8Array(fs.readFileSync(f)); if (b[0] !== 137) continue; /* skip the section's index.html */ const d = await decode(b); if (d.level === 'none') continue; /* e.g. Qn-answer.png: plain picture */ if (withQuestions || d.kind !== 'question') out.push(d); } return out; }
async function waitFiles(dir, n, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { if ((await decodedAll(dir).catch(() => [])).length >= n) { await wait(500); return; } await wait(300); } }
const pick = (page, k) => page.locator('#options .opt').nth(k).click();
const next = (page) => page.click('#next');

test('generic detector: plain CAT section with MCQ + TITA, answers, skips, cursor', async () => {
  const { ctx, downloads, sw } = await launch();
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:8765/?sections=QA&n=6&tita=2');
  await wait(1200);
  await page.mouse.move(100, 100); await page.mouse.move(600, 400, { steps: 20 });
  await pick(page, 1); await wait(400); await next(page); await wait(700);       // Q1 = B
  await next(page); await wait(700);                                               // Q2 skipped
  await pick(page, 3); await wait(400); await next(page); await wait(700);       // Q3 = D
  await pick(page, 0); await wait(400); await next(page); await wait(700);       // Q4 = A
  await page.fill('#tita', '35'); await wait(1300); await next(page); await wait(700); // Q5 = "35"
  await wait(500);                                                                // Q6 skipped
  await page.click('#submit-section');
  await waitFiles(downloads, 1);
  const [d] = await decodedAll(downloads);
  const learned = await sw.evaluate(async () => (await chrome.storage.local.get('learned')).learned || {});
  await ctx.close();
  assert.ok(learned['127.0.0.1'], 'learned where the question box is from the clicks: ' + JSON.stringify(learned));
  assert.equal(d.level, 'full');
  assert.equal(d.meta.exam, 'CAT'); assert.equal(d.meta.section, 'QA'); assert.equal(d.meta.adapter, 'generic');
  assert.equal(d.questions.length, 6);
  assert.deepEqual(d.questions.map((q) => q.final), [1, null, 3, 0, '35', null]);
  assert.deepEqual(d.questions.map((q) => q.type), ['mcq', 'mcq', 'mcq', 'mcq', 'tita', 'tita']);
  assert.ok(d.questions.every((q) => q.stem.includes('₹') && q.stem.includes('√') && q.stem.includes('प्रश्न')), 'unicode stems captured');
  assert.ok(d.questions.every((q) => /^[0-9a-f]{16}$/.test(q.fp)), 'fingerprints');
  assert.ok(d.cursor.length >= 5, 'cursor recorded');
  const m = computeMetrics(d);
  const total = m.reduce((s, r) => s + r.timeMs, 0);
  const firstEnter = d.events.find((e) => e.type === EV.Q_ENTER).t, submitT = d.events.find((e) => e.type === EV.SUBMIT).t;
  assert.ok(Math.abs(total - (submitT - firstEnter)) < 400, `times sum ${total} ≈ first question → submit ${submitT - firstEnter}`);
  assert.ok(m[1].patterns.includes('unattempted'));
});

test('adapter: answer churn, clear, revisits and marks', async () => {
  const { ctx, downloads } = await launch();
  const page = await ctx.newPage();
  await page.goto('http://localhost:8765/?sections=VARC&n=5&tita=0');
  await wait(1200);
  for (const k of [0, 2, 1, 2]) { await pick(page, k); await wait(450); }
  await page.click('#clear'); await wait(450); await pick(page, 3); await wait(450); // A C B C clear D
  await page.click('#palette button[data-k="4"]'); await wait(600);             // 1 -> 5
  await page.click('#mark'); await wait(500);
  await page.click('#palette button[data-k="1"]'); await wait(600);             // 5 -> 2
  await page.click('#palette button[data-k="4"]'); await wait(600);             // 2 -> 5
  await page.click('#mark'); await wait(500);                                    // unmark
  await page.click('#submit-section');
  await waitFiles(downloads, 1);
  const [d] = await decodedAll(downloads);
  await ctx.close();
  assert.equal(d.meta.adapter, 'fake-cat');
  const rows = computeMetrics({ ...d, questions: d.questions.map((q) => (q.i === 0 ? { ...q, answer: 2 } : q)) });
  const m = Object.fromEntries(rows.map((r) => [r.i, r]));
  assert.deepEqual(m[0].trail, [0, 2, 1, 2, 3]); assert.equal(m[0].changes, 4);
  assert.ok(m[0].patterns.includes('second_guess'));
  assert.equal(m[4].visits, 2); assert.equal(m[1].visits, 1); assert.equal(m[4].marked, false);
  assert.ok(d.events.some((e) => e.type === EV.MARK && e.q === 4) && d.events.some((e) => e.type === EV.UNMARK && e.q === 4));
});

test('three sections back to back -> three images, distinct sids', async () => {
  const { ctx, downloads, sw } = await launch();
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:8765/?sections=VARC,DILR,QA&n=3&tita=0&fig=1');
  await wait(1200);
  for (let s = 0; s < 3; s++) { await pick(page, s); await wait(400); await next(page); await wait(600); await page.click('#submit-section'); await wait(1500); }
  await waitFiles(downloads, 3);
  const ds = await decodedAll(downloads);
  const idx = await sw.evaluate(async () => (await chrome.storage.local.get('idx')).idx);
  await ctx.close();
  assert.equal(ds.length, 3);
  assert.deepEqual(ds.map((d) => d.meta.section).sort(), ['DILR', 'QA', 'VARC']);
  assert.equal(new Set(ds.map((d) => d.meta.sid)).size, 3);
  const varc = ds.find((d) => d.meta.section === 'VARC');
  assert.ok(varc.questions[0].passage && varc.questions[0].passage.length > 400, 'RC passage captured');
  const imgs = ds.flatMap((d) => d.questions.flatMap((q) => q.images || []));
  assert.ok(imgs.length >= 3, 'figures captured'); assert.ok(imgs.every((im) => im.b64.length * 0.75 <= 200000));
  for (const e of idx) assert.match(e.file, /^MockTracker\/\d{4}\/\d{2}\/\d{4}-\d{2}-\d{2}_\d{6}_CAT_127.0.0.1_Fake-SimCAT-01_(VARC|DILR|QA)_[0-9a-f]{8}\.png$/);
});

test('laptop sleep: a 40-minute gap becomes a PAUSE and is not counted', async () => {
  const { ctx, downloads } = await launch();
  const page = await ctx.newPage();
  await page.goto('http://localhost:8765/?sections=QA&n=3&tita=0');
  await wait(1500);
  await pick(page, 1); await wait(500); await next(page); await wait(700);
  await page.evaluate(() => { document.documentElement.dataset.mtClockShift = String(40 * 60 * 1000); }); await wait(1200); // Q2: machine "sleeps"
  await pick(page, 2); await wait(500);
  await page.click('#submit-section');
  await waitFiles(downloads, 1);
  const [d] = await decodedAll(downloads);
  await ctx.close();
  const pause = d.events.find((e) => e.type === EV.PAUSE);
  assert.ok(pause && pause.arg >= 2390 && pause.q === 1, `pause event ${JSON.stringify(pause)}`);
  const m = computeMetrics(d);
  assert.ok(m[1].timeMs < 60000, `Q2 time excludes the sleep: ${m[1].timeMs}`);
});

test('browser crash mid-section -> recovered image on next start', async () => {
  const { ctx, userDataDir } = await launch();
  const page = await ctx.newPage();
  await page.goto('http://localhost:8765/?sections=DILR&n=4&tita=0');
  await wait(1200);
  await pick(page, 2); await wait(400); await next(page); await wait(500); await pick(page, 0); await wait(2600); // > flush interval
  const pids = execSync('ps -eo pid,args').toString().split('\n').filter((l) => l.includes(`--user-data-dir=${userDataDir}`) && !l.includes('ps -eo')).map((l) => +l.trim().split(/\s+/)[0]);
  for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } }
  await wait(1500);
  const again = await launch(userDataDir);
  await again.sw.evaluate(() => self.__mt.sweep(true));
  await waitFiles(again.downloads, 1);
  const ds = await decodedAll(again.downloads);
  await again.ctx.close().catch(() => {});
  assert.equal(ds.length, 1);
  assert.equal(ds[0].meta.recovered, true);
  assert.deepEqual(ds[0].questions.map((q) => q.final), [2, 0]);
});

test('exam guard: nothing recorded on a proctoring host', async () => {
  const { ctx, downloads, sw } = await launch(undefined, ['--host-resolver-rules=MAP onvue.com 127.0.0.1']);
  const page = await ctx.newPage();
  await page.goto('http://onvue.com:8765/?sections=QA&n=3');
  await wait(1500); await pick(page, 1); await wait(500); await page.click('#submit-section'); await wait(5000);
  const hs = await sw.evaluate(async () => (await self.__mt.headers()).length);
  await ctx.close();
  assert.equal(hs, 0); assert.equal(listPngs(downloads).length, 0);
});

test('review page -> review image patches the right section on the website', async () => {
  const { ctx, downloads, sw } = await launch();
  const page = await ctx.newPage();
  await page.goto('http://localhost:8765/?sections=VARC,QA&n=4&tita=1');
  await wait(1200);
  await pick(page, 0); await wait(400); await page.click('#submit-section'); await wait(1500); // VARC Q1 = A (correct)
  await pick(page, 2); await wait(400); await next(page); await wait(500); await pick(page, 1); await wait(400); // QA Q1=C (wrong), Q2=B (correct)
  await next(page); await wait(500); await next(page); await wait(500); await page.fill('#tita', '28'); await wait(1300);    // Q3 skipped, Q4 TITA = 28
  await page.click('#submit-section');
  await waitFiles(downloads, 2);
  await page.goto('http://localhost:8765/review.html?section=QA'); await wait(800);
  const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: '*://localhost/*' }))[0].id);
  await sw.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'captureReview' }), tabId);
  await waitFiles(downloads, 3);
  const ds = await decodedAll(downloads);
  await ctx.close();
  const rv = ds.find((d) => d.kind === 'review'); assert.ok(rv, 'review image saved');
  const qa = ds.find((d) => d.kind === 'session' && d.meta.section === 'QA');
  assert.deepEqual(rv.review.targets, [qa.meta.sid]);
  const h = new History();
  for (const d of ds) h.ingest(d);
  const rec = h.sessions().find((r) => r.meta.section === 'QA');
  assert.deepEqual(rec.metrics.slice(0, 2).map((m) => m.correct), [false, true]);
  assert.equal(rec.questions.find((q) => q.i === 3).correct, true);
  assert.equal(rec.questions.find((q) => q.i === 3).answer, '28'); // TITA key
  assert.ok(rec.questions[0].solution.includes('because'));
});
