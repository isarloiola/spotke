import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// HTTPS local (certificado gerado por scripts/gen-dev-cert.mjs) para o player acompanhar o web.
const keyPath = resolve(__dirname, '../../certs/dev-key.pem');
const certPath = resolve(__dirname, '../../certs/dev-cert.pem');
const httpsConfig =
  existsSync(keyPath) && existsSync(certPath)
    ? { key: readFileSync(keyPath), cert: readFileSync(certPath) }
    : undefined;

export default defineConfig({
  server: { https: httpsConfig },
  preview: { https: httpsConfig },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom'],
          'audio-engine': ['@spotke/audio-engine'],
          'package-tools': ['@spotke/shared'],
        },
      },
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Spotkê — Player do Bar',
        short_name: 'Spotkê Player',
        description: 'Player de karaokê offline-first para TVs de bares e restaurantes.',
        lang: 'pt-BR',
        start_url: '/',
        display: 'fullscreen',
        orientation: 'landscape',
        theme_color: '#09090b',
        background_color: '#09090b',
        icons: [
          {
            src: '/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,wasm}'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
});
