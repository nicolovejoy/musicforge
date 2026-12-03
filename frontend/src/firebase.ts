import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  memoryLocalCache,
  connectFirestoreEmulator,
} from 'firebase/firestore';
import { getAnalytics, logEvent, isSupported as analyticsIsSupported } from 'firebase/analytics';
import { IS_E2E } from './e2e/seam';
import { resolveAuthDomain } from './authDomain';
import { setTelemetrySink } from './services/telemetry';

// Emulator-first local dev: `npm run dev:emulator` sets VITE_USE_EMULATOR=true, so
// Auth + Firestore talk to the local Firebase Emulator Suite (project
// `demo-musicforge`) instead of prod `jazz-picker`. A `demo-*` project ID never
// reaches Google servers and needs no real keys, so local setlist/user/Groove-Sync
// writes can never touch production data. Ports match firebase.json (auth 9099,
// firestore 8080). Off by default — plain `npm run dev` still uses the env config.
const USE_EMULATOR = !IS_E2E && import.meta.env.VITE_USE_EMULATOR === 'true';

// In e2e mode the real env vars are absent and no Firebase call is ever made
// (auth + profile are mocked via the seam). Use a dummy config so initializeApp
// gets defined strings. Compile-stripped in real builds — see e2e/seam.ts.
const firebaseConfig = IS_E2E
  ? {
      apiKey: 'e2e',
      authDomain: 'e2e.local',
      projectId: 'e2e',
      storageBucket: '',
      messagingSenderId: '',
      appId: 'e2e',
      measurementId: '',
    }
  : USE_EMULATOR
  ? {
      apiKey: 'demo-emulator',
      authDomain: 'localhost',
      projectId: 'demo-musicforge',
      storageBucket: '',
      messagingSenderId: '',
      appId: 'demo',
      measurementId: '',
    }
  : {
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
      // Not the raw env var: the sign-in handoff has to be same-site or WebKit
      // partitions it away ("missing initial state" on iPad Chrome). Paired
      // with the /__/auth/* rewrite in vercel.json — see authDomain.ts and
      // docs/archive.md, which lists the console steps this
      // cannot ship without.
      authDomain: resolveAuthDomain(import.meta.env),
      projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: import.meta.env.VITE_FIREBASE_APP_ID,
      measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
    };

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

// Cache config replaces the deprecated `enableIndexedDbPersistence(db)`
// single-tab-exclusive API. That API took an OS-level lock on IndexedDB: a
// second tab of the same origin failed to acquire it ("Failed to obtain
// exclusive access to the persistence layer") and fell back to a private
// memory-only cache for that tab — silently, for the tab's whole lifetime.
// `persistentMultipleTabManager` coordinates the SAME IndexedDB store across
// every open tab instead of one tab owning it, so the failure mode this was
// causing (a second tab, the PWA's actual multi-tab usage pattern) is
// structurally gone rather than merely caught.
//
// e2e never touches Firestore (mocked via the seam) and the emulator branch
// below wants a clean slate per run, so both get the plain in-memory cache —
// same behavior as before this change in both modes.
const db = initializeFirestore(app, {
  localCache:
    IS_E2E || USE_EMULATOR
      ? memoryLocalCache()
      : persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});
export { db };

// Must run before any other Auth/Firestore call.
if (USE_EMULATOR) {
  connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, 'localhost', 8080);
  console.info('🔧 Firebase → local emulators (project demo-musicforge); prod data untouched');
}

// Firebase Analytics (GA4) — cross-platform usage with the iOS app in one console.
// Only inits with a real measurementId (absent in e2e and on Vercel until
// VITE_FIREBASE_MEASUREMENT_ID is set); isSupported() guards browsers/contexts
// where Analytics can't run. Failure is non-fatal — never block app boot on it.
// Wiring the telemetry sink here (rather than importing firebase from
// services/telemetry.ts) is what keeps every event caller Firebase-free and
// makes "analytics unavailable" a silent no-op instead of a throw.
if (!IS_E2E && !USE_EMULATOR && firebaseConfig.measurementId) {
  analyticsIsSupported()
    .then((ok) => {
      if (!ok) return;
      const analytics = getAnalytics(app);
      setTelemetrySink((event, params) => logEvent(analytics, event, params));
    })
    .catch(() => {
      /* Analytics unavailable in this context — ignore. */
    });
}

// Offline persistence is now configured above via `localCache` at
// `initializeFirestore` time — see the comment there. There is no promise to
// `.catch()` any more: a genuine failure (`unimplemented` — IndexedDB missing
// or disabled, e.g. Firefox private browsing) is caught INSIDE the SDK, which
// falls back to a memory cache for that tab and logs its own
// `console.warn`/`console.error` ("Error using user provided cache. Falling
// back to memory cache: …"). Nothing here needs to duplicate that.

export default app;
