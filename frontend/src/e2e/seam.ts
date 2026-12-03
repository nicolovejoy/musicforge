import type { User } from 'firebase/auth';
import type { UserProfile } from '@/types/userProfile';
import { TERMS_VERSION } from '@/utils/consentGateLogic';

/**
 * E2E test seam. `import.meta.env.MODE` is statically replaced by Vite at build
 * time, so `IS_E2E` is the literal `false` in every real build (dev/preview/
 * production) and the branches guarded by it below are dead-code-eliminated.
 * Only `vite --mode e2e` (the Playwright web server) sets MODE === 'e2e'.
 *
 * Purpose: let the Playwright smoke test bypass Firebase auth + Firestore profile
 * loading so the catalog/viewer/history flow can be exercised against mocked
 * `/api/*` routes, with no real backend or signed-in user. See e2e/smoke.spec.ts.
 */
export const IS_E2E = import.meta.env.MODE === 'e2e';

export const E2E_UID = 'e2e-test-user';

/** Opt-in override for specs exercising the signed-out UI (e.g. the #252
 *  join-link landing screen). A spec sets `localStorage['e2e-force-signed-out']
 *  = 'true'` via addInitScript before the app boots; every other spec is
 *  unaffected (default e2e behavior is always signed in). */
export function isE2eForcedSignedOut(): boolean {
  if (!IS_E2E) return false;
  try {
    return localStorage.getItem('e2e-force-signed-out') === 'true';
  } catch {
    return false;
  }
}

/** Opt-in override for specs exercising a signed-in person with no profile yet
 *  (the onboarding state). A spec sets `localStorage['e2e-force-no-profile'] =
 *  'true'` via addInitScript before the app boots; the user stays signed in but
 *  UserProfileProvider reports no profile and not loading, which is where the
 *  app shows the onboarding modal. Every other spec keeps the mock profile.
 *  Unreachable outside `vite --mode e2e`: IS_E2E is the literal false. */
export function e2eForcedNoProfile(): boolean {
  if (!IS_E2E) return false;
  try {
    return localStorage.getItem('e2e-force-no-profile') === 'true';
  } catch {
    return false;
  }
}

/** Opt-in override for specs exercising the render-on-device switch (Task
 *  3.5). A spec sets `localStorage['e2e-force-render-switch'] = 'on'` via
 *  addInitScript before the app boots; RenderSwitchProvider then reports the
 *  switch on for the signed-in e2e user. Every other spec keeps it off, as
 *  today. Unreachable outside `vite --mode e2e`: IS_E2E is the literal false. */
export function e2eForcedRenderSwitch(): boolean {
  if (!IS_E2E) return false;
  try {
    return localStorage.getItem('e2e-force-render-switch') === 'on';
  } catch {
    return false;
  }
}

/** Opt-in override for specs exercising the device library's global off switch.
 *  A spec sets `localStorage['e2e-force-device-library'] = 'off'` via
 *  addInitScript before the app boots; RenderSwitchProvider then reports the
 *  device library switch off. Every other spec keeps it on, as today.
 *  Unreachable outside `vite --mode e2e`: IS_E2E is the literal false. */
export function e2eForcedDeviceLibraryOff(): boolean {
  if (!IS_E2E) return false;
  try {
    return localStorage.getItem('e2e-force-device-library') === 'off';
  } catch {
    return false;
  }
}

// Minimal stand-in for a Firebase User.
export const e2eUser = {
  uid: E2E_UID,
  email: 'e2e@musicforge.test',
  displayName: 'E2E Tester',
  emailVerified: true,
  isAnonymous: false,
  getIdToken: async () => 'e2e-fake-token',
} as unknown as User;

/** Per-test profile overrides: a spec seeds `localStorage['e2e-profile-overrides']`
 *  via addInitScript (before app scripts run) to exercise pref-gated paths such as
 *  metronomeAutoStart. Parsed once at module load; IS_E2E guard keeps the branch
 *  dead-code-eliminated in real builds. */
function profileOverrides(): Partial<UserProfile> {
  if (!IS_E2E) return {};
  try {
    return JSON.parse(localStorage.getItem('e2e-profile-overrides') ?? '{}');
  } catch {
    return {};
  }
}

export const e2eProfile: UserProfile = {
  instrument: 'piano',
  displayName: 'E2E Tester',
  preferredKeys: {},
  // #580: already agreed, so the sign-up consent gate (a full-screen return in
  // App) never blocks a spec. e2e/consent-gate.spec.ts overrides it with
  // `null` (never asked) or a stale version (a renewal).
  acceptedTermsVersion: TERMS_VERSION,
  // Device library, Phase 3: already seen, so a spec that forces the render
  // switch never meets the notice "Charts now draw on your device".
  // e2e/device-render-notice.spec.ts overrides it with `null` (owed).
  deviceRenderNoticeSeenAt: new Date(0).toISOString(),
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...profileOverrides(),
};
