// Exam guard. Two tiers:
//  hard: real exam-delivery / proctoring software. Never recorded, no override, cannot be loosened remotely.
//  soft: platforms that host BOTH practice tests and real exams. Not recorded until the owner presses
//        "Record anyway" for that site in the popup (remembered per site).
// Every decision is logged (see background.js "log"), so the owner can see where and why it stopped itself.
(function (root) {
  const HARD = [
    /(^|\.)onvue\.com$/i, /(^|\.)pearsonvue\.com$/i, /(^|\.)proctoru\.com$/i, /(^|\.)examity\.com$/i,
    /(^|\.)honorlock\.com$/i, /(^|\.)proctorio\.com$/i, /(^|\.)respondus\.com$/i,
    /(^|\.)proctortrack\.com$/i, /(^|\.)talview\.com$/i, /(^|\.)examsoft\.com$/i,
  ];
  const HARD_UA = [/SEB\//i, /SafeExamBrowser/i, /LockDownBrowser/i];
  const SOFT_DEFAULT = [/(^|\.)mettl\.com$/i];
  const rx = (s) => { try { return new RegExp(s, 'i'); } catch { return null; } };
  /** @returns {{level:'hard'|'soft'|null, rule:string|null}} */
  function check(host, ua, cfg) {
    host = host || ''; ua = ua || '';
    for (const r of [...HARD, ...((cfg?.extraHardGuard || []).map(rx).filter(Boolean))]) if (r.test(host)) return { level: 'hard', rule: String(r) };
    for (const r of HARD_UA) if (r.test(ua)) return { level: 'hard', rule: 'user-agent ' + String(r) };
    for (const r of [...SOFT_DEFAULT, ...((cfg?.softGuard || []).map(rx).filter(Boolean))]) if (r.test(host)) return { level: 'soft', rule: String(r) };
    return { level: null, rule: null };
  }
  root.MT_GUARD = { check, isGuarded: (h, u, c) => check(h, u, c).level === 'hard' };
})(typeof self !== 'undefined' ? self : globalThis);
