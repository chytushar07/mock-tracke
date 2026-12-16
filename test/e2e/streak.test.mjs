// Streak card and the "100+ more questions" celebration with the cat (owner, 16 Dec 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { encodeSession } from '../../codec/mtpng.js';
import { makeSection } from '../independent/fixtures.mjs';

const ROOT = new URL('../../web/', import.meta.url).pathname;
test('streak card shows days in a row; 100+ new questions are celebrated once', { timeout: 150000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-streak-'));
  const day = (n, h = 10) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(h, 0, 0, 0); return d.toISOString(); };
  const plan = [[0, 2], [1, 1], [2, 2], [3, 1], [4, 1], [5, 2], [6, 1], [7, 1], [11, 1], [12, 1]]; // 8 days in a row up to today, gap, 2 more
  let k = 0;
  for (const [n, times] of plan) for (let i = 0; i < times; i++, k++) {
    const { session } = makeSection({ seed: 900 + k, exam: 'GMAT', section: ['Quant', 'Verbal', 'Data Insights'][k % 3], nMcq: 12, startUtc: day(n, 9 + i * 3), topicsPreset: true });
    fs.writeFileSync(path.join(dir, `s${k}.png`), await encodeSession(session));
  }
  const srv = http.createServer((req, res) => {
    if (req.url === '/drive-config.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end("export const GOOGLE_CLIENT_ID=''; export const AUTO_SYNC_MINUTES=0; export const UPLOAD_URL='';"); }
    const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html' }); fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => srv.listen(8769, '127.0.0.1', r));
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true });
  t.after(() => { browser.close().catch(() => {}); srv.close(); });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('http://127.0.0.1:8769/');
  await page.waitForSelector('#who'); await page.click('button[data-id="Siddhi"]'); await page.waitForFunction(() => document.activeElement?.id === 'who-code'); await page.keyboard.type('0507');
  await page.waitForSelector('#who', { state: 'detached' });
  await page.evaluate(() => localStorage.setItem('mt:celebrated:Siddhi', JSON.stringify({ count: 20, at: new Date(Date.now() - 3 * 864e5).toISOString() })));
  const upload = () => page.setInputFiles('#files', fs.readdirSync(dir).map((f) => path.join(dir, f)));
  await upload();
  await page.waitForSelector('#streak', { timeout: 60000 });
  assert.equal(await page.getAttribute('#streak', 'data-current'), '8');
  assert.equal(await page.getAttribute('#streak', 'data-best'), '8');
  assert.equal(await page.locator('#streak [role=img] i').count(), 14);
  assert.match(await page.textContent('#streak .streak-note'), /questions? today/);
  await page.waitForSelector('#cheer', { timeout: 10000 });
  const total = +(await page.getAttribute('#kpi-questions', 'data-value'));
  assert.equal(await page.getAttribute('#cheer', 'data-gain'), String(total - 20), 'the gain since the last celebration');
  assert.equal(await page.locator('#cheer svg.cat').count(), 1, 'the cat is there');
  assert.match(await page.textContent('#cheer'), /Siddhi!/);
  await page.keyboard.press('Escape'); await page.waitForSelector('#cheer', { state: 'detached' });
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('mt:celebrated:Siddhi'))).count, total, 'remembered, so a reload does not celebrate again');
  await page.reload(); await upload(); await page.waitForSelector('#streak', { timeout: 60000 }); await page.waitForTimeout(3500);
  assert.equal(await page.locator('#cheer').count(), 0, 'no second celebration for the same questions');
  assert.deepEqual(errors, []);
});
