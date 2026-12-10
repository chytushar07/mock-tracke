// Exam guard: never record on real proctored-exam software. Shared by content script and service worker.
(function (root) {
  const HOSTS = [
    /(^|\.)onvue\.com$/i, /(^|\.)pearsonvue\.com$/i, /(^|\.)proctoru\.com$/i, /(^|\.)examity\.com$/i,
    /(^|\.)honorlock\.com$/i, /(^|\.)proctorio\.com$/i, /(^|\.)respondus\.com$/i, /(^|\.)mettl\.com$/i,
    /(^|\.)proctortrack\.com$/i, /(^|\.)talview\.com$/i,
  ];
  const UA = [/SEB\//i, /SafeExamBrowser/i, /LockDownBrowser/i];
  function isGuarded(host, ua) {
    return HOSTS.some((r) => r.test(host || '')) || UA.some((r) => r.test(ua || ''));
  }
  root.MT_GUARD = { isGuarded, HOSTS };
})(typeof self !== 'undefined' ? self : globalThis);
