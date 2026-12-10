// Copies the shared codec into the extension (Chrome can't load files outside the extension folder).
import fs from 'node:fs';
const src = new URL('../codec/', import.meta.url), dst = new URL('../extension/codec/', import.meta.url);
fs.mkdirSync(dst, { recursive: true });
for (const f of ['mtpng.js', 'metrics.js', 'events.js']) fs.copyFileSync(new URL(f, src), new URL(f, dst));
console.log('codec synced to extension/codec');
