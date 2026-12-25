import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
export default defineConfig({ root: here, plugins: [react()], build: { outDir: `${here}dist`, emptyOutDir: true, chunkSizeWarningLimit: 900, assetsInlineLimit: 0 },
  server: { port: 5180, proxy: { '/api': { target: 'http://127.0.0.1:4870', changeOrigin: true, configure: p => p.on('proxyReq', r => r.removeHeader('origin')) } } } });
