// GMAT Club Data Insights (owner's report, 13 Dec: graph questions with drop-downs were not recorded and then dropped).
// Answers have parts (s1, s2, …): drop-downs or one Yes/No row each. Recorded as "D,E"; the official key the same way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { launch, serve, listPngs } from './harness.mjs';
import { decode } from '../../codec/mtpng.js';
import fs from 'node:fs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
test('Data Insights: drop-down and Yes/No table answers are recorded, keyed and saved', { timeout: 150000 }, async (t) => {
  const site = await serve(); const { ctx, sw, downloads } = await launch(undefined, ['--host-resolver-rules=MAP gmatclub.com 127.0.0.1']);
  t.after(async () => { await ctx.close().catch(() => {}); site.close(); });
  const page = await ctx.newPage();
  await page.goto('http://gmatclub.com:8765/gc/di-gt.html'); await wait(2500);
  await page.selectOption('select[name="q1[s1]"]', 'C'); await wait(1500);
  await page.selectOption('select[name="q1[s1]"]', 'D'); await wait(1500);
  await page.selectOption('select[name="q1[s2]"]', 'E'); await wait(1500);
  assert.equal(await page.evaluate(() => !!document.querySelector('[data-mock-tracker]')), true, 'the Recording label shows');
  await page.click('#next'); await wait(2500);
  await page.locator('input[name="q1[s1]"][value="A"]').check(); await wait(1200);
  await page.locator('input[name="q1[s2]"][value="B"]').check(); await wait(1200);
  await page.locator('input[name="q1[s3]"][value="B"]').check(); await wait(1500);
  await sw.evaluate(() => self.__mt.setPaused(true)); await wait(9000);
  const secs = [];
  for (const f of listPngs(downloads)) { const d = await decode(new Uint8Array(fs.readFileSync(f))); if (d?.kind !== 'question' && d?.meta?.sid && d.questions?.length) secs.push(d); }
  assert.equal(secs.length, 1, 'one section saved (not dropped as "nothing answered")');
  const qs = secs[0].questions.sort((a, b) => a.i - b.i);
  assert.equal(qs.length, 2);
  assert.equal(qs[0].final, 'D,E'); assert.equal(qs[0].answer, 'D,E'); assert.equal(qs[0].parts, 2);
  assert.equal(qs[1].final, 'A,B,B'); assert.equal(qs[1].answer, 'A,A,B');
  const texts = secs[0].events.filter((e) => e.type === 5 && e.q === qs[0].i).length;
  assert.ok(texts >= 2, 'answer changes on the drop-downs are counted: ' + texts);
  assert.equal(secs[0].meta.section, 'Data Insights');
});

test('a section judged "not practice" is kept, not deleted, and can be saved anyway', { timeout: 120000 }, async (t) => {
  const site = await serve(); const { ctx, sw, downloads } = await launch(undefined, ['--host-resolver-rules=MAP gmatclub.com 127.0.0.1']);
  t.after(async () => { await ctx.close().catch(() => {}); site.close(); });
  const page = await ctx.newPage();
  await page.goto('http://gmatclub.com:8765/gc/q1.html'); await wait(3000); // a question, looked at, nothing answered
  await sw.evaluate(() => self.__mt.setPaused(true)); await wait(6000);
  const kept = await sw.evaluate(async () => (await self.__mt.headers()).map((h) => h.status));
  assert.deepEqual(kept, ['skipped'], 'kept for 14 days instead of deleted');
  assert.equal(listPngs(downloads).length, 0, 'not saved as a recording (yet)');
  const r = await sw.evaluate(() => self.__mt.saveSkipped()); await wait(6000);
  assert.equal(r.count, 1);
  assert.ok(listPngs(downloads).length >= 1, 'saved after "Save skipped sections"');
  assert.deepEqual(await sw.evaluate(async () => (await self.__mt.headers()).map((h) => h.status)), []);
});

// Real pages checked 13 Dec 2026: Two-part Analysis (one answer per column, "Two-part" with a small p in the title)
// and Multi-Source Reasoning (q1, q2 … in one box, one shown at a time: each is its own question with its own key).
test('Two-part Analysis and Multi-Source Reasoning are recorded with their own keys', { timeout: 150000 }, async (t) => {
  const site = await serve(); const { ctx, sw, downloads } = await launch(undefined, ['--host-resolver-rules=MAP gmatclub.com 127.0.0.1']);
  t.after(async () => { await ctx.close().catch(() => {}); site.close(); });
  const page = await ctx.newPage();
  await page.goto('http://gmatclub.com:8765/gc/di-tpa.html'); await wait(2500);
  await page.locator('input[name="q1[s1]"][value="E"]').check(); await wait(1200);
  await page.locator('input[name="q1[s2]"][value="A"]').check(); await wait(1500);
  await page.click('#next'); await wait(2500);
  await page.locator('input[name="q1[s1]"][value="A"]').check(); await wait(1000);
  await page.locator('input[name="q1[s2]"][value="B"]').check(); await wait(1000);
  await page.locator('input[name="q1[s3]"][value="A"]').check(); await wait(1500);
  await page.click('#nextpart'); await wait(2000);
  await page.locator('input[name="q2[s1]"][value="B"]').check(); await wait(1000);
  await page.locator('input[name="q2[s2]"][value="A"]').check(); await wait(1000);
  await page.locator('input[name="q2[s3]"][value="A"]').check(); await wait(1500);
  await sw.evaluate(() => self.__mt.setPaused(true)); await wait(9000);
  const secs = [];
  for (const f of listPngs(downloads)) { const d = await decode(new Uint8Array(fs.readFileSync(f))); if (d?.kind !== 'question' && d?.meta?.sid && d.questions?.length) secs.push(d); }
  assert.equal(secs.length, 1);
  const qs = secs[0].questions.sort((a, b) => a.i - b.i);
  assert.equal(qs.length, 3);
  assert.equal(qs[0].final, 'E,A'); assert.equal(qs[0].answer, 'E,A'); assert.equal(qs[0].parts, 2);
  assert.match(String(qs[1].title), /· Q1$/); assert.equal(qs[1].final, 'A,B,A'); assert.equal(qs[1].answer, 'A,B,B');
  assert.match(String(qs[2].title), /· Q2$/); assert.equal(qs[2].final, 'B,A,A'); assert.equal(qs[2].answer, 'B,A,A');
  assert.notEqual(qs[1].fp, qs[2].fp, 'the two MSR questions count as two different questions');
  assert.equal(secs[0].meta.section, 'Data Insights');
});

test('Reading Comprehension: each question keeps its wording, options and the passage; fingerprints as before (SPEC §12)', { timeout: 150000 }, async (t) => {
  const site = await serve(); const { ctx, sw, downloads } = await launch(undefined, ['--host-resolver-rules=MAP gmatclub.com 127.0.0.1']);
  t.after(async () => { await ctx.close().catch(() => {}); site.close(); });
  const page = await ctx.newPage();
  await page.goto('http://gmatclub.com:8765/gc/rc.html'); await wait(2500);
  await page.locator('input[name="q1[s1]"][value="C"]').check(); await wait(1200);
  await page.locator('input[name="q1[s1]"][value="B"]').check(); await wait(1500);
  await page.click('#nextpart'); await wait(2000);
  await page.locator('input[name="q2[s1]"][value="A"]').check(); await wait(1500);
  await sw.evaluate(() => self.__mt.setPaused(true)); await wait(9000);
  const secs = [];
  for (const f of listPngs(downloads)) { const d = await decode(new Uint8Array(fs.readFileSync(f))); if (d?.kind !== 'question' && d?.meta?.sid && d.questions?.length) secs.push(d); }
  assert.equal(secs.length, 1);
  const qs = secs[0].questions.sort((a, b) => a.i - b.i);
  assert.equal(qs.length, 2);
  assert.equal(qs[0].prompt, 'The primary purpose of the passage is to'); assert.equal(qs[1].prompt, "It can be inferred from the passage that the keepers' logbooks");
  assert.equal(qs[0].options.length, 5); assert.equal(qs[0].options[1], "correct a view of the keepers' work and note a later use of their records"); assert.equal(qs[1].options[3], "contain information useful beyond the keepers' own work");
  assert.match(qs[0].passage, /^Lighthouse keepers in the nineteenth century/); assert.equal(qs[1].passage, qs[0].passage, 'both share the passage, not the forum post');
  assert.match(qs[0].stem, /^Lighthouse keepers/, 'stem stays the passage');
  assert.equal(qs[0].final, 'B'); assert.equal(qs[0].answer, 'B'); assert.equal(qs[1].final, 'A'); assert.equal(qs[1].answer, 'D');
  const hex = async (s) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).toString('hex').slice(0, 16);
  const old = (q, n) => hex(`${q.stem}||q${n}`.toLowerCase().replace(/\s+/g, ' ').trim()); // what recordings before v0.7.0 got (no options then)
  assert.equal(qs[0].fp, await old(qs[0], 1)); assert.equal(qs[1].fp, await old(qs[1], 2)); assert.notEqual(qs[0].fp, qs[1].fp);
});
