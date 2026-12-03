import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Analytics } from '@vercel/analytics/react';
import '@fontsource-variable/instrument-sans';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import './index.css';
import App from './App.tsx';
import { appearance } from './utils/theme';
import { ErrorBoundary } from './components/ErrorBoundary';
import { initErrorCapture } from './services/errorCapture';
import { reportStaleChartOpen } from './services/chartOpenWatch';
import { registerServiceWorker } from './services/serviceWorkerRegistration';
import { auth } from './firebase';
import { initBarstockCore } from './lib/barstockCore';
import { AuthProvider } from './contexts/AuthContext';
import { StorageProvider } from './contexts/StorageContext';
import { SwitchedMirrorProvider } from './contexts/MirrorContext';
import { RenderSwitchProvider } from './contexts/RenderSwitchProvider';
import { UserProfileProvider } from './contexts/UserProfileContext';
import { ReaderPublisherProvider } from './contexts/ReaderPublisherProvider';
import { GroupsProvider } from './contexts/GroupsContext';
import { SetlistProvider } from './contexts/SetlistContext';
import { SongwriterProvider } from './contexts/SongwriterContext';
import { GrooveSyncProvider } from './contexts/GrooveSyncContext';
import { SongAnnotationsProvider } from './contexts/SongAnnotationsProvider';

// Polyfill for URL.parse() - needed for Safari 17 and older browsers.
// pdfjs-dist 5.x uses URL.parse() which was only added in Safari 18 (Sept 2024).
// If this causes issues, we could instead downgrade to react-pdf 9.x / pdfjs-dist 4.x.
if (typeof URL.parse !== 'function') {
  (URL as typeof URL & { parse: typeof URL.parse }).parse = function (
    url: string | URL,
    base?: string | URL
  ): URL | null {
    try {
      return new URL(url, base);
    } catch {
      return null;
    }
  };
}

// Paint the theme before React mounts (#268 phase 2), from the appearance this
// device stored in Settings (#563: localStorage, never the profile), so the first
// paint is already right. Missing or bad resolves to Paper (`data-theme="light"`).
// Under System it also starts following the OS appearance live.
appearance.start();

// Error capture (#289): uncaught errors / rejections / boundary catches →
// POST /api/client-errors → Firestore clientErrors. Auth getters are injected
// so errorCapture.ts never imports firebase.ts (same pattern as the telemetry
// sink). Also flushes any reports queued offline on a previous visit.
initErrorCapture({
  getUid: () => auth.currentUser?.uid ?? null,
  getIdToken: async () => (await auth.currentUser?.getIdToken()) ?? null,
});
// Service worker (#256 offline shell, #359): registered by the app, after error
// capture is installed, so a refused registration is reported by name.
registerServiceWorker();
// A chart that was still opening when the last visit ended (tab closed,
// reloaded, or hung) left a breadcrumb. Reported once auth has settled so the
// report carries the uid, or after 5s if it never does.
void (async () => {
  try {
    await Promise.race([auth.authStateReady(), new Promise((resolve) => setTimeout(resolve, 5000))]);
  } catch {
    /* Report without the uid rather than not at all. */
  }
  reportStaleChartOpen();
})();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

// Warm the Rust chart engine (barstock-core). Fire-and-forget: until it's ready,
// chart parsing falls back to the TS parser. See #30.
initBarstockCore();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
        <StorageProvider>
        <RenderSwitchProvider>
        <SwitchedMirrorProvider>
        <UserProfileProvider>
        <ReaderPublisherProvider>
          <GroupsProvider>
            <SetlistProvider>
              <SongwriterProvider>
                <GrooveSyncProvider>
                  <SongAnnotationsProvider>
                    <QueryClientProvider client={queryClient}>
                      <App />
                      <Analytics />
                    </QueryClientProvider>
                  </SongAnnotationsProvider>
                </GrooveSyncProvider>
              </SongwriterProvider>
            </SetlistProvider>
          </GroupsProvider>
        </ReaderPublisherProvider>
        </UserProfileProvider>
        </SwitchedMirrorProvider>
        </RenderSwitchProvider>
        </StorageProvider>
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>
);
