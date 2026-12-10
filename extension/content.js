// Mock Tracker content script. Watches a mock-test page, turns what happens into
// events (SPEC §2) and streams them to the service worker every ~1.5 s.
(() => {
  if (window.__mtLoaded) return; window.__mtLoaded = true;
  const host = location.hostname;
  const send = (msg) => { try { return chrome.runtime.sendMessage(msg).catch(() => null); } catch { return Promise.resolve(null); } };
  if (self.MT_GUARD.isGuarded(host, navigator.userAgent)) { if (window === top) send({ type: 'guard', host }); return; }

  const EV = { Q_ENTER: 1, Q_LEAVE: 2, SELECT: 3, CLEAR: 4, TEXT: 5, MARK: 6, UNMARK: 7, FOCUS_LOST: 8, FOCUS_GAIN: 9, IDLE_START: 10, IDLE_END: 11, HOVER_OPT: 12, SCROLL: 13, SUBMIT: 14, PAUSE: 15, CALC: 16 };
  const AD = (self.MT_ADAPTERS || []).find((a) => a.hosts.some((r) => r.test(host))) || { id: 'generic' };
  const LABEL_RE = /\bQ(?:uestion|ues\.?|\.)?\s*(?:No\.?|Number|#)?\s*[:.\-]?\s*(\d{1,3})(?:\s*(?:of|\/)\s*(\d{1,3}))?\b/i;
  const SECTION_RE = /\b(VARC|DILR|LRDI|QA|QUANT(?:ITATIVE)?(?:\s+APTITUDE)?|VERBAL(?:\s+(?:ABILITY|REASONING))?|DATA\s+INSIGHTS|DATA\s+INTERPRETATION|LOGICAL\s+REASONING|READING\s+COMPREHENSION|SECTION\s+\d)\b/i;
  const SUBMIT_RE = /\b(submit|end\s+(?:test|section|exam)|finish)\b/i;
  const IDLE_MS = 20000, PAUSE_GAP_MS = 90000, FLUSH_MS = 1500, TICK_MS = 300;

  const q1 = (sel, root = document) => { if (!sel) return null; try { return root.querySelector(sel); } catch { return null; } };
  const qa = (sel, root = document) => { if (!sel) return []; try { return [...root.querySelectorAll(sel)]; } catch { return []; } };
  const vis = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const txt = (el) => (el ? (el.innerText || el.textContent || '').replace(/\s+\n/g, '\n').trim() : '');
  const uuid = () => (self.crypto?.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));

  // ---------------- page reading ----------------
  function findLabel() {
    if (AD.label) { const el = q1(AD.label); if (el && vis(el)) { const t = txt(el); const m = t.match(/(\d{1,3})/); return { el, text: t.slice(0, 40), num: m ? +m[1] : null }; } return null; }
    const w = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    let n, k = 0;
    while ((n = w.nextNode()) && k++ < 4000) {
      const s = n.nodeValue; if (!s || s.length > 80) continue;
      const m = s.match(LABEL_RE); if (!m) continue;
      const el = n.parentElement; if (!vis(el)) continue;
      return { el, text: s.trim().slice(0, 40), num: +m[1] };
    }
    return null;
  }
  function findOptions(scope) {
    const root = scope || document;
    if (AD.options) {
      const els = qa(AD.options, root).filter(vis);
      const sel = els.findIndex((e) => { try { return e.matches(AD.selected || ':checked') || !!q1('input:checked', e); } catch { return !!q1('input:checked', e); } });
      return { els, sel };
    }
    const groups = new Map();
    for (const r of qa('input[type=radio]', root)) { if (!vis(r) && !vis(r.closest('label'))) continue; const g = groups.get(r.name) || []; g.push(r); groups.set(r.name, g); }
    let best = null; for (const g of groups.values()) if (g.length >= 2 && g.length <= 6 && (!best || g.length > best.length)) best = g;
    if (best) { const els = best.map((r) => r.closest('label, li, tr, [class*=option i]') || r.parentElement); return { els, sel: best.findIndex((r) => r.checked) }; }
    const roles = qa('[role=radio]', root).filter(vis);
    if (roles.length >= 2 && roles.length <= 6) return { els: roles, sel: roles.findIndex((e) => e.getAttribute('aria-checked') === 'true') };
    const cands = qa('[class*=option i], [class*=choice i]', root).filter((e) => vis(e) && txt(e).length < 600 && !e.querySelector('[class*=option i], [class*=choice i]'));
    const byParent = new Map(); for (const e of cands) { const p = e.parentElement; byParent.set(p, [...(byParent.get(p) || []), e]); }
    for (const els of byParent.values()) if (els.length >= 2 && els.length <= 6) return { els, sel: els.findIndex((e) => /\b(selected|active|checked|chosen)\b/i.test(e.className) || e.getAttribute('aria-selected') === 'true' || e.getAttribute('aria-pressed') === 'true') };
    return { els: [], sel: -1 };
  }
  function commonAncestor(a, b) { if (!a) return b; if (!b) return a; const s = new Set(); for (let x = a; x; x = x.parentElement) s.add(x); for (let y = b; y; y = y.parentElement) if (s.has(y)) return y; return document.body; }
  function findTita(scope) {
    if (AD.tita) { const el = q1(AD.tita); return el && vis(el) ? el : null; }
    const ins = qa('input[type=text], input[type=number], input:not([type])', scope || document).filter((e) => vis(e) && !/search|email|name|pass/i.test(e.name + e.id + e.placeholder));
    return ins.length === 1 ? ins[0] : null;
  }
  function findSection() {
    if (AD.section) return txt(q1(AD.section)).slice(0, 40);
    for (const e of qa('[class*=active i], [class*=selected i], [class*=current i], [aria-selected=true]')) { const t = txt(e); if (t.length < 60 && SECTION_RE.test(t) && vis(e)) return t.match(SECTION_RE)[0]; }
    return '';
  }
  function inferExam(section) {
    if (AD.exam) return AD.exam;
    if (/^(VARC|DILR|LRDI|QA)$/i.test(section)) return 'CAT';
    if (/QUANT|VERBAL|DATA\s+INSIGHTS/i.test(section) || /gmat|mba\.com/i.test(host)) return 'GMAT';
    if (/\bcat\b|imsindia|time4education|careerlauncher|cracku|2iim/i.test(host + document.title)) return 'CAT';
    return 'OTHER';
  }
  function readState() {
    const label = findLabel();
    const container = AD.question ? q1(AD.question) : null;
    const opt = findOptions(container || (label ? commonAncestorScope(label.el) : null));
    let scope = container || (opt.els.length ? commonAncestor(label?.el, opt.els[0]) : null);
    let tita = null;
    if (!opt.els.length) {
      if (AD.tita) tita = findTita(null);
      else for (let x = label?.el, k = 0; x && k < 6 && !tita; k++, x = x.parentElement) { const t = findTita(x); if (t) { tita = t; scope ||= x; } }
      scope ||= label?.el?.parentElement || null;
    }
    const marked = AD.mark ? !!q1(AD.mark) : null;
    return { label, opt, tita, scope, marked, section: findSection() };
  }
  // generic: search options near the label first (up to 6 ancestors), else whole page
  function commonAncestorScope(el) { let x = el; for (let k = 0; k < 6 && x; k++, x = x.parentElement) { const o = findOptions(x); if (o.els.length >= 2) return x; } return null; }

  // ---------------- question content capture ----------------
  async function captureImages(scope) {
    const out = [];
    const els = [...qa('img', scope), ...qa('canvas', scope)].filter((e) => vis(e) && (e.naturalWidth || e.width) >= 40 && (e.naturalHeight || e.height) >= 40).slice(0, 4);
    for (const el of els) {
      try {
        let src = el;
        if (el.tagName === 'IMG') { if (!el.complete) continue; try { const b = await (await fetch(el.currentSrc || el.src, { credentials: 'include' })).blob(); src = await createImageBitmap(b); } catch { src = el; } }
        const w0 = src.width || el.naturalWidth, h0 = src.height || el.naturalHeight, k = Math.min(1, 800 / Math.max(w0, h0));
        const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, 0, 0, c.width, c.height);
        let url = '';
        for (const qq of [0.8, 0.6, 0.4, 0.25]) { url = c.toDataURL('image/webp', qq); if (url.length * 0.75 <= 200000) break; }
        if (url.length * 0.75 <= 200000) out.push({ mime: url.slice(5, url.indexOf(';')), b64: url.slice(url.indexOf(',') + 1) });
      } catch { /* tainted or unsupported: skip */ }
    }
    return out;
  }
  function findPassage(scope) {
    let best = null, bl = 400;
    for (const e of qa('div, article, section, p, td')) {
      if (scope && (scope.contains(e) || e.contains(scope))) continue;
      if (!vis(e) || e.children.length > 40) continue;
      const t = txt(e); if (t.length > bl && t.length < 40000 && !e.querySelector('input[type=radio]')) { best = e; bl = t.length; }
    }
    return best ? txt(best).slice(0, 30000) : null;
  }

  // ---------------- session state ----------------
  let S = null; // current session
  let forced = false, seenOk = 0, lastTick = 0, lastInput = 0, idle = false, focusLost = false;
  // Test-only clock shift (lets the automated tests simulate a laptop sleeping); active on localhost only.
  const testHost = /^(localhost|127\.0\.0\.1)$/.test(host);
  const now = () => Date.now() + (testHost ? Number(document.documentElement.dataset.mtClockShift || 0) : 0);
  function T() { const t = Math.max(S.lastT, now() - S.t0); S.lastT = t; return t; }
  function push(type, q, arg) { if (!S) return; S.buf.events.push({ t: T(), type, q: q ?? -1, arg: arg ?? null }); S.lastEvent = now(); }
  function qIndex(label) {
    const key = label.num != null ? 'n' + label.num : 't' + label.text;
    if (!S.idx.has(key)) S.idx.set(key, label.num != null ? label.num - 1 : 1000 + S.idx.size);
    return S.idx.get(key);
  }
  function upsertQ(i, fields) { const q = S.qs.get(i) || { i }; Object.assign(q, fields); S.qs.set(i, q); S.dirty.add(i); }

  function start(section) {
    const sid = uuid();
    S = { sid, t0: now(), lastT: 0, seq: 0, section, cur: null, curLabel: null, sel: new Map(), tita: new Map(), marked: new Map(), idx: new Map(), qs: new Map(), dirty: new Set(), strings: [], newStrings: [], submitAt: null, noLabelSince: null, lastEvent: now(), hover: null, lastCursor: 0, lastScroll: 0,
      buf: { events: [], cursor: [] },
      meta: { sid, exam: inferExam(section), platform: host, mock: (AD.mock ? txt(q1(AD.mock)) : '') || document.title.slice(0, 80), section, startUtc: new Date().toISOString(), tzOffsetMin: -new Date().getTimezoneOffset(), adapter: AD.id, url: location.origin + location.pathname } };
    flush(true);
  }
  async function end(reason) {
    if (!S) return;
    const s = S;
    if (s.cur !== null) push(EV.Q_LEAVE, s.cur);
    S = null;
    await flush(false, s);
    for (const m of s.retry || []) await send(m);
    await send({ type: 'end', sid: s.sid, reason });
  }
  async function flush(first, s = S) {
    if (!s) return;
    const b = s.buf; if (!first && !b.events.length && !b.cursor.length && !s.dirty.size && !s.newStrings.length) return;
    const msg = { type: 'flush', sid: s.sid, seq: s.seq++, meta: s.meta, events: b.events, cursor: b.cursor, strings: s.newStrings, questions: [...s.dirty].map((i) => s.qs.get(i)) };
    s.buf = { events: [], cursor: [] }; s.newStrings = []; s.dirty.clear();
    const r = await send(msg);
    if (!r || !r.ok) (s.retry ||= []).push(msg); // SW orders chunks by seq, so late delivery is fine
  }
  async function retryFailed() { if (!S || !S.retry?.length) return; const list = S.retry; S.retry = []; for (const m of list) { const r = await send(m); if (!r || !r.ok) S.retry.push(m); } }

  function enterQuestion(st) {
    const i = qIndex(st.label); S.cur = i; S.curLabel = st.label.text;
    push(EV.Q_ENTER, i);
    enterQuestionContent(st, i);
  }
  function enterQuestionContent(st, i) {
    if (!S.qs.has(i) || !S.qs.get(i).stem) {
      const scope = st.scope || document.body;
      const optTexts = st.opt.els.map((e) => txt(e).slice(0, 2000));
      let stem = AD.stem ? txt(q1(AD.stem)) : txt(scope);
      for (const o of optTexts) if (o) stem = stem.replace(o, '');
      stem = stem.replace(st.label.text, '').trim().slice(0, 20000);
      upsertQ(i, { label: st.label.num != null ? String(st.label.num) : st.label.text, type: st.opt.els.length ? 'mcq' : st.tita ? 'tita' : 'unknown', stem, options: optTexts, final: S.qs.get(i)?.final ?? null });
      const passage = findPassage(scope); if (passage) upsertQ(i, { passage });
      const s0 = S; captureImages(scope).then((imgs) => { if (S === s0 && imgs.length) upsertQ(i, { images: imgs }); });
    }
  }

  function tick() {
    const t0 = now(); const gap = t0 - lastTick; lastTick = t0;
    if (S && gap > PAUSE_GAP_MS) push(EV.PAUSE, S.cur, Math.round((gap - TICK_MS) / 1000));
    let st; try { st = readState(); } catch { return; }
    const ok = !!st.label && (st.opt.els.length >= 2 || !!st.tita);
    if (!S) {
      seenOk = ok || (forced && (st.label || st.opt.els.length >= 2)) ? seenOk + 1 : 0;
      if (seenOk >= 2) start(st.section);
      return;
    }
    if (st.section && S.section && st.section !== S.section && S.qs.size) { end('section'); seenOk = 2; start(st.section); return; }
    if (st.section && !S.section) { S.section = st.section; S.meta.section = st.section; S.meta.exam = inferExam(st.section); }
    if (!st.label) {
      S.noLabelSince ??= t0;
      if (S.cur !== null && t0 - S.noLabelSince > 3000) { S.buf.events.push({ t: Math.max(0, S.noLabelSince - S.t0), type: EV.Q_LEAVE, q: S.cur, arg: null }); S.cur = null; S.curLabel = null; }
      if (S.submitAt && t0 - S.noLabelSince > 3000) end('submit');
      return;
    }
    S.noLabelSince = null;
    if (st.label.text !== S.curLabel || S.cur === null) {
      if (S.cur !== null) push(EV.Q_LEAVE, S.cur);
      enterQuestion(st);
    }
    const i = S.cur;
    const qq = S.qs.get(i);
    if (qq && qq.type === 'unknown' && (st.opt.els.length || st.tita)) { qq.stem = ''; enterQuestionContent(st, i); }
    if (st.opt.els.length) {
      const prev = S.sel.has(i) ? S.sel.get(i) : -1;
      if (st.opt.sel !== prev) {
        if (st.opt.sel === -1) push(EV.CLEAR, i); else push(EV.SELECT, i, st.opt.sel);
        S.sel.set(i, st.opt.sel); upsertQ(i, { final: st.opt.sel === -1 ? null : st.opt.sel });
        if (S.submitAt) S.submitAt = null;
      }
    } else if (st.tita) {
      const v = (st.tita.value || '').trim(); const prev = S.tita.get(i) ?? '';
      if (v !== prev && (S.titaPending?.v !== v)) S.titaPending = { i, v, at: t0 };
      if (S.titaPending && S.titaPending.i === i && t0 - S.titaPending.at > 800 && S.titaPending.v !== prev) {
        const val = S.titaPending.v; S.titaPending = null; S.tita.set(i, val);
        if (val === '') push(EV.CLEAR, i); else { S.strings.push(val); S.newStrings.push(val); push(EV.TEXT, i, S.strings.length - 1); }
        upsertQ(i, { final: val === '' ? null : val });
      }
    }
    if (st.marked !== null && st.marked !== (S.marked.get(i) || false)) { push(st.marked ? EV.MARK : EV.UNMARK, i); S.marked.set(i, st.marked); }
    if (S.submitAt && t0 - S.submitAt > 15000 && S.lastEvent <= S.submitAt) end('submit');
  }

  // ---------------- input listeners ----------------
  function onInput() {
    const t = now();
    if (S && idle) { push(EV.IDLE_END, S.cur); idle = false; }
    lastInput = t;
  }
  addEventListener('mousemove', (e) => {
    onInput(); if (!S) return;
    const t = now(); if (t - S.lastCursor < 50) return; S.lastCursor = t;
    S.buf.cursor.push({ t: T(), x: Math.round((e.clientX / Math.max(1, innerWidth)) * 10000), y: Math.round((e.clientY / Math.max(1, innerHeight)) * 10000) });
    // option hover (>= 300 ms counts)
    const st = S.lastOpts || []; const k = st.findIndex((el) => el.contains(e.target));
    if (S.hover && S.hover.k !== k) { if (t - S.hover.since >= 300) S.buf.events.push({ t: S.hover.t, type: EV.HOVER_OPT, q: S.cur ?? -1, arg: S.hover.k }); S.hover = null; }
    if (k >= 0 && !S.hover) S.hover = { k, since: t, t: T() };
  }, { passive: true, capture: true });
  for (const ev of ['keydown', 'mousedown', 'wheel', 'touchstart']) addEventListener(ev, () => { onInput(); setTimeout(tick, 60); }, { passive: true, capture: true });
  addEventListener('input', () => setTimeout(tick, 60), true);
  addEventListener('change', () => setTimeout(tick, 60), true);
  addEventListener('click', (e) => {
    if (!S) return;
    const b = e.target.closest?.('button, a, input[type=submit], input[type=button], [role=button]');
    if (!b) return;
    const isSubmit = (AD.submit && b.matches(AD.submit)) || SUBMIT_RE.test(txt(b) || b.value || '');
    if (isSubmit) { push(EV.SUBMIT, S.cur); S.submitAt = now(); S.lastEvent = S.submitAt; }
  }, true);
  addEventListener('scroll', () => { if (!S) return; const t = now(); if (t - S.lastScroll < 1000) return; S.lastScroll = t; const d = document.scrollingElement || document.documentElement; const max = d.scrollHeight - d.clientHeight; push(EV.SCROLL, S.cur, max > 0 ? Math.round((d.scrollTop / max) * 100) : 0); }, { passive: true, capture: true });
  function lost() { if (S && !focusLost) { focusLost = true; push(EV.FOCUS_LOST, S.cur); } }
  function gained() { if (S && focusLost) { focusLost = false; push(EV.FOCUS_GAIN, S.cur); } }
  addEventListener('blur', () => setTimeout(() => { if (!document.hasFocus() && document.activeElement?.tagName !== 'IFRAME') lost(); }, 200));
  addEventListener('focus', gained);
  document.addEventListener('visibilitychange', () => (document.hidden ? lost() : gained()));
  addEventListener('pagehide', () => { if (S) flush(); });

  lastTick = now(); lastInput = now();
  // ---------------- timers ----------------
  setInterval(() => {
    tick();
    if (S) {
      S.lastOpts = (() => { try { return readState().opt.els; } catch { return []; } })();
      if (!idle && now() - lastInput > IDLE_MS) { idle = true; S.buf.events.push({ t: Math.max(0, lastInput + IDLE_MS - S.t0), type: EV.IDLE_START, q: S.cur ?? -1, arg: null }); }
    }
  }, TICK_MS);
  setInterval(() => { flush(); retryFailed(); }, FLUSH_MS);

  // ---------------- review page capture ----------------
  function norm(v) { return v == null ? null : String(v).trim().replace(/^option\s*/i, '').replace(/[()]/g, '').trim(); }
  function parseTime(s) { if (!s) return null; const m = String(s).match(/(?:(\d+)\s*(?:m|min)[a-z]*)?\s*(?:(\d+)\s*s)?/i); const mm = +(m?.[1] || 0), ss = +(m?.[2] || 0); if (!mm && !ss) { const n = String(s).match(/(\d+):(\d{2})/); if (n) return (+n[1] * 60 + +n[2]) * 1000; const k = String(s).match(/(\d+)/); return k ? +k[1] * 1000 : null; } return (mm * 60 + ss) * 1000; }
  function captureReview() {
    const items = [];
    const R = AD.review;
    if (R && R.item) {
      for (const el of qa(R.item)) {
        const label = txt(q1(R.label, el)).match(/(\d{1,3})/)?.[1];
        if (!label) continue;
        items.push({ label, correct: norm(txt(q1(R.correct, el)).replace(/^.*?:\s*/, '')), yours: norm(txt(q1(R.yours, el)).replace(/^.*?:\s*/, '')) || null, timeMs: parseTime(txt(q1(R.time, el)).replace(/^.*?:\s*/, '')), solution: txt(q1(R.solution, el)).slice(0, 4000) || null });
      }
    } else {
      const body = txt(document.body);
      const parts = body.split(/(?=\bQ(?:uestion|ues\.?|\.)?\s*(?:No\.?|Number|#)?\s*[:.\-]?\s*\d{1,3}\b)/i);
      for (const p of parts) {
        const lm = p.match(LABEL_RE); if (!lm) continue;
        const c = p.match(/correct\s*(?:answer|option)?\s*(?:is)?\s*[:\-]?\s*([A-E](?![a-z])|-?\d+(?:\.\d+)?)/i);
        if (!c) continue;
        const y = p.match(/your\s*(?:answer|response|option)\s*(?:is)?\s*[:\-]?\s*([A-E](?![a-z])|-?\d+(?:\.\d+)?)/i);
        const tm = p.match(/time\s*(?:taken|spent)?\s*[:\-]?\s*([\d:]+\s*(?:m(?:in)?[a-z]*)?\s*(?:\d+\s*s(?:ec)?[a-z]*)?)/i);
        const sol = p.match(/(?:solution|explanation)\s*[:\-]?\s*([\s\S]{0,4000})/i);
        items.push({ label: lm[1], correct: norm(c[1]), yours: y ? norm(y[1]) : null, timeMs: tm ? parseTime(tm[1]) : null, solution: sol ? sol[1].trim() : null });
      }
    }
    return items;
  }

  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if (msg?.type === 'toggle') { if (S) { end('manual'); forced = false; } else { forced = true; } reply({ ok: true }); }
    else if (msg?.type === 'status') { reply({ recording: !!S, sid: S?.sid, section: S?.section, questions: S?.qs.size || 0, adapter: AD.id }); }
    else if (msg?.type === 'captureReview') {
      const items = captureReview();
      if (items.length) send({ type: 'review', platform: host, mock: (AD.mock ? txt(q1(AD.mock)) : '') || document.title.slice(0, 80), section: findSection(), exam: inferExam(findSection()), items });
      reply({ ok: true, items: items.length });
    }
    return false;
  });
})();
