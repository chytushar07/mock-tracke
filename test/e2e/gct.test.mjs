// GMAT Club Tests results page (SPEC §15.2): opening it is enough — the extension reads every section's review table
// (clicking the section buttons and "Show all") and sends the test to Drive once.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { launch, serve } from './harness.mjs';
import { fakeAppsScript } from './fake-gas.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
test('a GMAT Club Tests results page is read and sent to Drive once', { timeout: 120000 }, async (t) => {
  const site = await serve(); const gas = fakeAppsScript();
  const api = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(gas.post(b)); }); });
  await new Promise((r) => api.listen(8773, '127.0.0.1', r));
  const { ctx, sw } = await launch(undefined, ['--host-resolver-rules=MAP gmatclub.com 127.0.0.1']);
  t.after(async () => { await ctx.close().catch(() => {}); api.close(); site.close(); });
  await sw.evaluate(async () => { const c = structuredClone(await self.__mt.getConfig()); c.version = 998; c.uploadUrl = 'http://127.0.0.1:8773/exec'; await chrome.storage.local.set({ cfg: c, cfgFetchedAt: Date.now(), drive: { person: 'Siddhi', code: '0507' } }); });
  const call = (body) => JSON.parse(gas.post(JSON.stringify({ name: 'Siddhi', code: '0507', ...body })));
  const page = await ctx.newPage(); await page.goto('http://gmatclub.com:8765/gmat-focus-tests/results-1234567.html');
  let doc = null; for (let k = 0; k < 40 && !doc; k++) { await wait(500); doc = call({ action: 'docGet', key: 'gct-1234567' }).doc; }
  assert.ok(doc, 'sent to Drive');
  assert.equal(doc.person, 'Siddhi'); assert.equal(doc.total, 655); assert.equal(doc.completed, 'Dec 26, 2026 12:47 PM'); assert.equal(doc.tzOffsetMin, 330); assert.equal(doc.usedMin, 9);
  assert.equal(doc.sections.Quant.length, 10, 'all 10, past the first 8'); assert.equal(doc.sections.Verbal.length, 2);
  assert.deepEqual(doc.sections.Verbal[1], { n: '2', qid: 'Y01-02', topic: 'Long Passage · Reading Comprehension (RC)', result: 'I', difficulty: 'H', time: '0:20' });
  // opening it again sends nothing new
  call({ action: 'docPut', key: 'gct-1234567', doc: { ...doc, marker: 1 } });
  await page.reload(); await wait(6000);
  assert.equal(call({ action: 'docGet', key: 'gct-1234567' }).doc.marker, 1);
});
