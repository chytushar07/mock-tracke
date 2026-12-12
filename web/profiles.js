// Who is using this dashboard. Keeps each person's history, folder, settings and Drive backup apart.
// NOTE: this site is public, so the passcodes prevent mix-ups between people sharing a computer; they are not security.
// Only SHA-256('mocktracker:<name lowercase>:<passcode>') is stored here.
export const PROFILES = [
  { name: 'Siddhi', hash: 'ac102e70607509cec8dcf3f99b304b3f8be96860b087686b7e254d89e82f3685' },
  { name: 'Tushar', hash: '8259578c58cf0703c13e78699937281b98e596c756fa51b7427d45fe4a637976' },
];
const KEY = 'mt-profile';
const hex = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
export function currentProfile() { try { const p = JSON.parse(localStorage.getItem(KEY) || 'null'); return PROFILES.some((x) => x.name === p?.name) ? p.name : null; } catch { return null; } }
export function logout() { try { localStorage.removeItem(KEY); } catch { /* ignore */ } }
export async function checkPasscode(name, code) {
  const p = PROFILES.find((x) => x.name === name);
  if (!p || (await hex(`mocktracker:${name.toLowerCase()}:${String(code).trim()}`)) !== p.hash) return false;
  try { localStorage.setItem(KEY, JSON.stringify({ name, code: String(code).trim(), at: new Date().toISOString() })); } catch { /* ignore */ }
  return true;
}
/** Shows the "Who's studying?" screen until a valid name + passcode is entered. Resolves with the name. */
export function askProfile() {
  return new Promise((resolve) => {
    const box = document.getElementById('who'); const err = document.getElementById('who-err');
    const names = document.getElementById('who-names'); const code = document.getElementById('who-code');
    let chosen = null;
    names.textContent = '';
    for (const p of PROFILES) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = p.name; b.className = 'who-name';
      b.onclick = () => { chosen = p.name; for (const x of names.children) x.classList.toggle('on', x === b); code.focus(); };
      names.appendChild(b);
    }
    box.hidden = false;
    document.getElementById('who-form').onsubmit = async (e) => {
      e.preventDefault();
      if (!chosen) { err.textContent = 'Choose your name first.'; return; }
      if (await checkPasscode(chosen, code.value)) { box.hidden = true; resolve(chosen); }
      else { err.textContent = 'That passcode is not right for ' + chosen + '.'; code.value = ''; code.focus(); }
    };
  });
}
/** The passcode of the person signed in (kept in this browser so uploads can say who they are). */
export function currentCode() { try { return JSON.parse(localStorage.getItem(KEY) || 'null')?.code || ''; } catch { return ''; } }
