import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  AUTH_HANDLER_URL,
  AUTH_HANDOFF_PREFIX,
  CUSTOM_AUTH_DOMAIN,
  FIREBASE_AUTH_HOST,
  resolveAuthDomain,
} from './authDomain';

describe('resolveAuthDomain', () => {
  it('serves the handoff from our own origin', () => {
    expect(resolveAuthDomain({})).toBe('www.musicforge.org');
  });

  it('overrides the pre-migration firebaseapp.com value sitting in Vercel env', () => {
    // The whole point of the change. If env won here, production would keep the
    // partitioned host and every test would still pass.
    expect(resolveAuthDomain({ VITE_FIREBASE_AUTH_DOMAIN: 'jazz-picker.firebaseapp.com' }))
      .toBe(CUSTOM_AUTH_DOMAIN);
  });

  it('respects a non-Firebase override so a staging domain still works', () => {
    expect(resolveAuthDomain({ VITE_FIREBASE_AUTH_DOMAIN: 'staging.musicforge.org' }))
      .toBe('staging.musicforge.org');
  });

  it('respects the staging Firebase project host on Vercel Preview builds', () => {
    // Preview deploys run against musicforge-staging, not jazz-picker. Its
    // auth handoff has to be served by its own host — vercel.json's rewrite
    // only knows the prod host — so this must NOT be overridden to
    // www.musicforge.org. Regression for a bug where the code overrode ANY
    // *.firebaseapp.com value, breaking every preview sign-in.
    expect(resolveAuthDomain({ VITE_FIREBASE_AUTH_DOMAIN: 'musicforge-staging.firebaseapp.com' }))
      .toBe('musicforge-staging.firebaseapp.com');
  });

  it('is case-insensitive when matching the prod Firebase host', () => {
    expect(resolveAuthDomain({ VITE_FIREBASE_AUTH_DOMAIN: 'Jazz-Picker.firebaseapp.com' }))
      .toBe(CUSTOM_AUTH_DOMAIN);
  });

  it('treats blank and whitespace env values as unset', () => {
    expect(resolveAuthDomain({ VITE_FIREBASE_AUTH_DOMAIN: '   ' })).toBe(CUSTOM_AUTH_DOMAIN);
  });

  it('names the exact return URL Apple and Google must have on file', () => {
    // Copy target for docs/archive.md's console steps; if this
    // string drifts, the consoles are wrong and all web sign-in breaks.
    expect(AUTH_HANDLER_URL).toBe('https://www.musicforge.org/__/auth/handler');
  });
});

describe('vercel.json auth rewrite', () => {
  const config = JSON.parse(
    readFileSync(resolve(__dirname, '../vercel.json'), 'utf-8')
  ) as { rewrites: { source: string; destination: string }[] };
  const sources = config.rewrites.map((r) => r.source);
  // The SPA catch-all: every path but /engine/ (a missing engine file is a 404, #834)
  // and /assets/ (a missing hashed build file is a 404, so a worker cannot precache the shell as a stylesheet).
  const SPA_CATCH_ALL = '/((?!engine/|assets/).*)';

  it('proxies the auth handoff to the Firebase host that implements it', () => {
    const rule = config.rewrites.find((r) => r.source.startsWith(AUTH_HANDOFF_PREFIX));
    expect(rule).toBeDefined();
    expect(rule!.source).toBe('/__/auth/:path*');
    expect(rule!.destination).toBe(`https://${FIREBASE_AUTH_HOST}/__/auth/:path*`);
  });

  it('places the auth rewrite before the SPA catch-all', () => {
    // Vercel takes the first match. Behind the catch-all, /__/auth/handler
    // would serve index.html and the popup would come back with the SPA
    // instead of the handoff — a silent, total sign-in failure.
    const authIndex = sources.findIndex((s) => s.startsWith(AUTH_HANDOFF_PREFIX));
    const catchAllIndex = sources.findIndex((s) => s === SPA_CATCH_ALL);
    expect(authIndex).toBeGreaterThanOrEqual(0);
    expect(catchAllIndex).toBeGreaterThanOrEqual(0);
    expect(authIndex).toBeLessThan(catchAllIndex);
  });

  it('leaves the existing API rewrite ahead of the catch-all too', () => {
    expect(sources.indexOf('/api/:path*')).toBeLessThan(sources.indexOf(SPA_CATCH_ALL));
  });

  it('keeps the catch-all last', () => {
    expect(sources[sources.length - 1]).toBe(SPA_CATCH_ALL);
  });
});
