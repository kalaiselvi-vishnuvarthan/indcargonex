import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiTarget = (env.VITE_API_URL || 'http://127.0.0.1:8001').replace(/\/+$/, '')

  return {
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined
            if (
              id.includes('three') ||
              id.includes('@react-three') ||
              id.includes('three-stdlib')
            ) {
              return 'vendor-three'
            }
            if (id.includes('html5-qrcode')) {
              return 'vendor-qr'
            }
            if (id.includes('lucide-react')) {
              return 'vendor-icons'
            }
            if (id.includes('react-dom') || id.includes(`${'/'}react${'/'}`) || id.includes('\\react\\')) {
              return 'vendor-react'
            }
            return undefined
          },
        },
      },
    },
    server: {
      host: true,
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true,
        },
      },
    },
  }
})
