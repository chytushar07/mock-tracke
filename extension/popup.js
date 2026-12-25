const $ = (id) => document.getElementById(id);
const li = (ul, text) => { const e = document.createElement('li'); e.textContent = text; ul.appendChild(e); };
let tab = null, st = null, formOpen = false;
async function refresh() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  st = await chrome.runtime.sendMessage({ type: 'popupStatus', tabId: tab?.id }).catch(() => null);
  const box = $('status'); box.className = 's'; $('allow').hidden = true;
  if (!st) { box.textContent = 'Starting…'; return; }
  $('start').disabled = !st.paused; $('pause').disabled = st.paused;
  if (st.paused) { box.className = 's off'; box.textContent = '⏸ Paused. Nothing is being recorded.'; }
  else if (st.guard?.level === 'hard') { box.className = 's grd'; box.textContent = `Never records here: ${st.guard.host} is real exam software.`; }
  else if (st.guard?.level === 'soft') { box.className = 's grd'; box.textContent = `Waiting: ${st.guard.host} also runs real exams.`; $('allow').hidden = false; }
  else if (st.recording.length) { box.className = 's rec'; box.textContent = `● Recording ${st.recording[0].section || ''} now.`; }
  else { box.className = 's rec'; box.textContent = '▶ On. Recording starts when a question appears.'; }
  const w = $('warn'); w.hidden = !st.warnings.length; w.textContent = st.warnings.map((x) => x.msg).slice(-1).join(' ');
  const ul = $('recent'); ul.textContent = ''; for (const r of st.recent) li(ul, r.file.split('/').pop()); if (!st.recent.length) li(ul, 'Nothing yet');
  const lg = $('log'); lg.textContent = ''; for (const e of st.log) li(lg, `${new Date(e.at).toLocaleTimeString()} · ${e.msg}`); if (!st.log.length) li(lg, 'Nothing yet');
  const dv = st.drive || {};
  if (!formOpen) {
    $('driveform').hidden = !!dv.person; $('dchange').hidden = !dv.person;
    $('drivestate').textContent = !dv.person ? 'Google Drive backup is off. Choose who is recording:'
      : `☁ Backing up to ${dv.person}'s Google Drive` + (dv.waiting ? ` · ${dv.waiting} file(s) waiting` : ' · all sent') + (dv.last?.error ? ` · last try failed (${dv.last.error}); retrying every 5 min` : '');
  }
  $('saveskipped').textContent = `Save skipped sections (${st.skippedKept || 0})`; $('saveskipped').disabled = !st.skippedKept;
  $('meta').textContent = `Version ${chrome.runtime.getManifest().version} · site settings v${st.cfgVersion ?? '?'}`;
}
const toTab = (msg) => chrome.tabs.sendMessage(tab.id, msg).catch(() => {});
$('start').onclick = async () => { await chrome.runtime.sendMessage({ type: 'setPaused', value: false }); refresh(); };
$('pause').onclick = async () => { await chrome.runtime.sendMessage({ type: 'setPaused', value: true }); refresh(); };
$('allow').onclick = async () => { await chrome.runtime.sendMessage({ type: 'allowSite', host: st.guard.host, tabId: tab.id }); setTimeout(refresh, 800); };
$('review').onclick = async () => { await toTab({ type: 'captureReview' }); $('status').textContent = 'Answers saved from this page.'; };
$('diag').onclick = async () => { await toTab({ type: 'diagnose' }); $('status').textContent = 'Page layout saved. Send it from the website (Health → Report on GitHub).'; };
$('saveskipped').onclick = async () => { const r = await chrome.runtime.sendMessage({ type: 'saveSkipped' }); $('meta').textContent = `Saved ${r?.count ?? 0} skipped section(s).`; };
$('resave').onclick = async () => { const r = await chrome.runtime.sendMessage({ type: 'resave' }); $('meta').textContent = `Saved ${r?.count ?? 0} image(s) again.`; };
$('folder').onclick = () => chrome.downloads.showDefaultFolder();
$('dchange').onclick = () => { formOpen = true; $('driveform').hidden = false; $('dchange').hidden = true; $('drivestate').textContent = 'Who is recording on this computer?'; };
$('dsave').onclick = async () => {
  $('drivestate').textContent = 'Checking…';
  const r = await chrome.runtime.sendMessage({ type: 'driveSetup', person: $('dperson').value, code: $('dcode').value });
  if (r?.ok) { formOpen = false; $('dcode').value = ''; refresh(); } else $('drivestate').textContent = (r?.error || 'Could not reach Google Drive') + '. Try again.';
};
$('copylog').onclick = async () => {
  const r = await chrome.runtime.sendMessage({ type: 'fullLog' });
  const text = [`Mock Tracker ${r.version} · Drive: ${r.drive.person || 'off'}, ${r.drive.waiting} waiting${r.drive.last?.error ? ', last error ' + r.drive.last.error : ''}`, ...r.log.map((e) => `${e.at} ${(e.level || 'info').toUpperCase()} [${e.kind || ''}] ${e.msg}`)].join('\n');
  try { await navigator.clipboard.writeText(text); $('copylog').textContent = `Copied ${r.log.length} lines ✓`; } catch { $('copylog').textContent = 'Could not copy'; }
  setTimeout(() => { $('copylog').textContent = 'Copy full log (to send to Claude)'; }, 2500);
};
refresh(); setInterval(refresh, 1500);

// record-everything mode for a screen Mock Tracker doesn't know (SPEC §15)
$('rawnow').onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const r = tab ? await chrome.tabs.sendMessage(tab.id, { type: 'rawNow' }).catch(() => null) : null;
  $('rawnow').textContent = r?.ok ? 'Recording everything on this tab ✓' : 'Not on this page (blocked site, or reload the page first)';
};
// the cheering cat on practice pages (on unless switched off here)
chrome.storage.local.get('cheerOff', (v) => { $('cheer').checked = !v?.cheerOff; });
$('cheer').onchange = () => chrome.storage.local.set({ cheerOff: !$('cheer').checked });
// the pace warning on GMAT questions (on unless switched off here)
chrome.storage.local.get('paceOff', (v) => { $('pace').checked = !v?.paceOff; });
$('pace').onchange = () => chrome.storage.local.set({ paceOff: !$('pace').checked });
