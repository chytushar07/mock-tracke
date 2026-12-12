// No-sign-in Drive backup: the real apps-script/Code.gs runs against a fake Drive; the website talks to it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http'; import vm from 'node:vm'; import crypto from 'node:crypto';
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { encodeSession, encodeQuestion, decode } from '../../codec/mtpng.js';
import { makeSection } from '../independent/fixtures.mjs';

const ROOT = new URL('../../web/', import.meta.url).pathname;
const CODE = fs.readFileSync(new URL('../../apps-script/Code.gs', import.meta.url), 'utf8');

function fakeAppsScript() {
  let nextId = 1; const all = new Map();
  const signed = (buf) => [...new Int8Array(buf.buffer, buf.byteOffset, buf.length)];
  const iter = (list) => { let i = 0; return { hasNext: () => i < list.length, next: () => list[i++] }; };
  const mkFile = (parent, name, bytes, mime) => { const f = { id: 'f' + nextId++, name, bytes: Buffer.from(bytes), mime, parent, getId: () => f.id, getName: () => f.name, setName: (n) => { f.name = n; }, moveTo: (p) => { f.parent = p; }, setContent: (t) => { f.bytes = Buffer.from(t); }, getBlob: () => ({ getDataAsString: () => f.bytes.toString('utf8') }) }; all.set(f.id, f); return f; };
  const mkFolder = (parent, name) => {
    const d = { id: 'd' + nextId++, name, parent, folder: true };
    Object.assign(d, {
      getUrl: () => 'https://drive.google.com/drive/folders/' + d.id,
      getFoldersByName: (n) => iter([...all.values()].filter((x) => x.folder && x.parent === d && x.name === n)),
      getFilesByName: (n) => iter([...all.values()].filter((x) => !x.folder && x.parent === d && x.name === n)),
      createFolder: (n) => mkFolder(d, n),
      createFile: (a, text, mime) => (typeof a === 'string' ? mkFile(d, a, Buffer.from(text), mime) : mkFile(d, a.name, a.bytes, a.mime)),
    });
    all.set(d.id, d); return d;
  };
  const root = mkFolder(null, 'My Drive');
  const ctx = {
    DriveApp: { getRootFolder: () => root, getFileById: (id) => all.get(id) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (_, x) => signed(crypto.createHash('sha256').update(typeof x === 'string' ? Buffer.from(x) : Buffer.from(x.map((b) => b & 255))).digest()),
      base64Decode: (s) => signed(Buffer.from(s, 'base64')),
      newBlob: (bytes, mime, name) => ({ bytes: Buffer.from(bytes.map((b) => b & 255)), mime, name }),
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ t, setMimeType() { return this; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  };
  vm.createContext(ctx); vm.runInContext(CODE, ctx);
  const pathOf = (x) => (x.parent ? pathOf(x.parent) + '/' + x.name : '');
  return { post: (body) => ctx.doPost({ postData: { contents: body } }).t, files: () => [...all.values()].filter((x) => !x.folder).map((x) => pathOf(x)).sort() };
}

test('uploader: no Google sign-in, files go to MockTracker/<name>/, duplicates skipped, odd names refused', async (t) => {
  const gas = fakeAppsScript();
  // the script itself refuses a wrong passcode and a non-Mock-Tracker name
  assert.match(gas.post(JSON.stringify({ name: 'Siddhi', code: '0705', action: 'have', files: [] })), /wrong name or passcode/);
  assert.match(gas.post(JSON.stringify({ name: 'Tushar', code: '0705', path: 'evil.png', data: '' })), /not a Mock Tracker file name/);

  const { session } = makeSection({ seed: 9, exam: 'GMAT', section: 'Verbal', nMcq: 2, nTita: 0, topicsPreset: true });
  const sec = await encodeSession(session); const d = await decode(sec);
  const q1 = await encodeQuestion({ meta: d.meta, i: 0, question: d.questions[0], metrics: {} }, { w: 40, h: 20, rgb: new Uint8Array(2400).fill(90) });
  const S = '2026/12/2026-12-12_090000_GMAT_gmatclub.com_GMAT-Club-practice_Verbal_0f0f0f0f';
  const b64 = Object.fromEntries(Object.entries({ [S + '.png']: sec, [S + '/Q1.png']: q1, [S + '/index.html']: Buffer.from('<p>x</p>') }).map(([k, v]) => [k, Buffer.from(v).toString('base64')]));

  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/drive-config.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end("export const GOOGLE_CLIENT_ID=''; export const AUTO_SYNC_MINUTES=5; export const UPLOAD_URL='https://script.google.com/macros/s/TEST/exec';"); }
    const p = path.join(ROOT, u.pathname.replace(/^\/$/, '/index.html'));
    if (!p.startsWith(ROOT) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' }); fs.createReadStream(p).pipe(res);
  });
  await new Promise((r) => srv.listen(8768, '127.0.0.1', r));
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true });
  t.after(() => { browser.close().catch(() => {}); srv.close(); });
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  let posts = 0, preflights = 0, googleSignIn = 0;
  await page.route('https://script.google.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') { preflights++; return route.fulfill({ status: 405 }); }
    posts++;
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
  }, b64);

  await page.goto('http://127.0.0.1:8768/');
  await page.waitForFunction(() => /Tushar's folder/.test(document.querySelector('#driveconnect').textContent));
  await page.click('#remember');
  await page.waitForFunction(() => /^Synced/.test(document.querySelector('#syncmsg').textContent), null, { timeout: 20000 });
  assert.match(await page.textContent('#syncmsg'), /3 new · 0 updated · 0 already in Drive/);
  assert.deepEqual(gas.files(), [`/MockTracker/Tushar/${S}.png`, `/MockTracker/Tushar/${S}/Q1.png`, `/MockTracker/Tushar/${S}/index.html`, '/MockTracker/Tushar/sync-index.json'].sort());
  // again: nothing is sent twice
  const before = posts; const m1 = await page.textContent('#syncmsg');
  await page.click('#syncnow');
  await page.waitForFunction((p) => document.querySelector('#syncmsg').textContent !== p, m1, { timeout: 20000 });
  assert.match(await page.textContent('#syncmsg'), /0 new · 0 updated · 3 already in Drive/);
  assert.equal(posts - before, 1, 'one "what do you have" question, no uploads');
  // a changed page keeps its old version
  await page.evaluate((S) => { const f = window.__files[S + '/index.html']; f.bytes = new TextEncoder().encode('<p>y</p>'); f.mtime = 2000; }, S);
  const m2 = await page.textContent('#syncmsg');
  await page.click('#syncnow');
  await page.waitForFunction((p) => document.querySelector('#syncmsg').textContent !== p, m2, { timeout: 20000 });
  assert.match(await page.textContent('#syncmsg'), /0 new · 1 updated · 2 already in Drive/);
  assert.ok(gas.files().some((f) => /^\/MockTracker\/Tushar\/_versions\/index \(v1 \d{4}-\d{2}-\d{2}\)\.html$/.test(f)), gas.files().join('\n'));
  assert.equal(preflights, 0, 'simple requests only'); assert.equal(googleSignIn, 0, 'nobody signs in to Google');
  assert.equal(await page.isVisible('#drivelink'), true);
  assert.deepEqual(errors, []);
});
