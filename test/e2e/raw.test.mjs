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

  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:8765/unknown-test.html'); await wait(1500);
  const card = page.locator('[data-mock-tracker-raw] .c');
  await page.locator('.o').nth(1).click(); await wait(300); await page.locator('.o').nth(2).click();
  await wait(4000); assert.equal(await card.isVisible(), false, 'waits a few seconds before asking');
  await page.waitForFunction(() => !document.querySelector('[data-mock-tracker-raw]')?.shadowRoot?.querySelector('.c')?.hidden, null, { timeout: 15000 });
  await page.locator('[data-mock-tracker-raw] .y').click();
  await page.waitForFunction(() => /Recording everything/.test(document.querySelector('[data-mock-tracker-raw]')?.shadowRoot?.querySelector('.p .t')?.textContent || ''), null, { timeout: 10000 });
  // answer the three questions: 5, flood, 30
  for (const [pick, ms] of [[1, 2500], [0, 2500], [2, 2500]]) { await page.locator('.o').nth(pick).click(); await wait(ms); await page.click('#next'); await wait(2500); }
  await page.locator('[data-mock-tracker-raw] .s').click();

  const rid = (await sw.evaluate(() => self.__mt.rawIds()))[0]; assert.ok(rid, 'a recording exists');
  await waitFor(async () => (await sw.evaluate((id) => self.__mt.rawGet(id), rid))?.status === 'done');
  const r = await sw.evaluate((id) => self.__mt.rawGet(id), rid);
  const texts = r.screens.map((s) => s.text);
  for (const q of ['3x + 5 = 20', 'rivers', '12% of 250', 'Test finished']) assert.ok(texts.some((x) => x.includes(q)), `screen with "${q}"`);
  assert.ok(r.screens.length <= 6, `the ticking clock doesn't make new screens (${r.screens.length})`);
  const sels = r.events.filter((e) => e.kind === 'sel').map((e) => e.v);
  for (const v of ['5', 'flood', '30']) assert.ok(sels.includes(v), `picked "${v}" recorded (${sels.join(' / ')})`);
  assert.ok(r.events.some((e) => e.kind === 'click' && e.v === 'Next'), 'clicks kept');
  assert.ok(r.imgs >= 3, 'a picture of each screen');

  await sw.evaluate(() => self.__mt.rawUpload());
  const keys = call({ action: 'docList', prefix: 'raw' }).keys;
  assert.ok(keys.includes(`raw-${rid}`) && keys.includes(`rawimg-${rid}-0`), keys.join(','));
  const doc = call({ action: 'docGet', key: `raw-${rid}` }).doc;
  assert.equal(doc.person, 'Siddhi'); assert.equal(doc.processed, null); assert.equal(doc.screens.length, r.screens.length);
  assert.match(Object.values(call({ action: 'docGet', key: `rawimg-${rid}-0` }).doc.imgs)[0], /^data:image\/jpeg;base64,/);
  assert.deepEqual(await sw.evaluate(() => self.__mt.rawIds()), [], 'the laptop copy is gone once Drive has it');

  // "Never on this site": no question again
  await sw.evaluate(() => chrome.storage.local.set({ rawSites: { '127.0.0.1': 'never' } }));
  const p2 = await ctx.newPage(); await p2.goto('http://127.0.0.1:8765/unknown-test.html'); await wait(1200);
  await p2.locator('.o').nth(0).click(); await p2.locator('.o').nth(1).click(); await wait(10000);
  assert.equal(await p2.evaluate(() => !!document.querySelector('[data-mock-tracker-raw]')), false, 'never asks again');
});
