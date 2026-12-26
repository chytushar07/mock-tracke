// Mock Tracker — GMAT Club Tests results import (SPEC §15.2, owner 26 Dec 2026: "fix all issues and prevent future issues").
// When the student opens a GMAT Club Tests results page (gmatclub.com/gmat-focus-tests/results-<id>.html), read its
// review table — question ID, topic, right/wrong, difficulty, time — for every section and send it to Drive once, so a
// test the recorder missed is never lost. The website turns it into sessions (codec/gct.js). Same guards as raw.js.
(async () => {
  if (window !== top || location.hostname !== 'gmatclub.com') return;
  const m = location.pathname.match(/^\/gmat-focus-tests\/results-(\d+)\.html$/); if (!m) return;
  for (let k = 0; k < 40 && !self.MT_RAW; k++) await new Promise((r) => setTimeout(r, 250));
  const M = self.MT_RAW; if (!M || M.paused()) return;
  const send = (msg) => { try { return chrome.runtime.sendMessage(msg).catch(() => null); } catch { return Promise.resolve(null); } };
  const id = m[1];
  if ((await send({ type: 'gctSeen', id }))?.seen) return;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const btn = (re) => [...document.querySelectorAll('a, button')].find((e) => re.test(e.textContent.trim()));
  const rows = () => [...document.querySelectorAll('table tbody tr')].map((tr) => {
    const c = [...tr.querySelectorAll('td')].map((td) => td.innerText.replace(/\s+/g, ' ').trim());
    return { n: c[0], qid: c[1], topic: (c[2] || '').replace(/ (Quantitative|Verbal|Data Insights) · /, ' · '), result: (c[3] || '')[0] || '', difficulty: (c[4] || '')[0] || '', time: ((c[5] || '').match(/^(\d+:\d{2})/) || [])[1] || '' };
  }).filter((r) => /^[A-Z]\d{2}-\d+/.test(r.qid || ''));
  for (let k = 0; k < 30 && !document.querySelector('table tbody tr'); k++) await sleep(500);
  const head = (document.querySelector('main') || document.body).innerText;
  const done = head.match(/Completed on ([A-Z][a-z]{2} \d{1,2}, \d{4} \d{1,2}:\d{2} [AP]M) GMT([+-]\d{1,2}):?(\d{2})?/);
  const used = head.match(/(?:(\d+)h )?(\d+)m used/);
  const title = (document.querySelector('h1')?.innerText || '').trim().slice(0, 80);
  const total = (head.match(/YOUR OVERALL SCORE\s+(\d{3})/i) || [])[1] || null;
  const sections = {};
  const tabs = [...document.querySelectorAll('button')].filter((e) => /^(Quant|Verbal|Data Insights) · \d+/.test(e.textContent.trim()));
  const showAll = async () => { const b = btn(/^Show all \d+/); if (b) { b.click(); await sleep(1200); } };
  if (!tabs.length) { await showAll(); const kind = /Quant/i.test(title) ? 'Quant' : /Verbal/i.test(title) ? 'Verbal' : /Data/i.test(title) ? 'Data Insights' : 'Other'; sections[kind] = rows(); }
  for (const b of tabs) { b.click(); await sleep(1200); await showAll(); sections[b.textContent.trim().split(' ·')[0]] = rows(); }
  tabs[0]?.click();
  const n = Object.values(sections).reduce((a, r) => a + r.length, 0);
  if (!n || !done) return;
  const tz = (Number(done[2]) * 60 + Math.sign(Number(done[2]) || 1) * Number(done[3] || 0));
  await send({ type: 'gctSave', doc: { v: 1, id, title, total: total ? Number(total) : null, completed: done[1], tzOffsetMin: tz, usedMin: used ? Number(used[1] || 0) * 60 + Number(used[2]) : null, url: location.origin + location.pathname, sections, readAt: new Date().toISOString(), processed: null } });
})();
