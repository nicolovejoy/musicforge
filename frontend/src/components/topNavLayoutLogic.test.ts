import { describe, it, expect } from 'vitest';
import { MAIN_TOP_PAD_CLASS, MAIN_TOP_PAD_NO_NAV_CLASS, STICKY_UNDER_NAV_TOP_CLASS, NAV_GAP_CLASS, NAV_MIN_TAP_HEIGHT_CLASS, isNavTabActive, navActionClass, navTabClass } from './topNavLayoutLogic';

describe('navActionClass (#1019)', () => {
  it('is an idle tab with a border: a 44px target that never reads as the current tab', () => {
    const cls = navActionClass();
    expect(cls).toContain(NAV_MIN_TAP_HEIGHT_CLASS);
    expect(cls).toContain('border-line');
    expect(cls.split(' ')).toContain('border');
    expect(cls).not.toContain('bg-accent-tint');
  });
});

describe('navTabClass', () => {
  it('gives every tab a 44px minimum tap height, active or not', () => {
    expect(navTabClass(true)).toContain(NAV_MIN_TAP_HEIGHT_CLASS);
    expect(navTabClass(false)).toContain(NAV_MIN_TAP_HEIGHT_CLASS);
  });

  it('still switches the active/inactive color tokens', () => {
    expect(navTabClass(true)).toContain('text-accent');
    expect(navTabClass(false)).toContain('text-ink-dim');
  });
});

describe('NAV_GAP_CLASS', () => {
  it('is 4px: the 8px gap overflowed 390 with Band QR or Return (final review I3)', () => {
    expect(NAV_GAP_CLASS).toBe('gap-1');
  });
});

describe('isNavTabActive', () => {
  it('lights Settings on /settings and on every public page, since About is reached from Settings', () => {
    for (const path of ['/settings', '/about', '/how-it-works', '/privacy', '/terms', '/about/', '/how-it-works/', '/privacy/', '/terms/']) {
      expect(isNavTabActive('/settings', path)).toBe(true);
    }
  });

  it('lights no tab but Settings on a public page', () => {
    for (const tab of ['/', '/setlists', '/history', '/songforge']) {
      expect(isNavTabActive(tab, '/about')).toBe(false);
    }
  });

  it('Home owns / and the catalog address, Setlists owns /setlist/*, others match by prefix', () => {
    expect(isNavTabActive('/', '/')).toBe(true);
    expect(isNavTabActive('/', '/browse')).toBe(true);
    expect(isNavTabActive('/', '/history')).toBe(false);
    expect(isNavTabActive('/setlists', '/setlist/abc')).toBe(true);
    expect(isNavTabActive('/songforge', '/songforge/draft')).toBe(true);
    expect(isNavTabActive('/settings', '/browse')).toBe(false);
  });
});

describe('content under the fixed nav', () => {
  it('starts below the bar on a phone with a notch: the offset carries the safe-area inset the bar adds', () => {
    expect(MAIN_TOP_PAD_CLASS).toBe('pt-[calc(5rem+env(safe-area-inset-top))]');
    expect(STICKY_UNDER_NAV_TOP_CLASS).toBe('top-[calc(5rem+env(safe-area-inset-top))]');
  });

  it('starts below the status bar where there is no bar: the open SongForge editor keeps its 1rem and adds the inset', () => {
    expect(MAIN_TOP_PAD_NO_NAV_CLASS).toBe('pt-[calc(1rem+env(safe-area-inset-top))]');
  });
});
