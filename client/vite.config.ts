import react from '@vitejs/plugin-react'
import { createReadStream, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { defineConfig, loadEnv, type Plugin } from 'vite'

/**
 * Serves MediaPipe's WebAssembly runtime (for gesture reactions in live classes) from this site at
 * /mediapipe/, straight from node_modules, so it always matches the installed library and no CDN
 * is needed. The model file itself lives in public/mediapipe/.
 */
function mediapipeWasm(): Plugin {
  const wasmDir = join(dirname(createRequire(import.meta.url).resolve('@mediapipe/tasks-vision')), 'wasm')
  const files = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']
  const typeOf = (file: string) => (file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript')
  return {
    name: 'mediapipe-wasm',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const file = files.find((name) => request.url?.split('?')[0] === `/mediapipe/${name}`)
        if (!file) return next()
        response.setHeader('Content-Type', typeOf(file))
        createReadStream(join(wasmDir, file)).pipe(response)
      })
    },
    generateBundle() {
      for (const file of files) {
        this.emitFile({ type: 'asset', fileName: `mediapipe/${file}`, source: readFileSync(join(wasmDir, file)) })
      }
    },
  }
}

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
    plugins: [react(), mediapipeWasm()],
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
