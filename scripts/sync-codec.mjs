// Copies the shared codec into the extension and the website (each must be self-contained).
import fs from 'node:fs';
const src = new URL('../codec/', import.meta.url);
for (const [dir, files] of [['../extension/codec/', ['mtpng.js', 'metrics.js', 'events.js']], ['../web/codec/', ['mtpng.js', 'metrics.js', 'events.js', 'history.js', 'score.js', 'stencil.js']]]) {
  const dst = new URL(dir, import.meta.url); fs.mkdirSync(dst, { recursive: true });
  for (const f of files) fs.copyFileSync(new URL(f, src), new URL(f, dst));
}
// bundled copy of the site adapters (used until the daily fetch succeeds)
const cfg = JSON.parse(fs.readFileSync(new URL('../extension/adapters.json', import.meta.url), 'utf8'));
for (const a of cfg.adapters) for (const h of a.hosts) new RegExp(h); // fail loudly on a bad regex
fs.writeFileSync(new URL('../extension/adapters.js', import.meta.url), `// GENERATED from adapters.json by scripts/sync-codec.mjs — edit adapters.json instead.\nself.MT_BUNDLED_CONFIG = ${JSON.stringify(cfg)};\n`);
console.log('codec synced to extension/codec and web/codec; adapters.js generated');
