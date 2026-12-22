// Redo queue on Today (SPEC §13.1): questions got wrong are listed to redo, 10 a day, each with a link to its page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { encodeSession } from '../../codec/mtpng.js';
import { makeSection } from '../independent/fixtures.mjs';

const ROOT = new URL('../../web/', import.meta.url).pathname;
test('Today lists the mistakes to redo, 10 a day, with links to their pages', { timeout: 150000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-redo-'));
  const day = (n, h = 10) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(h, 0, 0, 0); return d.toISOString(); };
  const wrong = new Map(); // url -> stem start
  for (const [k, n] of [[0, 6], [1, 4]]) {
    const { session } = makeSection({ seed: 700 + k, exam: 'GMAT', section: ['Quant', 'Verbal'][k], nMcq: 30, nTita: 0, startUtc: day(n), platform: 'gmatclub.com', topicsPreset: true });
    session.questions.forEach((q, i) => { q.url = `https://gmatclub.com/forum/fake-question-${k}-${i}.html#p1`; if (q.correct === false) wrong.set(q.url.replace(/#.*$/, ''), q); });
    fs.writeFileSync(path.join(dir, `s${k}.png`), await encodeSession(session));
  }
  assert.ok(wrong.size > 10, `fixture has ${wrong.size} wrong`);
  const srv = http.createServer((req, res) => {
    if (req.url === '/drive-config.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end("export const GOOGLE_CLIENT_ID=''; export const AUTO_SYNC_MINUTES=0; export const UPLOAD_URL='';"); }
    const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html' }); fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => srv.listen(8771, '127.0.0.1', r));
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true });
  t.after(() => { browser.close().catch(() => {}); srv.close(); });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('http://127.0.0.1:8771/');
  await page.waitForSelector('#who'); await page.click('button[data-id="Siddhi"]'); await page.waitForFunction(() => document.activeElement?.id === 'who-code'); await page.keyboard.type('0507');
  await page.waitForSelector('#who', { state: 'detached' });
  await page.setInputFiles('#files', fs.readdirSync(dir).map((f) => path.join(dir, f)));
  await page.waitForSelector('#redoband', { timeout: 60000 });
  assert.equal(await page.textContent('#redo-due'), `${wrong.size} due`);
  assert.equal(await page.textContent('#redo-today'), 'Today: 0 of 10 redone');
  const links = () => page.$$eval('#redo-list a', (as) => as.map((a) => a.getAttribute('href')));
  const today = await links();
  assert.equal(today.length, 10, '10 a day');
  for (const h of today) assert.ok(wrong.has(h), `links to a wrong question's own page: ${h}`);
  await page.locator('#redoband').scrollIntoViewIfNeeded(); await page.waitForTimeout(1500); await page.locator('#redoband').screenshot({ path: '/tmp/redo-card.png' });
  await page.click('#redo-more'); await page.waitForTimeout(800);
  assert.deepEqual(new Set(await links()), new Set(wrong.keys()), 'all due, once each');
  // phone width: no sideways scrolling
  await page.setViewportSize({ width: 375, height: 800 }); await page.waitForTimeout(400);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'fits a phone');
  assert.deepEqual(errors, []);
});
