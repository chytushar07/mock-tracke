// SPEC §12 on the website: an older Reading Comprehension recording (passage only) gets its question wording and
// type from the question picture's page copy, which is fetched at once (not only when its card comes on screen).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http'; import crypto from 'node:crypto';
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { encodeSession, encodeQuestion, EV, fileName } from '../../codec/mtpng.js';
import { fakeAppsScript } from './fake-gas.mjs';

const ROOT = new URL('../../web/', import.meta.url).pathname;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

test('website: older Reading Comprehension questions show their wording and type', { timeout: 120000 }, async (t) => {
  const gas = fakeAppsScript();
  const passage = 'A made-up passage about lighthouse keepers and their logbooks, long enough to be a passage. '.repeat(4);
  const meta = { sid: '0b1c2d3e-0000-4000-8000-000000000001', exam: 'GMAT', platform: 'gmatclub.com', mock: 'GMAT Club practice', section: 'Verbal', startUtc: '2026-12-17T08:00:00Z', tzOffsetMin: 330, durationMs: 120000, ext: '0.6.9', adapter: 'gmatclub', strings: ['B', 'A'] };
  const q = (i, n) => ({ i, label: String(i + 1), fp: 'rcfp' + n, type: 'tita', title: `Lighthouse keepers in the nineteenth : Reading · Q${n}`, topic: 'Reading Comprehension', tags: ['Long Passage', 'Social Science'], stem: passage, options: [], final: i ? 'A' : 'B', answer: 'B', correct: !i, passage: 'gmatclub\nFORUMS GMAT MBA RESOURCES DEALS' });
  const sec = await encodeSession({ meta, questions: [q(0, 1), q(1, 2)], events: [{ t: 0, type: EV.Q_ENTER, q: 0 }, { t: 50000, type: EV.TEXT, q: 0, arg: 0 }, { t: 60000, type: EV.Q_ENTER, q: 1 }, { t: 110000, type: EV.TEXT, q: 1, arg: 1 }, { t: 120000, type: EV.Q_LEAVE, q: 1 }], cursor: [] });
  const fs1 = (n, active, prompt) => `<fieldset class="gc-q-question gc-q-layout-choice ${active ? 'gc-q-active' : 'gc-q-part-off'}" data-question="${n}"><div class="gc-q-prompt">${prompt}</div><ul><li><label class="gc-q-option"><span class="gc-q-key">A</span><span class="gc-q-option-text">first choice ${n}</span></label></li><li><label class="gc-q-option"><span class="gc-q-key">B</span><span class="gc-q-option-text">second choice ${n}</span></label></li></ul></fieldset>`;
  const html = (n) => `<div class="gc-q-item gc-q-type-rc"><div class="gc-q-stimulus">${passage}</div><div class="gc-q-questions">${fs1(1, n === 1, 'The primary purpose of the passage is to')}${fs1(2, n === 2, 'It can be inferred from the passage that the keepers')}</div></div>`;
  const pic = (i, n) => encodeQuestion({ meta, i, question: q(i, n), metrics: {}, html: { question: html(n) } }, { w: 40, h: 20, rgb: new Uint8Array(2400).fill(90) });
  const S = fileName(meta).replace(/^MockTracker\//, '').replace(/\.png$/, '');
  const files = { [S + '.png']: sec, [S + '/Q1.png']: await pic(0, 1), [S + '/Q2.png']: await pic(1, 2) };
  const put = JSON.parse(gas.post(JSON.stringify({ name: 'Tushar', code: '0705', action: 'put', files: Object.entries(files).map(([p, b]) => ({ path: p, sha256: sha(b), data: Buffer.from(b).toString('base64') })) })));
  assert.ok(put.ok, JSON.stringify(put));

  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/drive-config.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end("export const GOOGLE_CLIENT_ID=''; export const AUTO_SYNC_MINUTES=5; export const UPLOAD_URL='https://script.google.com/macros/s/TEST/exec';"); }
    const p = path.join(ROOT, u.pathname.replace(/^\/$/, '/index.html'));
    if (!p.startsWith(ROOT) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8' }); fs.createReadStream(p).pipe(res);
  });
  await new Promise((r) => srv.listen(8771, '127.0.0.1', r));
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true });
  t.after(() => { browser.close().catch(() => {}); srv.close(); });
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  await page.route('https://script.google.com/**', (route) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: gas.post(route.request().postData()) }));
  await page.goto('http://127.0.0.1:8771/');
  await page.waitForSelector('#who'); await page.click('button[data-id="Tushar"]'); await page.waitForFunction(() => document.activeElement?.id === 'who-code'); await page.keyboard.type('0705'); await page.waitForSelector('#who', { state: 'detached' });
  await page.waitForFunction(() => /comes from Google Drive/.test(document.querySelector('#storemsg')?.dataset.info || ''), null, { timeout: 20000 });
  await page.click('[data-nav="insights"]');
  await page.waitForFunction(() => /Main idea \/ Purpose/.test(document.body.textContent) && /Inference/.test(document.body.textContent), null, { timeout: 20000 }); // topic table by question type, without scrolling to any picture
  await page.click('[data-nav="questions"]'); await page.waitForTimeout(800);
  await page.locator('#bank button, #bank [role=button]').filter({ hasText: /Lighthouse/ }).first().click();
  await page.waitForFunction(() => /The primary purpose of the passage is to|It can be inferred from the passage that the keepers/.test(document.querySelector('#qdialog')?.textContent || ''), null, { timeout: 10000 });
  assert.deepEqual(errors, []);
});
