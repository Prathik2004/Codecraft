import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

function port(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === '') return fallback
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`${name} must be a port number between 1 and 65535`)
  }
  return parsed
}

export default defineConfig(({ mode }) => {
  // Ports come from client/.env (see client/.env.example).
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const frontendPort = port(env.VITE_FRONTEND_PORT, 5173, 'VITE_FRONTEND_PORT')
  const backendPort = port(env.VITE_BACKEND_PORT, 3000, 'VITE_BACKEND_PORT')

  return {
    plugins: [react()],
    server: {
      host: '127.0.0.1',
      port: frontendPort,
      strictPort: true,
      proxy: {
        '/api': {
          target: `http://127.0.0.1:${backendPort}`,
          changeOrigin: true,
        },
        // Live classes: WebRTC signaling runs over a WebSocket on the API.
        '/socket.io': {
          target: `http://127.0.0.1:${backendPort}`,
          changeOrigin: true,
          ws: true,
        },
      },
    },
  }
})
