// Every name the extension writes passes the website's naming check; the Apps Script uses the same rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileName } from '../../codec/mtpng.js';
import { isTrackerName, checkNames, NAME_RULES } from '../../web/names.js';

const rel = (p) => p.replace(/^MockTracker\//, '');
test('names: every Mock Tracker file passes; strangers and system files are told apart', () => {
  const metas = [
    { startUtc: '2026-12-11T10:15:00Z', tzOffsetMin: 330, exam: 'GMAT', platform: 'www.gmatclub.com', mock: 'GMAT Club practice', section: 'Quant', sid: 'ab12cd34-0000' },
    { startUtc: 'bad', exam: '', platform: '', mock: '', section: '', sid: '' },
    { startUtc: '2026-01-01T00:00:00Z', exam: 'CAT/2026 ü', platform: 'a b&c', mock: 'Mock #7 (full)', section: 'VARC: RC', sid: '****' },
  ];
  for (const m of metas) {
    const s = rel(fileName(m)); assert.ok(isTrackerName(s), s);
    assert.ok(isTrackerName(rel(fileName({ ...m, kind: 'review' }))), 'review');
    for (const label of ['1', '12', 'Q 3/b', '', 'ﾑ']) {
      const q = rel(fileName({ ...m, kind: 'question', label })); assert.ok(isTrackerName(q), q);
      assert.ok(isTrackerName(q.replace(/\.png$/, '-answer.png')), 'answer');
      assert.ok(isTrackerName(q.replace(/\.png$/, '-answer.jpg')) && isTrackerName(q.replace(/\.png$/, '-answer (1).jpg')), 'answer jpeg');
      assert.ok(!isTrackerName(q.replace(/\.png$/, '.jpg')), 'question pictures stay PNG (data inside)');
      assert.ok(isTrackerName(q.replace(/\.png$/, ' (1).png')), 'chrome copy');
      const dir = q.slice(0, q.lastIndexOf('/'));
      assert.ok(isTrackerName(dir + '/index.html') && isTrackerName(dir + '/links.txt'));
    }
  }
  assert.ok(isTrackerName('diagnostics/2026-12-11_101500_gmatclub.com.json'));
  const { ok, strangers } = checkNames(['notes.png', 'Screenshot 2026.png', '2026/12/photo.jpg', 'desktop.ini', '2026/Thumbs.db', 'x.crdownload'].map((path) => ({ path })));
  assert.deepEqual(ok, []); assert.deepEqual(strangers.map((e) => e.path), ['notes.png', 'Screenshot 2026.png', '2026/12/photo.jpg']);
  const gs = fs.readFileSync(new URL('../../apps-script/Code.gs', import.meta.url), 'utf8');
  for (const r of NAME_RULES) assert.ok(gs.includes(r.source), 'Apps Script has the same rule: ' + r.source);
});
