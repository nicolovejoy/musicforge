import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'
import { execSync } from 'child_process'

// Web build id (#547 telemetry gap, 2026-09-16): a rehearsal blackout on
// 09-14 left an hour of telemetry with neither uid nor name, and no way to
// tell which web build sent it — the iOS app already stamps its build in the
// user agent (MusicForge/<n>), web sent nothing. `<sha7>@<UTC minute>` is
// short (~24 chars, well under the 40-char field cap), stable for the life
// of one deploy (baked in at build time via `define`, same as __BUILD_TIME__
// below), and different across deploys even when the source is unchanged
// (Vercel sets VERCEL_GIT_COMMIT_SHA; a bare `vite build` off-Vercel falls
// back to the local HEAD sha, else 'dev' when git itself is unavailable).
function shortBuildSha(): string {
  if (process.env.VERCEL_GIT_COMMIT_SHA) return process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 7)
  try {
    return execSync('git rev-parse --short=7 HEAD', { cwd: __dirname }).toString().trim()
  } catch {
    return 'dev'
  }
}
const BUILD_ID = `${shortBuildSha()}@${new Date().toISOString().slice(0, 16)}`

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    // PWA app-shell precache (#256 offline). Scope is DELIBERATELY narrow:
    // Workbox precaches only the built app shell (JS/CSS/HTML + hashed pdf.js
    // worker + barstock-core wasm + app icons) so the SPA boots with no network.
    // It does NOT runtime-cache API, S3 PDFs, or catalog responses — those are
    // owned by the app's own Cache-API layers (pdfCacheStorage, catalogCache)
    // so the SW can never degrade the online experience. See docs/archive.md.
    VitePWA({
      // New deploys take over immediately: the fresh SW self-activates
      // (skipWaiting + clientsClaim) — no stale-shell lockout. An open tab is
      // not reloaded; it picks up the new shell on its next load.
      registerType: 'autoUpdate',
      // The app registers the worker itself (services/serviceWorkerRegistration.ts,
      // called from main.tsx) so a refused registration is caught and named
      // instead of surfacing as a bare unhandled "Rejected" (#359).
      injectRegister: null,
      // Keep the hand-authored public/manifest.json + its <link> in index.html.
      manifest: false,
      // SW only in production builds; dev + Playwright e2e run without it so
      // HMR and hermetic tests are untouched.
      devOptions: { enabled: false },
      workbox: {
        // The precache's name. Renamed 2026-12-11 from the default: a device that
        // updated during the 12-09 deploys may hold the app page under a hashed
        // asset address, and a file already in the precache is never fetched
        // again. A new name fetches the whole shell fresh; cleanupOutdatedCaches
        // below deletes the old cache. Bump the number to force that again.
        // The engine cache keeps its own name and is not fetched again.
        cacheId: 'musicforge-shell-2',
        globPatterns: ['**/*.{js,css,html,mjs,wasm}'],
        // App icons + manifest so an installed PWA opens offline. Big decorative
        // background JPGs (public/images, ~16MB) are intentionally NOT precached.
        // The LilyPond engine (public/engine/, ~31MB, assembled by
        // scripts/lilypond-engine/fetch-engine.mjs) is never precached: it is
        // fetched only by the engine worker, and its two binaries exceed the
        // 6MiB limit below. It is runtime-cached instead (runtimeCaching below).
        globIgnores: ['**/images/**', '**/og.png', 'engine/**'],
        // The LilyPond engine (#834): CacheFirst in its own cache, so a second
        // visit and an offline engrave load it from the SW. Safe because every
        // path is versioned (/engine/lilypond/<build>/). Covers the JavaScript
        // (worker.mjs, runtime.mjs, lilypond.mjs: a module import is served
        // offline only by the SW) and the page-start include, not just the
        // binaries. A dedicated worker's fetches go through this SW.
        // docs/superpowers/specs/2026-10-31-lilypond-engine-hosting.md.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/engine/lilypond/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'musicforge-engine-v1',
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 60, maxAgeSeconds: 365 * 24 * 3600 },
            },
          },
        ],
        // pdf.js worker (~1MB) and barstock-core wasm exceed the 2MiB default.
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        // Client-side routes (/setlist/:id, /song/:slug …) resolve to the shell
        // offline; never hand HTML to API / PDF / internal cache-key requests,
        // nor to /engine/: the source-offer page must stay reachable and a
        // missing engine file must stay a 404 (as vercel.json does, #834).
        // Nor to /assets/: a missing hashed build file is a 404 there too.
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/generated\//, /^\/pdf\//, /^\/__/, /^\/engine\//, /^\/assets\//],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
      },
    }),
  ],
  build: {
    rollupOptions: {
      // Two shells, one app: how-it-works.html is index.html with
      // page-specific link-preview tags, served at /how-it-works by a
      // vercel.json rewrite so scrapers (which never run the SPA) see a
      // page-specific card. Same entry script, same bundle.
      // The Gate C soak page (render on device, Task 3.6) is its own small
      // entry at /engine/soak.html: the engine client, no app.
      input: {
        index: path.resolve(__dirname, 'index.html'),
        'how-it-works': path.resolve(__dirname, 'how-it-works.html'),
        'engine-soak': path.resolve(__dirname, 'engine/soak.html'),
        // The book spike (#1014), the same kind of page; it goes when the spike is answered.
        'engine-book-spike': path.resolve(__dirname, 'engine/book-spike.html'),
        // The melody spike (#1105), the same kind of page; it goes when the spike is answered.
        'engine-melody-spike': path.resolve(__dirname, 'engine/melody-spike.html'),
        // The status bar probes (public issue 111): four static pages, one per status bar style, each added to an
        // iPad's Home Screen to see which shows no blurred band. They go when the question is answered.
        'engine-status-bar-probe-a': path.resolve(__dirname, 'engine/status-bar-probe-a.html'),
        'engine-status-bar-probe-b': path.resolve(__dirname, 'engine/status-bar-probe-b.html'),
        'engine-status-bar-probe-c': path.resolve(__dirname, 'engine/status-bar-probe-c.html'),
        'engine-status-bar-probe-d': path.resolve(__dirname, 'engine/status-bar-probe-d.html'),
        // E is A plus a web app manifest (public/status-bar-probe-e.webmanifest), as the app has.
        'engine-status-bar-probe-e': path.resolve(__dirname, 'engine/status-bar-probe-e.html'),
        // F has the app's shell and three switches for what the chart viewer does on open.
        'engine-status-bar-probe-f': path.resolve(__dirname, 'engine/status-bar-probe-f.html'),
      },
    },
  },
  define: {
    __BUILD_TIME__: JSON.stringify(
      new Date().toLocaleString('en-US', {
        timeZone: 'America/Los_Angeles',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).replace(',', '')
    ),
    __BUILD_ID__: JSON.stringify(BUILD_ID),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    // Port agreement 2026-08-12 (recorded in ~/src/.handoff): 5173/5174 belong
    // to split-recording's Vite; musicforge pins 5180. strictPort so a taken
    // port fails loudly instead of silently landing on someone else's server.
    port: 5180,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'https://musicforge.fly.dev',
        changeOrigin: true,
        secure: true,
      },
      '/pdf': {
        target: 'https://musicforge.fly.dev',
        changeOrigin: true,
        secure: true,
      },
    },
  },
})
