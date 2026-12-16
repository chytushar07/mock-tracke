// Streak card (header) and a celebration when the question count has grown by 100+ since the last visit.
// Owner, 16 Dec 2026: "streak of app she has been using and number of questions … when refreshed and count has improved
// more than 100 congratulate … a very good message with beautiful animation".

const DAY = 86400e3;
const localDay = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const addDays = (key, n) => { const [y, m, d] = key.split('-').map(Number); return localDay(new Date(y, m - 1, d + n)); };

/** Days practised in a row (local time). A streak is still alive today if yesterday counted (practise today to keep it). */
export function computeStreak(sessions, now = Date.now()) {
  const perDay = new Map();
  for (const r of sessions) {
    const n = (r.questions || []).length; if (!n || !r.meta?.startUtc) continue;
    const k = localDay(r.meta.startUtc); perDay.set(k, (perDay.get(k) || 0) + n);
  }
  const today = localDay(now), yesterday = addDays(today, -1);
  const doneToday = perDay.has(today);
  let current = 0;
  for (let k = doneToday ? today : yesterday; perDay.has(k); k = addDays(k, -1)) current++;
  let best = 0, run = 0, prev = null;
  for (const k of [...perDay.keys()].sort()) { run = prev && addDays(prev, 1) === k ? run + 1 : 1; best = Math.max(best, run); prev = k; }
  const last14 = Array.from({ length: 14 }, (_, i) => { const k = addDays(today, i - 13); return { day: k, n: perDay.get(k) || 0 }; });
  const total = [...perDay.values()].reduce((a, b) => a + b, 0);
  const beforeToday = total - (perDay.get(today) || 0);
  return { current, best, doneToday, atRisk: !doneToday && current > 0, last14, total, beforeToday, days: perDay.size };
}

const FLAME = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c.6 3.2-1.2 5-2.6 6.6C8 10.2 7 11.8 7 14a5 5 0 0 0 10 0c0-1.6-.6-3-1.4-4.1-.3 1.3-1 2.3-2.1 2.8.5-3.4-.4-7.3-1.5-10.7Z"/><path class="core" d="M12 21a3 3 0 0 1-3-3c0-1.6 1.2-2.6 2-3.6.3 1 .9 1.7 1.8 2 .3-.6.4-1.3.3-2 1.1.9 1.9 2.1 1.9 3.6a3 3 0 0 1-3 3Z"/></svg>';

/** Draws the streak card into `box` (an element in the pink header). */
export function renderStreak(box, s) {
  if (!box) return;
  box.hidden = !s.days;
  const max = Math.max(1, ...s.last14.map((d) => d.n));
  const note = s.doneToday ? 'Practised today' : s.atRisk ? 'Practise today to keep it going' : s.days ? 'Start a new streak today' : '';
  box.className = `streak${s.current ? ' lit' : ''}${s.atRisk ? ' risk' : ''}`;
  box.innerHTML = `<div class="streak-top"><span class="flame">${FLAME}</span>
    <span class="streak-n"><b>${s.current}</b> day${s.current === 1 ? '' : 's'} in a row</span>
    <span class="streak-best">best ${s.best}</span></div>
    <div class="streak-bars" role="img" aria-label="Questions per day, last 14 days">${s.last14.map((d, i) => `<i style="--h:${d.n ? Math.max(14, Math.round((d.n / max) * 100)) : 6}%" class="${d.n ? 'on' : ''}${i === 13 ? ' today' : ''}" title="${d.day}: ${d.n} question${d.n === 1 ? '' : 's'}"></i>`).join('')}</div>
    <div class="streak-note">${note}</div>`;
}

// ---------- celebration ----------
const KEY = (person) => `mt:celebrated:${person || 'anon'}`;
const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage off: celebrate next time too */ } };

/** Call after every render; it waits until the numbers stop changing (Drive loads arrive in steps), then celebrates once
 *  if the count is 100+ above the last one celebrated or seen. First visit: the baseline is the count before today. */
let settle = null;
export function maybeCelebrate(person, s, { force = false, step = 100 } = {}) {
  clearTimeout(settle);
  settle = setTimeout(() => {
    const k = KEY(person); let base = read(k);
    if (base == null) { base = { count: s.beforeToday, at: null }; write(k, base); }
    const gain = s.total - base.count;
    if (force || gain >= step) { write(k, { count: s.total, at: new Date().toISOString() }); celebrate(person, Math.max(gain, 0), s, base.at); }
    else if (s.total < base.count) write(k, { ...base, count: Math.max(s.total, 0) }); // recordings removed: start again from here
  }, force ? 50 : 2500);
}

function message(name, gain, s) {
  const first = name ? name.split(' ')[0] : 'you';
  const big = gain >= 300, mid = gain >= 200;
  const head = big ? `Outstanding, ${first}!` : mid ? `Superb work, ${first}!` : `Brilliant, ${first}!`;
  const lines = [
    `${gain.toLocaleString()} more questions since you last looked. That is serious, steady practice.`,
    s.current >= 3 ? `${s.current} days in a row, too. Consistency like this is exactly what moves a score.` : 'Every question you work through makes the next one easier.',
  ];
  const tail = s.current >= s.best && s.current >= 3 ? 'This is your best streak yet. Keep it alive tomorrow!' : 'Keep going, the next hundred is already on its way.';
  return { head, lines, tail };
}

function celebrate(name, gain, s, since) {
  document.querySelector('#cheer')?.remove();
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const { head, lines, tail } = message(name, gain, s);
  const wrap = document.createElement('div'); wrap.id = 'cheer'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-labelledby', 'cheer-h');
  wrap.innerHTML = `<canvas aria-hidden="true"></canvas><div class="cheer-card">
    <div class="cheer-badge"><span class="cheer-ring"></span><span class="cheer-plus">+<b data-to="${gain}">0</b></span><span class="cheer-unit">questions</span></div>
    <h2 id="cheer-h">${head}</h2>${lines.map((l) => `<p>${l}</p>`).join('')}
    <div class="cheer-stats"><div><b>${s.total.toLocaleString()}</b><span>questions in total</span></div><div><b>${s.current}</b><span>day streak</span></div><div><b>${s.best}</b><span>best streak</span></div></div>
    <p class="cheer-tail">${tail}</p>${since ? `<p class="cheer-since">Since ${new Date(since).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</p>` : ''}
    <button type="button" class="primary">Keep going</button></div>`;
  document.body.append(wrap);
  const btn = wrap.querySelector('button'); const before = document.activeElement;
  let stop = () => {};
  const close = () => { stop(); wrap.classList.add('out'); setTimeout(() => wrap.remove(), calm ? 0 : 350); document.removeEventListener('keydown', onKey); before?.focus?.(); };
  const onKey = (e) => { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); close(); } if (e.key === 'Tab') { e.preventDefault(); btn.focus(); } };
  btn.onclick = close; wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.tagName === 'CANVAS') close(); });
  document.addEventListener('keydown', onKey); requestAnimationFrame(() => { wrap.classList.add('in'); btn.focus(); });
  // count up
  const out = wrap.querySelector('[data-to]'), to = gain, t0 = performance.now(), dur = calm ? 0 : 1400;
  const tick = (t) => { const p = dur ? Math.min(1, (t - t0) / dur) : 1; out.textContent = Math.round(to * (1 - Math.pow(1 - p, 3))).toLocaleString(); if (p < 1) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  if (!calm) stop = confetti(wrap.querySelector('canvas'));
}

/** Two bursts from the lower corners, then a gentle rain; pink, gold, white and teal pieces, ribbons and dots. */
function confetti(cv) {
  const ctx = cv.getContext('2d'); const dpr = Math.min(2, devicePixelRatio || 1);
  const size = () => { cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; cv.style.width = innerWidth + 'px'; cv.style.height = innerHeight + 'px'; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
  size(); addEventListener('resize', size);
  const COLORS = ['#f06292', '#c2185b', '#ffd166', '#ffffff', '#4dd0e1', '#ff8fab', '#b388ff'];
  const parts = [];
  const add = (x, y, n, ang, spread, speed) => { for (let i = 0; i < n; i++) { const a = ang + (Math.random() - 0.5) * spread, v = speed * (0.55 + Math.random() * 0.6);
    parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 4 + Math.random() * 6, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.3, c: COLORS[i % COLORS.length], kind: Math.random() < 0.25 ? 'dot' : Math.random() < 0.5 ? 'ribbon' : 'rect', wob: Math.random() * 6.28, life: 0 }); } };
  const W = () => innerWidth, Hh = () => innerHeight;
  add(0, Hh(), 120, -Math.PI / 3, 0.9, 17); add(W(), Hh(), 120, -Math.PI * 2 / 3, 0.9, 17);
  let rain = 0, raf = 0, alive = true; const t0 = performance.now();
  const frame = (t) => {
    if (!alive) return;
    if (t - t0 < 2600 && rain++ % 3 === 0) add(Math.random() * W(), -10, 3, Math.PI / 2, 0.6, 2.5);
    ctx.clearRect(0, 0, W(), Hh());
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i]; p.life++; p.vy += 0.32; p.vx *= 0.985; p.vy *= 0.985; p.wob += 0.12; p.x += p.vx + Math.sin(p.wob) * 0.6; p.y += p.vy; p.rot += p.vr;
      if (p.y > Hh() + 40 || p.life > 420) { parts.splice(i, 1); continue; }
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.c; ctx.globalAlpha = Math.min(1, (420 - p.life) / 60);
      if (p.kind === 'dot') { ctx.beginPath(); ctx.arc(0, 0, p.r / 2, 0, 6.28); ctx.fill(); }
      else if (p.kind === 'ribbon') { ctx.scale(1, Math.cos(p.wob)); ctx.fillRect(-p.r, -p.r / 5, p.r * 2, p.r / 2.5); }
      else { ctx.scale(Math.cos(p.wob), 1); ctx.fillRect(-p.r / 2, -p.r / 3, p.r, p.r / 1.5); }
      ctx.restore();
    }
    if (parts.length || t - t0 < 2600) raf = requestAnimationFrame(frame); else ctx.clearRect(0, 0, W(), Hh());
  };
  raf = requestAnimationFrame(frame);
  return () => { alive = false; cancelAnimationFrame(raf); removeEventListener('resize', size); };
}
