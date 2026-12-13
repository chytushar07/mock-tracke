// Long Next-Next-Next runs on GMAT Club: progress is saved every N answers without pressing Pause (owner, 13 Dec:
// "stuck at 238" while a long run was still open). N comes from site settings (checkpointAnswers, default 15).
import test from 'node:test';
import assert from 'node:assert/strict';
import { launch, serve, listPngs } from './harness.mjs';
import { decode } from '../../codec/mtpng.js';
import fs from 'node:fs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
test('progress saved every N answers during a long run, recording carries on', { timeout: 150000 }, async (t) => {
  const site = await serve(); const { ctx, sw, downloads } = await launch(undefined, ['--host-resolver-rules=MAP gmatclub.com 127.0.0.1']);
  t.after(async () => { await ctx.close().catch(() => {}); site.close(); });
  await sw.evaluate(async () => { const c = structuredClone(await self.__mt.getConfig()); c.version = 999; c.checkpointAnswers = 2; await chrome.storage.local.set({ cfg: c, cfgFetchedAt: Date.now() }); });
  const page = await ctx.newPage();
  for (const [n, opt] of [['q1', 1], ['q2', 3], ['q3', 0]]) { // q2 opens with C already ticked (GMAT Club restores answers)
    await page.goto(`http://gmatclub.com:8765/gc/${n}.html`); await wait(2800);
    await page.locator('label.gc-q-option').nth(opt).click(); await wait(1500);
  }
  await wait(6000); // the first part is saved while the run goes on
  const before = await sw.evaluate(async () => (await self.__mt.headers()).map((h) => h.status));
  assert.equal(before.filter((s) => s === 'recording').length, 1, 'still recording the rest: ' + before);
  await sw.evaluate(() => self.__mt.setPaused(true)); await wait(8000);
  const secs = [];
  for (const f of listPngs(downloads)) { const d = await decode(new Uint8Array(fs.readFileSync(f))); if (d?.kind !== 'question' && d?.meta?.sid && d.questions?.length) secs.push(d); }
  secs.sort((a, b) => String(a.meta.startUtc).localeCompare(String(b.meta.startUtc)));
  assert.equal(secs.length, 2, 'two parts: ' + secs.map((s) => s.questions.length));
  assert.equal(secs[0].meta.endReason, 'checkpoint');
  assert.equal(secs[0].questions.length, 2); assert.equal(secs[1].questions.length, 1);
  assert.deepEqual([...secs[0].questions, ...secs[1].questions].map((q) => q.final), [1, 3, 0], 'every answer kept, none twice');
});
