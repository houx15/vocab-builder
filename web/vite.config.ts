/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

const API = process.env.VB_API ?? 'http://localhost:8080'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Offline (spec 10.12): the app shell is precached; content files (immutable, hashed names)
    // are cached on first use so a unit that was opened keeps working without network.
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'icons/*.png', 'art/**/*'],
      manifest: {
        name: '芽芽单词',
        short_name: '芽芽单词',
        lang: 'zh-CN',
        display: 'standalone',
        orientation: 'any',
        background_color: '#FAF7EE',
        theme_color: '#FAF7EE',
        icons: [
          { src: '/icons/yaya-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/yaya-512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/content\//, /^\/blob\//],
        globPatterns: ['**/*.{js,css,html,woff2,woff,png,svg,webp}'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        runtimeCaching: [
          {
            // hashed pack + asset files never change → cache first
            urlPattern: ({ url }) => url.pathname.startsWith('/content/') && !/^\/content\/[^/]+\/preview\//.test(url.pathname) && /\.[0-9a-f]{8,}\.[a-z0-9]+$/.test(url.pathname),
            handler: 'CacheFirst',
            // size is managed per unit by lib/prefetch.ts (200 MB, least recently used units dropped)
            options: { cacheName: 'vb-content', expiration: { maxEntries: 8000 }, cacheableResponse: { statuses: [200] } },
          },
        ],
      },
    }),
  ],
  // The Go API serves /api, session-protected /content and signed /blob (recordings).
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': API,
      '/content': API,
      '/blob': API,
    },
  },
  test: { environment: 'jsdom', exclude: ['e2e/**', 'node_modules/**'] },
})
