/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Base is a property of the DEPLOY: web '/', PR preview '/pr/<n>/' (VITE_BASE), shells './'. It must be ABSOLUTE
// wherever a nested route is served: the SPA fallback hands index.html to every path, so a relative `./assets/` at
// `/watch/<token>` is refused as text/html (white page). Previews can't serve `/watch/:token` (fallback returns root).
const base = process.env.VITE_BASE || (process.env.VITE_NATIVE_BUILD ? './' : '/')

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base,
  // Must not outrun the iOS deployment target (16.4): WKWebView's engine is the OS version. Pinned (today it equals
  // Vite's `baseline-widely-available`) so a Vite bump cannot move it. Syntax only: no API is polyfilled.
  // cssTarget stays lower: Safari before 16.4 and WebView before 104 cannot read `@media (width >= …)`.
  build: {
    target: ['safari16.4', 'ios16.4', 'chrome111', 'edge111', 'firefox114'],
    // captcha.html is its own page; the shells frame the live site's copy (docs/captcha.md).
    rolldownOptions: { input: process.env.VITE_NATIVE_BUILD ? ['index.html'] : ['index.html', 'captcha.html'] },
    cssTarget: ['safari15.4', 'ios15.4', 'chrome111', 'edge111', 'firefox114'],
  },
  // jsdom boot dominated the suite's wall time, so only component suites (.tsx)
  // pay for it; a .ts suite that needs a DOM opts in with a
  // `// @vitest-environment jsdom` docblock.
  test: {
    globals: true,
    setupFiles: './src/test/setup.ts',
    // Property tests run 2-4x slower on CI runners than the 5s default allows.
    testTimeout: 15000,
    projects: [
      { extends: true, test: { name: 'unit', environment: 'node', isolate: false, include: ['src/**/*.{test,spec}.ts'] } },
      { extends: true, test: { name: 'dom', environment: 'jsdom', setupFiles: ['./src/test/setup.ts', './src/test/setup.dom.ts'], include: ['src/**/*.{test,spec}.tsx'] } },
    ],
  },
})
