import { describe, it, expect } from 'vitest';
import { isPublicPagePath, publicPageForPath, publicPageFrame } from './publicPageFrameLogic';

describe('publicPageForPath', () => {
  it.each([
    ['/about', 'about'],
    ['/how-it-works', 'how-it-works'],
    ['/privacy', 'privacy'],
    ['/terms', 'terms'],
  ])('%s is the %s page', (path, id) => {
    expect(publicPageForPath(path)).toBe(id);
    expect(isPublicPagePath(path)).toBe(true);
  });

  it.each([
    ['/about/', 'about'],
    ['/how-it-works/', 'how-it-works'],
    ['/privacy/', 'privacy'],
    ['/terms/', 'terms'],
  ])('%s, with one trailing slash, is still the %s page (the router matches it too)', (path, id) => {
    expect(publicPageForPath(path)).toBe(id);
    expect(isPublicPagePath(path)).toBe(true);
  });

  it.each(['/', '/settings', '/aboutus', '/about//', '/setlist/about', '/song/privacy', '/camp', '/camp/', '/settings/'])(
    '%s is not a public page',
    (path) => {
      expect(publicPageForPath(path)).toBeNull();
      expect(isPublicPagePath(path)).toBe(false);
    },
  );
});

describe('publicPageFrame', () => {
  const user = { uid: 'u1' };
  const profile = { instrument: 'alto' };
  const instrument = { id: 'alto' };

  it('is the app only with a user, a profile and an instrument', () => {
    expect(publicPageFrame({ user, profile, instrument })).toBe('app');
  });

  it('is the light shell signed out', () => {
    expect(publicPageFrame({ user: null, profile: null, instrument: null })).toBe('light');
  });

  it('is the light shell for a known user whose profile is not in yet (loading or onboarding)', () => {
    expect(publicPageFrame({ user, profile: null, instrument: null })).toBe('light');
  });

  it('is the light shell for a profile whose instrument did not resolve', () => {
    expect(publicPageFrame({ user, profile, instrument: undefined })).toBe('light');
  });
});
