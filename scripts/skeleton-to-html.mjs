// Rebuilds a static HTML page from a diagnostics page outline (no question text), so site
// adapters can be tested against the real page structure. Usage: node scripts/skeleton-to-html.mjs outline.json > page.html
import fs from 'node:fs';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const VOID = new Set(['input', 'img', 'br', 'hr']);
export function skeletonToHtml(node) {
  if (!node || !node.t) return '';
  const t = /^[a-z][a-z0-9-]*$/.test(node.t) ? node.t : 'div';
  let attrs = '';
  if (node.id) attrs += ` id="${esc(node.id)}"`;
  if (node.c) attrs += ` class="${esc(node.c)}"`;
  for (const [k, v] of Object.entries(node.a || {})) attrs += ` ${esc(k)}="${esc(v)}"`;
  if (t === 'input' && node.checked) attrs += ' checked';
  if (t === 'canvas' && node.canvas) { const [w, h] = node.canvas.split('x'); attrs += ` width="${+w || 0}" height="${+h || 0}"`; }
  const text = node.x ? esc(/^\[\d+ chars\]$/.test(node.x) ? 'x'.repeat(Math.min(400, +node.x.match(/\d+/)[0])) : node.x) : '';
  if (VOID.has(t)) return `<${t}${attrs}>`;
  const kids = (node.k || []).map(skeletonToHtml).join('');
  if (node.shadow) return `<${t}${attrs} data-had-shadow>${text}${kids}</${t}>`; // shadow content is flattened into the light DOM
  return `<${t}${attrs}>${text}${kids}</${t}>`;
}
if (process.argv[2]) {
  const j = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  process.stdout.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(j.title || 'outline')}</title></head>${skeletonToHtml(j.skeleton)}</html>`);
}
