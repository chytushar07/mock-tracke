// Website side of record-everything (SPEC §15): a recording waiting in Drive shows on Today; Claude's answer
// (here pasted from claude.ai) turns it into normal sessions in Drive, and the card says what was added.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http';
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { fakeAppsScript } from './fake-gas.mjs';

const ROOT = new URL('../../web/', import.meta.url).pathname;
const T = Date.parse('2026-12-25T12:13:00Z'), RID = '11111111-2222-4333-8444-555555555555';
const raw = { v: 1, rid: RID, host: 'gmatclub.com', url: 'https://gmatclub.com/gmat-focus-tests/test-1.html', startUtc: new Date(T).toISOString(), endUtc: new Date(T + 200e3).toISOString(), tzOffsetMin: 330, status: 'done', person: 'Siddhi', processed: null,
  screens: [{ n: 1, t: T, title: 'Test', text: 'If 3x + 5 = 20, what is x?', sel: [] }, { n: 2, t: T + 90e3, title: 'Test', text: 'What is 12% of 250?', sel: [] }, { n: 3, t: T + 180e3, title: 'Results', text: 'Score', sel: [] }],
  events: [{ t: T + 50e3, n: 1, kind: 'sel', v: '5' }, { t: T + 60e3, n: 1, kind: 'click', v: 'Next' }, { t: T + 150e3, n: 2, kind: 'sel', v: '25' }] };
const reply = JSON.stringify({ exam: 'GMAT', mock: 'GMAT Club Tests Quant', questions: [
  { screens: [1], section: 'Quant', label: '1', stem: 'If 3x + 5 = 20, what is x?', options: ['3', '5', '7'], chosenIndex: 1, answerIndex: 1, correct: true },
  { screens: [2], section: 'Quant', label: '2', stem: 'What is 12% of 250?', options: ['20', '25', '30'], chosenIndex: 1, answerIndex: 2, correct: false }] });

test('website: a waiting recording is worked out with a pasted Claude answer and saved as a session', { timeout: 120000 }, async (t) => {
  const gas = fakeAppsScript();
  const call = (body) => JSON.parse(gas.post(JSON.stringify({ name: 'Siddhi', code: '0507', ...body })));
  assert.equal(call({ action: 'docPut', key: 'raw-' + RID, doc: raw }).ok, true);
  // a GMAT Club test the extension read from its results page: added to Sessions with no click (SPEC §15.2)
  call({ action: 'docPut', key: 'gct-1234567', doc: { v: 1, id: '1234567', title: 'Full Test - Dec 25, 2026', total: 655, completed: 'Dec 26, 2026 12:47 PM', tzOffsetMin: 330, usedMin: 10, url: 'https://gmatclub.com/gmat-focus-tests/results-1234567.html', processed: null,
    sections: { Verbal: [{ n: '1', qid: 'V06-23', topic: 'Resolve a Paradox · Critical Reasoning', result: 'C', difficulty: 'M', time: '1:35' }], 'Data Insights': [{ n: '1', qid: 'I12-29', topic: 'Two-Part Analysis Data Insights', result: 'I', difficulty: 'H', time: '2:59' }] } } });
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/exec') { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end(gas.post(b)); }); return; }
    if (u.pathname === '/drive-config.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end("export const GOOGLE_CLIENT_ID=''; export const AUTO_SYNC_MINUTES=5; export const UPLOAD_URL='http://127.0.0.1:8772/exec';"); }
    const p = path.join(ROOT, u.pathname.replace(/^\/$/, '/index.html'));
    if (!p.startsWith(ROOT) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8' }); fs.createReadStream(p).pipe(res);
  });
  await new Promise((r) => srv.listen(8772, '127.0.0.1', r));
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true });
  t.after(() => { browser.close().catch(() => {}); srv.close(); });
  const ctx = await browser.newContext(); await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://127.0.0.1:8772' });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('http://127.0.0.1:8772/');
  await page.click('button[data-id="Siddhi"]'); await page.waitForFunction(() => document.activeElement?.id === 'who-code'); await page.keyboard.type('0507');
  await page.waitForSelector(`#rawband [data-raw="${RID}"]`, { timeout: 30000 });
  assert.match(await page.textContent('#rawband'), /gmatclub\.com.*3 screens · 1 clicks/s);
  await page.click(`[data-raw="${RID}"] .raw-manual`);
  await page.click(`[data-raw="${RID}"] .raw-copy`);
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /selectedWhenLeaving/, 'the prompt is copied');
  await page.fill(`[data-raw="${RID}"] .raw-paste`, 'Here you go:\n' + reply);
  await page.click(`[data-raw="${RID}"] .raw-save`);
  await page.waitForFunction(() => /Done: 2 question\(s\) added \(Quant 2\)/.test(document.querySelector('#rawnote')?.textContent || ''), null, { timeout: 20000 });
  assert.equal(await page.locator(`[data-raw="${RID}"]`).count(), 0, 'no longer waiting');
  assert.ok(call({ action: 'docGet', key: 'raw-' + RID }).doc.processed?.questions === 2, 'marked done in Drive');
  const listed = Object.values(call({ action: 'list', known: {} }).months || {}).flatMap((m) => (m.files || m).map((f) => f.path || f));
  assert.ok(listed.some((p) => /2026-12-25_.*_GMAT_gmatclub\.com_.*Quant/.test(p)), 'the session file is in Drive: ' + listed.join(','));
  assert.equal(call({ action: 'docGet', key: 'gct-1234567' }).doc.processed?.questions, 2, 'the GMAT Club test was added by itself');
  await page.click('[data-nav="sessions"]'); await page.waitForTimeout(800);
  assert.match(await page.textContent('body'), /GMAT Club Tests · full mock 655/, 'the newest session is the imported test');
  await page.click('[data-nav="today"]'); await page.waitForTimeout(1500);
  assert.match(await page.locator('#kpi-questions').innerText(), /(^|\D)4(\D|$)/, 'both recordings count: 2 worked out by Claude + 2 from GMAT Club');
  assert.deepEqual(errors, []);
});
