import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        // Docker Compose sets VITE_API_BASE=http://backend:8000; locally the backend is on 8000.
        target: process.env.VITE_API_BASE ?? 'http://localhost:8000',
        changeOrigin: true,
        ws: true,
      },
    },
  },
})
