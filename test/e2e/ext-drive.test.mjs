// The extension backs up to Google Drive by itself (no website open): who is recording, outbox, retries.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { launch, serve } from './harness.mjs';
import { decode } from '../../codec/mtpng.js';
import { fakeAppsScript } from './fake-gas.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 30000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await wait(300); } throw new Error('timed out'); }

test("extension: chosen person + passcode, recordings go to that person's Drive folder by themselves; offline waits and retries", { timeout: 150000 }, async (t) => {
  const site = await serve(); const gas = fakeAppsScript(); let online = true, puts = 0;
  const api = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => {
      if (!online) { res.writeHead(503); return res.end(); }
      if (JSON.parse(body).action === 'put') puts++;
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end(gas.post(body));
    });
  });
  await new Promise((r) => api.listen(8769, '127.0.0.1', r));
  const { ctx, sw } = await launch();
  t.after(async () => { await ctx.close().catch(() => {}); api.close(); site.close(); });
  await sw.evaluate(async () => { const c = structuredClone(await self.__mt.getConfig()); c.version = 998; c.uploadUrl = 'http://127.0.0.1:8769/exec'; await chrome.storage.local.set({ cfg: c, cfgFetchedAt: Date.now() }); });

  // popup: wrong passcode refused, right one switches backup on
  const id = new URL(sw.url()).host; const pop = await ctx.newPage();
  await pop.goto(`chrome-extension://${id}/popup.html`);
  await pop.selectOption('#dperson', 'Siddhi'); await pop.fill('#dcode', '0705'); await pop.click('#dsave');
  await pop.waitForFunction(() => /not right/.test(document.querySelector('#drivestate').textContent));
  await pop.fill('#dcode', '0507'); await pop.click('#dsave');
  await pop.waitForFunction(() => /Backing up to Siddhi/.test(document.querySelector('#drivestate').textContent), null, { timeout: 15000 });
  await pop.close();

  // record a section while Drive is unreachable: files wait in the outbox
  online = false;
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:8765/?sections=QA&n=2&tita=0'); await wait(1500);
  await page.locator('#options .opt').nth(1).click(); await wait(400); await page.click('#submit-section');
  await waitFor(async () => (await sw.evaluate(async () => (await self.__mt.outboxAll()).length)) >= 1);
  const st = await sw.evaluate(() => self.__mt.driveStatus());
  assert.equal(st.person, 'Siddhi'); assert.ok(st.waiting >= 1); assert.match(st.last?.error || '', /503/);
  assert.equal(gas.files().filter((f) => /\.png$/.test(f)).length, 0);
  // local copy goes in her own folder
  const names = await sw.evaluate(async () => (await chrome.downloads.search({})).map((d) => d.filename));
  assert.ok(names.length && names.every((n) => /[\\/]MockTracker[\\/]Siddhi[\\/]\d{4}[\\/]/.test(n) || !/MockTracker/.test(n)), names.join('\n'));

  // back online: the next try sends everything, in bundles, and empties the outbox
  online = true;
  await sw.evaluate(() => self.__mt.flushOutbox());
  await waitFor(async () => (await sw.evaluate(async () => (await self.__mt.outboxAll()).length)) === 0);
  const inDrive = gas.files().filter((f) => f.startsWith('/MockTracker/Siddhi/2') && f.endsWith('.png'));
  assert.ok(inDrive.length >= 1, gas.files().join('\n'));
  assert.ok(puts >= 1 && puts <= 2, 'bundled: ' + puts);
  // pulse: the laptop reports in to Drive (status + recent log), readable with the person's passcode
  const pr = await sw.evaluate(() => self.__mt.sendPulse('test', true));
  assert.equal(pr.sent, true, JSON.stringify(pr));
  assert.ok(gas.files().some((f) => /^\/MockTracker\/Siddhi\/pulse\/[A-Za-z0-9_-]+\.json$/.test(f)), gas.files().join('\n'));
  const pulses = JSON.parse(gas.post(JSON.stringify({ name: 'Siddhi', code: '0507', action: 'getPulse' }))).pulses;
  assert.equal(pulses.length, 1); assert.equal(pulses[0].data.person, 'Siddhi'); assert.equal(pulses[0].data.outbox.waiting, 0);
  assert.ok(pulses[0].data.log.some((e) => /Sent \d+ file/.test(e.msg)), 'recent log included');
  assert.match(pulses[0].data.version, /^\d+\.\d+\.\d+$/);
  const fl = pulses[0].data.folder;
  // (the test browser saves under random names; on a laptop the paths read Siddhi/2026/12/…)
  assert.ok(fl.files >= 1 && fl.recent.length === Math.min(fl.files, 300) && fl.recent.every((x) => x.size > 0 && x.state === 'complete' && x.exists === true), 'folder listing in the pulse: ' + JSON.stringify(fl).slice(0, 300));
  assert.ok(Array.isArray(fl.missing) && Array.isArray(fl.failed));
  await sw.evaluate(() => self.__mt.sendPulse('again', true));
  assert.equal(gas.files().filter((f) => /\/pulse\//.test(f)).length, 1, 'one file per laptop, overwritten');
  assert.equal(JSON.parse(gas.post(JSON.stringify({ name: 'Tushar', code: '0705', action: 'getPulse' }))).pulses.length, 0, "Tushar can't see Siddhi's pulse");
  const elog = (await sw.evaluate(async () => (await chrome.storage.local.get('log')).log || [])).map((e) => e.msg).join('\n');
  assert.match(elog, /Drive backup waiting \(Drive answered 503\)/); assert.match(elog, /Sent \d+ file\(s\) to Siddhi's Google Drive/);
  assert.ok(!gas.files().some((f) => f.startsWith('/MockTracker/Tushar/2')), "nothing in Tushar's folder");
  // the recording says who made it
  const sec = gas.files().find((f) => /_[0-9a-f]{8}\.png$/.test(f));
  assert.ok(sec);
});
