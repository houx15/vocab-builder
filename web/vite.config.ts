/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const API = process.env.VB_API ?? 'http://localhost:8080'

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
