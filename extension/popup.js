const $ = (id) => document.getElementById(id);
async function refresh() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const st = await chrome.runtime.sendMessage({ type: 'popupStatus', tabId: tab?.id }).catch(() => null);
  const box = $('status'); box.className = 's';
  if (!st) { box.textContent = 'Extension is starting…'; return; }
  if (st.guarded) { box.className = 's grd'; box.textContent = 'Exam guard: this looks like a real proctored exam. Nothing is recorded here.'; }
  else if (st.recording.length) { box.className = 's rec'; box.textContent = `Recording${st.recording[0].section ? ' ' + st.recording[0].section : ''} — everything is being saved.`; }
  else box.textContent = 'Not recording this tab. Recording starts by itself when a mock question appears.';
  if (st.pending) box.textContent += ` (${st.pending} image(s) being saved)`;
  const ul = $('recent'); ul.textContent = '';
  for (const r of st.recent) { const li = document.createElement('li'); li.textContent = r.file.split('/').pop(); ul.appendChild(li); }
  if (!st.recent.length) { const li = document.createElement('li'); li.textContent = 'Nothing yet'; ul.appendChild(li); }
}
$('toggle').onclick = async () => { const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); await chrome.tabs.sendMessage(tab.id, { type: 'toggle' }).catch(() => {}); setTimeout(refresh, 800); };
$('review').onclick = async () => { const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); await chrome.tabs.sendMessage(tab.id, { type: 'captureReview' }).catch(() => {}); $('status').textContent = 'Review captured — saving a review image…'; setTimeout(refresh, 1500); };
$('folder').onclick = () => chrome.downloads.showDefaultFolder();
refresh(); setInterval(refresh, 2000);
