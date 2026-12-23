import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  build: {
    rolldownOptions: {
      output: {
        // The spreadsheet library (about 450 KB) is used by many lazy screens, so the bundler hoisted it into a shared chunk that the
        // first page also loaded (audit R-11, 2026-12-23: a 160 KB gzip chunk on every cold open). Its own chunk means only a screen
        // that imports it pays for it.
        advancedChunks: { groups: [{ name: 'xlsx', test: /node_modules[\\/]xlsx[\\/]/ }] }
      }
    }
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // Disable service worker in dev mode — only active in production builds
      devOptions: {
        enabled: false
      },
      includeAssets: ['favicon.png', 'logo.png'],
      workbox: {
        // registerType: 'autoUpdate' only controls how the client *asks* for an
        // update — without these, a new worker still waits for every tab on the
        // old one to close before it activates, which is what actually made a
        // fresh deploy take two or three refreshes to show up. skipWaiting +
        // clientsClaim let it take over as soon as it installs, so the
        // controllerchange handler in src/main.tsx fires (and reloads) on its own.
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // Page loads come from the server first (2026-10-18). They used to be
        // answered from the precached index.html — the build the worker saved
        // last time — so the first visit after every deploy ran the old build,
        // the new worker took over a second later and src/main.tsx reloaded the
        // whole site: staff saw it load, then load again. Now a visit gets the
        // current build straight away; the saved copy is only used offline or
        // when the server takes longer than 4s.
        navigateFallback: null,
        globIgnores: ['**/index.html'],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api'),
            handler: 'NetworkOnly'
          },
          {
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'pages',
              networkTimeoutSeconds: 4,
              expiration: { maxEntries: 20 }
            }
          }
        ]
      },
      manifest: {
        name: 'Easy Stones',
        short_name: 'Easy Stones',
        description: 'Premium Stone Inventory & Sales',
        theme_color: '#000000',
        background_color: '#000000',
        icons: [
          {
            src: 'logo.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: 'logo.png',
            sizes: '512x512',
            type: 'image/png'
          }
        ]
      }
    })
  ],
  server: {
    allowedHosts: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
        secure: false,
      },
      '/socket.io': {
        target: 'http://localhost:3001',
        ws: true,
        changeOrigin: true,
        secure: false,
      },
      '/uploads': {
        target: 'http://localhost:3001',
        changeOrigin: true,
        secure: false,
      }
    },
  },
  // Pure logic and backend tests use node; React suites opt into jsdom with
  // their @vitest-environment directive. Browser journeys use Playwright.
  test: {
    include: ['src/**/*.test.{js,ts,tsx}', 'scripts/**/*.test.ts', 'mobile/src/**/*.test.ts'],
    // Tests on an in-memory Postgres (PGlite) apply every migration in beforeEach; with 40+ migrations that passes the
    // default 10 s hook limit when files run side by side (2026-11-26: 23 false failures in the receipts suites).
    hookTimeout: 60_000,
    testTimeout: 60_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}', 'server.ts'],
      exclude: ['**/*.test.{ts,tsx}', '**/*.d.ts', '**/testing/**'],
      reporter: ['text-summary', 'html', 'json-summary', 'lcov'],
      reportsDirectory: './coverage',
      // Floors just below the measured 2026-11-05 baseline; untested runtime
      // source stays in the denominator rather than being hidden by imports.
      thresholds: { statements: 61, branches: 55, functions: 57, lines: 62 }
    },
    // Node 25+ has its own localStorage / sessionStorage, empty without a
    // --localstorage-file, and it hides jsdom's: every test that touches
    // storage failed on Node 26 (fine on Render's Node 24). Turned off where
    // the flag exists, so tests get jsdom's on any Node.
    execArgv: process.allowedNodeEnvironmentFlags.has('--experimental-webstorage') ? ['--no-experimental-webstorage'] : []
  }
})
