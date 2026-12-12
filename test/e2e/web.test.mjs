// Website smoke test in real Chrome: upload 60 sample PNGs (+1 duplicate, +1 junk) and check the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { encodeSession, encodeQuestion, decode } from '../../codec/mtpng.js';
import { makeSection } from '../independent/fixtures.mjs';

const ROOT = new URL('../../web/', import.meta.url).pathname;
test('website: upload, dedupe, render sheet, topics, trend; no console errors', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-web-'));
  const secs = [['CAT', 'VARC'], ['CAT', 'DILR'], ['CAT', 'QA'], ['GMAT', 'Quant'], ['GMAT', 'Verbal'], ['GMAT', 'Data Insights']];
  for (let k = 0; k < 60; k++) {
    const [exam, section] = secs[k % 6];
    const d = new Date(Date.UTC(2026, 8, 1) + k * 2 * 864e5).toISOString();
    const { session } = makeSection({ seed: 500 + k, exam, section, nMcq: 18, nTita: exam === 'CAT' ? 4 : 0, startUtc: d, topicsPreset: true, mock: `Mock ${Math.floor(k / 3) + 1}` });
    fs.writeFileSync(path.join(dir, `s${k}.png`), await encodeSession(session));
  }
  fs.copyFileSync(path.join(dir, 's0.png'), path.join(dir, 'renamed-copy.png'));
  { // the same section taken again later (same questions) and once by an early buggy recorder
    const d0 = await decode(new Uint8Array(fs.readFileSync(path.join(dir, 's0.png'))));
    const again = { meta: { ...d0.meta, sid: 'again-0000-4000-8000-000000000001', startUtc: '2026-12-01T09:00:00Z' }, questions: d0.questions, events: d0.events, cursor: [] };
    fs.writeFileSync(path.join(dir, 'again.png'), await encodeSession(again));
    const early = { meta: { ...d0.meta, sid: 'early-000-4000-8000-000000000002', ext: '0.3.0' }, questions: d0.questions, events: d0.events, cursor: [] };
    fs.writeFileSync(path.join(dir, 'early.png'), await encodeSession(early));
  }
  { // a question image (screenshot + data) for question 0 of the first section
    const d0 = await decode(new Uint8Array(fs.readFileSync(path.join(dir, 's0.png'))));
    const w = 300, h = 120, rgb = new Uint8Array(w * h * 3).fill(240);
    fs.writeFileSync(path.join(dir, 'q0.png'), await encodeQuestion({ meta: d0.meta, i: 0, question: d0.questions[0], metrics: { timeMs: 5000, trail: [], final: d0.questions[0].final, correct: d0.questions[0].correct } }, { w, h, rgb }));
  }
  fs.writeFileSync(path.join(dir, 'junk.png'), 'not a png');
  fs.writeFileSync(path.join(dir, 'diag.json'), JSON.stringify({ kind: 'mocktracker-diagnostic', v: 1, at: '2026-12-10T10:00:00Z', host: 'example-mocks.com', reason: 'half-detected: label=true options=0 tita=false', skeleton: { t: 'body' } }));
  const srv = http.createServer((req, res) => { if (req.url === '/drive-config.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end("export const GOOGLE_CLIENT_ID=''; export const AUTO_SYNC_MINUTES=5; export const UPLOAD_URL='';"); } const p = path.join(ROOT, new URL(req.url, 'http://x').pathname.replace(/^\/$/, '/index.html')); if (!p.startsWith(ROOT) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' }); fs.createReadStream(p).pipe(res); });
  await new Promise((r) => srv.listen(8766, '127.0.0.1', r));
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true });
  t.after(() => { browser.close().catch(() => {}); srv.close(); });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('http://127.0.0.1:8766/');
  // who is studying: a wrong passcode is refused, the right one opens that person's dashboard
  await page.waitForSelector('#who:not([hidden])');
  await page.click('.who-name:text("Siddhi")'); await page.fill('#who-code', '0705'); await page.click('#who-form button[type=submit]');
  await page.waitForFunction(() => /not right/.test(document.querySelector('#who-err').textContent));
  assert.equal(await page.isVisible('#who'), true, 'still asks after a wrong passcode');
  await page.fill('#who-code', '0507'); await page.click('#who-form button[type=submit]');
  await page.waitForSelector('#who', { state: 'hidden' });
  assert.equal(await page.textContent('#whoami b'), 'Siddhi');
  await page.setInputFiles('#files', fs.readdirSync(dir).map((f) => path.join(dir, f)));
  await page.waitForFunction(() => /new section/.test(document.querySelector('#progmsg').textContent), null, { timeout: 60000 });
  const msg = await page.textContent('#progmsg');
  assert.match(msg, /62 new section\(s\)/); assert.match(msg, /1 already uploaded/); assert.match(msg, /1 not Mock Tracker/);
  assert.equal(await page.textContent('#kpi-sessions'), '62');
  assert.deepEqual(errors.filter((e) => !/favicon|status of 404/.test(e)), [], 'no errors after upload');
  assert.equal(await page.isVisible('#sheet'), false, 'the answer sheet starts folded');
  await page.evaluate(() => document.querySelectorAll('details.fold').forEach((d) => (d.open = true)));
  assert.ok(await page.locator('#sheet .q').count() >= 18);
  await page.evaluate(() => document.querySelectorAll('details.fold').forEach((d) => (d.open = true))); await page.locator('#sheet .q').first().click();
  assert.match(await page.textContent('#qdetail'), /Answers you picked, in order/);
  assert.ok(await page.locator('#topics tbody tr').count() > 5);
  assert.ok(await page.locator('#trend polyline').count() >= 2);
  // score dashboard (SPEC §10): timing per section, why-wrong bars, typed-in scores
  assert.ok(await page.locator('#timing .tm').count() >= 3, 'timing per section');
  assert.match(await page.textContent('#timing'), /allows about 2:09/);
  assert.ok(await page.locator('#topics tbody .why').count() > 0, 'why-wrong bars');
  assert.ok(await page.locator('#next li').count() >= 2, 'what to work on next');
  assert.match(await page.textContent('#next'), /What to do: /);
  assert.equal(await page.isVisible('#recslot-bottom #recband'), true, 'folder buttons move to the bottom once there is data');
  // topics table: filter and sort
  await page.selectOption('#t-sec', 'GMAT Quant');
  const tsecs = await page.$$eval('#topics tbody tr td:first-child', (tds) => tds.map((t) => t.textContent));
  assert.ok(tsecs.length > 0 && tsecs.every((x) => x === 'GMAT Quant'), 'section filter: ' + tsecs);
  await page.click('#topics th[data-sort="n"]');
  const ns = await page.$$eval('#topics tbody tr td:nth-child(3)', (tds) => tds.map((t) => +t.textContent));
  assert.deepEqual(ns, [...ns].sort((x, y) => y - x), 'sorted by Qs, most first');
  assert.equal(await page.getAttribute('#topics th[data-sort="n"]', 'aria-sort'), 'descending');
  await page.click('#topics th[data-sort="n"]');
  assert.equal(await page.getAttribute('#topics th[data-sort="n"]', 'aria-sort'), 'ascending');
  await page.fill('#t-q', 'zzzz'); await page.waitForFunction(() => /^0 of/.test(document.querySelector('#t-count').textContent));
  await page.fill('#t-q', ''); await page.selectOption('#t-sec', ''); await page.click('#topics th[data-sort="priority"]');
  await page.waitForFunction(() => !/ of /.test(document.querySelector('#t-count').textContent));
  const addScore = async (date, kind, total, q, v, di) => {
    await page.evaluate(() => { document.querySelector('#sc-add').open = true; });
    await page.fill('#sc-date', date); await page.selectOption('#sc-kind', kind); await page.fill('#sc-total', String(total));
    await page.fill('#sc-q', q ? String(q) : ''); await page.fill('#sc-v', v ? String(v) : ''); await page.fill('#sc-di', di ? String(di) : '');
    const before = await page.locator('#sc-list > div').count();
    await page.click('#sc-form button[type=submit]');
    await page.waitForFunction((n) => document.querySelectorAll('#sc-list > div').length > n || document.querySelector('#sc-err').textContent, before);
  };
  await addScore('2026-11-01', 'official', 850);
  assert.match(await page.textContent('#sc-err'), /between 205 and 805/, 'an impossible score is refused');
  await addScore('2026-11-01', 'official', 645); await addScore('2026-11-15', 'official', 665, 84, 80, 79); await addScore('2026-12-01', 'official', 685);
  await addScore('2026-12-05', 'other', 805);
  const proj = await page.textContent('#sc-proj');
  assert.match(proj, /Expected exam score: 665/); assert.match(proj, /80 points below your target of 745/); assert.match(proj, /gone up about 20 points per test/); assert.match(proj, /Data Insights/); assert.match(proj, /1 test from another company/);
  assert.equal(await page.locator('#sc-chart circle').count(), 4); assert.equal(await page.locator('#sc-chart polyline').count(), 1);
  await page.fill('#sc-target', '755'); await page.dispatchEvent('#sc-target', 'change');
  await page.waitForFunction(() => /90 points below your target of 755/.test(document.querySelector('#sc-proj').textContent));
  await page.locator('#sc-list button', { hasText: 'Delete' }).first().click();
  await page.waitForFunction(() => document.querySelectorAll('#sc-list > div').length === 3);
  assert.doesNotMatch(await page.textContent('#sc-proj'), /another company/, 'deleted the newest (other) score');
  await page.screenshot({ path: path.join(os.tmpdir(), 'mt-web.png'), fullPage: true });
  await page.setViewportSize({ width: 380, height: 800 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  await page.screenshot({ path: path.join(os.tmpdir(), 'mt-web-phone.png') });
  await page.evaluate(() => document.querySelectorAll('details.fold').forEach((d) => (d.open = true)));
  // question bank: cards, one with a screenshot, filters, detail dialog
  assert.match(await page.textContent('#progmsg'), /1 question image/);
  assert.match(await page.textContent('#bank-count'), /^1,200 question\(s\) · 1,222 attempt\(s\)$/);
  assert.match(await page.textContent('#f-old-label'), /Show 22 early test recording/);
  await page.check('#f-old'); assert.match(await page.textContent('#bank-count'), /1,244 attempt/); await page.uncheck('#f-old');
  await page.fill('#f-q', 'CAT VARC s500 q0]'); await page.waitForTimeout(400);
  assert.equal(await page.locator('#bank .qcard').count(), 1, 'a question seen twice is one card');
  assert.match(await page.locator('#bank .qcard').first().textContent(), /2 attempts/);
  assert.equal(await page.locator('#bank .qcard img').count(), 1, 'the card shows the screenshot from its question image');
  await page.fill('#f-q', ''); await page.waitForTimeout(400);
  assert.equal(await page.locator('#bank .qcard').count(), 24);
  await page.selectOption('#f-status', 'wrong');
  const wrongCards = await page.locator('#bank .qcard.wrong').count();
  assert.ok(wrongCards > 0 && wrongCards === await page.locator('#bank .qcard').count(), 'filter shows only wrong answers');
  await page.selectOption('#f-status', '');
  await page.locator('#bank .qcard').first().click();
  assert.equal(await page.isVisible('#qdialog'), true); assert.match(await page.textContent('#qdialog'), /Answers you picked, in order/);
  await page.click('#qdialog-close'); assert.equal(await page.isVisible('#qdialog'), false);
  await page.fill('#f-q', 'zzzz-no-such-text'); await page.waitForTimeout(400);
  assert.match(await page.textContent('#bank-sum'), /No questions match/); await page.fill('#f-q', ''); await page.waitForTimeout(400);
  // ask-for-a-change box: needs text first
  await page.evaluate(() => { document.querySelector('#settings details').open = true; }); // feedback lives under Settings & help
  await page.click('#fb-send'); assert.match(await page.textContent('#fb-msg'), /Write what you want/);
  // API-key mode (GitHub Pages): mock api.anthropic.com
  await page.setViewportSize({ width: 1280, height: 900 });
  const calls = [];
  await page.route('https://api.anthropic.com/v1/messages', async (route) => {
    const body = JSON.parse(route.request().postData()); calls.push(body);
 const c = body.messages[0].content;
    const isLabel = c.startsWith('You classify'), isKey = c.startsWith('You are checking');
    const fps = [...c.matchAll(/"fp":"([0-9a-f]{16})"/g)].map((m) => m[1]);
    const text = isLabel ? '[]' : isKey ? JSON.stringify(fps.map((fp, k) => ({ fp, claudeAnswer: 0, verdict: k === 0 ? 'disagree' : 'agree', confidence: 0.95, note: 'test' }))) : '## Headline\nYou lose most marks on **Data Sufficiency**.\n- Drill 1\n===\nSummary for memory.';
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ content: [{ type: 'text', text }] }) });
  });
  await page.evaluate(() => { document.querySelector('#settings details').open = true; }); await page.fill('#keyin', 'sk-ant-test'); await page.click('#keysave');
  assert.equal(await page.isDisabled('#reportbtn'), false);
  await page.click('#reportbtn');
  await page.waitForFunction(() => /Headline/.test(document.querySelector('#report').textContent), null, { timeout: 10000 });
  assert.equal(calls[0].model, 'claude-sonnet-5-5');
  assert.ok(JSON.stringify(calls[0]).length < 150000, 'report prompt stays small');
  await page.waitForFunction(() => document.querySelectorAll('#reports .replink').length === 1, null, { timeout: 5000 });
  // health: the dropped diagnostic is listed with a report button
  assert.match(await page.textContent('#health'), /example-mocks\.com/);
  assert.equal(await page.locator('#health button', { hasText: 'Report on GitHub' }).count(), 1);
  // answer-key check: one disputed key leaves accuracy and is shown
  await page.click('#verifybtn');
  await page.waitForFunction(() => /disputed/.test(document.querySelector('#labelmsg').textContent), null, { timeout: 15000 });
  assert.match(await page.textContent('#health'), /disputed by Claude/);
  // owner corrects a topic; it sticks
  await page.evaluate(() => document.querySelectorAll('details.fold').forEach((d) => (d.open = true))); await page.locator('#sheet .q').first().click();
  await page.selectOption('#qdetail select', { index: 2 });
  await page.click('#qdetail button');
  await page.waitForFunction(() => /set by you/.test(document.querySelector('#qdetail').textContent), null, { timeout: 5000 });
  // after a reload she is still remembered; switching user asks again and Tushar does not see her labels
  await page.reload(); await page.waitForSelector('#whoami:not([hidden])');
  assert.equal(await page.isVisible('#who'), false, 'remembered after reload');
  await page.waitForFunction(() => /Expected exam score: 665/.test(document.querySelector('#sc-proj')?.textContent || ''), null, { timeout: 30000 });
  assert.match(await page.textContent('#sc-proj'), /target of 755/, 'scores and target survive a reload');
  await page.click('#whoami button'); await page.waitForSelector('#who:not([hidden])');
  await page.click('.who-name:text("Tushar")'); await page.fill('#who-code', '0705'); await page.click('#who-form button[type=submit]');
  await page.waitForSelector('#who', { state: 'hidden' });
  assert.equal(await page.textContent('#whoami b'), 'Tushar');
  const keys = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('mocktracker', 1); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').getAllKeys(); q.onsuccess = () => res(q.result); }; }));
  assert.ok(keys.includes('Siddhi:state') && !keys.includes('state'), 'Siddhi saved under her own name only: ' + keys);
  await browser.close(); srv.close();
  assert.equal(overflow, false, 'no horizontal scroll on a phone');
  assert.deepEqual(errors.filter((e) => !/favicon|status of 404/.test(e)), []); // favicon.ico 404 from the test server only
});
