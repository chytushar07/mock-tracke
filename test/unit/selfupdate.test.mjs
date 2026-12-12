import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newer, checkDisk } from '../../extension/selfupdate.js';

test('version compare', () => {
  assert.ok(newer('0.6.3', '0.6.2'));
  assert.ok(newer('0.10.0', '0.9.9'));
  assert.ok(newer('1.0', '0.99.99'));
  assert.ok(!newer('0.6.2', '0.6.2'));
  assert.ok(!newer('0.6.1', '0.6.2'));
});

test('reloads only after the same newer version is seen twice', async () => {
  const at = (v) => () => Promise.resolve({ version: v });
  let s = { seen: null };
  let r = await checkDisk({ fetchManifest: at('0.6.2'), running: '0.6.2', state: s });
  assert.equal(r.ready, false); s = r.state;
  r = await checkDisk({ fetchManifest: at('0.6.3'), running: '0.6.2', state: s });
  assert.equal(r.ready, false, 'first sighting: copy may still be running'); s = r.state;
  r = await checkDisk({ fetchManifest: at('0.6.4'), running: '0.6.2', state: s });
  assert.equal(r.ready, false, 'changed again: wait'); s = r.state;
  r = await checkDisk({ fetchManifest: at('0.6.4'), running: '0.6.2', state: s });
  assert.equal(r.ready, true);
});

test('older, missing or unreadable manifest never reloads', async () => {
  for (const f of [() => Promise.resolve({ version: '0.5.0' }), () => Promise.resolve({}), () => Promise.reject(new Error('x'))]) {
    let s = { seen: null };
    for (let i = 0; i < 3; i++) { const r = await checkDisk({ fetchManifest: f, running: '0.6.2', state: s }); assert.equal(r.ready, false); s = r.state; }
  }
});
