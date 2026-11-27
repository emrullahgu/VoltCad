import { defineConfig } from 'vite';
// base './' : hem GitHub Pages alt dizininde hem Electron app:// protokolünde çalışır
export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  optimizeDeps: { exclude: ['@mlightcad/libredwg-web'] },
});
