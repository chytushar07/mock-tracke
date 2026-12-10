// Checks every site adapter against real page outlines saved by the extension
// (test/fixtures/sites/<name>.json = a diagnostics file plus an "expect" block).
// expect: { adapter: "<id>", label: "Question No. 3" (text the label selector must contain), options: 4, tita: false, section: "QA" }
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { skeletonToHtml } from '../../scripts/skeleton-to-html.mjs';

const dir = new URL('../fixtures/sites/', import.meta.url).pathname;
const cfg = JSON.parse(fs.readFileSync(new URL('../../extension/adapters.json', import.meta.url), 'utf8'));
const fixtures = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));

test('adapters.json is valid data', () => {
  assert.ok(Number.isFinite(cfg.version));
  for (const a of cfg.adapters) { assert.equal(typeof a.id, 'string'); for (const h of a.hosts) new RegExp(h); }
  assert.equal(new Set(cfg.adapters.map((a) => a.id)).size, cfg.adapters.length, 'adapter ids are unique');
});

for (const f of fixtures) {
  test(`site fixture ${f}`, async () => {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const ad = cfg.adapters.find((a) => a.id === j.expect.adapter);
    assert.ok(ad, `adapter ${j.expect.adapter} exists`);
    assert.ok(ad.hosts.some((h) => new RegExp(h, 'i').test(j.host)), 'adapter matches the host');
    const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true });
    try {
      const p = await b.newPage();
      await p.setContent(`<!doctype html><html><body>${skeletonToHtml(j.skeleton).replace(/^<body[^>]*>|<\/body>$/g, '')}</body></html>`);
      const r = await p.evaluate((ad) => {
        const q = (s) => (s ? document.querySelector(s) : null), qa = (s) => (s ? [...document.querySelectorAll(s)] : []);
        return { label: q(ad.label)?.textContent || null, options: qa(ad.options).length, tita: !!q(ad.tita), section: q(ad.section)?.textContent?.trim() || null };
      }, ad);
      if (j.expect.label) assert.ok((r.label || '').includes(j.expect.label), `label: ${r.label}`);
      if (j.expect.options != null) assert.equal(r.options, j.expect.options);
      if (j.expect.tita != null) assert.equal(r.tita, j.expect.tita);
      if (j.expect.section) assert.equal(r.section, j.expect.section);
    } finally { await b.close(); }
  });
}
