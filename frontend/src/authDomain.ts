/**
 * Where Firebase Auth's sign-in handoff lives.
 *
 * Apple/Google sign-in on the web runs through a handler page hosted on the
 * project's `authDomain`. That has always been `jazz-picker.firebaseapp.com` —
 * a different site from `www.musicforge.org`, which is fine everywhere except
 * WebKit. All iPadOS browsers are WebKit, and WebKit partitions storage by
 * top-level site, so the state the SDK writes before opening the popup is not
 * the state the handler reads back. The popup returns and the SDK throws
 * "missing initial state". Reproduced on iPad Chrome; iPad Safari and desktop
 * Chrome happen to work, which is what made this look device-specific rather
 * than engine-specific.
 *
 * The fix is to serve the handoff from our own origin, so the whole flow is
 * same-site: `authDomain` becomes `www.musicforge.org` and `vercel.json`
 * rewrites `/__/auth/*` back to the Firebase host that actually implements it.
 *
 * DO NOT SHIP THIS WITHOUT THE CONSOLE HALVES — see docs/archive.md.
 * Apple and Google must both be told to accept the new return URL first, or
 * every web sign-in breaks, not just the iPad ones.
 */

/** The origin that serves the auth handoff after this migration. */
export const CUSTOM_AUTH_DOMAIN = 'www.musicforge.org';

/** The Firebase-hosted origin that still implements `/__/auth/*` behind the rewrite. */
export const FIREBASE_AUTH_HOST = 'jazz-picker.firebaseapp.com';

/** Path prefix the Firebase Auth SDK loads its iframe and handler from. */
export const AUTH_HANDOFF_PREFIX = '/__/auth';

/** The return URL Apple and Google must have on file. */
export const AUTH_HANDLER_URL = `https://${CUSTOM_AUTH_DOMAIN}${AUTH_HANDOFF_PREFIX}/handler`;

/**
 * Resolve the `authDomain` for a build.
 *
 * `VITE_FIREBASE_AUTH_DOMAIN` is still read, but the production project's own
 * host (`FIREBASE_AUTH_HOST`, i.e. `jazz-picker.firebaseapp.com`) is
 * deliberately overridden rather than honoured: that host is the
 * pre-migration default sitting in Vercel's prod env today, and it is the
 * exact thing being fixed via the `vercel.json` rewrite to `CUSTOM_AUTH_DOMAIN`.
 * Letting env win there would mean this change did nothing in production
 * while every test passed.
 *
 * Any other configured value is respected as-is — in particular Vercel
 * Preview builds run against the STAGING Firebase project
 * (`musicforge-staging.firebaseapp.com`), whose auth handoff has no matching
 * rewrite in `vercel.json` (which only knows the prod host). Overriding it too
 * would serve the staging preview's auth iframe from the prod project with a
 * staging API key, breaking every preview sign-in.
 */
export function resolveAuthDomain(env: Record<string, string | undefined>): string {
  const configured = env.VITE_FIREBASE_AUTH_DOMAIN?.trim();
  if (!configured || configured.toLowerCase() === FIREBASE_AUTH_HOST.toLowerCase()) {
    return CUSTOM_AUTH_DOMAIN;
  }
  return configured;
}
