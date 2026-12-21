// Reads a question's wording and answer options from the page copy saved in a question picture
// (`html.question`, SPEC §12). Pure string work (no DOM), so it runs in the browser, the extension and Node.
// Today it knows GMAT Club's markup: fieldset.gc-q-question[data-question=N] > .gc-q-prompt, .gc-q-option-text.

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', mdash: '—', ndash: '–', hellip: '…' };
export function htmlText(h) {
  return String(h || '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m))
    .replace(/[\u200b\u00a0]/g, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

/** The element that starts at `start` (an index of '<tag'), up to its matching close tag. */
function element(h, start) {
  const tag = (h.slice(start + 1).match(/^[a-z0-9]+/i) || [])[0]; if (!tag) return '';
  const re = new RegExp(`<(/?)${tag}\\b[^>]*?(/?)>`, 'gi'); re.lastIndex = start; let depth = 0, m;
  while ((m = re.exec(h))) { if (m[2]) continue; depth += m[1] ? -1 : 1; if (!depth) return h.slice(start, re.lastIndex); }
  return h.slice(start);
}
const byClass = (h, cls) => { const out = []; const re = new RegExp(`<[a-z0-9]+\\b[^>]*\\bclass="[^"]*\\b${cls}\\b[^"]*"[^>]*>`, 'gi'); let m; while ((m = re.exec(h))) { out.push(element(h, m.index)); re.lastIndex = m.index + out[out.length - 1].length || re.lastIndex; } return out; };

/** {prompt, options} of question `n` (1-based, from the title's " · Q<n>"), or of the active one; null when the copy has none. */
export function promptFromStencil(html, n = null) {
  const h = String(html || ''); if (!h.includes('gc-q-question')) return null;
  const qs = byClass(h, 'gc-q-question');
  const pick = (n != null && qs.find((x) => new RegExp(`^<[^>]*data-question="${n}"`).test(x))) || qs.find((x) => /^<[^>]*class="[^"]*\bgc-q-active\b/.test(x)) || (qs.length === 1 ? qs[0] : null);
  if (!pick) return null;
  const prompt = htmlText(byClass(pick, 'gc-q-prompt')[0] || '').slice(0, 2000);
  const options = byClass(pick, 'gc-q-option-text').map((o) => htmlText(o).slice(0, 2000));
  return prompt ? { prompt, options } : null;
}
