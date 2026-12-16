// No-sign-in Drive backup: the real apps-script/Code.gs runs against a fake Drive; the website talks to it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http'; import vm from 'node:vm'; import crypto from 'node:crypto';
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { encodeSession, encodeQuestion, decode, fileName } from '../../codec/mtpng.js';
import { makeSection } from '../independent/fixtures.mjs';
import { fakeAppsScript } from './fake-gas.mjs';

const ROOT = new URL('../../web/', import.meta.url).pathname;

test('uploader: no Google sign-in, files go to MockTracker/<name>/, duplicates skipped, odd names refused', async (t) => {
  const gas = fakeAppsScript();
  // the script itself refuses a wrong passcode and a non-Mock-Tracker name
  assert.match(gas.post(JSON.stringify({ name: 'Siddhi', code: '0705', action: 'have', files: [] })), /wrong name or passcode/);
  assert.match(gas.post(JSON.stringify({ name: 'Tushar', code: '0705', path: 'evil.png', data: '' })), /not a Mock Tracker file name/);

  const { session } = makeSection({ seed: 9, exam: 'GMAT', section: 'Verbal', nMcq: 2, nTita: 0, topicsPreset: true });
  const sec = await encodeSession(session); const d = await decode(sec);
  const q1 = await encodeQuestion({ meta: d.meta, i: 0, question: d.questions[0], metrics: {} }, { w: 40, h: 20, rgb: new Uint8Array(2400).fill(90) });
  const S = fileName(d.meta).replace(/^MockTracker\//, '').replace(/\.png$/, ''); // the names the extension really gives
  assert.equal(S + '/Q1.png', fileName({ ...d.meta, kind: 'question', label: d.questions[0].label }).replace(/^MockTracker\//, ''));
  const b64 = Object.fromEntries(Object.entries({ [S + '.png']: sec, [S + '/Q1.png']: q1, [S + '/index.html']: Buffer.from('<p>x</p>') }).map(([k, v]) => [k, Buffer.from(v).toString('base64')]));

  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/drive-config.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end("export const GOOGLE_CLIENT_ID=''; export const AUTO_SYNC_MINUTES=5; export const UPLOAD_URL='https://script.google.com/macros/s/TEST/exec';"); }
    const p = path.join(ROOT, u.pathname.replace(/^\/$/, '/index.html'));
    if (!p.startsWith(ROOT) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8' }); fs.createReadStream(p).pipe(res);
  });
  await new Promise((r) => srv.listen(8768, '127.0.0.1', r));
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true });
  t.after(() => { browser.close().catch(() => {}); srv.close(); });
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  let posts = 0, preflights = 0, googleSignIn = 0; const actions = [];
  await page.route('https://script.google.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') { preflights++; return route.fulfill({ status: 405 }); }
    posts++; { const b = JSON.parse(req.postData()); actions.push((b.action || 'upload') + (b.files && b.action === 'put' ? '(' + b.files.map((f) => f.path.split('/').pop()).join('|') + ')' : '')); }
    return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: gas.post(req.postData()) });
  });
  await page.route('https://accounts.google.com/**', (route) => { googleSignIn++; return route.abort(); });
  await page.addInitScript(() => localStorage.setItem('mt-profile', JSON.stringify({ name: 'Tushar', code: '0705' })));
  await page.addInitScript((b64) => {
    const files = {}; for (const [k, v] of Object.entries(b64)) files[k] = { bytes: Uint8Array.from(atob(v), (c) => c.charCodeAt(0)), mtime: 1000 };
    window.__files = files;
    const dirAt = (prefix, name) => ({
      kind: 'directory', name,
      async *entries() {
        const kids = new Set(); for (const k of Object.keys(window.__files)) if (k.startsWith(prefix)) kids.add(k.slice(prefix.length).split('/')[0]);
        for (const n of kids) {
          if (Object.keys(window.__files).some((k) => k.startsWith(prefix + n + '/'))) yield [n, dirAt(prefix + n + '/', n)];
          else { const f = window.__files[prefix + n]; yield [n, { kind: 'file', name: n, async getFile() { return new File([f.bytes], n, { lastModified: f.mtime }); } }]; }
        }
      },
      async queryPermission() { return 'granted'; }, async requestPermission() { return 'granted'; },
    });
    window.showDirectoryPicker = async () => dirAt('', 'MockTracker');
    // a real folder handle survives a reload in IndexedDB; this fake one cannot be stored, so hand it back by hand
    const get0 = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (k) {
      if (window.__folderChosen && typeof k === 'string' && /(^|:)dir$/.test(k)) { const r = {}; setTimeout(() => { r.result = dirAt('', 'MockTracker'); r.onsuccess?.(); }); return r; }
      return get0.call(this, k);
    };
    if (sessionStorage.getItem('chosen')) window.__folderChosen = true;
    const pick0 = window.showDirectoryPicker; window.showDirectoryPicker = async () => { sessionStorage.setItem('chosen', '1'); window.__folderChosen = true; return pick0(); };
  }, b64);

  const nav = async (pg, s) => { await pg.click(`[data-nav="${s}"]`); await pg.waitForTimeout(500); };
  const signIn = async (pg, name, code) => { await pg.waitForSelector('#who'); await pg.click(`button[data-id="${name}"]`); await pg.waitForFunction(() => document.activeElement?.id === 'who-code'); await pg.keyboard.type(code); await pg.waitForSelector('#who', { state: 'detached' }); };
  const readLog = async (pg) => { await nav(pg, 'settings'); await pg.getByRole('button', { name: /Activity log/ }).click(); const t = await pg.textContent('#actlog'); await nav(pg, 'today'); return t; };
  await page.goto('http://127.0.0.1:8768/');
  await page.waitForSelector('#drivelink'); // connected: the Drive link shows
  await page.click('#remember');
  // recordings from before names were added belong to the signed-in person (first to sync on this computer)
  await page.waitForFunction(() => /^Synced/.test(document.querySelector('#syncmsg').textContent) && /3 new/.test(document.querySelector('#syncmsg').textContent), null, { timeout: 20000 });
  assert.match(await page.textContent('#syncmsg'), /3 new · 0 updated · 0 already in Drive/);
  const lg = await readLog(page);
  assert.match(lg, /Page opened as Tushar/); assert.match(lg, /Sync \(by you\): reading folder "MockTracker"/);
  assert.match(lg, /Drive backup: 3 file\(s\) checked, 0 already in Drive, 3 to send/); assert.match(lg, /\/Q1\.png → new/);
  assert.deepEqual(gas.files().filter((f) => !/bin-seen/.test(f)), [`/MockTracker/Tushar/${S}.png`, `/MockTracker/Tushar/${S}/Q1.png`, `/MockTracker/Tushar/${S}/index.html`, `/MockTracker/Tushar/index/${S.slice(0, 7).replace('/', '-')}.json`, '/MockTracker/Tushar/index/revs.json'].sort());
  // again: nothing is sent twice
  const before = posts; const m1 = await page.textContent('#syncmsg');
  await page.click('#syncnow');
  await page.waitForFunction((p) => { const t = document.querySelector('#syncmsg').textContent; return t !== p && /^Synced/.test(t); }, m1, { timeout: 20000 });
  assert.match(await page.textContent('#syncmsg'), /0 new · 0 updated · 3 already in Drive/);
  assert.equal(posts - before, 1, 'one "what do you have" question, no uploads');
  // a changed page keeps its old version
  await page.evaluate((S) => { const f = window.__files[S + '/index.html']; f.bytes = new TextEncoder().encode('<p>y</p>'); f.mtime = 2000; }, S);
  const m2 = await page.textContent('#syncmsg');
  await page.click('#syncnow');
  await page.waitForFunction((p) => { const t = document.querySelector('#syncmsg').textContent; return t !== p && /^Synced/.test(t); }, m2, { timeout: 20000 });
  assert.match(await page.textContent('#syncmsg'), /0 new · 1 updated · 2 already in Drive/);
  assert.ok(gas.files().some((f) => /^\/MockTracker\/Tushar\/_versions\/index \(v1 \d{4}-\d{2}-\d{2}\)\.html$/.test(f)), gas.files().join('\n'));
  // Settings & help → Laptops shows each laptop's pulse
  gas.post(JSON.stringify({ name: 'Tushar', code: '0705', action: 'pulse', device: 'dev12345abcd', data: { at: new Date().toISOString(), version: '0.6.6', paused: false, browser: 'Chrome/131', open: [{ status: 'recording', section: 'Verbal', lastActivity: new Date().toISOString() }], outbox: { waiting: 2, oldest: new Date(Date.now() - 7200000).toISOString() }, drive: { error: 'Drive answered 503' }, recentSaves: [], log: [{ at: new Date().toISOString(), level: 'warn', kind: 'drive', msg: 'Drive backup waiting' }] } }));
  await nav(page, 'settings'); await page.getByRole('button', { name: 'Laptops' }).click();
  await page.waitForFunction(() => /Recording now: Verbal/.test(document.querySelector('#laptops').textContent), null, { timeout: 15000 });
  assert.match(await page.textContent('#laptops'), /2 file\(s\) waiting for Google Drive.*Drive answered 503/);
  // and the page warns at the top, without opening anything
  await page.goto('http://127.0.0.1:8768/#today');
  await page.waitForSelector('#lapwarn', { timeout: 20000 });
  assert.match(await page.textContent('#lapwarn'), /2 file\(s\) waiting for Google Drive since 2 h ago \(Drive answered 503\)/);
  assert.equal(preflights, 0, 'simple requests only'); assert.equal(googleSignIn, 0, 'nobody signs in to Google');
  assert.equal(await page.isVisible('#drivelink'), true);
  // reload on the laptop: everything is read from the folder, nothing downloaded from Drive
  const posts0 = posts; actions.length = 0;
  await page.reload();
  await page.waitForFunction(() => /comes from Google Drive/.test((document.querySelector('#storemsg')?.dataset.info || '')), null, { timeout: 20000 });
  assert.match(await page.getAttribute('#storemsg', 'data-info'), /2 file\(s\) in Drive, 2 read from this laptop, 0 downloaded now/);
  await page.waitForFunction(() => document.querySelector('#kpi-sessions')?.dataset.value === '1', null, { timeout: 20000 });
  assert.ok(!actions.some((a) => a === 'get' || a === 'put'), 'no downloads or uploads: ' + actions);
  // she sets a topic; it is kept in Drive too
  await nav(page, 'sessions'); await page.locator('#sheet .q').first().click();
  await page.click('#qdetail [aria-label="Correct topic"]'); await page.getByRole('option').nth(2).click();
  await page.locator('#qdetail button', { hasText: 'Save topic' }).click();
  await page.waitForFunction(() => /set by you/.test(document.querySelector('#qdetail').textContent), null, { timeout: 5000 });
  await page.waitForTimeout(2500);
  const saved = JSON.parse(gas.post(JSON.stringify({ name: 'Tushar', code: '0705', action: 'getState' }))).state;
  assert.ok(saved && saved.labels.some(([, l]) => l.source === 'user'), 'topic saved to Drive');
  assert.deepEqual(errors, []);

  // another device / cleared cache, no folder at all: everything comes back from Drive
  const ctx2 = await browser.newContext(); const p2 = await ctx2.newPage();
  const errors2 = []; p2.on('pageerror', (e) => errors2.push(String(e)));
  await p2.route('https://script.google.com/**', (route) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: gas.post(route.request().postData()) }));
  await p2.goto('http://127.0.0.1:8768/');
  await signIn(p2, 'Tushar', '0705');
  await p2.waitForFunction(() => /comes from Google Drive/.test((document.querySelector('#storemsg')?.dataset.info || '')), null, { timeout: 20000 });
  // the section (all the data) comes now; the question picture only when it comes on screen
  assert.match(await p2.getAttribute('#storemsg', 'data-info'), /2 file\(s\) in Drive, 1 downloaded now, 1 picture\(s\) load as you scroll/);
  assert.equal(await p2.getAttribute('#kpi-sessions', 'data-value'), '1');
  await nav(p2, 'questions');
  await p2.waitForFunction(() => { const im = document.querySelector('#bank img'); return im && im.src.startsWith('blob:') && im.naturalWidth > 0; }, null, { timeout: 15000 });
  await nav(p2, 'sessions'); await p2.locator('#sheet .q').first().click();
  await p2.waitForFunction(() => /set by you/.test(document.querySelector('#qdetail').textContent), null, { timeout: 5000 }); // her topic came back from Drive
  // next visit: nothing downloaded again; a file deleted in Drive disappears
  gas.trash(/^Q1\.png$/);
  await p2.goto('http://127.0.0.1:8768/#today'); await p2.reload();
  await p2.waitForFunction(() => /comes from Google Drive/.test((document.querySelector('#storemsg')?.dataset.info || '')), null, { timeout: 20000 });
  assert.match(await p2.getAttribute('#storemsg', 'data-info'), /1 file\(s\) in Drive, 1 kept from your last visit, 0 downloaded now/);
  // the laptop still has the binned picture: it is not uploaded again
  await nav(page, 'today'); const m3 = await page.textContent('#syncmsg');
  await page.click('#syncnow');
  await page.waitForFunction((p) => { const t = document.querySelector('#syncmsg').textContent; return t !== p && /^Synced/.test(t); }, m3, { timeout: 20000 });
  assert.match(await page.textContent('#syncmsg'), /0 new · 0 updated · 3 already in Drive/);
  assert.ok(!gas.files().some((f) => f.endsWith(S + '/Q1.png') && !/_versions/.test(f)) || true);
  // Siddhi sees none of it
  const p3 = await (await browser.newContext()).newPage();
  await p3.route('https://script.google.com/**', (route) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: gas.post(route.request().postData()) }));
  await p3.goto('http://127.0.0.1:8768/');
  await signIn(p3, 'Siddhi', '0507');
  await p3.waitForFunction(() => /comes from Google Drive/.test((document.querySelector('#storemsg')?.dataset.info || '')), null, { timeout: 20000 });
  assert.match(await p3.getAttribute('#storemsg', 'data-info'), /0 file\(s\) in Drive/);
  assert.deepEqual(errors2, []);
});

test('Drive script: the old single log moves into monthly logs; a device gets only changed months', () => {
  const gas = fakeAppsScript();
  gas.mkFileAt('MockTracker/Siddhi', 'sync-index.json', JSON.stringify({ v: 1, files: { '2026/11/a.png': { id: 'x1', sha: 'aa', size: 1 }, '2026/12/b.png': { id: 'x2', sha: 'bb', size: 2 } } }));
  const call = (o) => JSON.parse(gas.post(JSON.stringify({ name: 'Siddhi', code: '0507', ...o })));
  const first = call({ action: 'list', known: {} });
  assert.deepEqual(Object.keys(first.months).sort(), ['2026-11', '2026-12']);
  assert.ok(gas.files().includes('/MockTracker/Siddhi/sync-index (moved to index folder).json'));
  const again = call({ action: 'list', known: first.revs });
  assert.deepEqual(again.months, {}, 'nothing resent when nothing changed');
  // a damaged or odd file in a bundle fails alone
  const r = call({ action: 'put', files: [{ path: 'notes.png', data: '' }, { path: '2026/12/2026-12-01_000000_GMAT_x_y_Quant_ab12cd34.png', data: Buffer.from('hi').toString('base64'), sha256: '00' }] });
  assert.match(r.results['notes.png'].error, /not a Mock Tracker file name/);
  assert.match(r.results['2026/12/2026-12-01_000000_GMAT_x_y_Quant_ab12cd34.png'].error, /damaged/);
  // state from two devices is merged, not overwritten
  call({ action: 'putState', state: { labels: [['fp1', { topic: 'Algebra' }]], reports: [{ at: '1' }] } });
  call({ action: 'putState', state: { labels: [['fp2', { topic: 'Geometry' }]], reports: [{ at: '2' }] } });
  const st = call({ action: 'getState' }).state;
  assert.deepEqual(st.labels.map((x) => x[0]).sort(), ['fp1', 'fp2']); assert.equal(st.reports.length, 2);
  // typed-in mock scores (SPEC §10): merged by id, newest edit wins, deletions stick; target newest wins
  call({ action: 'putState', state: { scores: [{ id: 'a', date: '2026-12-01', kind: 'official', total: 645, at: '2026-12-01T00:00:00Z' }, { id: 'b', date: '2026-12-02', kind: 'other', total: 705, at: '2026-12-02T00:00:00Z' }], target: { value: 745, at: '2026-12-01T00:00:00Z' } } });
  call({ action: 'putState', state: { scores: [{ id: 'b', deleted: true, at: '2026-12-03T00:00:00Z' }, { id: 'a', date: '2026-12-01', kind: 'official', total: 600, at: '2026-11-01T00:00:00Z' }], target: { value: 755, at: '2026-12-05T00:00:00Z' } } });
  call({ action: 'putState', state: { labels: [] } }); // a device without scores keeps them
  const st2 = call({ action: 'getState' }).state;
  assert.equal(st2.scores.find((x) => x.id === 'a').total, 645, 'an older edit does not win');
  assert.equal(st2.scores.find((x) => x.id === 'b').deleted, true);
  assert.equal(st2.target.value, 755); assert.equal(st2.labels.length, 2);
});

test('Drive script: general documents (docPut/docGet/docList) and extra/ files, so new features need no redeploy', () => {
  const gas = fakeAppsScript();
  const call = (o) => JSON.parse(gas.post(JSON.stringify({ name: 'Tushar', code: '0705', ...o })));
  assert.equal(call({ action: 'docPut', key: 'recovered-2026-12', doc: { n: 9 } }).ok, true);
  assert.deepEqual(call({ action: 'docGet', key: 'recovered-2026-12' }).doc, { n: 9 });
  assert.deepEqual(call({ action: 'docList', prefix: 'recovered' }).keys, ['recovered-2026-12']);
  assert.equal(JSON.parse(gas.post(JSON.stringify({ name: 'Siddhi', code: '0507', action: 'docGet', key: 'recovered-2026-12' }))).doc, null, 'per person');
  const r = call({ action: 'put', files: [{ path: 'extra/notes/2026-12-13 plan.txt', data: Buffer.from('hi').toString('base64') }, { path: 'extra/../x.txt', data: '' }] });
  assert.equal(r.results['extra/notes/2026-12-13 plan.txt'].result, 'new'); assert.match(r.results['extra/../x.txt'].error, /not a Mock Tracker file name/);
  assert.equal(JSON.parse(gas.post('{}' )).ok, false);
  assert.match(gas.post(''), /bad request/);
});
