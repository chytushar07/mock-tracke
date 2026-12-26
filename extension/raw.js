// Mock Tracker — record-everything mode (SPEC §15, owner 26 Dec 2026).
// On a question page the recorder doesn't understand (an unknown site, or a new screen of a known one such as
// GMAT Club Tests), ask once: "Record everything?". If yes, keep every screen (picture + text), every click,
// what was selected on each screen and the time on it, and save it to Drive as an UNPROCESSED recording that
// Claude turns into questions later. Runs only where content.js passed its guards (self.MT_RAW is set): never on
// proctored-exam sites, ignored sites, or while paused. Passwords and card fields are never read.
(async () => {
  if (window !== top) return;
  // content.js sets MT_RAW once its guards pass (it starts asynchronously); never set = ignored or hard-guarded site
  for (let k = 0; k < 40 && !self.MT_RAW; k++) await new Promise((r) => setTimeout(r, 250));
  const M = self.MT_RAW; if (!M) return;
  const host = M.host;
  const send = (msg) => { try { return chrome.runtime.sendMessage(msg).catch(() => null); } catch { return Promise.resolve(null); } };
  const QUESTIONISH = /test|quiz|exam|mock|practice|question|sectional|diagnostic/i;
  const ASK_AFTER_CLICKS = 2, ASK_WAIT_MS = 8000;
  let pz = null, pzNo = false, pzClicks = 0;
  let R = null, site = null, clicks = 0, lastClickAt = 0, asked = false, card = null, pill = null, root = null, hostEl = null;

  // ---------- reading the page ----------
  const SKIP_INPUT = 'input[type=password], input[autocomplete^=cc-], input[name*=card i], input[name*=cvv i], input[name*=pass i]';
  function pageText() {
    let t = document.body ? document.body.innerText || '' : '';
    for (const f of document.querySelectorAll('iframe')) { try { const b = f.contentDocument?.body; if (b) t += '\n' + b.innerText; } catch { /* other origin */ } }
    return t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  const sigOf = (t) => { const s = t.replace(/\b\d{1,2}:\d{2}(:\d{2})?\b/g, '').replace(/\s+/g, ' ').slice(0, 6000); let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
  const short = (s, n = 160) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const labelOf = (el) => {
    if (!el) return '';
    const lab = el.closest('label') || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`));
    return short(lab?.innerText || el.getAttribute('aria-label') || el.closest('li, [role=radio], [role=option], [role=checkbox], tr, p, div')?.innerText || el.value);
  };
  function selected() {
    const out = [];
    for (const el of document.querySelectorAll('input:checked')) if (!el.matches(SKIP_INPUT)) out.push(labelOf(el));
    for (const el of document.querySelectorAll('[aria-checked=true], [aria-selected=true], [aria-pressed=true]')) out.push(short(el.innerText || el.getAttribute('aria-label'), 120));
    for (const el of document.querySelectorAll('select')) { const o = el.selectedOptions?.[0]; if (o && el.selectedIndex > 0) out.push(short(o.text, 80)); }
    for (const el of document.querySelectorAll('input[type=text], input[type=number], input:not([type]), textarea')) if (!el.matches(SKIP_INPUT) && el.value && el.offsetParent) out.push('typed: ' + short(el.value, 60));
    return [...new Set(out.filter(Boolean))].slice(0, 12);
  }
  const choiceCount = () => document.querySelectorAll('input[type=radio], input[type=checkbox], [role=radio], [role=option], [role=checkbox], select').length;
  // a test's clock: an element showing only "m:ss" or "h:mm:ss" (GMAT Club's menu alone is longer than any fixed text window)
  const CLOCK = /^\d{1,2}:\d{2}(:\d{2})?$/;
  const clockShown = () => { const els = document.querySelectorAll('div, span, p, time, b, strong, td, li'); for (let k = 0; k < els.length && k < 8000; k++) { const e = els[k]; if (e.childElementCount <= 1 && CLOCK.test((e.textContent || '').trim())) return true; } return false; };
  const questionish = () => QUESTIONISH.test(location.href + ' ' + document.title) && (choiceCount() >= 2 || clockShown());

  // ---------- on-page card and pill (never in screenshots) ----------
  function mount() {
    if (hostEl) return;
    hostEl = document.createElement('div'); hostEl.setAttribute('data-mock-tracker-raw', '');
    hostEl.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483647';
    root = hostEl.attachShadow({ mode: 'open' }); // open: only our own buttons are inside, and tests can press them
    root.innerHTML = `<style>
      .c{width:300px;font:13px/1.4 system-ui,Segoe UI,sans-serif;color:#1b1d26;background:#fff;border:1px solid #e4e4e7;border-radius:14px;padding:12px 14px;box-shadow:0 10px 30px rgba(0,0,0,.15)}
      .c b{display:block;font-size:14px;margin-bottom:2px}.c small{color:#5d6070}.r{display:flex;gap:6px;margin-top:10px;flex-wrap:wrap}
      button{font:600 12px system-ui,Segoe UI,sans-serif;border-radius:999px;padding:6px 11px;border:1px solid #e4e4e7;background:#fff;color:#1b1d26;cursor:pointer}
      button.y,button.zy{background:#c2185b;border-color:#c2185b;color:#fff}.p{display:flex;align-items:center;gap:8px;font:600 12px system-ui,Segoe UI,sans-serif;color:#fff;background:#1b1d26;border-radius:999px;padding:7px 8px 7px 12px;box-shadow:0 2px 10px rgba(0,0,0,.25)}
      .d{width:10px;height:10px;border-radius:50%;background:#c2185b}.p button{padding:4px 9px;border:0}[hidden]{display:none}</style>
      <div class="c" hidden><b>Record everything on this page?</b><small>Mock Tracker doesn't know this screen yet. It can keep every screen and click now, and work out the questions later with Claude.</small>
      <div class="r"><button class="y">Record everything</button><button class="n">Not now</button><button class="v">Never on this site</button></div></div>
      <div class="c z" hidden><b>Mock Tracker is paused</b><small>This page looks like a question or a test, and nothing is being recorded.</small>
      <div class="r"><button class="zy">Start recording</button><button class="zn">Not now</button></div></div>
      <div class="p" hidden><span class="d"></span><span class="t"></span><button class="s">Stop</button></div>`;
    card = root.querySelector('.c:not(.z)'); pill = root.querySelector('.p'); pz = root.querySelector('.z');
    root.querySelector('.zy').onclick = () => { pz.hidden = true; send({ type: 'setPaused', value: false }); };
    root.querySelector('.zn').onclick = () => { pz.hidden = true; pzNo = true; };
    root.querySelector('.y').onclick = () => { card.hidden = true; start(true); };
    root.querySelector('.n').onclick = () => { card.hidden = true; };
    root.querySelector('.v').onclick = () => { card.hidden = true; send({ type: 'rawSite', host, mode: 'never' }); site = 'never'; };
    root.querySelector('.s').onclick = () => stop('stopped');
    document.documentElement.appendChild(hostEl);
  }
  const hideAll = (h) => { if (hostEl) hostEl.style.display = h ? 'none' : ''; M.hideUi?.(h); };

  // ---------- recording ----------
  async function start(askedYes) {
    if (R) return;
    const r = await send({ type: 'rawStart', host, url: location.href, title: document.title, always: askedYes });
    if (!r?.rid) return;
    R = { rid: r.rid, n: 0, sig: null, pend: null, sel: '' };
    try { sessionStorage.setItem('mt-raw', JSON.stringify({ rid: r.rid, at: Date.now() })); } catch { /* storage blocked */ }
    site = 'always';
  }
  function stop(reason) {
    if (!R) return;
    send({ type: 'rawEnd', rid: R.rid, reason });
    try { sessionStorage.removeItem('mt-raw'); } catch { /* storage blocked */ }
    R = null; if (pill) pill.hidden = true;
  }
  async function screen(text) {
    R.n += 1; const n = R.n;
    hideAll(true);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await send({ type: 'rawScreen', rid: R.rid, n, t: Date.now(), url: location.href, title: document.title, text: text.slice(0, 15000), sel: selected() });
    hideAll(false);
  }
  function tick() {
    const paused = M.paused();
    if (paused) {
      if (R) stop('paused');
      // paused on a question or test page: say so once per page, after the first click (today's mock was mostly missed this way)
      if (!pzNo && clicks > pzClicks && (Date.now() - (M.seen || 0) < 5000 || questionish())) { mount(); pz.hidden = false; }
      return;
    }
    if (pz && !pz.hidden) pz.hidden = true;
    if (!R) {
      if (site === 'never' || asked || !site) return;
      const waited = clicks >= ASK_AFTER_CLICKS && Date.now() - lastClickAt > ASK_WAIT_MS;
      const recorderWorks = Date.now() - (M.lastAnswer || 0) < 10 * 60e3;
      if (!waited || recorderWorks || !questionish()) return;
      asked = true;
      if (site === 'always') { start(false); return; }
      mount(); card.hidden = false;
      return;
    }
    const text = pageText(), h = sigOf(text);
    if (h !== R.sig) { if (h === R.pend) { R.sig = h; R.pend = null; screen(text); } else R.pend = h; }
    const sel = selected().join(' | ');
    if (sel !== R.sel) { R.sel = sel; send({ type: 'rawEvent', rid: R.rid, ev: { t: Date.now(), n: R.n, kind: 'sel', v: sel.slice(0, 600) } }); }
    mount(); pill.hidden = false; pill.querySelector('.t').textContent = `Recording everything · ${R.n} screen${R.n === 1 ? '' : 's'}`;
  }
  addEventListener('click', (e) => {
    if (hostEl && e.composedPath().includes(hostEl)) return;
    clicks += 1; lastClickAt = Date.now();
    if (!R) return;
    const el = e.target instanceof Element ? e.target : null;
    if (!el || el.closest(SKIP_INPUT)) return;
    const what = el.closest('button, a, label, input, [role=button], [role=radio], [role=option], [role=checkbox], li, td');
    send({ type: 'rawEvent', rid: R.rid, ev: { t: Date.now(), n: R.n, kind: 'click', v: short(what?.innerText || what?.value || what?.getAttribute?.('aria-label') || el.innerText, 160) } });
  }, true);

  chrome.runtime.onMessage.addListener((m, _s, reply) => { if (m?.type === 'rawNow') { if (!R && !M.paused()) start(false); reply({ ok: true }); } });
  (async () => {
    const s = await send({ type: 'rawSite', host });
    site = s?.mode || 'ask';
    // the same tab moved to the next page of a recording: carry on with it
    let prev = null; try { prev = JSON.parse(sessionStorage.getItem('mt-raw') || 'null'); } catch { /* storage blocked */ }
    if (prev?.rid && Date.now() - prev.at < 10 * 60e3 && !M.paused()) {
      const ok = await send({ type: 'rawContinue', rid: prev.rid });
      if (ok?.ok) R = { rid: prev.rid, n: ok.n || 0, sig: null, pend: null, sel: '' };
    }
    setInterval(() => { try { tick(); if (R) sessionStorage.setItem('mt-raw', JSON.stringify({ rid: R.rid, at: Date.now() })); } catch { /* page gone */ } }, 1000);
  })();
})();
