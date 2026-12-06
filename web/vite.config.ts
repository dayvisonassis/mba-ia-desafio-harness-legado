import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// A porta vem do web/.env (WEB_PORT), que ./balcao up gera por cópia; sem ele, 5173 como antes.
// strictPort: se a porta estiver ocupada, o Vite falha em vez de pular para outra que a API
// (CORS) e o resumo da subida não conhecem.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [react()],
    server: {
      port: Number(env.WEB_PORT) || 5173,
      strictPort: true,
    },
  }
})
