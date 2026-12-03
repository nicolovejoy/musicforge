// Task 5 (2026-08-29 groove-sync-telemetry plan): app-open beacon. Renders
// nothing — mounted only once App.tsx's guard clauses (auth loaded, user
// signed in, profile + instrument present) have resolved, i.e. only in the
// authenticated app shell, never from the /how-it-works or /join/<code>
// Firebase-free carve-outs (which beacon nothing since #542).
import { useEffect } from 'react';
import { sendTelemetry } from '@/services/usageBeacon';

export function AppOpenBeacon() {
  // Fires once per app mount. The empty dep array is load-bearing: a
  // re-render must not re-fire, or the count becomes meaningless.
  useEffect(() => {
    sendTelemetry('app_open');
  }, []);
  return null;
}
