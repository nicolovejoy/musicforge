import { describe, it, expect } from 'vitest';
import { isMacDesktop, isStandaloneDisplayMode } from './displayMode';

type Nav = Navigator & { standalone?: boolean };

function matchMediaReturning(matches: boolean): (query: string) => MediaQueryList {
  return () => ({ matches }) as MediaQueryList;
}

describe('isStandaloneDisplayMode (#372)', () => {
  it('is true when navigator.standalone is set (iOS home-screen app)', () => {
    expect(isStandaloneDisplayMode({ standalone: true } as Nav, matchMediaReturning(false))).toBe(true);
  });

  it('is true when the display-mode media query matches', () => {
    expect(isStandaloneDisplayMode({} as Nav, matchMediaReturning(true))).toBe(true);
  });

  it('is false when neither signal is present', () => {
    expect(isStandaloneDisplayMode({ standalone: false } as Nav, matchMediaReturning(false))).toBe(false);
    expect(isStandaloneDisplayMode({} as Nav, matchMediaReturning(false))).toBe(false);
  });

  it('is false when matchMedia throws', () => {
    const throwing = (): MediaQueryList => { throw new Error('no matchMedia'); };
    expect(isStandaloneDisplayMode({} as Nav, throwing)).toBe(false);
  });

  it('is false when matchMedia is missing', () => {
    expect(isStandaloneDisplayMode({} as Nav, undefined)).toBe(false);
  });
});

describe('isMacDesktop (#537)', () => {
  const MAC_SAFARI_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
  const MAC_CHROME_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
  const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
  const WINDOWS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

  it('is false for an iPad that reports Macintosh, by its touch points', () => {
    expect(isMacDesktop(MAC_SAFARI_UA, 5)).toBe(false);
  });

  it('is true for Chrome on a Mac', () => {
    expect(isMacDesktop(MAC_CHROME_UA, 0)).toBe(true);
  });

  it('is true for Safari on a Mac', () => {
    expect(isMacDesktop(MAC_SAFARI_UA, 0)).toBe(true);
  });

  it('is false for an iPhone', () => {
    expect(isMacDesktop(IPHONE_UA, 5)).toBe(false);
  });

  it('is false for Windows', () => {
    expect(isMacDesktop(WINDOWS_UA, 0)).toBe(false);
  });
});
