import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'

const serverDirectory = fileURLToPath(new URL('../server', import.meta.url))

export default defineConfig(({ mode }) => {
  const serverEnv = loadEnv(mode, serverDirectory, '')
  const apiPort = Number(serverEnv.PORT || 3000)

  return {
    envDir: serverDirectory,
    plugins: [react()],
    server: {
      host: '127.0.0.1',
      proxy: {
        '/api': {
          target: `http://127.0.0.1:${apiPort}`,
          changeOrigin: true,
        },
      },
    },
  }
})
