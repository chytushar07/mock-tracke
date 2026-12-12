// End-to-end tests for v0.2 behaviour. Run: node --test --test-concurrency=1 test/e2e/e2e-v2.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { serve, launch, listPngs } from './harness.mjs';
import { decode, EV } from '../../codec/mtpng.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let srv;
test.before(async () => { srv = await serve(); });
test.after(() => srv.close());
const pngsIn = (dir) => listPngs(dir);
// question images (one per question, v0.3) are checked separately; most tests look at section/review images
async function decodedAll(dir, withQuestions = false) { const out = []; for (const f of pngsIn(dir)) { const b = new Uint8Array(fs.readFileSync(f)); if (b[0] === 137) { const d = await decode(b); if (d.level === 'none') continue; /* e.g. Qn-answer.png: plain picture */ if (withQuestions || d.kind !== 'question') out.push(d); } } return out; }
async function waitFor(fn, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await wait(400); } return null; }
const logOf = (sw) => sw.evaluate(async () => (await chrome.storage.local.get('log')).log || []);

test('shadow DOM: question and options inside an open shadow root are recorded', async () => {
  const { ctx, downloads } = await launch();
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:8765/shadow.html'); await wait(1500);
  await page.locator('mock-question label.option').nth(2).click(); await wait(500);
  await page.click('#next'); await wait(800);
  await page.locator('mock-question label.option').nth(0).click(); await wait(500);
  await page.click('#submit');
  await waitFor(async () => (await decodedAll(downloads)).length >= 1);
  const [d] = await decodedAll(downloads); await ctx.close();
  assert.ok(d, 'image saved');
  assert.equal(d.meta.section, 'QA');
  assert.deepEqual(d.questions.map((q) => [q.label, q.final]), [['1', 2], ['2', 0]]);
  assert.match(d.questions[0].stem, /Shadow stem 1/);
});

test('split frames: number in the page, options in a child frame', async () => {
  const { ctx, downloads } = await launch();
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:8765/frames.html'); await wait(2500);
  const fr = page.frameLocator('#f');
  await fr.locator('label').nth(1).click(); await wait(600);
  await page.click('#next'); await wait(2500);
  await fr.locator('label').nth(3).click(); await wait(600);
  await page.click('#submit'); // removes the options frame: the section ends ~20 s later unless the frame comes back
  await waitFor(async () => (await decodedAll(downloads)).length >= 1, 45000);
  const [d] = await decodedAll(downloads); await ctx.close();
  assert.ok(d, 'image saved');
  assert.equal(d.meta.section, 'DILR'); assert.equal(d.meta.endReason, 'page-closed');
  assert.equal(d.meta.diag.frame, 'child');
  assert.deepEqual(d.questions.map((q) => [q.label, q.final]), [['1', 1], ['2', 3]]);
});

test('soft guard: paused and logged until the owner allows the site', async () => {
  const { ctx, downloads, sw } = await launch(undefined, ['--host-resolver-rules=MAP testpad.local 127.0.0.1']);
  const page = await ctx.newPage();
  await page.goto('http://testpad.local:8765/?sections=QA&n=3&tita=0'); await wait(2500);
  assert.equal((await sw.evaluate(async () => (await self.__mt.headers()).length)), 0, 'nothing recorded before allowing');
  const log1 = await logOf(sw);
  assert.ok(log1.some((e) => e.kind === 'guard' && /testpad\.local/.test(e.msg) && /also runs real exams/.test(e.msg)), 'stop is logged with the reason');
  const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: '*://testpad.local/*' }))[0].id);
  await sw.evaluate((id) => self.__mt.allowSite('testpad.local', id), tabId); // what the popup's "Record anyway" does
  await wait(1500);
  await page.locator('#options .opt').nth(1).click(); await wait(500);
  await page.click('#submit-section');
  await waitFor(async () => (await decodedAll(downloads)).length >= 1);
  const ds = await decodedAll(downloads); await ctx.close();
  assert.equal(ds.length, 1); assert.equal(ds[0].meta.platform, 'testpad.local');
});

test('hard guard cannot be loosened by remote site settings', async () => {
  const { ctx, sw } = await launch();
  const r = await sw.evaluate(() => self.MT_GUARD.check('onvue.com', '', { softGuard: [], extraHardGuard: [], adapters: [] }));
  await ctx.close();
  assert.equal(r.level, 'hard');
});

test('solutions page is captured automatically (no click)', async () => {
  const { ctx, downloads } = await launch();
  const page = await ctx.newPage();
  await page.goto('http://localhost:8765/?sections=QA&n=3&tita=0'); await wait(1200);
  await page.locator('#options .opt').nth(1).click(); await wait(500);
  await page.click('#submit-section');
  await waitFor(async () => (await decodedAll(downloads)).length >= 1);
  await page.goto('http://localhost:8765/review.html?section=QA');
  await waitFor(async () => (await decodedAll(downloads)).length >= 2, 15000);
  const ds = await decodedAll(downloads); await ctx.close();
  const rv = ds.find((d) => d.kind === 'review');
  assert.ok(rv, 'review image saved automatically');
  assert.equal(ds.filter((d) => d.kind === 'review').length, 1, 'captured once');
});

test('page reload mid-section resumes the same section (one image, no loss)', async () => {
  const { ctx, downloads } = await launch();
  const page = await ctx.newPage();
  await page.goto('http://localhost:8765/?sections=VARC&n=3&tita=0'); await wait(1200);
  await page.locator('#options .opt').nth(1).click(); await wait(2200);
  await page.reload(); await wait(2000);
  await page.click('#next'); await wait(700);
  await page.locator('#options .opt').nth(3).click(); await wait(500);
  await page.click('#submit-section');
  await waitFor(async () => (await decodedAll(downloads)).length >= 1); await wait(2000);
  const ds = await decodedAll(downloads); await ctx.close();
  assert.equal(ds.length, 1, 'one image for the section');
  assert.equal(ds[0].meta.diag.resumed, 1);
  assert.deepEqual(ds[0].questions.map((q) => [q.label, q.final]), [['1', 1], ['2', 3]]);
});

test('half-detected test page saves a page outline without question text', async () => {
  const { ctx, downloads, sw } = await launch();
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:8765/canvas-test.html');
  const f = await waitFor(() => fs.existsSync(downloads) && fs.readdirSync(downloads).map((x) => path.join(downloads, x)).find((p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')).kind === 'mocktracker-diagnostic'; } catch { return false; } }), 25000);
  const lg = await logOf(sw); await ctx.close();
  assert.ok(f, 'diagnostic saved');
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.match(j.reason, /half-detected/);
  assert.ok(JSON.stringify(j.skeleton).includes('"canvas"'));
  assert.ok(!JSON.stringify(j).includes('drawn on a canvas'), 'no page text beyond short labels');
  assert.ok(lg.some((e) => e.kind === 'diag'));
});

test('site settings are data: a newer stored config switches the adapter', async () => {
  const { ctx, downloads, sw } = await launch();
  const bundled = await sw.evaluate(async () => (await self.__mt.getConfig()).version);
  await sw.evaluate(async () => {
    const c = structuredClone(self.MT_BUNDLED_CONFIG); c.version = 999;
    c.adapters.push({ ...c.adapters[0], id: 'remote-test', hosts: ['^127\\.0\\.0\\.1$'] });
    await chrome.storage.local.set({ cfg: c, cfgFetchedAt: Date.now() });
  });
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:8765/?sections=QA&n=2&tita=0'); await wait(1500);
  await page.locator('#options .opt').nth(0).click(); await wait(500); await page.click('#submit-section');
  await waitFor(async () => (await decodedAll(downloads)).length >= 1);
  const [d] = await decodedAll(downloads);
  const bad = await sw.evaluate(async () => { await chrome.storage.local.set({ cfg: { version: 1000, adapters: [{ id: 'x', hosts: ['('] }] } }); return (await self.__mt.getConfig()).version; });
  await ctx.close();
  assert.ok(bundled >= 2);
  assert.equal(d.meta.adapter, 'remote-test'); assert.equal(d.meta.diag.cfg, 999);
  assert.equal(bad, bundled, 'an invalid config is ignored');
});

test('safety copy: images can be re-saved from inside the extension', async () => {
  const { ctx, downloads, sw } = await launch();
  const page = await ctx.newPage();
  await page.goto('http://localhost:8765/?sections=QA&n=2&tita=0'); await wait(1200);
  await page.locator('#options .opt').nth(0).click(); await wait(500); await page.click('#submit-section');
  await waitFor(async () => (await decodedAll(downloads)).length >= 1);
  const copies = await sw.evaluate(async () => (await self.__mt.allCopies()).map((c) => c.filename));
  const r = await sw.evaluate(() => self.__mt.resaveAll());
  await waitFor(async () => (await decodedAll(downloads)).length >= 2);
  const ds = await decodedAll(downloads); await ctx.close();
  assert.equal(copies.length, 1); assert.match(copies[0], /^MockTracker\//);
  assert.equal(r.count, 1);
  assert.equal(ds.length, 2); assert.equal(ds[0].meta.sid, ds[1].meta.sid, 'same section, so the website keeps one');
});

test('never watches chat/doc sites (no recording, no outline) even when they talk about mock questions', async () => {
  const { ctx, downloads, sw } = await launch(undefined, ['--host-resolver-rules=MAP claude.ai 127.0.0.1']);
  const page = await ctx.newPage();
  await page.goto('http://claude.ai:8765/chat-like.html'); await wait(20000);
  const hs = await sw.evaluate(async () => (await self.__mt.headers()).length);
  const files = fs.existsSync(downloads) ? fs.readdirSync(downloads) : [];
  await ctx.close();
  assert.equal(hs, 0); assert.equal(files.length, 0);
});

test('GMAT Club style: question per page, facts from text, one session, question images with screenshots', async () => {
  const { ctx, downloads, sw } = await launch(undefined, ['--host-resolver-rules=MAP gmatclub.com 127.0.0.1']);
  const page = await ctx.newPage();
  await page.goto('http://gmatclub.com:8765/gc/q1.html'); await wait(2500);
  assert.equal(await page.locator('[data-mock-tracker]').count(), 1, 'on-page recording indicator is shown');
  assert.equal(await page.locator('[data-mock-tracker]').isVisible(), true);
  await page.locator('.gc-q-option').nth(1).click(); await wait(600);
  await page.click('#submit'); await wait(2500);
  await page.mouse.wheel(0, 700); await wait(2500);
  await page.click('#next'); await wait(2500);
  await wait(1000); // q2 opens with C already ticked by the site (an old attempt)
  await page.locator('.gc-q-option').nth(3).click(); await wait(2500);
  await page.goto('about:blank'); await wait(3000); // leave the question pages (the real grace period is 90 s; end it now)
  await sw.evaluate(async () => { for (const h of await self.__mt.headers()) if (h.status === 'recording') await self.__mt.finalize(h.sid, 'page-closed'); });
  await waitFor(async () => (await decodedAll(downloads, true)).length >= 3, 60000); await wait(1500);
  const ds = await decodedAll(downloads, true);
  const sec = ds.filter((d) => d.kind === 'session'); const qs = ds.filter((d) => d.kind === 'question');
  assert.equal(sec.length, 1, 'one session for consecutive question pages');
  const s = sec[0];
  assert.equal(s.meta.exam, 'GMAT'); assert.equal(s.meta.section, 'Verbal'); assert.equal(s.meta.adapter, 'gmatclub');
  assert.equal(s.questions.length, 2);
  const q1 = s.questions[0];
  assert.equal(q1.topic, 'Critical Reasoning'); assert.equal(q1.subtopic, 'Assumption'); assert.equal(q1.difficulty, 'hard');
  assert.equal(q1.answer, 3); assert.equal(q1.answerSource, 'official'); assert.equal(q1.final, 1);
  assert.equal(s.questions[1].final, 3); assert.equal(s.questions[1].prefilled, 2, 'restored old answer is remembered, not counted');
  assert.match(q1.stem, /^Editorialist: Some people argue/);
  assert.match(q1.solution || '', /Option D removes the other entity/, 'explanation text saved'); assert.ok(!/quoted again|VerbalBot/.test(q1.solution), 'quotes and bot posts left out'); assert.equal(q1.previous, 'right'); assert.equal(s.meta.mock, 'GMAT Club practice');
  assert.ok(!s.events.some((e) => e.type === EV.SELECT && e.q === s.questions[1].i && e.arg === 2), 'no SELECT for the pre-filled answer');
  assert.equal(qs.length, 2, 'one image per question');
  for (const q of qs) assert.equal(q.qdata.meta.sid, s.meta.sid);
  const q1img = qs.find((q) => q.qdata.i === q1.i);
  assert.equal(q1img.qdata.metrics.correct, false); assert.deepEqual(q1img.qdata.metrics.trail, [1]);
  const qimg = qs.find((q) => q.qdata.i === q1.i);
  assert.ok(qimg, 'question image exists');
  // the question's own HTML is kept with its picture (before and after the answer was shown)
  assert.match(qimg.qdata.html?.question || '', /gc-q-stimulus/, 'question HTML saved');
  assert.doesNotMatch(qimg.qdata.html.question, /<script(?! type="math)/i, 'no scripts in the saved HTML');
  const idx = await sw.evaluate(async () => (await chrome.storage.local.get('idx')).idx);
  assert.match(idx.at(-1).file, /^MockTracker\/\d{4}\/\d{2}\/[^/]+_GMAT-Club-practice_Verbal_[0-9a-f]{8}\.png$/);
  const html = fs.readdirSync(downloads).map((f) => path.join(downloads, f)).map((f) => fs.readFileSync(f, 'utf8')).find((t) => t.startsWith('<!DOCTYPE html'));
  assert.ok(html, 'section review page saved'); assert.match(html, /Show answer/); assert.match(html, /Correct answer: <b>D<\/b>/); assert.match(html, /<img src="Q1\.png"/); assert.match(html, /Reading before first answer/);
  assert.match(html, /open question<\/a>/, 'link to the question shown on every card');
  const linksTxt = fs.readdirSync(downloads).map((f) => fs.readFileSync(path.join(downloads, f), 'utf8')).find((t) => /^Q1\t/.test(t));
  assert.ok(linksTxt && /gc\/q1\.html/.test(linksTxt), 'links.txt saved');
  assert.match(html, /<details class="answer">[\s\S]*?<img src="Q1-answer\.jpg"/, 'picture of the revealed answer sits behind "Show answer"');
  const jpgs = fs.readdirSync(downloads).map((f) => fs.readFileSync(path.join(downloads, f))).filter((b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff);
  assert.equal(jpgs.length, 1, 'the answer picture is saved as JPEG (smaller; it carries no data)');
  await ctx.close();
});

test('Pause really stops (no auto-restart), Start resumes; the switch survives a browser restart', async () => {
  const { ctx, downloads, sw, userDataDir } = await launch();
  const page = await ctx.newPage();
  await page.goto('http://localhost:8765/?sections=QA&n=3&tita=0'); await wait(1500);
  await page.locator('#options .opt').nth(1).click(); await wait(800);
  await sw.evaluate(() => self.__mt.setPaused(true)); // what the Pause button / the page label's Pause does
  await waitFor(async () => (await decodedAll(downloads)).length >= 1, 20000);
  await page.click('#next'); await wait(800); await page.locator('#options .opt').nth(2).click(); await wait(4000);
  const whilePaused = await sw.evaluate(async () => (await self.__mt.headers()).filter((h) => h.status === 'recording').length);
  const saved = await decodedAll(downloads);
  await sw.evaluate(() => self.__mt.setPaused(false));
  await wait(2500); await page.locator('#options .opt').nth(3).click(); await wait(2000);
  const afterStart = await sw.evaluate(async () => (await self.__mt.headers()).filter((h) => h.status === 'recording').length);
  await sw.evaluate(() => self.__mt.setPaused(true)); await wait(1000);
  await ctx.close();
  const again = await launch(userDataDir);
  const stillPaused = await again.sw.evaluate(() => self.__mt.isPaused());
  await again.ctx.close();
  assert.equal(saved.length, 1, 'pausing saved the section'); assert.equal(saved[0].meta.endReason, 'paused');
  assert.equal(whilePaused, 0, 'nothing records while paused, even when answering');
  assert.equal(afterStart, 1, 'Start resumes recording');
  assert.equal(stillPaused, true, 'paused stays paused after restarting Chrome');
});

test('screenshot waits until the question is scrolled into view, and is cropped to it', async () => {
  const { ctx, downloads, sw } = await launch(undefined, ['--host-resolver-rules=MAP gmatclub.com 127.0.0.1']);
  const page = await ctx.newPage();
  await page.goto('http://gmatclub.com:8765/gc/q3.html'); await wait(2500); // question is below a tall banner
  await page.mouse.wheel(0, 1500); await wait(2500);
  await page.locator('.gc-q-option').nth(0).click(); await wait(1500);
  await page.goto('about:blank'); await wait(3000);
  await sw.evaluate(async () => { for (const h of await self.__mt.headers()) if (h.status === 'recording') await self.__mt.finalize(h.sid, 'page-closed'); });
  await waitFor(async () => (await decodedAll(downloads, true)).some((d) => d.kind === 'question'), 60000); await wait(1000);
  const q = (await decodedAll(downloads, true)).find((d) => d.kind === 'question');
  const file = fs.readdirSync(downloads).map((f) => path.join(downloads, f)).find((f) => { const b = fs.readFileSync(f); return b[0] === 137 && b.includes(Buffer.from('mkQn')); });
  await ctx.close();
  assert.ok(q && file);
  const b = fs.readFileSync(file); const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
  assert.ok(h < 700, `cropped to the question, not the whole window (height ${h})`); assert.ok(w <= 1000);
});

test('GMAT Club pages that are not questions (e.g. Decision Tracker) are never recorded', async () => {
  const { ctx, downloads, sw } = await launch(undefined, ['--host-resolver-rules=MAP gmatclub.com 127.0.0.1']);
  const page = await ctx.newPage();
  await page.goto('http://gmatclub.com:8765/gc/tracker.html'); await wait(4000);
  await page.fill('input', 'Harvard'); await wait(2500);
  const rec = await sw.evaluate(async () => (await self.__mt.headers()).length);
  await ctx.close();
  assert.equal(rec, 0); assert.equal(listPngs(downloads).length, 0);
});
