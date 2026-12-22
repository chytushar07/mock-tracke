// Pace warning (SPEC §13.2): on a GMAT question, past 1.5 × the exam's time per question a card says so once,
// counted only while the page is in front; the popup switch turns it off.
import test from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch } from './harness.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
test('a GMAT Quant question past 1.5 × pace gets one pace card; off in the popup means off', { timeout: 120000 }, async (t) => {
  const srv = await serve(); const { ctx, sw } = await launch();
  t.after(async () => { await ctx.close().catch(() => {}); srv.close(); });
  const paces = async () => (await sw.evaluate(async () => (await chrome.storage.local.get('log')).log || [])).filter((e) => e.kind === 'pace').map((e) => e.msg);
  const page = await ctx.newPage();
  let shift = 0;
  const later = async (s) => { shift += s * 1000; await page.evaluate((v) => { document.documentElement.dataset.mtClockShift = String(v); }, shift); await wait(1300); };
  await page.goto('http://127.0.0.1:8765/?sections=Quant&n=6&tita=0'); await wait(2500);
  // Quant pace 2700/21 ≈ 129 s, warning at 1.5 × ≈ 193 s: 150 s is not yet
  for (let k = 0; k < 3; k++) await later(50);
  assert.deepEqual(await paces(), [], 'no warning at 150 s');
  await later(50);
  const got = await paces();
  assert.equal(got.length, 1, 'one warning past 193 s');
  assert.match(got[0], /^Pace warning: (19\d|2\d\d) s on a Quant question \(pace 129 s\)$/);
  await later(50); await later(50);
  assert.equal((await paces()).length, 1, 'once per question');
  // next question, switched off in the popup: nothing however long
  await sw.evaluate(() => chrome.storage.local.set({ paceOff: true })); await wait(300);
  await page.locator('#options .opt').nth(1).click(); await wait(300); await page.click('#next'); await wait(1500);
  for (let k = 0; k < 6; k++) await later(50);
  assert.equal((await paces()).length, 1, 'off means off');
  // on again, a laptop asleep for 40 minutes does not count as time on the question
  await sw.evaluate(() => chrome.storage.local.set({ paceOff: false })); await wait(300);
  await page.click('#next'); await wait(1500);
  await later(40 * 60);
  assert.equal((await paces()).length, 1, 'sleep is not slow solving');
});
