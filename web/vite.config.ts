/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The Go API serves /api, session-protected /content and signed /blob (recordings).
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8080',
      '/content': 'http://localhost:8080',
      '/blob': 'http://localhost:8080',
    },
  },
  test: { environment: 'jsdom' },
})
