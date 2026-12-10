const $ = (id) => document.getElementById(id);
const li = (ul, text) => { const e = document.createElement('li'); e.textContent = text; ul.appendChild(e); };
let tab = null, st = null;
async function refresh() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  st = await chrome.runtime.sendMessage({ type: 'popupStatus', tabId: tab?.id }).catch(() => null);
  const box = $('status'); box.className = 's'; $('allow').hidden = true;
  if (!st) { box.textContent = 'Extension is starting…'; return; }
  if (st.guard?.level === 'hard') { box.className = 's grd'; box.textContent = `Exam guard: ${st.guard.host} is real exam software. It is never recorded.`; }
  else if (st.guard?.level === 'soft') { box.className = 's grd'; box.textContent = `Paused: ${st.guard.host} also runs real exams. If this is a practice test, you can allow it.`; $('allow').hidden = false; }
  else if (st.recording.length) { box.className = 's rec'; box.textContent = `● Recording${st.recording[0].section ? ' ' + st.recording[0].section : ''}: everything is being saved.`; }
  else box.textContent = 'Not recording this tab. Recording starts by itself when a mock question appears.';
  $('toggle').textContent = st.recording.length ? 'Stop recording now (Alt+Shift+M)' : 'Start recording this tab (Alt+Shift+M)';
  if (st.pending) box.textContent += ` (${st.pending} image(s) being saved)`;
  const w = $('warn'); w.hidden = !st.warnings.length; w.textContent = st.warnings.map((x) => x.msg).slice(-2).join(' ');
  const ul = $('recent'); ul.textContent = '';
  for (const r of st.recent) li(ul, r.file.split('/').pop());
  if (!st.recent.length) li(ul, 'Nothing yet');
  const lg = $('log'); lg.textContent = '';
  for (const e of st.log) li(lg, `${new Date(e.at).toLocaleString()} · ${e.msg}`);
  if (!st.log.length) li(lg, 'Nothing logged yet');
  $('meta').textContent = `Site settings v${st.cfgVersion ?? '?'} · safety copies: ${st.safetyCopies}${st.updatePending ? ' · update waiting until no section is recording' : ''}`;
}
const toTab = (msg) => chrome.tabs.sendMessage(tab.id, msg).catch(() => {});
$('toggle').onclick = async () => { await toTab({ type: 'toggle' }); setTimeout(refresh, 800); };
$('review').onclick = async () => { await toTab({ type: 'captureReview' }); $('status').textContent = 'Review captured: saving a review image…'; setTimeout(refresh, 1500); };
$('diag').onclick = async () => { await toTab({ type: 'diagnose' }); $('status').textContent = 'Page outline saved to MockTracker/diagnostics (no question text). Drop the folder into the website to report it.'; };
$('allow').onclick = async () => { await chrome.runtime.sendMessage({ type: 'allowSite', host: st.guard.host, tabId: tab.id }); setTimeout(refresh, 800); };
$('resave').onclick = async () => { const r = await chrome.runtime.sendMessage({ type: 'resave' }); $('meta').textContent = `Re-saved ${r?.count ?? 0} image(s).`; };
$('folder').onclick = () => chrome.downloads.showDefaultFolder();
refresh(); setInterval(refresh, 2000);
