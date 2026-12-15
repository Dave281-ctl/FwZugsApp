import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [svelte()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3000', ws: true },
      '/ical': 'http://127.0.0.1:3000',
      '/icons': 'http://127.0.0.1:3000',
      '/manifest.webmanifest': 'http://127.0.0.1:3000',
    },
  },
  build: {
    // The server delivers the web app from apps/server/public
    outDir: '../server/public',
    emptyOutDir: true,
  },
});
