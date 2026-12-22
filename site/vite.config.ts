import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import { visualizer } from 'rollup-plugin-visualizer';

// Builds the website into ../web (served by GitHub Pages and copied to claude.ai). web/codec, web/*.js helpers stay.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), ...(process.env.VIZ ? [visualizer({ filename: '/tmp/viz.json', template: 'raw-data', gzipSize: true })] : [])],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  build: process.env.SPLIT ? { outDir: '/tmp/split-out', emptyOutDir: true, rollupOptions: { output: { manualChunks: (id: string) => { const a = id.match(/@animate-ui\/react\/dist\/([^/]+\/[^/]+)/); if (a) return 'aui-' + a[1].replace(/\//g, '_'); const m = id.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/); return m ? 'pkg-' + m[1].replace('/', '_') : undefined; } } } } : { outDir: '../web', emptyOutDir: false, assetsDir: 'assets', target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 900 },
});
