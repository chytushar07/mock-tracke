// Website smoke test in real Chrome: upload 60 sample PNGs (+1 duplicate, +1 junk) and check the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { encodeSession } from '../../codec/mtpng.js';
import { makeSection } from '../independent/fixtures.mjs';

const ROOT = new URL('../../web/', import.meta.url).pathname;
test('website: upload, dedupe, render sheet, topics, trend; no console errors', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-web-'));
  const secs = [['CAT', 'VARC'], ['CAT', 'DILR'], ['CAT', 'QA'], ['GMAT', 'Quant'], ['GMAT', 'Verbal'], ['GMAT', 'Data Insights']];
  for (let k = 0; k < 60; k++) {
    const [exam, section] = secs[k % 6];
    const d = new Date(Date.UTC(2026, 8, 1) + k * 2 * 864e5).toISOString();
    const { session } = makeSection({ seed: 500 + k, exam, section, nMcq: 18, nTita: exam === 'CAT' ? 4 : 0, startUtc: d, topicsPreset: true, mock: `Mock ${Math.floor(k / 3) + 1}` });
    fs.writeFileSync(path.join(dir, `s${k}.png`), await encodeSession(session));
  }
  fs.copyFileSync(path.join(dir, 's0.png'), path.join(dir, 'renamed-copy.png'));
  fs.writeFileSync(path.join(dir, 'junk.png'), 'not a png');
  const srv = http.createServer((req, res) => { const p = path.join(ROOT, new URL(req.url, 'http://x').pathname.replace(/^\/$/, '/index.html')); if (!p.startsWith(ROOT) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' }); fs.createReadStream(p).pipe(res); });
  await new Promise((r) => srv.listen(8766, '127.0.0.1', r));
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('http://127.0.0.1:8766/');
  await page.setInputFiles('#files', fs.readdirSync(dir).map((f) => path.join(dir, f)));
  await page.waitForFunction(() => /new section/.test(document.querySelector('#progmsg').textContent), null, { timeout: 60000 });
  const msg = await page.textContent('#progmsg');
  assert.match(msg, /60 new section\(s\)/); assert.match(msg, /1 already uploaded/); assert.match(msg, /1 not Mock Tracker/);
  assert.equal(await page.textContent('#kpi-sessions'), '60');
  assert.ok(await page.locator('#sheet .q').count() >= 18);
  await page.locator('#sheet .q').first().click();
  assert.match(await page.textContent('#qdetail'), /Answer path/);
  assert.ok(await page.locator('#topics tbody tr').count() > 5);
  assert.ok(await page.locator('#trend polyline').count() >= 2);
  await page.screenshot({ path: path.join(os.tmpdir(), 'mt-web.png'), fullPage: true });
  await page.setViewportSize({ width: 380, height: 800 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  await page.screenshot({ path: path.join(os.tmpdir(), 'mt-web-phone.png') });
  await browser.close(); srv.close();
  assert.equal(overflow, false, 'no horizontal scroll on a phone');
  assert.deepEqual(errors.filter((e) => !/favicon|status of 404/.test(e)), []); // favicon.ico 404 from the test server only
});
