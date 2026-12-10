// Copies the shared codec into the extension and the website (each must be self-contained).
import fs from 'node:fs';
const src = new URL('../codec/', import.meta.url);
for (const [dir, files] of [['../extension/codec/', ['mtpng.js', 'metrics.js', 'events.js']], ['../web/codec/', ['mtpng.js', 'metrics.js', 'events.js', 'history.js']]]) {
  const dst = new URL(dir, import.meta.url); fs.mkdirSync(dst, { recursive: true });
  for (const f of files) fs.copyFileSync(new URL(f, src), new URL(f, dst));
}
console.log('codec synced to extension/codec and web/codec');
