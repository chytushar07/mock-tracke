// Folder auto-sync + Google Drive backup on the GitHub-hosted dashboard, with Google mocked.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http';
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { encodeSession, encodeQuestion, decode } from '../../codec/mtpng.js';
import { makeSection } from '../independent/fixtures.mjs';

const ROOT = new URL('../../web/', import.meta.url).pathname;
test('sync: folder -> dashboard -> Drive, no duplicates, changed file becomes a new version', async (t) => {
  // a small MockTracker folder
  const { session } = makeSection({ seed: 7, exam: 'GMAT', section: 'Verbal', nMcq: 3, nTita: 0, topicsPreset: true });
  const sec = await encodeSession(session); const d = await decode(sec);
  const q1 = await encodeQuestion({ meta: d.meta, i: 0, question: d.questions[0], metrics: {} }, { w: 50, h: 20, rgb: new Uint8Array(3000).fill(200) });
  const S = '2026/12/2026-12-11_101500_GMAT_gmatclub.com_GMAT-Club-practice_Quant_ab12cd34';
  const files = { ['Siddhi/' + S + '.png']: sec, ['Siddhi/' + S + '/Q1.png']: q1, ['Siddhi/' + S + '/links.txt']: Buffer.from('Q1\thttps://x\n'), ['Siddhi/' + S + '/Q1 (1).png']: q1, 'my notes.png': q1, 'desktop.ini': Buffer.from('[x]'), ['Tushar/' + S + '-other.png']: q1, '2026/12/2026-12-01_000000_GMAT_x_y_Quant_aaaa0000.png': q1 }; // Siddhi's folder, Tushar's folder (left out), and an older unnamed file (hers: first to sync here)
  const b64 = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, Buffer.from(v).toString('base64')]));

  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/drive-config.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end("export const GOOGLE_CLIENT_ID='test.apps.googleusercontent.com'; export const AUTO_SYNC_MINUTES=5; export const UPLOAD_URL='';"); }
    const p = path.join(ROOT, u.pathname.replace(/^\/$/, '/index.html'));
    if (!p.startsWith(ROOT) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8' }); fs.createReadStream(p).pipe(res);
  });
  await new Promise((r) => srv.listen(8767, '127.0.0.1', r));
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true });
  t.after(() => { browser.close().catch(() => {}); srv.close(); });
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));

  // fake folder picker: an in-memory MockTracker folder the test can change
  await page.addInitScript(() => localStorage.setItem('mt-profile', JSON.stringify({ name: 'Siddhi' })));
  await page.addInitScript((b64) => {
    const files = {}; for (const [k, v] of Object.entries(b64)) files[k] = { bytes: Uint8Array.from(atob(v), (c) => c.charCodeAt(0)), mtime: 1000 };
    window.__files = files;
    const dirAt = (prefix, name) => ({
      kind: 'directory', name,
      async queryPermission() { return 'granted'; }, async requestPermission() { return 'granted'; },
      async *entries() {
        const kids = new Map();
        for (const p of Object.keys(window.__files)) if (p.startsWith(prefix)) { const rest = p.slice(prefix.length); const [first, ...more] = rest.split('/'); kids.set(first, more.length ? 'dir' : 'file'); }
        for (const [n, kind] of kids) {
          if (kind === 'dir') yield [n, dirAt(prefix + n + '/', n)];
          else { const f = window.__files[prefix + n]; yield [n, { kind: 'file', name: n, async getFile() { return new File([f.bytes], n, { lastModified: f.mtime, type: n.endsWith('.png') ? 'image/png' : 'text/plain' }); } }]; }
        }
      },
    });
    window.showDirectoryPicker = async () => (window.__pickWrong ? { kind: 'directory', name: 'Pictures', async *entries() { yield ['holiday.jpg', { kind: 'file' }]; }, async queryPermission() { return 'granted'; }, async requestPermission() { return 'granted'; } } : dirAt('', 'MockTracker'));
  }, b64);

  // fake Google sign-in + fake Drive
  await page.route('https://accounts.google.com/gsi/client', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.google={accounts:{oauth2:{initTokenClient:(c)=>({callback:c.callback,requestAccessToken(){setTimeout(()=>this.callback({access_token:'tok',expires_in:3600}),10)}})}}};" }));
  const drive = new Map(); let nextId = 1; const uploads = []; const revisions = {};
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  await page.route('https://www.googleapis.com/**', async (route) => {
    const req = route.request(); const u = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const json = (o) => route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(o) });
    const idm = u.pathname.match(/files\/([^/]+)$/);
    if (u.pathname === '/drive/v3/files' && req.method() === 'GET') {
      const qy = u.searchParams.get('q'); const name = qy.match(/name='([^']*)'/)[1]; const parent = qy.match(/'([^']+)' in parents/)[1];
      return json({ files: [...drive.values()].filter((f) => f.name === name && f.parent === parent).map((f) => ({ id: f.id, name: f.name, mimeType: f.mimeType })) });
    }
    if (u.pathname === '/drive/v3/files' && req.method() === 'POST') { const m = JSON.parse(req.postData()); const id = 'f' + nextId++; drive.set(id, { id, name: m.name, parent: m.parents[0], mimeType: m.mimeType }); return json({ id }); }
    if (u.pathname === '/upload/drive/v3/files' && req.method() === 'POST') {
      const body = req.postDataBuffer().toString('latin1'); const meta = JSON.parse(body.match(/\{.*\}/)[0]);
      const id = 'f' + nextId++; drive.set(id, { id, name: meta.name, parent: meta.parents[0], sha: meta.appProperties?.sha256, content: body }); uploads.push(meta.name); revisions[id] = 1; return json({ id });
    }
    if (idm && u.pathname.startsWith('/upload/') && req.method() === 'PATCH') { const f = drive.get(idm[1]); f.content = req.postDataBuffer().toString('latin1'); revisions[idm[1]] = (revisions[idm[1]] || 1) + 1; return json({ id: f.id }); }
    if (idm && req.method() === 'PATCH') return json({ id: idm[1] });
    if (idm && u.searchParams.get('alt') === 'media') return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: drive.get(idm[1]).content });
    return route.fulfill({ status: 404, headers: cors, body: 'unhandled ' + req.method() + ' ' + u.pathname });
  });

  await page.goto('http://127.0.0.1:8767/');
  const readLog = async () => { await page.click('[data-nav="settings"]'); await page.waitForTimeout(400); await page.getByRole('button', { name: /Activity log/ }).click(); const t = await page.textContent('#actlog'); await page.click('[data-nav="today"]'); await page.waitForTimeout(400); return t; };
  await page.waitForSelector('#driveconnect');
  await page.evaluate(() => { window.__msgs = []; new MutationObserver(() => window.__msgs.push(document.querySelector('#syncmsg').textContent)).observe(document.querySelector('#syncmsg'), { childList: true, characterData: true, subtree: true }); });
  await page.click('#driveconnect'); // first: sign in to Google
  await page.waitForSelector('#drivelink', { timeout: 20000 }); // connected: the button gives way to the Drive link
  // a wrong folder is refused and not remembered; "Change folder" lets you choose again
  await page.evaluate(() => { window.__pickWrong = true; });
  await page.click('#remember');
  await page.waitForFunction(() => /doesn't look like your MockTracker folder/.test(document.querySelector('#syncmsg').textContent));
  assert.equal(uploads.length, 0);
  await page.evaluate(() => { window.__pickWrong = false; });
  await page.click('#remember'); // then: choose again (the button stays until a folder is accepted); a file Mock Tracker did not make stops everything
  await page.waitForSelector('#strangers', { timeout: 20000 });
  assert.match(await page.textContent('#strangerlist'), /my notes\.png/);
  assert.doesNotMatch(await page.textContent('#strangerlist'), /desktop\.ini/, 'Windows system files are ignored');
  const lg = await readLog();
  assert.match(lg, /older file\(s\) with no name on them are now Siddhi's on this computer/);
  assert.match(lg, /WARN  Sync stopped: files Mock Tracker did not make: my notes\.png/);
  assert.match(lg, /Folder "Pictures" refused/);
  assert.doesNotMatch(await page.textContent('#strangerlist'), /desktop\.ini/, 'Windows system files are ignored');
  assert.equal(uploads.length, 0, 'nothing uploaded while stopped');
  await page.click('#strangerskip'); // skip it -> loads the dashboard and backs up
  await page.waitForFunction(() => /^Synced/.test(document.querySelector('#syncmsg').textContent), null, { timeout: 20000 });
  assert.equal(await page.getAttribute('#kpi-sessions', 'data-value'), '1', 'dashboard loaded the section from the folder');
  const m1 = await page.textContent('#syncmsg');
  assert.match(m1, /3 new · 0 updated · 2 already in Drive/, m1);
  assert.deepEqual(uploads.sort(), ['Q1.png', 'links.txt', '2026-12-11_101500_GMAT_gmatclub.com_GMAT-Club-practice_Quant_ab12cd34.png', 'sync-index.json'].sort(), 'the duplicate copy was not uploaded');
  const folders = [...drive.values()].filter((f) => f.mimeType).map((f) => f.name).sort();
  assert.deepEqual(folders, ['12', '2026', '2026-12-11_101500_GMAT_gmatclub.com_GMAT-Club-practice_Quant_ab12cd34', 'MockTracker', 'Siddhi'], 'same folder layout in Drive, inside her own folder');

  await page.click('#syncnow');
  await page.waitForFunction((prev) => document.querySelector('#syncmsg').textContent !== prev && /^Synced/.test(document.querySelector('#syncmsg').textContent), m1, { timeout: 20000 });
  assert.match(await page.textContent('#syncmsg'), /0 new · 0 updated · 5 already in Drive/);

  await page.evaluate(() => { const f = window.__files['Siddhi/2026/12/2026-12-11_101500_GMAT_gmatclub.com_GMAT-Club-practice_Quant_ab12cd34/links.txt']; f.bytes = new TextEncoder().encode('Q1\thttps://y\n'); f.mtime = 2000; });
  const m2 = await page.textContent('#syncmsg');
  await page.click('#syncnow');
  await page.waitForFunction((prev) => { const t = document.querySelector('#syncmsg').textContent; return t !== prev && /^Synced/.test(t); }, m2, { timeout: 20000 });
  assert.match(await page.textContent('#syncmsg'), /0 new · 1 updated · 4 already in Drive/);
  const linksId = [...drive.values()].find((f) => f.name === 'links.txt').id;
  assert.equal(revisions[linksId], 2, 'changed file kept as a new version');
  assert.equal(await page.isVisible('#drivelink'), true);
  assert.deepEqual(errors, []);
});
