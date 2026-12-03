// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, afterEach } from 'vitest';

// Read as text, not as an import: vitest does not process CSS, so a `?raw`
// import of a stylesheet comes back empty. Paths are relative to the vitest
// root, which is `frontend/`.
const cssSource = readFileSync(resolve(process.cwd(), 'src/styles/theme.css'), 'utf8');
/** Rules only — the file's comments discuss the very things asserted below. */
const css = cssSource.replace(/\/\*[\s\S]*?\*\//g, '');
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_THEME_PREFERENCE,
  GROUND_ATTRIBUTE,
  applyTheme,
  createAppearance,
  groundProps,
  initTheme,
  isThemePreference,
  readStoredThemePreference,
  resolveTheme,
  systemPrefersLight,
  writeStoredThemePreference,
  type ThemePreference,
} from './theme';

afterEach(() => {
  document.documentElement.removeAttribute('data-theme');
});

/** A stand-in for `window` that answers the media query however we like. */
const win = (matches: boolean) => ({
  matchMedia: () => ({ matches }) as MediaQueryList,
}) as Pick<Window, 'matchMedia'>;

describe('resolveTheme', () => {
  it('defaults to light — the shipped paper look, not the OS appearance', () => {
    expect(DEFAULT_THEME_PREFERENCE).toBe('light');
    expect(resolveTheme(undefined, false)).toBe('light');
    expect(resolveTheme(null, false)).toBe('light');
  });

  it('honors an explicit preference regardless of the OS', () => {
    expect(resolveTheme('dark', true)).toBe('dark');
    expect(resolveTheme('light', false)).toBe('light');
  });

  it('follows the OS only under the system preference', () => {
    expect(resolveTheme('system', true)).toBe('light');
    expect(resolveTheme('system', false)).toBe('dark');
  });

  it('falls back rather than throwing on a value storage should not hold', () => {
    expect(resolveTheme('neon' as ThemePreference, false)).toBe('light');
    expect(resolveTheme('' as ThemePreference, false)).toBe('light');
  });
});

describe('isThemePreference', () => {
  it('accepts the three preferences and nothing else', () => {
    expect(['dark', 'light', 'system'].every(isThemePreference)).toBe(true);
    for (const bad of ['Dark', 'auto', '', null, undefined, 0, {}]) {
      expect(isThemePreference(bad)).toBe(false);
    }
  });
});

describe('systemPrefersLight', () => {
  it('reads the media query when one is available', () => {
    expect(systemPrefersLight(win(true))).toBe(true);
    expect(systemPrefersLight(win(false))).toBe(false);
  });

  it('answers false where the query cannot be asked', () => {
    expect(systemPrefersLight(null)).toBe(false);
    expect(systemPrefersLight({} as Pick<Window, 'matchMedia'>)).toBe(false);
    expect(
      systemPrefersLight({
        matchMedia: () => {
          throw new Error('unsupported');
        },
      } as unknown as Pick<Window, 'matchMedia'>),
    ).toBe(false);
  });
});

describe('applyTheme', () => {
  it('stamps the attribute the token sets key off', () => {
    applyTheme('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    applyTheme('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('writes to whatever root it is handed', () => {
    const root = document.createElement('div');
    applyTheme('light', root);
    expect(root.getAttribute('data-theme')).toBe('light');
    // The real root is untouched.
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });
});

/**
 * The token layer itself. A theme that names a colour the other theme never
 * defines renders that surface with the *other* theme's value — the failure is
 * silent and only visible on the screen nobody looked at. So: same key set in
 * every block, and every key actually spelled `--mf-`.
 */
describe('theme.css token sets', () => {
  /** Custom-property names declared inside the block that starts at `selector`. */
  const tokensIn = (selector: string): string[] => {
    const at = css.indexOf(selector);
    expect(at, `${selector} block is missing`).toBeGreaterThanOrEqual(0);
    const open = css.indexOf('{', at);
    const close = css.indexOf('\n}', open);
    const body = css.slice(open, close);
    return [...body.matchAll(/(--mf-[\w-]+)\s*:/g)].map((m) => m[1]).sort();
  };

  const base = tokensIn(':root {');

  it('defines a non-trivial default set', () => {
    expect(base.length).toBeGreaterThan(15);
    expect(new Set(base).size).toBe(base.length); // no duplicate declarations
  });

  it('gives both appearances and the studio subtree exactly the default key set', () => {
    expect(tokensIn(":root[data-theme='dark']")).toEqual(base);
    expect(tokensIn(":root[data-theme='light']")).toEqual(base);
    expect(tokensIn("[data-ground='studio']")).toEqual(base);
  });

  it('keeps the light block opt-in — no prefers-color-scheme flip', () => {
    // Dark-only app: an OS-driven switch would light-mode users who never
    // asked. Themes change by attribute, and only by attribute.
    expect(css).not.toContain('prefers-color-scheme');
  });

});

describe('initTheme', () => {
  it('paints the light paper appearance by default', () => {
    expect(initTheme()).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('paints an explicit light preference', () => {
    expect(initTheme('light')).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });
});

describe('the studio ground (UX overhaul phase 1)', () => {
  it('stamps the attribute theme.css keys the studio block off', () => {
    expect(groundProps('studio')).toEqual({ 'data-ground': 'studio' });
  });

  it('stamps nothing for paper — the shell is the default, not an override', () => {
    expect(groundProps('paper')).toEqual({});
  });

  it('names the attribute once, so CSS and TS cannot drift', () => {
    expect(GROUND_ATTRIBUTE).toBe('data-ground');
  });
});

/** A Storage stand-in; `broken` throws on every call, like Safari with site data blocked. */
function fakeStorage(initial: Record<string, string> = {}, broken = false): Storage {
  const data = new Map(Object.entries(initial));
  const guard = () => { if (broken) throw new DOMException('blocked', 'SecurityError'); };
  return {
    get length() { guard(); return data.size; },
    key: (i: number) => { guard(); return [...data.keys()][i] ?? null; },
    getItem: (k: string) => { guard(); return data.has(k) ? data.get(k)! : null; },
    setItem: (k: string, v: string) => { guard(); data.set(k, String(v)); },
    removeItem: (k: string) => { guard(); data.delete(k); },
    clear: () => { guard(); data.clear(); },
  };
}

/** A `matchMedia` whose `(prefers-color-scheme: light)` answer the test flips. */
function fakeMedia(light: boolean) {
  const listeners = new Set<(e: { matches: boolean }) => void>();
  const mql = {
    get matches() { return light; },
    addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: (e: { matches: boolean }) => void) => listeners.delete(fn),
  };
  return {
    win: { matchMedia: () => mql as unknown as MediaQueryList } as Pick<Window, 'matchMedia'>,
    flip(next: boolean) { light = next; for (const fn of [...listeners]) fn({ matches: next }); },
    get listening() { return listeners.size; },
  };
}

describe('stored appearance (#563)', () => {
  it('reads the stored preference', () => {
    for (const pref of ['light', 'dark', 'system'] as const) {
      expect(readStoredThemePreference(fakeStorage({ [APPEARANCE_STORAGE_KEY]: pref }))).toBe(pref);
    }
  });

  it('falls back to Paper on a missing, bad or unreadable value', () => {
    expect(readStoredThemePreference(fakeStorage())).toBe('light');
    expect(readStoredThemePreference(fakeStorage({ [APPEARANCE_STORAGE_KEY]: 'neon' }))).toBe('light');
    expect(readStoredThemePreference(fakeStorage({ [APPEARANCE_STORAGE_KEY]: '"dark"' }))).toBe('light');
    expect(readStoredThemePreference(fakeStorage({}, true))).toBe('light');
    expect(readStoredThemePreference(null)).toBe('light');
  });

  it('writes the preference as its plain stored value, and survives a storage that throws', () => {
    const storage = fakeStorage();
    expect(writeStoredThemePreference('dark', storage)).toBe(true);
    expect(storage.getItem(APPEARANCE_STORAGE_KEY)).toBe('dark');
    expect(readStoredThemePreference(storage)).toBe('dark');
    expect(writeStoredThemePreference('system', fakeStorage({}, true))).toBe(false);
    expect(writeStoredThemePreference('system', null)).toBe(false);
  });

  it('uses a device key, not a profile field', () => {
    expect(APPEARANCE_STORAGE_KEY).toBe('mf.appearance');
  });
});

describe('createAppearance (#563)', () => {
  it('start paints the stored preference', () => {
    const root = document.createElement('div');
    const media = fakeMedia(true);
    const a = createAppearance({ storage: () => fakeStorage({ [APPEARANCE_STORAGE_KEY]: 'dark' }), win: () => media.win, root: () => root });
    expect(a.start()).toBe('dark');
    expect(a.preference()).toBe('dark');
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(media.listening).toBe(0);
  });

  it('set stores, paints at once, and reports the new preference', () => {
    const root = document.createElement('div');
    const storage = fakeStorage();
    const a = createAppearance({ storage: () => storage, win: () => fakeMedia(true).win, root: () => root });
    a.start();
    expect(root.getAttribute('data-theme')).toBe('light');
    a.set('dark');
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(storage.getItem(APPEARANCE_STORAGE_KEY)).toBe('dark');
    expect(a.preference()).toBe('dark');
  });

  it('follows the OS live while the preference is System, and stops when it is not', () => {
    const root = document.createElement('div');
    const media = fakeMedia(false);
    const a = createAppearance({ storage: () => fakeStorage(), win: () => media.win, root: () => root });
    a.start();
    expect(media.listening).toBe(0);

    a.set('system');
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(media.listening).toBe(1);
    media.flip(true);
    expect(root.getAttribute('data-theme')).toBe('light');
    media.flip(false);
    expect(root.getAttribute('data-theme')).toBe('dark');

    a.set('light');
    expect(media.listening).toBe(0);
    media.flip(false);
    expect(root.getAttribute('data-theme')).toBe('light');
  });

  it('follows from boot when System is stored, with one listener however often it is set', () => {
    const root = document.createElement('div');
    const media = fakeMedia(true);
    const a = createAppearance({ storage: () => fakeStorage({ [APPEARANCE_STORAGE_KEY]: 'system' }), win: () => media.win, root: () => root });
    expect(a.start()).toBe('light');
    expect(media.listening).toBe(1);
    a.set('system');
    a.set('system');
    expect(media.listening).toBe(1);
    media.flip(false);
    expect(root.getAttribute('data-theme')).toBe('dark');
    a.stop();
    expect(media.listening).toBe(0);
  });

  it('uses the older addListener API where addEventListener is missing', () => {
    const root = document.createElement('div');
    let light = false;
    const listeners = new Set<() => void>();
    const mql = {
      get matches() { return light; },
      addListener: (fn: () => void) => listeners.add(fn),
      removeListener: (fn: () => void) => listeners.delete(fn),
    };
    const a = createAppearance({
      storage: () => fakeStorage({ [APPEARANCE_STORAGE_KEY]: 'system' }),
      win: () => ({ matchMedia: () => mql as unknown as MediaQueryList }),
      root: () => root,
    });
    a.start();
    expect(listeners.size).toBe(1);
    light = true;
    for (const fn of listeners) fn();
    expect(root.getAttribute('data-theme')).toBe('light');
    a.set('dark');
    expect(listeners.size).toBe(0);
  });

  it('still paints when storage is blocked and there is no matchMedia', () => {
    const root = document.createElement('div');
    const a = createAppearance({ storage: () => fakeStorage({}, true), win: () => null, root: () => root });
    expect(a.start()).toBe('light');
    a.set('system');
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(a.preference()).toBe('system');
  });
});

/**
 * index.html stamps the stored appearance in <head>, before the stylesheet and
 * the app bundle load, so a Studio reload never paints a Paper frame first.
 * `appearance.start()` repaints the same value once main.tsx runs. The script
 * is run here against fake storage so the two cannot disagree.
 */
describe('index.html first-paint stamp (#563)', () => {
  const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
  const script = html.match(/<script data-appearance-boot>([\s\S]*?)<\/script>/)?.[1] ?? '';

  const runBoot = (stored: string | null, light: boolean, storageThrows = false) => {
    const root = document.createElement('html');
    const doc = { documentElement: root };
    const storage = {
      getItem: (k: string) => {
        if (storageThrows) throw new DOMException('blocked', 'SecurityError');
        return k === APPEARANCE_STORAGE_KEY ? stored : null;
      },
    };
    const matchMedia = (q: string) => ({ matches: q === '(prefers-color-scheme: light)' && light });
    new Function('localStorage', 'matchMedia', 'document', script)(storage, matchMedia, doc);
    return root.getAttribute('data-theme');
  };

  it('sits in <head>, ahead of the app bundle', () => {
    expect(script.length).toBeGreaterThan(0);
    expect(html.indexOf('data-appearance-boot')).toBeLessThan(html.indexOf('</head>'));
    expect(html.indexOf('data-appearance-boot')).toBeLessThan(html.indexOf('/src/main.tsx'));
  });

  it('resolves exactly as resolveTheme does, for every stored value and OS answer', () => {
    for (const stored of ['light', 'dark', 'system', null, 'neon']) {
      for (const light of [true, false]) {
        expect(runBoot(stored, light), `${stored} / light=${light}`)
          .toBe(resolveTheme(stored as ThemePreference | null, light));
      }
    }
  });

  it('under System, a throwing or missing matchMedia resolves as resolveTheme does with no OS answer', () => {
    const run = (matchMedia: unknown) => {
      const root = document.createElement('html');
      const storage = { getItem: () => 'system' };
      new Function('localStorage', 'matchMedia', 'document', script)(storage, matchMedia, { documentElement: root });
      return root.getAttribute('data-theme');
    };
    const expected = resolveTheme('system', systemPrefersLight({} as Pick<Window, 'matchMedia'>));
    expect(expected).toBe('dark');
    expect(run(() => { throw new Error('no media'); })).toBe(expected);
    expect(run(undefined)).toBe(expected);
  });

  it('declares no global (the script runs inside its own function)', () => {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, 'dark');
    try {
      delete (globalThis as Record<string, unknown>).p;
      (0, eval)(script);
      expect('p' in globalThis).toBe(false);
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    } finally {
      localStorage.removeItem(APPEARANCE_STORAGE_KEY);
      document.documentElement.removeAttribute('data-theme');
    }
  });

  it('paints Paper when storage throws', () => {
    expect(runBoot('dark', false, true)).toBe('light');
  });
});
