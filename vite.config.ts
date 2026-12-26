import { cpSync, mkdirSync } from 'node:fs';
import { defineConfig } from 'vite';

// libarchive.js needs its worker and wasm as plain files next to each other
const vendor = () => ({ name: 'vendor', buildStart() { mkdirSync('public/vendor', { recursive: true }); for (const f of ['worker-bundle.js', 'libarchive.wasm']) cpSync(`node_modules/libarchive.js/dist/${f}`, `public/vendor/${f}`); } });
export default defineConfig({ base: './', plugins: [vendor()], build: { target: 'es2022', chunkSizeWarningLimit: 1200 }, test: { include: ['tests/*.test.ts'] } } as any);
