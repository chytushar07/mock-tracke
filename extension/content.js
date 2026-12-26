// Mock Tracker content script. Watches a mock-test page, turns what happens into
// events (SPEC §2) and streams them to the service worker every ~1.5 s.
(async () => {
  if (window.__mtLoaded) return; window.__mtLoaded = true;
  const host = location.hostname;
  const IS_TOP = window === top;
  const send = (msg) => { try { return chrome.runtime.sendMessage(msg).catch(() => null); } catch { return Promise.resolve(null); } };
  const errSeen = new Map();
  const logError = (where, e) => { const m = `${where}: ${e?.message || e}`; const t = Date.now(); if (t - (errSeen.get(m) || 0) < 60000) return; errSeen.set(m, t); send({ type: 'log', level: 'error', kind: 'content', host, msg: m.slice(0, 300) }); };

  // config (site adapters etc.) is data refreshed daily by the service worker; bundled copy as fallback
  const boot = await Promise.race([send({ type: 'config' }), new Promise((r) => setTimeout(() => r(null), 1500))]);
  const cfg = boot?.config || self.MT_BUNDLED_CONFIG || { adapters: [] };
  let paused = !!boot?.paused; // the owner's on/off switch: while paused nothing starts anywhere
  // sites that are never mock tests (chat apps, docs, mail, code hosting, video): do nothing at all there
  if (!/^https?:$/.test(location.protocol) || !host) return; // about:blank / data: / extension frames: never a test page
  const IGNORE = [/(^|\.)claudeusercontent\.com$/, /(^|\.)claude\.ai$/, /(^|\.)anthropic\.com$/, /(^|\.)chatgpt\.com$/, /(^|\.)openai\.com$/, /(^|\.)gemini\.google\.com$/, /(^|\.)docs\.google\.com$/, /(^|\.)mail\.google\.com$/, /(^|\.)github\.com$/, /(^|\.)github\.io$/, /(^|\.)youtube\.com$/, /(^|\.)whatsapp\.com$/, /(^|\.)notion\.so$/, /(^|\.)reddit\.com$/, /(^|\.)outlook\.(live|office)\.com$/];
  const ignoredByConfig = (cfg.ignoreHosts || []).some((h) => { try { return new RegExp(h, 'i').test(host); } catch { return false; } });
  if (IGNORE.some((r) => r.test(host)) || ignoredByConfig) return;
  const g = self.MT_GUARD.check(host, navigator.userAgent, cfg);
  if (g.level === 'hard') { if (IS_TOP) send({ type: 'guard', host, level: 'hard', rule: g.rule }); return; }
  if (g.level === 'soft') {
    const ok = await send({ type: 'siteAllowed', host });
    if (!ok?.allowed) {
      if (IS_TOP) send({ type: 'guard', host, level: 'soft', rule: g.rule });
      await new Promise((res) => chrome.runtime.onMessage.addListener(function l(m) { if (m?.type === 'allowSite' && m.host === host) { chrome.runtime.onMessage.removeListener(l); res(); } }));
    }
  }

  // record-everything mode (raw.js, SPEC §15) runs only where this point is reached: never on ignored or hard-guarded sites
  self.MT_RAW = { host, paused: () => paused, lastAnswer: 0, hideUi: (h) => ui.hideFor(h) };
  const EV = { Q_ENTER: 1, Q_LEAVE: 2, SELECT: 3, CLEAR: 4, TEXT: 5, MARK: 6, UNMARK: 7, FOCUS_LOST: 8, FOCUS_GAIN: 9, IDLE_START: 10, IDLE_END: 11, HOVER_OPT: 12, SCROLL: 13, SUBMIT: 14, PAUSE: 15, CALC: 16 };
  const hostMatch = (a) => (a.hosts || []).some((h) => { try { return new RegExp(h, 'i').test(host); } catch { return false; } });
  const AD = (cfg.adapters || []).find(hostMatch) || { id: 'generic' };
  if (!AD.question && boot?.learned) AD.learnedQuestion = boot.learned; // learned on this site earlier from your clicks
  const LABEL_RE = /\bQ(?:uestion|ues\.?|\.)?\s*(?:No\.?|Number|#)?\s*[:.\-]?\s*(\d{1,3})(?:\s*(?:of|\/)\s*(\d{1,3}))?\b/i;
  const SECTION_RE = /\b(VARC|DILR|LRDI|QA|QUANT(?:ITATIVE)?(?:\s+APTITUDE)?|VERBAL(?:\s+(?:ABILITY|REASONING))?|DATA\s+INSIGHTS|DATA\s+INTERPRETATION|LOGICAL\s+REASONING|READING\s+COMPREHENSION|SECTION\s+\d)\b/i;
  const SUBMIT_RE = /\b(submit|end\s+(?:test|section|exam)|finish)\b/i;
  const IDLE_MS = 20000, PAUSE_GAP_MS = 90000, FLUSH_MS = 1500, TICK_MS = 300;

  // shadow-DOM aware queries: with no root, search the document and every open shadow root
  let rootsCache = { at: 0, list: [document] };
  function roots() {
    const t = Date.now(); if (t - rootsCache.at < 3000) return rootsCache.list;
    const list = [document];
    const walk = (r) => { for (const e of r.querySelectorAll('*')) if (e.shadowRoot) { list.push(e.shadowRoot); walk(e.shadowRoot); } };
    try { walk(document); } catch { /* ignore */ }
    rootsCache = { at: t, list }; return list;
  }
  const q1 = (sel, root) => { if (!sel) return null; for (const r of root ? [root] : roots()) { try { const e = r.querySelector(sel); if (e) return e; } catch { return null; } } return null; };
  const qa = (sel, root) => { if (!sel) return []; const out = []; for (const r of root ? [root] : roots()) { try { out.push(...r.querySelectorAll(sel)); } catch { return []; } } return out; };
  let shared = null; // question label reported by another frame of this tab
  const vis = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const txt = (el) => (el ? (el.innerText || el.textContent || '').replace(/\s+\n/g, '\n').trim() : '');
  const uuid = () => (self.crypto?.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));

  // ---------------- page reading ----------------
  function findLabel() {
    if (AD.label) { const el = q1(AD.label); if (el && vis(el)) { const t = txt(el); const m = t.match(/(\d{1,3})/); return { el, text: t.slice(0, 40), num: m ? +m[1] : null }; } return null; }
    let k = 0;
    for (const r of roots()) {
      const w = document.createTreeWalker(r === document ? (document.body || document.documentElement) : r, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode()) && k++ < 6000) {
        const s = n.nodeValue; if (!s || s.length > 80) continue;
        const m = s.match(LABEL_RE); if (!m) continue;
        const el = n.parentElement; if (!el || !vis(el)) continue;
        return { el, text: s.trim().slice(0, 40), num: +m[1] };
      }
    }
    return null;
  }
  function findOptions(scope) {
    const root = scope || undefined;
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
    const ins = qa('input[type=text], input[type=number], input:not([type])', scope || undefined).filter((e) => vis(e) && !/search|email|name|pass/i.test(e.name + e.id + e.placeholder));
    return ins.length === 1 ? ins[0] : null;
  }
  function findSection() {
    if (AD.section) return txt(q1(AD.section)).slice(0, 40);
    for (const e of qa('[class*=active i], [class*=selected i], [class*=current i], [aria-selected=true]')) { const t = txt(e); if (t.length < 60 && SECTION_RE.test(t) && vis(e)) return t.match(SECTION_RE)[0]; }
    return '';
  }
  function inferExam(section) {
    if (AD.exam) return AD.exam;
    if (AD.pageFacts && pageFacts()?.type) return 'GMAT';
    if (/^(VARC|DILR|LRDI|QA)$/i.test(section)) return 'CAT';
    if (/QUANT|VERBAL|DATA\s+INSIGHTS/i.test(section) || /gmat|mba\.com/i.test(host)) return 'GMAT';
    if (/\bcat\b|imsindia|time4education|careerlauncher|cracku|2iim/i.test(host + document.title)) return 'CAT';
    return 'OTHER';
  }
  // facts a page states in plain text (GMAT Club style): question type, difficulty, tags, official answer
  let factsCache = { at: 0, v: null };
  const TYPE_RE = /(Critical Reasoning|Reading Comprehension|Problem Solving|Data Sufficiency|Sentence Correction|Multi-Source Reasoning|Table Analysis|Graphics Interpretation|Two-Part Analysis|Graphs and Tables)\s*\((CR|RC|PS|DS|SC|MSR|TA|GI|TPA|G&T)\)/i; // GMAT Club writes "Two-part Analysis (TPA)"
  const TYPE_SECTION = { CR: 'Verbal', RC: 'Verbal', SC: 'Verbal', PS: 'Quant', DS: 'Data Insights', MSR: 'Data Insights', TA: 'Data Insights', GI: 'Data Insights', TPA: 'Data Insights', 'G&T': 'Data Insights' };
  const DIFF_RE = /\b(\d{3}\+?(?:\s*-\s*\d{3})?|Sub\s*\d{3})\s*\((Hard|Medium|Easy)\)/i;
  function pageFacts() {
    if (!AD.pageFacts) return null;
    const t = Date.now(); if (t - factsCache.at < 2000) return factsCache.v;
    const f = {};
    let k = 0;
    for (const r of roots()) {
      const w = document.createTreeWalker(r === document ? (document.body || document.documentElement) : r, NodeFilter.SHOW_TEXT); let n;
      while ((n = w.nextNode()) && k++ < 20000) {
        const v = n.nodeValue; if (!v || v.length > 200) continue;
        if (!f.type) { const m = v.match(TYPE_RE); if (m) { f.type = m[2].toUpperCase(); f.topic = m[1]; f.section = TYPE_SECTION[m[2].toUpperCase()]; } }
        if (!f.difficulty) { const m = v.match(DIFF_RE); if (m) { f.difficulty = m[2].toLowerCase(); f.level = m[1].replace(/\s+/g, ''); const box = n.parentElement?.parentElement; const tags = txt(box).split(/[|\n]/).map((x) => x.trim()).filter((x) => x && !DIFF_RE.test(x) && x.length < 40); f.tags = tags.slice(0, 6); f.subtopic = tags[0] || null; } }
      }
    }
    if (AD.answerAttr) { // e.g. GMAT Club: <div class="gc-q-item" data-official='{"1":{"s1":"B"}}'>
      const v = q1(AD.answerAttr.sel)?.getAttribute(AD.answerAttr.attr) || '';
      let parts = null; try {
        const j = JSON.parse(v); const join = (o) => Object.keys(o).sort((a, b) => +a.slice(1) - +b.slice(1)).map((k) => String(o[k]));
        if (j && typeof j === 'object') { f.answers = {}; for (const [n, o] of Object.entries(j)) if (o && typeof o === 'object') f.answers[n] = join(o).join(','); } // each question in the box (MSR has several)
        const first = j && Object.values(j)[0]; if (first && typeof first === 'object') parts = join(first);
      } catch { /* not JSON */ }
      if (parts && parts.length > 1) { f.answer = parts.join(','); f.answerSource = 'official'; } // Data Insights: one letter per part, e.g. "D,E"
      else { const m = v.match(/"([A-E])"/) || v.match(/\b([A-E])\b/); if (m) { f.answer = m[1]; f.answerSource = 'official'; } }
    }
    if (AD.solutions) { // explanation text from the replies under the question (quoted question removed)
      const S2 = AD.solutions, parts = [];
      for (const post of qa(S2.post).slice(0, 12)) {
        const body = q1(S2.body || '*', post); if (!body) continue;
        const c = body.cloneNode(true); if (S2.strip) c.querySelectorAll(S2.strip).forEach((e) => e.remove());
        const t = (c.innerText || c.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
        if (t.length < 40 || (S2.skip && new RegExp(S2.skip, 'i').test(t))) continue;
        parts.push(t.slice(0, 3000)); if (parts.length >= (S2.max || 4)) break;
      }
      if (parts.length) f.solution = parts.join('\n\n— — —\n\n').slice(0, 12000);
    }
    if (AD.previous) { const p = txt(q1(AD.previous)).match(/^(Correct|Incorrect|Wrong)[^.]*?last time/i); if (p) f.previous = /^correct/i.test(p[1]) ? 'right' : 'wrong'; }
    const body = f.answer ? '' : txt(document.body).slice(0, 200000);
    for (const src of AD.answerRegex || []) {
      let re; try { re = new RegExp(src, 'g'); } catch { continue; } // case-sensitive: answer letters are capitals
      const votes = {}; for (const m of body.matchAll(re)) { const L = (m[1] || '').toUpperCase(); if (/^[A-E]$/.test(L)) votes[L] = (votes[L] || 0) + 1; }
      const best = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
      if (best && (src.startsWith('Official') || best[1] >= 2)) { f.answer = best[0]; f.answerSource = src.startsWith('Official') ? 'official' : 'explanations'; break; }
    }
    if (!f.type) { // GMAT Club puts it in the page title: "… : Sentence Correction (SC)"
      const m = document.title.match(TYPE_RE);
      const n = m || (document.title.match(/:\s*(Critical Reasoning|Reading Comprehension|Problem Solving|Data Sufficiency|Sentence Correction|Graphs and Tables|Multi-Source Reasoning|Two-Part Analysis)\b/i) || [])[1];
      if (m) { f.type = m[2].toUpperCase(); f.topic = m[1]; f.section = TYPE_SECTION[m[2].toUpperCase()]; }
      else if (n) { const code = { 'critical reasoning': 'CR', 'reading comprehension': 'RC', 'problem solving': 'PS', 'data sufficiency': 'DS', 'sentence correction': 'SC', 'graphs and tables': 'G&T', 'multi-source reasoning': 'MSR', 'two-part analysis': 'TPA' }[String(n).toLowerCase()]; f.type = code; f.topic = n; f.section = TYPE_SECTION[code]; }
    }
    factsCache = { at: t, v: f }; return f;
  }
  const pageTitle = () => (document.title || '').replace(/\s*[:|\-–]\s*(GMAT Club.*|GMAT Forum.*)$/i, '').trim().slice(0, 80);
  function readState() {
    let label = findLabel();
    if (AD.question && !q1(AD.question)) return { label: null, opt: { els: [], sel: -1 }, tita: null, scope: null, marked: null, facts: null, section: '' };
    if (AD.labelFromTitle) label = pageTitle() ? { el: null, text: pageTitle(), num: null } : null;
    if (!label && shared && Date.now() - shared.at < 5000) label = { el: null, text: shared.text, num: shared.num, shared: true };
    const container = AD.question ? q1(AD.question) : null;
    const opt = findOptions(container || (label ? commonAncestorScope(label.el) : null));
    let scope = container || (opt.els.length ? (label?.el ? commonAncestor(label.el, opt.els[0]) : commonAncestor(opt.els[0], opt.els[opt.els.length - 1])?.parentElement) : null);
    let tita = null, qnum = null, multi = false;
    if (AD.parts && container) { // e.g. GMAT Club Data Insights: <select name="q1[s1]">, radios q1[s1..s3]
      let ctl = qa(AD.parts, container).filter((e) => /\[s\d+\]/.test(e.name || ''));
      const qnums = [...new Set(ctl.map((e) => +(e.name.match(/^q(\d+)\[/) || [])[1]).filter(Boolean))];
      if (qnums.length > 1) { // e.g. GMAT Club MSR: q1[..], q2[..] in one box, one shown at a time (fieldset.gc-q-active)
        const active = q1('fieldset.gc-q-active', container) || qa('fieldset', container).find((f) => vis(f));
        const n = +((qa(AD.parts, active || container).find((e) => /^q\d+\[/.test(e.name || ''))?.name || '').match(/^q(\d+)\[/) || [])[1] || qnums[0];
        ctl = ctl.filter((e) => e.name.startsWith(`q${n}[`)); multi = true; qnum = n;
        label = { el: null, text: `${pageTitle()} · Q${n}`, num: null };
      } else if (qnums.length === 1) qnum = qnums[0];
      const names = [...new Set(ctl.map((e) => e.name))].sort((a, b) => +a.match(/\[s(\d+)\]/)[1] - +b.match(/\[s(\d+)\]/)[1]);
      if (multi || names.length > 1 || ctl.some((e) => e.tagName === 'SELECT')) {
        const val = names.map((n) => { const g = ctl.filter((e) => e.name === n); const sel = g.find((e) => e.tagName === 'SELECT'); const v = sel ? sel.value : (g.find((e) => e.checked)?.value || ''); return v || '-'; });
        tita = { value: val.every((x) => x === '-') ? '' : val.join(','), parts: names.length };
        opt.els = []; opt.sel = -1; scope = container;
      }
    }
    if (!opt.els.length && !tita) {
      if (AD.tita) tita = findTita(null);
      else for (let x = label?.el, k = 0; x && k < 6 && !tita; k++, x = x.parentElement) { const t = findTita(x); if (t) { tita = t; scope ||= x; } }
      scope ||= label?.el?.parentElement || null;
    }
    const marked = AD.mark ? !!q1(AD.mark) : null;
    const sharedFresh = shared && Date.now() - shared.at < 5000;
    const facts = pageFacts();
    return { label, opt, tita, scope, marked, facts, qnum, multi, section: facts?.section || findSection() || (sharedFresh ? shared.section || '' : '') };
  }
  // generic: search options near the label first (up to 6 ancestors), else whole page
  function commonAncestorScope(el) { if (!el) return null; let x = el; for (let k = 0; k < 6 && x; k++, x = x.parentElement) { const o = findOptions(x); if (o.els.length >= 2) return x; } return null; }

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
      if (!vis(e) || e.children.length > 40 || e.closest('nav, aside, header, footer, [role=navigation], [role=complementary]')) continue;
      const t = txt(e);
      if (/\bKudos:|\bJoined:|\bPosts:|\bExpert\b[\s\S]{0,40}\bGMAT\b/.test(t.slice(0, 600))) continue; // a forum profile box, not a passage
      if (t.length > bl && t.length < 40000 && !e.querySelector('input[type=radio]')) { best = e; bl = t.length; }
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
  function push(type, q, arg) { if (!S) return; S.buf.events.push({ t: T(), type, q: q ?? -1, arg: arg ?? null }); S.lastEvent = now(); if (type === EV.SELECT || type === EV.TEXT) self.MT_RAW.lastAnswer = Date.now(); }
  const CHECKPOINT_ANSWERS = 15, CHECKPOINT_MS = 30 * 60 * 1000;
  function qIndex(label) {
    const key = label.num != null ? 'n' + label.num : 't' + label.text;
    if (!S.idx.has(key)) S.idx.set(key, label.num != null ? label.num - 1 : 1000 + [...S.idx.keys()].filter((k) => k[0] === 't').length);
    return S.idx.get(key);
  }
  function upsertQ(i, fields) { const q = S.qs.get(i) || { i }; Object.assign(q, fields); S.qs.set(i, q); S.dirty.add(i); }

  let starting = false; const endedSids = new Set();
  async function start(section) {
    if (starting || S) return; starting = true;
    // resume the same section after a page reload or an extension update (same tab + url, active < 3 min)
    const url = location.origin + location.pathname;
    let r = await Promise.race([send({ type: 'resume', url, section, host, anyUrl: !!AD.continueAcrossPages }), new Promise((res) => setTimeout(() => res(null), 1500))]);
    starting = false; if (S) return;
    if (r?.sid && endedSids.has(r.sid)) r = null; // never resume a section this page already ended
    const sid = r?.sid || uuid();
    S = { sid, answeredBefore: r?.answered || 0, wallStart: r?.wallStart ?? Date.now(), t0: r?.t0 ?? now(), lastT: 0, seq: r?.nextSeq ?? 0, section: r?.section || section, cur: null, curLabel: null, sel: new Map(), tita: new Map(), marked: new Map(), idx: new Map(), qs: new Map(), dirty: new Set(), strings: [], newStrings: [], submitAt: null, noLabelSince: null, lastEvent: now(), hover: null, lastCursor: 0, lastScroll: 0,
      buf: { events: [], cursor: [] },
      meta: r?.meta || { sid, exam: inferExam(section), platform: host, mock: AD.mockName || (AD.mock ? txt(q1(AD.mock)) : '') || document.title.slice(0, 80), section, startUtc: new Date(now()).toISOString(), tzOffsetMin: -new Date().getTimezoneOffset(), adapter: AD.id, url } };
    S.meta.diag = { cfg: cfg.version ?? null, frame: IS_TOP ? 'top' : 'child', tickErrors: 0, resumed: (S.meta.diag?.resumed || 0) + (r?.sid ? 1 : 0) };
    if (r?.idx) for (const [k, v] of Object.entries(r.idx)) S.idx.set(k, v);
    if (!r?.sid) ui.toast(`Recording started${S.section ? ' · ' + S.section : ''}`, 'ok');
    ui.update();
    if (r?.sid) { S.lastT = Math.max(0, now() - S.t0); S.strings = new Array(r.stringsCount || 0).fill(null); send({ type: 'log', kind: 'resume', host, msg: `Resumed section ${S.section || ''} (${sid.slice(0, 8)}) after a reload` }); }
    flush(true);
  }
  async function end(reason) {
    if (!S) return;
    const s = S; endedSids.add(s.sid);
    if (s.cur !== null) push(EV.Q_LEAVE, s.cur);
    S = null;
    await flush(false, s);
    for (const m of s.retry || []) await send(m);
    await send({ type: 'end', sid: s.sid, reason });
    ui.toast(`${reason === 'paused' ? 'Paused · ' : reason === 'checkpoint' ? 'Progress saved · carrying on · ' : ''}Section saved · ${s.section || 'section'} · ${s.qs.size} question${s.qs.size === 1 ? '' : 's'}`, 'ok');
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
    push(EV.Q_ENTER, i); S.enterAt = now();
    enterQuestionContent(st, i);
  }
  function applyFacts(st, i) {
    const f = st.facts; if (!f || !S) return;
    const q = S.qs.get(i) || {}; const set = {};
    for (const k of ['topic', 'subtopic', 'difficulty', 'tags', 'level', 'previous', 'solution']) if (f[k] != null && JSON.stringify(q[k]) !== JSON.stringify(f[k])) set[k] = f[k];
    const key = st.qnum != null && f.answers?.[st.qnum] != null && (st.tita?.parts || Object.keys(f.answers).length > 1) ? f.answers[st.qnum] : f.answer;
    if (key && q.answer == null) { set.answer = st.opt.els.length ? 'ABCDE'.indexOf(key) : key; set.answerSource = f.answerSource; }
    if (Object.keys(set).length) upsertQ(i, set);
  }
  // screenshots: when a question first appears, then when the student scrolls a screen further (max 3 per question)
  const shotCount = new Map(); let lastShotY = 0;
  const revealed = new Set(); // questions whose answer may now be visible on the page
  // ---- picture of just the question element (like "Inspect element"), full height, no ads or headers ----
  const STYLE_PROPS = ['display', 'box-sizing', 'width', 'max-width', 'min-width', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'border-top', 'border-right', 'border-bottom', 'border-left', 'border-radius', 'background-color', 'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
    'text-align', 'text-decoration', 'text-transform', 'white-space', 'word-break', 'overflow-wrap', 'list-style-type', 'vertical-align', 'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis',
    'align-items', 'justify-content', 'gap', 'grid-template-columns', 'opacity', 'table-layout', 'border-collapse', 'text-indent'];
  const toDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
  async function elementPicture(el) {
    const src = [el, ...el.querySelectorAll('*')];
    const clone = el.cloneNode(true);
    const dst = [clone, ...clone.querySelectorAll('*')];
    if (src.length !== dst.length || src.length > 4000) throw new Error('too complex');
    for (let k = 0; k < src.length; k++) {
      const o = src[k], c = dst[k];
      if (!(c instanceof Element)) continue;
      const tag = c.tagName.toLowerCase();
      if (['script', 'style', 'iframe', 'video', 'audio', 'object', 'embed', 'noscript', 'link'].includes(tag)) { c.remove(); continue; }
      for (const a of [...c.attributes]) if (/^on/i.test(a.name) || a.name === 'style' || a.name === 'srcset') c.removeAttribute(a.name);
      if (c.namespaceURI === 'http://www.w3.org/2000/svg' && tag !== 'svg') continue;
      const cs = getComputedStyle(o);
      if (cs.display === 'none' || cs.visibility === 'hidden') { c.remove(); continue; }
      c.setAttribute('style', STYLE_PROPS.map((p2) => `${p2}:${cs.getPropertyValue(p2)}`).join(';') + ';position:static;height:auto;overflow:visible');
      if (tag === 'input' && (o.type === 'radio' || o.type === 'checkbox')) { if (o.checked) c.setAttribute('checked', ''); else c.removeAttribute('checked'); }
      if (tag === 'input' && o.type !== 'radio' && o.type !== 'checkbox') c.setAttribute('value', o.value || '');
      if (tag === 'img') {
        try { c.setAttribute('src', await toDataUrl(await (await fetch(o.currentSrc || o.src, { credentials: 'include' })).blob())); }
        catch { c.replaceWith(Object.assign(document.createElement('span'), { textContent: '[figure]' })); }
      }
      if (tag === 'canvas') { try { const im = document.createElement('img'); im.setAttribute('src', o.toDataURL()); im.setAttribute('style', c.getAttribute('style')); c.replaceWith(im); } catch { c.remove(); } }
    }
    for (const sel of [].concat(AD.pictureHide || [])) clone.querySelectorAll(sel).forEach((x) => x.remove());
    const W = Math.ceil(el.getBoundingClientRect().width), H = Math.ceil(Math.max(el.scrollHeight, el.getBoundingClientRect().height)) + 40;
    clone.setAttribute('style', clone.getAttribute('style') + `;width:${W}px;margin:0;background-color:#fff`);
    const xml = new XMLSerializer().serializeToString(clone);
    const W2 = W + 24;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W2}" height="${H}"><foreignObject x="0" y="0" width="${W2}" height="${H}"><div xmlns="http://www.w3.org/1999/xhtml" style="background:#fff;padding:12px;box-sizing:border-box;width:${W2}px">${xml.replace(/^<([a-z0-9-]+)\s/i, '<$1 ')}</div></foreignObject></svg>`;
    const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); await img.decode();
    const k2 = Math.min(1.5, 1400 / W2);
    const cv = document.createElement('canvas'); cv.width = Math.round(W2 * k2); cv.height = Math.round(H * k2);
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
    // trim the empty space left below the content
    const data = g.getImageData(0, 0, cv.width, cv.height).data; let last = cv.height - 1;
    outer: for (; last > 0; last--) { for (let x = 0; x < cv.width; x += 3) { const o2 = (last * cv.width + x) * 4; if (data[o2] < 245 || data[o2 + 1] < 245 || data[o2 + 2] < 245) break outer; } }
    const out = document.createElement('canvas'); out.width = cv.width; out.height = Math.min(cv.height, last + Math.round(16 * k2));
    out.getContext('2d').drawImage(cv, 0, 0);
    const blob = await new Promise((r) => out.toBlob(r, 'image/png')); // throws if the page tainted the picture
    if (!blob || out.height < 60) throw new Error('empty picture');
    return toDataUrl(blob);
  }
  // Learn which element is "the question" from the option the student clicks: climb from the options
  // until the box also holds the question text. Remembered per site so later pages are pictured at once.
  function learnContainer(optEls) {
    if (!optEls?.length) return null;
    const optText = optEls.map((e) => txt(e));
    let x = commonAncestor(optEls[0], optEls[optEls.length - 1]);
    for (let k = 0; x && k < 6; k++, x = x.parentElement) {
      let t = txt(x); for (const o of optText) t = t.replace(o, '');
      if (t.replace(/\s+/g, ' ').trim().length >= 80 && x.getBoundingClientRect().height < innerHeight * 4) return x;
    }
    return null;
  }
  function selectorFor(el) {
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter((c) => /^[A-Za-z][\w-]{1,40}$/.test(c)).slice(0, 2) : [];
    if (el.id && /^[A-Za-z][\w-]{1,40}$/.test(el.id) && !/\d{3,}/.test(el.id)) return '#' + el.id;
    return cls.length ? el.tagName.toLowerCase() + '.' + cls.join('.') : null;
  }
  function learnFromClick(i, optEls) {
    if (AD.question) return; // the site's settings already say where the question is
    const el = learnContainer(optEls); if (!el) return;
    S.qEl = el;
    const sel = selectorFor(el);
    if (sel && sel !== AD.learnedQuestion && document.querySelectorAll(sel).length === 1) { AD.learnedQuestion = sel; send({ type: 'learn', host, selector: sel }); }
    if (!pictured.has(i) && !revealed.has(i)) takePicture(i);
  }
  // The question's own HTML ("stencil"), kept with its picture: text, options, math (MathJax source), tables and image
  // links can be read again later even if something was missed. Scripts, frames and event handlers are dropped.
  function pageHtml(el) {
    try {
      const c = el.cloneNode(true);
      c.querySelectorAll('script:not([type^="math"]), noscript, iframe, object, embed, link, meta, [data-mock-tracker]').forEach((x) => x.remove());
      for (const x of [c, ...c.querySelectorAll('*')]) {
        for (const a of [...x.attributes]) if (/^on/i.test(a.name)) x.removeAttribute(a.name);
        if (x.tagName === 'IMG' && x.getAttribute('src')) try { x.setAttribute('src', new URL(x.getAttribute('src'), location.href).href); } catch { /* keep */ }
        if (x.tagName === 'A' && x.getAttribute('href')) try { x.setAttribute('href', new URL(x.getAttribute('href'), location.href).href); } catch { /* keep */ }
      }
      // what the page showed as chosen/checked at this moment
      const src = [el, ...el.querySelectorAll('*')], dst = [c, ...c.querySelectorAll('*')];
      if (src.length === dst.length) src.forEach((x, k) => { if (x.checked) dst[k].setAttribute('checked', ''); if ((x.tagName === 'INPUT' || x.tagName === 'TEXTAREA') && x.value && x.type !== 'password' && x.type !== 'hidden') dst[k].setAttribute('value', x.value.slice(0, 200)); });
      const h = c.outerHTML; return h.length > 300000 ? h.slice(0, 300000) + '<!-- cut at 300 KB -->' : h;
    } catch { return null; }
  }
  // after the answer is revealed (Submit / Show answer): one more picture of the same box, kept behind "Show answer"
  const answerPictured = new Set();
  function takeAnswerPicture(i) {
    if (!S || answerPictured.has(i)) return; answerPictured.add(i); const sid = S.sid;
    setTimeout(async () => {
      if (!S || S.sid !== sid) return;
      const el = (S.qEl && S.qEl.isConnected && S.qEl) || (AD.question && q1(AD.question)) || (AD.learnedQuestion && q1(AD.learnedQuestion));
      if (!el || !IS_TOP) return;
      const html = pageHtml(el);
      try { const dataUrl = await elementPicture(el); send({ type: 'shot', sid, i, k: 100, dataUrl, element: true, answer: true, html }); }
      catch { if (html) send({ type: 'shot', sid, i, k: 100, html, htmlOnly: true }); } // picture failed: the HTML still keeps the revealed answer
    }, 1500);
  }
  const pictured = new Set(); // questions that already have their element picture
  async function takePicture(i) {
    if (!S || revealed.has(i) || pictured.has(i)) return false;
    const el = (AD.question && q1(AD.question)) || (S.qEl && S.qEl.isConnected && S.qEl !== document.body && S.qEl.querySelector('input, [role=radio], [class*=option i]') && S.qEl) || (AD.learnedQuestion && q1(AD.learnedQuestion)) || null;
    if (!el || el === document.body || !IS_TOP) return false;
    const sid = S.sid;
    try {
      const html = pageHtml(el);
      const dataUrl = await elementPicture(el);
      if (!S || S.sid !== sid || revealed.has(i)) return false;
      pictured.add(i); shotCount.set(i, 3); // no screen shots needed for this question any more
      await send({ type: 'shot', sid, i, k: 0, dataUrl, element: true, html });
      return true;
    } catch (e) { send({ type: 'log', level: 'warn', kind: 'shot', host, msg: 'Element picture failed, using a screenshot instead: ' + (e?.message || e) }); return false; }
  }
  function takeShot(i, delay = 900) {
    if (!S || !IS_TOP && window.innerHeight < 300) return;
    if (revealed.has(i)) return;
    const n = shotCount.get(i) || 0; if (n >= 3) return;
    shotCount.set(i, n + 1); lastShotY = scrollY; const sid = S.sid;
    setTimeout(async () => {
      if (!(S && S.sid === sid && S.cur === i && !document.hidden) || revealed.has(i)) return;
      if (n === 0 && await takePicture(i)) return; // exact element picture worked
      if (pictured.has(i)) return;
      ui.hideFor(true); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      // crop to the question itself (not ads, headers or sidebars); full screen if it can't be found
      const el = (S.qEl && S.qEl.isConnected && S.qEl) || (AD.question && q1(AD.question)) || null;
      let rect = null;
      if (el && IS_TOP) {
        const b = el.getBoundingClientRect(), pad = 12;
        const x0 = Math.max(0, b.left - pad), y0 = Math.max(0, b.top - pad), x1 = Math.min(innerWidth, b.right + pad), y1 = Math.min(innerHeight, b.bottom + pad);
        if (x1 - x0 > 200 && y1 - y0 > 120) rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0, vw: innerWidth, vh: innerHeight };
        // question not (enough) on screen yet, e.g. the page opened at its header: wait for the student to scroll to it
        const visible = Math.max(0, y1 - y0), wanted = Math.min(b.height, innerHeight * 0.5);
        if (!rect || visible < wanted * 0.8) { shotCount.set(i, Math.max(0, (shotCount.get(i) || 1) - 1)); ui.hideFor(false); lastShotY = -1e9; return; }
      }
      await Promise.race([send({ type: 'shot', sid, i, k: n, rect }), new Promise((r) => setTimeout(r, 8000))]);
      ui.hideFor(false);
    }, delay);
  }
  function enterQuestionContent(st, i) {
    applyFacts(st, i);
    if (!shotCount.has(i)) takeShot(i);
    if (!S.qs.has(i) || !S.qs.get(i).stem) {
      const scope = st.scope || document.body;
      const optTexts = st.opt.els.map((e) => txt(e).slice(0, 2000));
      let qEl = (AD.question && q1(AD.question)) || scope;
      let stem = AD.stem ? txt(q1(AD.stem)) : txt(scope);
      for (const o of optTexts) if (o) stem = stem.replace(o, '');
      for (let x = scope?.parentElement, k = 0; !AD.stem && x && k < 4 && stem.replace(/\s+/g, ' ').length < 80; x = x.parentElement, k++) {
        let t2 = txt(x); for (const o of optTexts) if (o) t2 = t2.replace(o, '');
        if (t2.length < 20000) { stem = t2; qEl = x; }
      }
      stem = stem.replace(st.label.text, '').trim().slice(0, 20000);
      S.qEl = qEl;
      const key = st.label.num != null ? 'n' + st.label.num : 't' + st.label.text;
      upsertQ(i, { key, title: st.label.num != null ? undefined : st.label.text, url: location.href.slice(0, 300), label: st.label.num != null ? String(st.label.num) : String(i - 999), type: st.opt.els.length ? 'mcq' : st.tita ? 'tita' : 'unknown', stem, options: optTexts }); // final only comes from answer events (keeps it across a resume)
      // a passage or data set shared by several questions (SPEC §12): keep the active question's wording and options
      if (st.multi && AD.prompt) {
        const pr = q1(AD.prompt);
        if (pr && txt(pr)) upsertQ(i, { prompt: txt(pr).slice(0, 2000), options: AD.promptOptions ? qa(AD.promptOptions).map((e) => txt(e).replace(/^\(?[A-H][).:]?\s+/, '').slice(0, 2000)) : [] });
      }
      const pe = AD.passage ? q1(AD.passage) : null;
      const passage = pe ? txt(pe).slice(0, 30000) : AD.stem ? null : findPassage(scope); // with site settings, never guess (it found menus and forum posts)
      if (passage) upsertQ(i, { passage });
      const s0 = S; captureImages(scope).then((imgs) => { if (S === s0 && imgs.length) upsertQ(i, { images: imgs }); });
    }
  }

  let partialSince = null, diagSent = false, lastLabelSent = 0, lastLabelText = null;
  // section end reasons: 'paused' is saved like any other end
  const looksLikeTest = () => /mock|test|exam|quiz|practice|sim/i.test(location.href + ' ' + document.title) || SECTION_RE.test(document.title);
  function tick() { try { tickInner(); } catch (e) { if (S) S.meta.diag.tickErrors++; logError('tick', e); } }
  function tickInner() {
    const t0 = now(); const gap = t0 - lastTick; lastTick = t0;
    if (S && gap > PAUSE_GAP_MS) push(EV.PAUSE, S.cur, Math.round((gap - TICK_MS) / 1000));
    let st; try { st = readState(); } catch (e) { logError('readState', e); return; }
    // a frame that shows the question number but not the options shares it with the tab's other frames
    if (st.label && !st.label.shared && !st.opt.els.length && !st.tita && (st.label.text !== lastLabelText || t0 - lastLabelSent > 2000)) {
      lastLabelText = st.label.text; lastLabelSent = t0; send({ type: 'frameLabel', text: st.label.text, num: st.label.num, section: st.section });
    }
    const ok = !!st.label && (st.opt.els.length >= 2 || (!!st.tita && !st.label.shared));
    if (ok) self.MT_RAW.seen = t0; // raw.js: a question is on screen (also while paused, to offer Start)
    if (paused) { if (S) end('paused'); return; }
    if (!S) {
      seenOk = ok || (forced && (st.label || st.opt.els.length >= 2)) ? seenOk + 1 : 0;
      if (seenOk >= 2) { start(st.section); return; }
      // stuck half-detected on a page that looks like a test: save an outline (no question text) so it can be fixed
      const partial = !ok && st.opt.els.length >= 2 && looksLikeTest();
      if (!partial) partialSince = null; else partialSince ??= t0;
      if (partial && !diagSent && t0 - partialSince > 15000) { diagSent = true; sendDiag(`half-detected: label=${!!st.label} options=${st.opt.els.length} tita=${!!st.tita}`, st); }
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
      // long runs (GMAT Club Next-Next-Next): save progress every CHECKPOINT_ANSWERS answers or CHECKPOINT_MS, when moving
      // on to a question this section hasn't seen, and carry on in a new section, so the dashboard is never far behind
      const key = st.label.num != null ? 'n' + st.label.num : 't' + st.label.text;
      const answered = (S.answeredBefore || 0) + [...S.sel.values()].filter((v) => v !== -1).length + [...S.tita.values()].filter((v) => v).length; // before this page + on it
      const maxAns = cfg?.checkpointAnswers || CHECKPOINT_ANSWERS, maxMs = (cfg?.checkpointMinutes || 0) * 60000 || CHECKPOINT_MS;
      if (!S.idx.has(key) && (S.qs.size || S.answeredBefore) && (answered >= maxAns || Date.now() - (S.wallStart || Date.now()) >= maxMs)) { end('checkpoint'); return; }
      if (S.cur !== null) push(EV.Q_LEAVE, S.cur);
      enterQuestion(st);
    }
    const i = S.cur;
    applyFacts(st, i);
    const qq = S.qs.get(i);
    if (qq && qq.type === 'unknown' && (st.opt.els.length || st.tita)) { qq.stem = ''; enterQuestionContent(st, i); }
    if (st.opt.els.length) {
      const prev = S.sel.has(i) ? S.sel.get(i) : -1;
      if (st.opt.sel !== prev && prev === -1 && st.opt.sel !== -1 && !S.sel.has(i) && lastUserAct < S.enterAt) {
        // the page restored an earlier answer before the student touched anything: remember it, don't count it
        S.sel.set(i, st.opt.sel); upsertQ(i, { prefilled: st.opt.sel });
      } else if (st.opt.sel !== prev) {
        if (st.opt.sel === -1) push(EV.CLEAR, i); else { push(EV.SELECT, i, st.opt.sel); if (lastUserAct >= S.enterAt) learnFromClick(i, st.opt.els); }
        S.sel.set(i, st.opt.sel); upsertQ(i, { final: st.opt.sel === -1 ? null : st.opt.sel });
        if (S.submitAt) S.submitAt = null;
      }
    } else if (st.tita) {
      const v = (st.tita.value || '').trim(); const prev = S.tita.get(i) ?? '';
      if (st.tita.parts && !S.tita.has(i) && v && lastUserAct < S.enterAt) { S.tita.set(i, v); upsertQ(i, { prefilled: v, parts: st.tita.parts }); return; } // the page restored an earlier answer
      if (st.tita.parts && !S.qs.get(i)?.parts) upsertQ(i, { parts: st.tita.parts });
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
  let lastUserAct = 0; // last click/key: tells a real answer apart from one the page pre-filled
  for (const ev of ['keydown', 'mousedown', 'touchstart']) addEventListener(ev, () => { lastUserAct = now(); }, { passive: true, capture: true });
  for (const ev of ['keydown', 'mousedown', 'wheel', 'touchstart']) addEventListener(ev, () => { onInput(); setTimeout(tick, 60); }, { passive: true, capture: true });
  addEventListener('input', () => setTimeout(tick, 60), true);
  addEventListener('change', () => setTimeout(tick, 60), true);
  addEventListener('click', (e) => {
    if (!S) return;
    const b = e.target.closest?.('button, a, input[type=submit], input[type=button], [role=button]');
    if (!b) return;
    if (S.cur !== null && /show\s*answer|solution|explanation/i.test(txt(b) || b.value || '')) { revealed.add(S.cur); takeAnswerPicture(S.cur); }
    const isSubmit = (AD.submit && b.matches(AD.submit)) || SUBMIT_RE.test(txt(b) || b.value || '');
    if (isSubmit && S.cur !== null) { revealed.add(S.cur); if (AD.noSubmitEnd) takeAnswerPicture(S.cur); }
    if (isSubmit) { push(EV.SUBMIT, S.cur); if (!AD.noSubmitEnd) { S.submitAt = now(); S.lastEvent = S.submitAt; } }
  }, true);
  addEventListener('scroll', () => { if (S && S.cur !== null && Math.abs(scrollY - lastShotY) > innerHeight * 0.6) { clearTimeout(S.shotTimer); const i = S.cur; S.shotTimer = setTimeout(() => takeShot(i, 0), 700); } }, { passive: true });
  addEventListener('scroll', () => { if (!S) return; const t = now(); if (t - S.lastScroll < 1000) return; S.lastScroll = t; const d = document.scrollingElement || document.documentElement; const max = d.scrollHeight - d.clientHeight; push(EV.SCROLL, S.cur, max > 0 ? Math.round((d.scrollTop / max) * 100) : 0); }, { passive: true, capture: true });
  function lost() { if (S && !focusLost) { focusLost = true; push(EV.FOCUS_LOST, S.cur); } }
  function gained() { if (S && focusLost) { focusLost = false; push(EV.FOCUS_GAIN, S.cur); } }
  addEventListener('blur', () => setTimeout(() => { if (!document.hasFocus() && document.activeElement?.tagName !== 'IFRAME') lost(); }, 200));
  addEventListener('focus', gained);
  document.addEventListener('visibilitychange', () => (document.hidden ? lost() : gained()));
  // frame removed / page closed / reload: flush and tell the service worker; it ends the section
  // unless the same page comes back within 20 s (a reload resumes the same section)
  addEventListener('pagehide', () => { if (S) { flush(); send({ type: 'detached', sid: S.sid, graceMs: AD.continueAcrossPages ? 90000 : 20000 }); } });

  // ---------------- the cheering cat: every 10 questions answered in a row ----------------
  const CAT_SVG = `<svg viewBox="0 0 170 160" aria-hidden="true"><g fill="#ff9db4"><path class="heart" d="M128 40 c-3-5-11-3-9 3 c1 3 9 8 9 8 s8-5 9-8 c2-6-6-8-9-3z"/><path class="heart" style="animation-delay:1s" d="M142 60 c-3-5-11-3-9 3 c1 3 9 8 9 8 s8-5 9-8 c2-6-6-8-9-3z"/></g><g class="bob">`
    + `<g class="tail"><path d="M120 128 C150 126 158 100 146 84" fill="none" stroke="#4a3333" stroke-width="15" stroke-linecap="round"/><path d="M120 128 C150 126 158 100 146 84" fill="none" stroke="#ffcf9e" stroke-width="9.5" stroke-linecap="round"/></g>`
    + `<ellipse cx="84" cy="118" rx="44" ry="31" fill="#fff4e6" stroke="#4a3333" stroke-width="3"/><ellipse cx="66" cy="146" rx="12" ry="7" fill="#fff4e6" stroke="#4a3333" stroke-width="3"/><ellipse cx="102" cy="146" rx="12" ry="7" fill="#fff4e6" stroke="#4a3333" stroke-width="3"/>`
    + `<g class="paw"><path d="M50 112 C38 104 30 92 27 78" fill="none" stroke="#4a3333" stroke-width="17" stroke-linecap="round"/><path d="M50 112 C38 104 30 92 27 78" fill="none" stroke="#fff4e6" stroke-width="11" stroke-linecap="round"/><circle cx="26" cy="73" r="10.5" fill="#fff4e6" stroke="#4a3333" stroke-width="3"/><circle cx="26" cy="76" r="3.2" fill="#ff9db4"/></g>`
    + `<path d="M44 52 L50 14 L78 36 Z" fill="#fff4e6" stroke="#4a3333" stroke-width="3" stroke-linejoin="round"/><path d="M52 44 L55 25 L69 37 Z" fill="#ff9db4"/><path d="M124 52 L118 14 L90 36 Z" fill="#ffcf9e" stroke="#4a3333" stroke-width="3" stroke-linejoin="round"/><path d="M116 44 L113 25 L99 37 Z" fill="#ff9db4"/>`
    + `<ellipse cx="84" cy="70" rx="48" ry="41" fill="#fff4e6" stroke="#4a3333" stroke-width="3"/><path d="M96 33 q16 4 26 22 q-14 -4 -24 -2 z" fill="#ffcf9e"/>`
    + `<g class="eye"><ellipse cx="66" cy="70" rx="7.5" ry="8.5" fill="#2b1c1c"/><circle cx="68.6" cy="66.5" r="2.8" fill="#fff"/></g><g class="eye"><ellipse cx="102" cy="70" rx="7.5" ry="8.5" fill="#2b1c1c"/><circle cx="104.6" cy="66.5" r="2.8" fill="#fff"/></g>`
    + `<ellipse cx="55" cy="84" rx="7" ry="4" fill="#ff9db4" opacity=".55"/><ellipse cx="113" cy="84" rx="7" ry="4" fill="#ff9db4" opacity=".55"/><path d="M80.5 80 h7 l-3.5 4 z" fill="#ff9db4" stroke="#4a3333" stroke-width="1.6" stroke-linejoin="round"/>`
    + `<path d="M78 87 q3 4 6 0 q3 4 6 0" fill="none" stroke="#4a3333" stroke-width="2.2" stroke-linecap="round"/><path d="M44 78 L28 74 M44 84 L28 86 M124 78 L140 74 M124 84 L140 86" stroke="#4a3333" stroke-width="1.8" stroke-linecap="round" opacity=".75"/></g></svg>`;
  const CHEERS = (n) => n === 10 ? ['10 in a row. Nice!', 'Keep going: the next 10 earns another cheer.']
    : n === 20 ? ['20 questions! On a roll.', 'Awesome focus. Solve a few more?']
    : n === 30 ? ['30 in a row. Awesome!', 'That is real stamina. Keep it up.']
    : n % 50 === 0 ? [`${n} questions. Brilliant!`, 'You should be proud. One more set?']
    : [`${n} in a row!`, 'Steady and strong. Keep solving.'];
  // a run: answers with no gap of more than 10 minutes, counted across GMAT Club's page-per-question and progress saves
  const CHEER_GAP_MS = 10 * 60 * 1000;
  let cheerOff = false;
  try { chrome.storage.local.get('cheerOff', (v) => { cheerOff = !!v?.cheerOff; }); chrome.storage.onChanged.addListener((c) => { if (c.cheerOff) cheerOff = !!c.cheerOff.newValue; }); } catch { /* extension reloaded */ }
  function cheerTick() {
    if (!S || !IS_TOP || cheerOff) return;
    const total = (S.answeredBefore || 0) + [...S.sel.values()].filter((v) => v !== -1).length + [...S.tita.values()].filter((v) => v).length;
    let st; try { st = JSON.parse(sessionStorage.getItem('mt-cheer') || 'null'); } catch { st = null; }
    st ||= { sid: S.sid, last: total, run: 0, at: Date.now(), shown: 0 };
    const delta = st.sid === S.sid ? total - st.last : total; // a progress save starts a new section: its count starts again
    if (delta > 0) {
      if (Date.now() - st.at > CHEER_GAP_MS) { st.run = 0; st.shown = 0; }
      st.run += delta; st.at = Date.now();
      const m = Math.floor(st.run / 10);
      if (m > st.shown) { st.shown = m; ui.cheer(m * 10); send({ type: 'log', level: 'info', kind: 'cheer', host, msg: `Cheering cat: ${m * 10} questions in a row` }); }
    }
    st.sid = S.sid; st.last = total;
    try { sessionStorage.setItem('mt-cheer', JSON.stringify(st)); } catch { /* storage off */ }
  }

  // ---------------- pace warning (SPEC §13.2): a GMAT question taking well over the exam's time ----------------
  // GMAT Focus: 45 minutes for 21 Quant / 23 Verbal / 20 Data Insights questions. Past the pace the label shows the
  // time on this question; past 1.5 × the pace (plus 90 s on a passage or data set, which needs reading) a card says
  // so once. Counted only while the page is in front and before the answer is shown.
  const PACE_S = { Quant: 129, Verbal: 117, 'Data Insights': 135 };
  const PACE_READ_S = 90;
  let paceOff = false, paceLast = 0, paceNow = null; const onQ = new Map(), paceShown = new Set();
  try { chrome.storage.local.get('paceOff', (v) => { paceOff = !!v?.paceOff; }); chrome.storage.onChanged.addListener((c) => { if (c.paceOff) paceOff = !!c.paceOff.newValue; }); } catch { /* extension reloaded */ }
  const paceOf = () => { if (!S || S.meta?.exam !== 'GMAT') return null; const s = String(S.section || ''); return /quant/i.test(s) ? PACE_S.Quant : /verbal/i.test(s) ? PACE_S.Verbal : /data\s*insights/i.test(s) ? PACE_S['Data Insights'] : null; };
  function paceTick() {
    const t = now(), d = paceLast ? t - paceLast : 0; paceLast = t; paceNow = null;
    if (!S || S.cur === null || !IS_TOP || paceOff) return;
    const P = paceOf(); if (!P) return;
    const i = S.cur, key = S.curLabel || String(i); // the label survives a progress save on the same page
    if (revealed.has(i)) return; // the answer is showing: reading the explanation is not slow solving
    if (!document.hidden && d > 0 && d < 60000) onQ.set(key, (onQ.get(key) || 0) + d); // a longer gap: the laptop slept
    const ms = onQ.get(key) || 0, q = S.qs.get(i) || {};
    const shared = /Reading Comprehension|Multi-Source/i.test(q.topic || '') || !!q.passage;
    const limit = (1.5 * P + (shared ? PACE_READ_S : 0)) * 1000;
    if (ms >= P * 1000) paceNow = { ms, P };
    if (ms >= limit && !paceShown.has(key)) {
      paceShown.add(key); ui.pace(ms, P);
      send({ type: 'log', level: 'info', kind: 'pace', host, msg: `Pace warning: ${Math.round(ms / 1000)} s on a ${S.section} question (pace ${P} s)` });
    }
  }
  const clock = (ms) => { const s2 = Math.round(ms / 1000); return `${Math.floor(s2 / 60)}:${String(s2 % 60).padStart(2, '0')}`; };

  // ---------------- on-page indicator: you always know whether it's recording ----------------
  const ui = (() => {
    let host = null, pill = null, toastEl = null, cheerEl = null, paceEl = null, mini = false, hidden = false;
    const hideCheer = () => { if (!cheerEl || cheerEl.hidden) return; cheerEl.classList.add('out'); setTimeout(() => { cheerEl.hidden = true; cheerEl.classList.remove('out'); }, 250); };
    const mount = () => {
      if (host || !document.body) return;
      document.querySelectorAll('[data-mock-tracker]').forEach((e) => e.remove());
      host = document.createElement('div'); host.setAttribute('data-mock-tracker', '');
      host.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483647;pointer-events:none';
      const root = host.attachShadow({ mode: 'closed' });
      root.innerHTML = `<style>
        .p{pointer-events:auto;display:flex;align-items:center;gap:8px;font:600 12px/1 system-ui,Segoe UI,sans-serif;color:#fff;background:#1b1d26;border-radius:999px;padding:7px 12px 7px 10px;box-shadow:0 2px 10px rgba(0,0,0,.25);cursor:pointer;user-select:none;opacity:.92}
        .p:hover{opacity:1}.d{width:10px;height:10px;border-radius:50%;background:#e53935;animation:b 1.4s infinite}.mini .t{display:none}.mini{padding:7px}
        .t{white-space:nowrap}.x{pointer-events:auto;font:600 11px system-ui,Segoe UI,sans-serif;color:#1b1d26;background:#fff;border:0;border-radius:999px;padding:4px 9px;cursor:pointer}.mini .x{display:none}.toast{pointer-events:none;margin-top:8px;font:600 12px system-ui,Segoe UI,sans-serif;color:#fff;background:#2e7d32;border-radius:8px;padding:8px 12px;box-shadow:0 2px 10px rgba(0,0,0,.25)}
        .toast.warn{background:#b26a00}@keyframes b{50%{opacity:.35}}@media (prefers-reduced-motion:reduce){.d{animation:none}}
        .cheer{pointer-events:auto;display:flex;align-items:center;gap:10px;margin-bottom:8px;width:max-content;max-width:300px;padding:8px 14px 8px 8px;border-radius:18px;background:#fff;color:#1b1d26;font:500 13px/1.35 system-ui,Segoe UI,sans-serif;box-shadow:0 10px 30px rgba(194,24,91,.22),0 2px 6px rgba(0,0,0,.08);border:1px solid #f8d7e4;transform-origin:20% 100%;animation:cin .55s cubic-bezier(.34,1.56,.64,1) both;cursor:pointer}
        .p{width:max-content}.cheer.out{animation:cout .25s cubic-bezier(.33,.17,.67,.5) both}.cheer b{display:block;font-size:14px;font-weight:700;color:#c2185b}.cheer small{color:#5d6070;font-size:12px}
        .cheer svg{width:64px;height:60px;flex:none;overflow:visible}
        @keyframes cin{from{opacity:0;transform:translateY(14px) scale(.85);filter:blur(4px)}to{opacity:1;transform:none;filter:none}}@keyframes cout{to{opacity:0;transform:translateY(8px) scale(.94)}}
        .cheer .bob{animation:cb 2.4s ease-in-out infinite;transform-box:fill-box;transform-origin:50% 100%}.cheer .paw{animation:cw 1.6s ease-in-out infinite;transform-box:fill-box;transform-origin:30% 90%}
        .cheer .tail{animation:ct 1.8s ease-in-out infinite;transform-box:fill-box;transform-origin:0 90%}.cheer .eye{animation:ce 4.2s infinite;transform-box:fill-box;transform-origin:50% 50%}
        .cheer .heart{animation:ch 2.2s ease-out infinite;transform-box:fill-box}
        @keyframes cb{50%{transform:translateY(-3px)}}@keyframes cw{20%{transform:rotate(-24deg)}40%{transform:rotate(8deg)}60%{transform:rotate(-20deg)}80%{transform:rotate(4deg)}}
        @keyframes ct{0%,100%{transform:rotate(-8deg)}50%{transform:rotate(14deg)}}@keyframes ce{0%,92%,100%{transform:scaleY(1)}95%{transform:scaleY(.1)}}
        @keyframes ch{0%{transform:translateY(0) scale(.4);opacity:0}15%{opacity:1}100%{transform:translateY(-40px) scale(1.1);opacity:0}}
        @media (prefers-reduced-motion:reduce){.cheer,.cheer *{animation:none!important}}
        .cheer[hidden]{display:none}.p.slow .d{background:#f59e0b;animation:none}.cheer.pace{border-color:#fde68a;box-shadow:0 10px 30px rgba(180,83,9,.2),0 2px 6px rgba(0,0,0,.08)}.cheer.pace b{color:#b45309}.cheer.pace svg{width:38px;height:38px;margin:0 4px}
      </style><div class="cheer pace" hidden></div><div class="cheer" hidden></div><div class="p"><span class="d"></span><span class="t"></span><button class="x" title="Pause Mock Tracker (saves this section)">Pause</button></div><div class="toast" hidden></div>`;
      pill = root.querySelector('.p'); toastEl = root.querySelector('.toast'); cheerEl = root.querySelector('.cheer:not(.pace)'); paceEl = root.querySelector('.cheer.pace');
      paceEl.addEventListener('click', () => { paceEl.hidden = true; });
      cheerEl.addEventListener('click', () => hideCheer());
      pill.addEventListener('click', (e) => { e.stopPropagation(); if (e.target.closest('.x')) return; mini = !mini; pill.classList.toggle('mini', mini); });
      pill.querySelector('.x').addEventListener('click', (e) => { e.stopPropagation(); send({ type: 'setPaused', value: true }); });
      document.documentElement.appendChild(host);
    };
    const show = () => { if (host) host.style.display = hidden ? 'none' : ''; };
    return {
      update() {
        if (!chrome.runtime?.id) { host?.remove(); host = null; return; } // this copy of the extension was replaced by an update
        if (!S) { if (pill) pill.style.display = 'none'; return; }
        mount(); if (!pill) return;
        pill.style.display = '';
        const sec = Math.round(Math.max(0, now() - S.t0) / 1000);
        const q = S.cur !== null ? (S.qs.get(S.cur)?.label ?? '') : '';
        pill.querySelector('.t').textContent = `Recording${S.section ? ' · ' + S.section : ''}${q ? ' · Q' + q : ''} · ${paceNow ? `${clock(paceNow.ms)} on this question` : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`}`;
        pill.classList.toggle('slow', !!paceNow);
      },
      toast(msg, kind = 'ok') {
        mount(); if (!toastEl) return;
        toastEl.textContent = msg; toastEl.className = 'toast' + (kind === 'warn' ? ' warn' : ''); toastEl.hidden = false;
        clearTimeout(toastEl._t); toastEl._t = setTimeout(() => { toastEl.hidden = true; }, 5000);
      },
      hideFor(h) { hidden = h; show(); },
      /** Pace warning (SPEC §13.2): once per question, past 1.5 × the GMAT pace. Never in screenshots (hideFor). */
      pace(ms, P) {
        if (!IS_TOP) return;
        mount(); if (!paceEl) return;
        paceEl.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="#b45309" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6M12 2v3"/></svg><span><b></b><small></small></span>`;
        paceEl.querySelector('b').textContent = `${clock(ms)} on this question`;
        paceEl.querySelector('small').textContent = `GMAT pace is about ${clock(P * 1000)}. If you are stuck, pick your best guess and move on.`;
        paceEl.hidden = false;
        clearTimeout(paceEl._t); paceEl._t = setTimeout(() => { paceEl.hidden = true; }, 9000);
      },
      /** The cheering cat (owner, 16 Dec 2026): every 10 questions answered in a row. Never in screenshots (hideFor). */
      cheer(n) {
        if (!IS_TOP) return;
        mount(); if (!cheerEl) return;
        const [head, sub] = CHEERS(n);
        cheerEl.innerHTML = `${CAT_SVG}<span><b></b><small></small></span>`;
        cheerEl.querySelector('b').textContent = head; cheerEl.querySelector('small').textContent = sub;
        cheerEl.classList.remove('out'); cheerEl.hidden = false;
        clearTimeout(cheerEl._t); cheerEl._t = setTimeout(hideCheer, 4500);
      },
    };
  })();
  setInterval(() => { paceTick(); ui.update(); cheerTick(); }, 1000);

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

  // solutions pages are captured automatically (once per page) when they show >= 3 answer keys
  let reviewSent = false;
  const autoReview = () => {
    if (S || reviewSent || AD.answerAttr) return;
    try {
      const items = captureReview();
      if (items.filter((i) => i.correct != null).length >= 3) {
        reviewSent = true;
        send({ type: 'review', auto: true, platform: host, mock: (AD.mock ? txt(q1(AD.mock)) : '') || document.title.slice(0, 80), section: findSection(), exam: inferExam(findSection()), items });
      }
    } catch (e) { logError('autoReview', e); }
  };
  [1500, 4000, 8000, 15000, 30000].forEach((ms) => setTimeout(autoReview, ms));

  // ---------------- diagnostics: page outline without question text ----------------
  function skeleton() {
    let n = 0;
    const keep = (x) => (x.length <= 24 ? x : `[${x.length} chars]`);
    const ser = (el, d) => {
      if (!el || n++ > 6000 || d > 40) return null;
      const tag = (el.tagName || '').toLowerCase(); if (['script', 'style', 'noscript', 'svg', 'link', 'meta'].includes(tag)) return null;
      const o = { t: tag };
      if (el.id) o.id = String(el.id).slice(0, 60);
      if (typeof el.className === 'string' && el.className) o.c = el.className.slice(0, 80);
      for (const a of ['role', 'type', 'name', 'aria-checked', 'aria-selected', 'aria-pressed', 'aria-label', 'for']) { const v = el.getAttribute?.(a); if (v) (o.a ||= {})[a] = keep(v.slice(0, 60)); }
      if (tag === 'iframe') { try { o.src = new URL(el.src, location.href).host; } catch { o.src = ''; } }
      if (tag === 'input') o.checked = !!el.checked;
      if (tag === 'canvas') o.canvas = `${el.width}x${el.height}`;
      const own = [...el.childNodes].filter((x) => x.nodeType === 3).map((x) => x.nodeValue.trim()).filter(Boolean).join(' ');
      if (own) o.x = keep(own);
      const kids = [...el.children, ...(el.shadowRoot ? el.shadowRoot.children : [])].map((c) => ser(c, d + 1)).filter(Boolean);
      if (el.shadowRoot) o.shadow = true;
      if (kids.length) o.k = kids;
      return o;
    };
    return ser(document.body || document.documentElement, 0);
  }
  function sendDiag(reason, st) {
    st ||= (() => { try { return readState(); } catch { return null; } })();
    send({ type: 'diag', reason, host, path: location.pathname.slice(0, 120), title: document.title.slice(0, 60), frame: IS_TOP ? 'top' : 'child', adapter: AD.id, cfgVersion: cfg.version ?? null,
      state: st ? { label: st.label?.text || null, sharedLabel: !!st.label?.shared, options: st.opt.els.length, tita: !!st.tita, section: st.section || null, shadowRoots: roots().length - 1 } : null,
      recording: !!S, skeleton: skeleton() });
  }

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
    if (msg?.type === 'pause') { paused = true; forced = false; if (S) end('paused'); else if (IS_TOP) ui.toast('Mock Tracker paused', 'warn'); reply({ ok: true }); }
    else if (msg?.type === 'resume') { paused = false; forced = true; seenOk = 0; if (IS_TOP) ui.toast('Mock Tracker is on: recording starts when a question appears', 'ok'); reply({ ok: true }); }
    else if (msg?.type === 'saved' && IS_TOP) { ui.toast(msg.text, msg.ok === false ? 'warn' : 'ok'); }
    else if (msg?.type === 'sharedLabel') { if (msg.text) shared = { text: msg.text, num: msg.num, section: msg.section, at: Date.now() }; }
    else if (msg?.type === 'diagnose') { sendDiag('manual: owner says this page is not recording correctly'); reply({ ok: true }); }
    else if (msg?.type === 'status') { reply({ recording: !!S, sid: S?.sid, section: S?.section, questions: S?.qs.size || 0, adapter: AD.id }); }
    else if (msg?.type === 'captureReview') {
      const items = captureReview();
      if (items.length) send({ type: 'review', platform: host, mock: (AD.mock ? txt(q1(AD.mock)) : '') || document.title.slice(0, 80), section: findSection(), exam: inferExam(findSection()), items });
      reply({ ok: true, items: items.length });
    }
    return false;
  });
})();
