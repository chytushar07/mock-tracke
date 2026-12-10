const $ = (id) => document.getElementById(id);
const li = (ul, text) => { const e = document.createElement('li'); e.textContent = text; ul.appendChild(e); };
let tab = null, st = null;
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
  $('meta').textContent = `Version ${chrome.runtime.getManifest().version} · site settings v${st.cfgVersion ?? '?'}`;
}
const toTab = (msg) => chrome.tabs.sendMessage(tab.id, msg).catch(() => {});
$('start').onclick = async () => { await chrome.runtime.sendMessage({ type: 'setPaused', value: false }); refresh(); };
$('pause').onclick = async () => { await chrome.runtime.sendMessage({ type: 'setPaused', value: true }); refresh(); };
$('allow').onclick = async () => { await chrome.runtime.sendMessage({ type: 'allowSite', host: st.guard.host, tabId: tab.id }); setTimeout(refresh, 800); };
$('review').onclick = async () => { await toTab({ type: 'captureReview' }); $('status').textContent = 'Answers saved from this page.'; };
$('diag').onclick = async () => { await toTab({ type: 'diagnose' }); $('status').textContent = 'Page layout saved. Send it from the website (Health → Report on GitHub).'; };
$('resave').onclick = async () => { const r = await chrome.runtime.sendMessage({ type: 'resave' }); $('meta').textContent = `Saved ${r?.count ?? 0} image(s) again.`; };
$('folder').onclick = () => chrome.downloads.showDefaultFolder();
refresh(); setInterval(refresh, 1500);
