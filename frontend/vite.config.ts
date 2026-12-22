import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const parsedPort = Number(process.env.VITE_PORT)
const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 5173
const apiProxyTarget = process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8000'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port,
    strictPort: true,
    proxy: {
      '/api': {
        target: apiProxyTarget,
        changeOrigin: false,
      },
    },
  },
})
