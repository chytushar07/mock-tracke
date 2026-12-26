// Record-everything mode (SPEC §15, owner 26 Dec 2026): on a question screen Mock Tracker doesn't know, it asks;
// on "Record everything" it keeps every screen (text + picture), what was picked and every click, and sends an
// unprocessed recording to Drive for Claude to work out later.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { launch, serve } from './harness.mjs';
import { fakeAppsScript } from './fake-gas.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 30000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await wait(300); } throw new Error('timed out'); }

test('an unknown test screen: asks, records every screen and choice, sends it to Drive unprocessed', { timeout: 150000 }, async (t) => {
  const site = await serve(); const gas = fakeAppsScript();
  const api = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(gas.post(b)); }); });
  await new Promise((r) => api.listen(8771, '127.0.0.1', r));
  const { ctx, sw } = await launch();
  t.after(async () => { await ctx.close().catch(() => {}); api.close(); site.close(); });
  await sw.evaluate(async () => { const c = structuredClone(await self.__mt.getConfig()); c.version = 998; c.uploadUrl = 'http://127.0.0.1:8771/exec'; await chrome.storage.local.set({ cfg: c, cfgFetchedAt: Date.now(), drive: { person: 'Siddhi', code: '0507' } }); });
  const call = (body) => JSON.parse(gas.post(JSON.stringify({ name: 'Siddhi', code: '0507', ...body })));

  // paused on a test page: one click and it says so, with a Start button
  await sw.evaluate(() => self.__mt.setPaused(true));
  const p0 = await ctx.newPage(); await p0.goto('http://127.0.0.1:8765/unknown-test.html'); await wait(1500);
  await p0.locator('.o').nth(0).click();
  await p0.waitForFunction(() => !document.querySelector('[data-mock-tracker-raw]')?.shadowRoot?.querySelector('.z')?.hidden, null, { timeout: 10000 });
  await p0.locator('[data-mock-tracker-raw] .zy').click(); await wait(800);
  assert.equal(await sw.evaluate(() => self.__mt.isPaused()), false, 'Start recording un-pauses');
  await p0.close();

  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:8765/unknown-test.html'); await wait(1500);
  const card = page.locator('[data-mock-tracker-raw] .c:not(.z)');
  await page.locator('.o').nth(1).click(); await wait(300); await page.locator('.o').nth(2).click();
  await wait(4000); assert.equal(await card.isVisible(), false, 'waits a few seconds before asking');
  await page.waitForFunction(() => !document.querySelector('[data-mock-tracker-raw]')?.shadowRoot?.querySelector('.c:not(.z)')?.hidden, null, { timeout: 15000 });
  await page.locator('[data-mock-tracker-raw] .y').click();
  await page.waitForFunction(() => /Recording everything/.test(document.querySelector('[data-mock-tracker-raw]')?.shadowRoot?.querySelector('.p .t')?.textContent || ''), null, { timeout: 10000 });
  // answer the three questions: 5, flood, 30
  for (const [pick, ms] of [[1, 2500], [0, 2500], [2, 2500]]) { await page.locator('.o').nth(pick).click(); await wait(ms); await page.click('#next'); await wait(2500); }
  await page.locator('[data-mock-tracker-raw] .s').click();

  // Stop ends it and sends it to Drive by itself (pictures first, then the main document)
  let keys = [];
  await waitFor(async () => { await sw.evaluate(() => self.__mt.rawUpload()); keys = call({ action: 'docList', prefix: 'raw' }).keys; return keys.some((k) => /^raw-/.test(k)); });
  const rid = keys.find((k) => /^raw-/.test(k)).slice(4);
  assert.ok(keys.includes(`rawimg-${rid}-0`), keys.join(','));
  const r = call({ action: 'docGet', key: `raw-${rid}` }).doc;
  assert.equal(r.person, 'Siddhi'); assert.equal(r.processed, null); assert.equal(r.status, 'done');
  const texts = r.screens.map((s) => s.text);
  for (const q of ['3x + 5 = 20', 'rivers', '12% of 250', 'Test finished']) assert.ok(texts.some((x) => x.includes(q)), `screen with "${q}"`);
  assert.ok(r.screens.length <= 6, `the ticking clock doesn't make new screens (${r.screens.length})`);
  const sels = r.events.filter((e) => e.kind === 'sel').map((e) => e.v);
  for (const v of ['5', 'flood', '30']) assert.ok(sels.includes(v), `picked "${v}" recorded (${sels.join(' / ')})`);
  assert.ok(r.events.some((e) => e.kind === 'click' && e.v === 'Next'), 'clicks kept');
  assert.ok(r.imgs >= 3, 'a picture of each screen');
  assert.match(Object.values(call({ action: 'docGet', key: `rawimg-${rid}-0` }).doc.imgs)[0], /^data:image\/jpeg;base64,/);
  assert.deepEqual(await sw.evaluate(() => self.__mt.rawIds()), [], 'the laptop copy is gone once Drive has it');

  // like GMAT Club Tests: plain divs for answers and a long menu before the clock; the site is now "always", so it starts by itself
  await sw.evaluate(() => chrome.storage.local.set({ rawSites: {} }));
  const p3 = await ctx.newPage(); await p3.goto('http://127.0.0.1:8765/unknown-test2.html'); await wait(1500);
  await p3.locator('.ans').nth(0).click(); await wait(300); await p3.locator('.ans').nth(1).click();
  await p3.waitForFunction(() => !document.querySelector('[data-mock-tracker-raw]')?.shadowRoot?.querySelector('.c:not(.z)')?.hidden, null, { timeout: 20000 });
  await p3.close();

  // "Never on this site": no question again
  await sw.evaluate(() => chrome.storage.local.set({ rawSites: { '127.0.0.1': 'never' } }));
  const p2 = await ctx.newPage(); await p2.goto('http://127.0.0.1:8765/unknown-test.html'); await wait(1200);
  await p2.locator('.o').nth(0).click(); await p2.locator('.o').nth(1).click(); await wait(10000);
  assert.equal(await p2.evaluate(() => !!document.querySelector('[data-mock-tracker-raw]')), false, 'never asks again');
});
