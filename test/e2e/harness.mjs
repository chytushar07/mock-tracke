// Launches real Chrome with the extension + a static server for the fake mock site.
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
const ROOT = new URL('../../', import.meta.url).pathname;
export function serve(port = 8765) {
  const dir = path.join(ROOT, 'test/fake-site');
  const srv = http.createServer((req, res) => {
    const p = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!p.startsWith(dir) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': p.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
  });
  return new Promise((r) => srv.listen(port, '127.0.0.1', () => r(srv)));
}
export async function launch(userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "mt-prof-")), extraArgs = []) {
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-dl-'));
  const ext = path.join(ROOT, 'extension');
  // Chrome reads its download folder from the profile's Preferences
  fs.mkdirSync(path.join(userDataDir, 'Default'), { recursive: true });
  fs.writeFileSync(path.join(userDataDir, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: downloads, prompt_for_download: false, directory_upgrade: true }, savefile: { default_directory: downloads } }));
  const ctx = await chromium.launchPersistentContext(userDataDir, {
    executablePath: '/usr/bin/google-chrome', headless: true, acceptDownloads: true, downloadsPath: downloads,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--no-first-run", "--no-default-browser-check", ...extraArgs],
    viewport: { width: 1280, height: 800 },
  });
  let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 15000 });
  return { ctx, sw, downloads, userDataDir };
}
export function listPngs(dir) {
  const out = []; const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (!p.endsWith('.crdownload')) out.push(p); } };
  if (fs.existsSync(dir)) walk(dir); return out;
}
