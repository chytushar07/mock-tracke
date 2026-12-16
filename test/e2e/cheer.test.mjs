// The cheering cat (owner, 16 Dec 2026): after every 10 questions answered in a row, a small cat card shows above the
// Recording label for a few seconds. It lives in the label's own box, so it is never in screenshots or saved pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch } from './harness.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
test('a cat cheers every 10 answers in a row, and the popup switch turns it off', { timeout: 150000 }, async (t) => {
  const srv = await serve(); const { ctx, sw } = await launch();
  t.after(async () => { await ctx.close().catch(() => {}); srv.close(); });
  const cheers = async () => (await sw.evaluate(async () => (await chrome.storage.local.get('log')).log || [])).filter((e) => e.kind === 'cheer').map((e) => e.msg);
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:8765/?sections=QA&n=25&tita=0'); await wait(1200);
  for (let i = 0; i < 9; i++) { await page.locator('#options .opt').nth(i % 4).click(); await wait(250); await page.click('#next'); await wait(350); }
  await wait(1600);
  assert.deepEqual(await cheers(), [], 'no cat before 10');
  await page.locator('#options .opt').nth(1).click(); await wait(1800);
  assert.deepEqual(await cheers(), ['Cheering cat: 10 questions in a row']);
  await page.screenshot({ path: '/tmp/cheer-ext.png' });
  // switched off in the popup: no cat at 20
  await sw.evaluate(() => chrome.storage.local.set({ cheerOff: true })); await wait(300);
  for (let i = 0; i < 10; i++) { await page.click('#next'); await wait(300); await page.locator('#options .opt').nth(i % 4).click(); await wait(250); }
  await wait(1800);
  assert.deepEqual(await cheers(), ['Cheering cat: 10 questions in a row'], 'off means off');
});
