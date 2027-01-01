import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MAIN_TOP_PAD_CLASS, MAIN_TOP_PAD_NO_NAV_CLASS, STICKY_UNDER_NAV_TOP_CLASS, NAV_BOTTOM_CSS, NAV_ROW_HEIGHT_CLASS, NAV_RULE_CLASS, NAV_GAP_CLASS, NAV_MIN_TAP_HEIGHT_CLASS, isNavTabActive, navActionClass, navTabClass } from './topNavLayoutLogic';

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
  });

  it('a bar that pins under the menu bar takes the bar\'s own height, its rule and the safe-area inset, not the 5rem where the page starts', () => {
    expect(NAV_ROW_HEIGHT_CLASS).toBe('h-[var(--app-nav-row)]');
    expect(NAV_RULE_CLASS).toBe('border-b-[length:var(--app-nav-rule)]');
    expect(NAV_BOTTOM_CSS).toBe('calc(var(--app-nav-row) + var(--app-nav-rule) + env(safe-area-inset-top))');
    // The class is the same sum with Tailwind's spelling (no spaces inside the brackets).
    expect(STICKY_UNDER_NAV_TOP_CLASS).toBe(`top-[${NAV_BOTTOM_CSS.replace(/ /g, '')}]`);
    expect(STICKY_UNDER_NAV_TOP_CLASS).toContain('env(safe-area-inset-top)');
  });

  it('the menu bar\'s height is written once, in index.css: a 3.5rem row and a 1px rule', () => {
    const css = readFileSync(fileURLToPath(new URL('../index.css', import.meta.url)), 'utf8');
    expect(css.match(/--app-nav-row:\s*([^;]+);/g)).toEqual(['--app-nav-row: 3.5rem;']);
    expect(css.match(/--app-nav-rule:\s*([^;]+);/g)).toEqual(['--app-nav-rule: 1px;']);
  });

  it('starts below the status bar where there is no bar: the open SongForge editor keeps its 1rem and adds the inset', () => {
    expect(MAIN_TOP_PAD_NO_NAV_CLASS).toBe('pt-[calc(1rem+env(safe-area-inset-top))]');
  });
});
