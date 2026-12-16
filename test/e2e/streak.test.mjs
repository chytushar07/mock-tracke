// Streak card and the "100+ more questions" celebration (owner, 16 Dec 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { encodeSession } from '../../codec/mtpng.js';
import { makeSection } from '../independent/fixtures.mjs';

const ROOT = new URL('../../web/', import.meta.url).pathname;
const SHOTS = process.env.MT_SHOTS || '';
test('streak card shows days in a row; 100+ new questions are celebrated once', { timeout: 120000 }, async (t) => {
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
    res.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => srv.listen(8767, '127.0.0.1', r));
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true });
  t.after(() => { browser.close().catch(() => {}); srv.close(); });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('http://127.0.0.1:8767/');
  await page.waitForSelector('#who:not([hidden])');
  await page.click('.who-name:text("Siddhi")'); await page.fill('#who-code', '0507'); await page.click('#who-form button[type=submit]');
  await page.waitForSelector('#who', { state: 'hidden' });
  await page.evaluate(() => localStorage.setItem('mt:celebrated:Siddhi', JSON.stringify({ count: 20, at: new Date(Date.now() - 3 * 864e5).toISOString() })));
  await page.setInputFiles('#files', fs.readdirSync(dir).map((f) => path.join(dir, f)));
  await page.waitForSelector('#streak:not([hidden])', { timeout: 60000 });
  assert.match(await page.textContent('#streak .streak-n'), /8\s*days in a row/);
  assert.match(await page.textContent('#streak .streak-best'), /best 8/);
  assert.equal(await page.locator('#streak .streak-bars i').count(), 14);
  assert.match(await page.textContent('#streak .streak-note'), /Practised today/);
  await page.waitForSelector('#cheer.in', { timeout: 10000 });
  await page.waitForTimeout(900); if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cheer-mid.png') });
  await page.waitForTimeout(1500);
  assert.match(await page.textContent('#cheer-h'), /Siddhi!/);
  const total = +(await page.textContent('#kpi-questions')).replace(/\D/g, '');
  assert.equal(await page.textContent('.cheer-plus b'), String(total - 20), 'the gain since the last celebration');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cheer.png') });
  await page.keyboard.press('Escape'); await page.waitForSelector('#cheer', { state: 'detached' });
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'header.png'), clip: { x: 0, y: 0, width: 1280, height: 330 } });
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('mt:celebrated:Siddhi'))).count, total, 'remembered, so a reload does not celebrate again');
  const reloadWithData = async () => { await page.reload(); await page.setInputFiles('#files', fs.readdirSync(dir).map((f) => path.join(dir, f))); await page.waitForSelector('#streak:not([hidden])', { timeout: 60000 }); };
  await reloadWithData(); await page.waitForTimeout(3500);
  assert.equal(await page.locator('#cheer').count(), 0, 'no second celebration for the same questions');
  if (SHOTS) { // phone, dark mode, with the celebration
    await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ colorScheme: 'dark' });
    await page.evaluate(() => localStorage.setItem('mt:celebrated:Siddhi', JSON.stringify({ count: 40, at: null })));
    await reloadWithData(); await page.waitForSelector('#cheer.in', { timeout: 10000 }); await page.waitForTimeout(2600);
    await page.screenshot({ path: path.join(SHOTS, 'phone-cheer.png') });
    await page.keyboard.press('Escape'); await page.waitForTimeout(500); await page.screenshot({ path: path.join(SHOTS, 'phone-header.png') });
  }
  assert.deepEqual(errors, []);
});
