/**
 * Theme selection (#268 phase 2).
 *
 * The token values live in `src/styles/theme.css`; this is the switch that
 * decides which set a document gets and stamps it on the root element.
 *
 * Paper is the app's shipped look and the default preference. Stamping
 * `data-theme="light"` is a no-op against the bare `:root` paper values.
 * `'system'` remains opt-in so the OS cannot silently change an unconfigured
 * user's appearance.
 */

/** What a user can choose. Persisted form. */
export type ThemePreference = 'dark' | 'light' | 'system';

/** What a document actually renders. Resolved form. */
export type Theme = 'dark' | 'light';

/** The app's shipped paper look. Changing this changes every unconfigured user. */
export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'light';

/** The two grounds. `paper` is the shell; `studio` is the pinned near-black a
 * chart is read on, invariant to the chosen appearance. */
export type Ground = 'paper' | 'studio';

/** The attribute `theme.css` keys the studio token block off. */
export const GROUND_ATTRIBUTE = 'data-ground';

/**
 * Props for the outermost element of a studio surface — the chart viewer,
 * the barstock viewer, the Groove Sync follower. `theme.css` keys its
 * studio token block off this attribute, and custom properties cascade,
 * so one attribute re-resolves every `--mf-*` token inside that subtree
 * without touching the document root.
 *
 * An attribute rather than a class: a class can be dropped by a call
 * site's className concatenation, Tailwind's content scanner never sees
 * this string, and `data-theme` already establishes the convention.
 *
 * `paper` stamps nothing — the shell is the default, not an override.
 */
export function groundProps(ground: Ground): { 'data-ground'?: Ground } {
  return ground === 'studio' ? { 'data-ground': 'studio' } : {};
}

const PREFERENCES: readonly ThemePreference[] = ['dark', 'light', 'system'];

/** Guard for values coming back from storage / a profile document. */
export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === 'string' && (PREFERENCES as readonly string[]).includes(value);
}

/**
 * Preference + what the OS asks for -> the theme to render.
 *
 * `systemPrefersLight` is the answer to `(prefers-color-scheme: light)`, and
 * is consulted only when the preference is `'system'`. Anything unrecognized
 * resolves to the default rather than throwing: a bad stored value must not be
 * able to leave the app unpainted.
 */
export function resolveTheme(
  preference: ThemePreference | undefined | null,
  systemPrefersLight: boolean,
): Theme {
  const pref = isThemePreference(preference) ? preference : DEFAULT_THEME_PREFERENCE;
  if (pref === 'system') return systemPrefersLight ? 'light' : 'dark';
  return pref;
}

/**
 * Does this environment report a light OS appearance? False when it can't say —
 * a server render, an old browser, or a test DOM. Pass `null` for "no window".
 */
export function systemPrefersLight(
  win: Pick<Window, 'matchMedia'> | null = globalThis.window ?? null,
): boolean {
  if (!win || typeof win.matchMedia !== 'function') return false;
  try {
    return win.matchMedia('(prefers-color-scheme: light)').matches;
  } catch {
    return false;
  }
}

/**
 * Stamp the theme on the root element. `theme.css` keys its value sets off
 * `data-theme`, so this one attribute swaps the whole palette.
 */
export function applyTheme(theme: Theme, root: HTMLElement | undefined = globalThis.document?.documentElement): void {
  if (!root) return;
  root.setAttribute('data-theme', theme);
}

/** Boot-time convenience: resolve a preference and paint it in one call. */
export function initTheme(
  preference: ThemePreference | undefined | null = DEFAULT_THEME_PREFERENCE,
): Theme {
  const theme = resolveTheme(preference, systemPrefersLight());
  applyTheme(theme);
  return theme;
}

// --- The chosen appearance (#563) -------------------------------------------
//
// A personal presentation preference, like Chart Options' "Your view": it is
// kept on this device in localStorage and never written to the Firestore
// profile, so it never leaves the account and each device keeps its own.

/** The localStorage key. Holds the bare stored value: 'light' | 'dark' | 'system'. */
export const APPEARANCE_STORAGE_KEY = 'mf.appearance';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

/** The stored preference, or Paper when it is missing, bad or unreadable. */
export function readStoredThemePreference(storage: StorageLike | null | undefined): ThemePreference {
  try {
    const value = storage?.getItem(APPEARANCE_STORAGE_KEY);
    return isThemePreference(value) ? value : DEFAULT_THEME_PREFERENCE;
  } catch {
    return DEFAULT_THEME_PREFERENCE;
  }
}

/** Store the preference. False when storage refused (private mode, blocked site data). */
export function writeStoredThemePreference(
  preference: ThemePreference,
  storage: StorageLike | null | undefined,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(APPEARANCE_STORAGE_KEY, preference);
    return true;
  } catch {
    return false;
  }
}

type LegacyMediaQueryList = MediaQueryList & {
  addListener?: (fn: () => void) => void;
  removeListener?: (fn: () => void) => void;
};

/**
 * Call `onChange` whenever the OS appearance flips; returns the unsubscribe.
 * Safari before 14 has only the older addListener API on a MediaQueryList.
 */
function watchSystemAppearance(win: Pick<Window, 'matchMedia'> | null, onChange: () => void): () => void {
  if (!win || typeof win.matchMedia !== 'function') return () => {};
  let mql: LegacyMediaQueryList;
  try {
    mql = win.matchMedia('(prefers-color-scheme: light)') as LegacyMediaQueryList;
  } catch {
    return () => {};
  }
  const handler = () => onChange();
  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }
  if (typeof mql.addListener === 'function') {
    mql.addListener(handler);
    return () => mql.removeListener?.(handler);
  }
  return () => {};
}

export interface AppearanceEnv {
  /** Getters, so a storage that throws on access is caught where it is read. */
  storage: () => StorageLike | null;
  win: () => Pick<Window, 'matchMedia'> | null;
  root: () => HTMLElement | undefined;
}

export interface Appearance {
  /** Paint the stored preference (boot) and start following the OS if it is System. */
  start(): Theme;
  /** Store a new preference, paint it at once, follow or stop following the OS. */
  set(preference: ThemePreference): Theme;
  /** The preference in force. */
  preference(): ThemePreference;
  /** Stop following the OS. */
  stop(): void;
}

export function createAppearance(env: AppearanceEnv): Appearance {
  const storage = () => {
    try { return env.storage(); } catch { return null; }
  };
  let preference: ThemePreference = DEFAULT_THEME_PREFERENCE;
  let unwatch: (() => void) | null = null;

  const paint = (): Theme => {
    const theme = resolveTheme(preference, systemPrefersLight(env.win()));
    applyTheme(theme, env.root());
    return theme;
  };
  const follow = () => {
    unwatch?.();
    unwatch = preference === 'system' ? watchSystemAppearance(env.win(), paint) : null;
  };

  return {
    start() {
      preference = readStoredThemePreference(storage());
      const theme = paint();
      follow();
      return theme;
    },
    set(next) {
      preference = isThemePreference(next) ? next : DEFAULT_THEME_PREFERENCE;
      writeStoredThemePreference(preference, storage());
      const theme = paint();
      follow();
      return theme;
    },
    preference: () => preference,
    stop() {
      unwatch?.();
      unwatch = null;
    },
  };
}

/** The app's one appearance: started by main.tsx before React mounts, set by Settings. */
export const appearance: Appearance = createAppearance({
  storage: () => globalThis.localStorage ?? null,
  win: () => globalThis.window ?? null,
  root: () => globalThis.document?.documentElement,
});
