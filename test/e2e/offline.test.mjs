// Internet drops in the middle of practice (owner's report, 13 Dec): the page turns into Chrome's error page,
// then comes back. The cut-off section must be saved at once (not after 15 min), recording must carry on, and
// Pause must save every open section, including ones whose page is gone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { launch, serve } from './harness.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
test('internet drop: cut-off section saved at once, recording resumes, Pause saves everything', { timeout: 120000 }, async (t) => {
  const site = await serve(); const { ctx, sw } = await launch();
  t.after(async () => { await ctx.close().catch(() => {}); site.close(); });
  const states = () => sw.evaluate(async () => (await self.__mt.headers()).map((h) => h.status));
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:8765/gc/q1.html'); await wait(2500);
  await page.locator('label.gc-q-option').nth(1).click(); await wait(800);
  assert.deepEqual(await states(), ['recording']);
  await ctx.setOffline(true);
  await page.click('#next').catch(() => {}); await wait(3000);
  assert.match(page.url(), /^chrome-error:/, 'Chrome shows its no-internet page');
  await ctx.setOffline(false);
  await page.reload(); await wait(3000);
  assert.equal(await page.evaluate(() => !!document.querySelector('[data-mock-tracker]')), true, 'the Recording label is back');
  await page.locator('label.gc-q-option').nth(2).click(); await wait(2500);
  const st = await states();
  assert.equal(st.filter((s) => s === 'recording').length, 1, 'only the new section is open: ' + st);
  const log = (await sw.evaluate(async () => (await chrome.storage.local.get('log')).log || [])).map((e) => e.msg).join('\n');
  assert.match(log, /Saved a section that was cut off/);
  // a second cut-off section whose page never comes back is saved by Pause
  await sw.evaluate(async () => { const h = (await self.__mt.headers()).find((x) => x.status === 'recording'); await chrome.storage.local.set({ [`j:${h.sid}`]: { ...(await chrome.storage.local.get(`j:${h.sid}`))[`j:${h.sid}`], tabId: 999999 } }); });
  await sw.evaluate(() => self.__mt.setPaused(true)); await wait(6000);
  assert.equal((await states()).filter((s) => s === 'recording').length, 0, 'Pause saved every open section');
  await sw.evaluate(() => self.__mt.setPaused(false));
});
