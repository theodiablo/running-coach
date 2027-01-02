import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// The admin panel: its own site and bundle (admin.run.camboulive.solutions), never part of the app's.
// docs/admin-panel.md. The CloudFront header (infra/admin.tf) is the real policy; this meta is its backstop.
// loadEnv: the bundle reads .env files too, and the policy must name the same host.
const env = loadEnv('production', fileURLToPath(new URL('.', import.meta.url)), 'VITE_')
const supabaseOrigin = new URL(process.env.VITE_SUPABASE_URL || env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321').origin
const csp = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://run.camboulive.solutions", "font-src 'self'",
  `connect-src ${supabaseOrigin}/auth/v1/ ${supabaseOrigin}/functions/v1/admin https://api.github.com/repos/theodiablo/running-coach/`, "frame-src https://run.camboulive.solutions", "base-uri 'none'", "form-action 'none'",
].join('; ')

const cspMeta = (): Plugin => ({
  name: 'admin-csp-meta',
  apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' }],
})

export default defineConfig({
  root: 'admin',
  envDir: '..',
  base: '/',
  plugins: [react(), tailwindcss(), cspMeta()],
  server: { port: 5174, fs: { allow: ['..'] } },
  build: { outDir: '../dist-admin', emptyOutDir: true },
})
