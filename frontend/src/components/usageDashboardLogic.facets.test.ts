// #350: the Devices panel's browser and platform breakdowns. Real user-agent
// strings for each browser bucket, the check order that keeps Edge and
// Samsung Internet out of Chrome and Chrome out of Safari, and the per-visitor
// dedupe the device tile already uses.
import { describe, it, expect } from 'vitest';
import {
  browserBreakdown,
  buildsInField,
  classifyBrowser,
  deviceBreakdown,
  platformBreakdown,
  type TelemetryDoc,
} from './usageDashboardLogic';

const at = (iso: string) => new Date(iso);
const doc = (over: Partial<TelemetryDoc>): TelemetryDoc =>
  ({ event: 'page_view', receivedAt: at('2026-10-20T18:00:00Z'), ...over });

// Real strings, as the backend stores them from the request header.
export const UA = {
  chromeMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  chromeWindows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 14; SM-X510) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  // Chrome on iPadOS is WebKit underneath and says so with CriOS, never Chrome/;
  // like Safari there it asks for the desktop site and claims a Macintosh.
  chromeIpad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.6723.37 Version/17.0 Safari/605.1.15',
  chromeIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.6723.37 Mobile/15E148 Safari/604.1',
  edgeMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.2849.56',
  edgeWindows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36 Edg/129.0.2792.79',
  edgeAndroid: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36 EdgA/130.0.2849.56',
  edgeIpad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/130.2849.52 Mobile/15E148 Safari/605.1.15',
  safariMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15',
  // iPadOS Safari asks for the desktop site, so it also claims Macintosh.
  safariIpad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15',
  safariIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1',
  // The installed home-screen app (Safari standalone) and any WKWebView: no
  // Version/ and no Safari/ token at all. The iPad usage that matters most
  // on this project is the installed app (CLAUDE.md, the print work).
  safariIpadStandalone: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)',
  safariIphoneStandalone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  firefoxMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.6; rv:131.0) Gecko/20100101 Firefox/131.0',
  firefoxIpad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/131.0 Mobile/15E148 Safari/605.1.15',
  samsung: 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Safari/537.36',
  opera: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36 OPR/115.0.0.0',
  // The iPad app's own beacon: it sets no User-Agent, so the server stores
  // URLSession's default (the dashboard's older fixtures write it as
  // `MusicForge/94 (iPad)`, which is the Feedback payload's hand-built UA).
  iosApp: 'MusicForge/94 CFNetwork/1568.300.101 Darwin/24.2.0',
  curl: 'curl/8.7.1',
};

describe('classifyBrowser (#350)', () => {
  it('Chrome, on every platform including iPadOS and iPhone (CriOS)', () => {
    for (const ua of [UA.chromeMac, UA.chromeWindows, UA.chromeAndroid, UA.chromeIpad, UA.chromeIphone]) {
      expect(classifyBrowser(ua)).toBe('Chrome');
    }
  });

  it('Edge before Chrome: Edg/, EdgA/ and EdgiOS/ all say Chrome or Safari too', () => {
    for (const ua of [UA.edgeMac, UA.edgeWindows, UA.edgeAndroid, UA.edgeIpad]) {
      expect(classifyBrowser(ua)).toBe('Edge');
    }
  });

  it('Samsung Internet before Chrome: it carries a Chrome/ token', () => {
    expect(classifyBrowser(UA.samsung)).toBe('Samsung Internet');
  });

  it('Safari when WebKit on an Apple OS has no other claim: Chrome, Edge and Firefox on iOS all end in Safari/', () => {
    for (const ua of [UA.safariMac, UA.safariIpad, UA.safariIphone]) {
      expect(classifyBrowser(ua)).toBe('Safari');
    }
  });

  it('the installed home-screen app and a WKWebView, with no Safari/ token, are Safari too', () => {
    expect(classifyBrowser(UA.safariIpadStandalone)).toBe('Safari');
    expect(classifyBrowser(UA.safariIphoneStandalone)).toBe('Safari');
  });

  it('Firefox, desktop (Firefox/) and iPadOS (FxiOS/)', () => {
    expect(classifyBrowser(UA.firefoxMac)).toBe('Firefox');
    expect(classifyBrowser(UA.firefoxIpad)).toBe('Firefox');
  });

  it('Other: no user agent, the iPad app, a script, and a browser outside the six buckets', () => {
    expect(classifyBrowser(undefined)).toBe('Other');
    expect(classifyBrowser('')).toBe('Other');
    expect(classifyBrowser(UA.iosApp)).toBe('Other');
    expect(classifyBrowser(UA.curl)).toBe('Other');
    // Opera is Chromium but is not Chrome; the bucket means the browser.
    expect(classifyBrowser(UA.opera)).toBe('Other');
  });
});

describe('browserBreakdown (#350)', () => {
  it('counts one browser per visitor, from the visitor\'s first row in the list (the newest in the stream), sorted by count', () => {
    const docs = [
      doc({ uid: 'u1', userAgent: UA.edgeMac }),
      doc({ uid: 'u1', userAgent: UA.edgeMac }),
      doc({ uid: 'u2', userAgent: UA.chromeIpad }),
      doc({ anonId: 'a1', userAgent: UA.chromeMac }),
      doc({ anonId: 'a2', userAgent: UA.safariIpad }),
      doc({ anonId: 'a3', userAgent: UA.safariIpad }),
      doc({ anonId: 'a4', userAgent: UA.safariIpad }),
    ];
    expect(browserBreakdown(docs)).toEqual([
      { label: 'Safari', count: 3 },
      { label: 'Chrome', count: 2 },
      { label: 'Edge', count: 1 },
    ]);
  });

  it('leaves iPad-app rows out — the app has no browser — and skips rows with no visitor key', () => {
    const docs = [
      doc({ uid: 'u-ios', platform: 'ios', userAgent: UA.iosApp }),
      doc({ anonId: 'ipad-old', userAgent: UA.iosApp }),
      doc({ userAgent: undefined }),
      doc({ uid: 'u1', userAgent: UA.safariMac }),
    ];
    expect(browserBreakdown(docs)).toEqual([{ label: 'Safari', count: 1 }]);
  });

  it('the same row decides as for the platform: a visitor whose latest row is the app is not a web visitor', () => {
    // Newest first, as the stream delivers them.
    const appLatest = [
      doc({ uid: 'u1', platform: 'ios', userAgent: UA.iosApp, receivedAt: at('2026-10-20T19:00:00Z') }),
      doc({ uid: 'u1', userAgent: UA.chromeIpad, receivedAt: at('2026-10-20T18:00:00Z') }),
    ];
    expect(browserBreakdown(appLatest)).toEqual([]);
    expect(platformBreakdown(appLatest)).toEqual([{ label: 'Web', count: 0 }, { label: 'iPad app', count: 1 }]);
    const webLatest = [
      doc({ uid: 'u1', userAgent: UA.safariIpad, receivedAt: at('2026-10-20T19:00:00Z') }),
      doc({ uid: 'u1', userAgent: UA.chromeIpad, receivedAt: at('2026-10-20T18:00:00Z') }),
      doc({ uid: 'u1', platform: 'ios', userAgent: UA.iosApp, receivedAt: at('2026-10-20T17:00:00Z') }),
    ];
    expect(browserBreakdown(webLatest)).toEqual([{ label: 'Safari', count: 1 }]);
    expect(platformBreakdown(webLatest)).toEqual([{ label: 'Web', count: 1 }, { label: 'iPad app', count: 0 }]);
  });

  it('is empty for no docs', () => {
    expect(browserBreakdown([])).toEqual([]);
  });
});

describe('platformBreakdown (#350)', () => {
  it('splits visitors into Web and iPad app from the stored platform field', () => {
    const docs = [
      doc({ uid: 'u1', platform: 'web', userAgent: UA.safariIpad }),
      doc({ uid: 'u2', platform: 'ios', userAgent: UA.iosApp }),
      doc({ uid: 'u2', platform: 'ios', userAgent: UA.iosApp }),
      doc({ anonId: 'a1', platform: 'web', userAgent: UA.chromeMac }),
      doc({ anonId: 'a2', platform: 'ios', userAgent: UA.iosApp }),
    ];
    expect(platformBreakdown(docs)).toEqual([
      { label: 'Web', count: 2 },
      { label: 'iPad app', count: 2 },
    ]);
  });

  it('falls back to the user-agent rule for rows before 2026-08-29 that have no platform field', () => {
    const docs = [
      doc({ anonId: 'old-ipad', userAgent: 'MusicForge/88' }),
      doc({ anonId: 'old-web', userAgent: UA.safariMac }),
      doc({ anonId: 'no-ua' }),
    ];
    expect(platformBreakdown(docs)).toEqual([
      { label: 'Web', count: 2 },
      { label: 'iPad app', count: 1 },
    ]);
  });

  it('dedupes per visitor the same way the device tile does: the first row in the list wins', () => {
    const docs = [
      doc({ uid: 'u1', platform: 'ios', userAgent: UA.iosApp }),
      doc({ uid: 'u1', platform: 'web', userAgent: UA.safariIpad }),
    ];
    expect(platformBreakdown(docs)).toEqual([{ label: 'Web', count: 0 }, { label: 'iPad app', count: 1 }]);
    expect(deviceBreakdown(docs).map((s) => s.count)).toEqual([1]);
  });

  it('always lists Web then iPad app, zero rows included — a two-way split reads the same way every day', () => {
    expect(
      platformBreakdown([doc({ uid: 'u2', platform: 'ios' }), doc({ uid: 'u1', platform: 'web' })])
    ).toEqual([
      { label: 'Web', count: 1 },
      { label: 'iPad app', count: 1 },
    ]);
    expect(
      platformBreakdown([doc({ uid: 'u2', platform: 'ios' }), doc({ uid: 'u3', platform: 'ios' }), doc({ uid: 'u1', platform: 'web' })])
    ).toEqual([
      { label: 'Web', count: 1 },
      { label: 'iPad app', count: 2 },
    ]);
  });
});

describe('signin_done rows in the 48h stream (#815)', () => {
  // A sign-in is no sighting of a visitor: the Devices and Builds panels read
  // the same rows as before the stream carried it.
  const signinOnly = [
    doc({ event: 'signin_done', provider: 'google', uid: 'u-1', anonId: 'a-1', userAgent: UA.edgeMac, build: 'abc1234@2026-10-27T10:00' }),
  ];

  it('a lone sign-in row leaves device, browser, platform and builds unchanged', () => {
    expect(deviceBreakdown(signinOnly)).toEqual([]);
    expect(browserBreakdown(signinOnly)).toEqual([]);
    expect(platformBreakdown(signinOnly).map((p) => p.count)).toEqual([0, 0]);
    expect(buildsInField(signinOnly)).toEqual([]);
  });

  it('a sign-in beside page views adds no visitor and no row', () => {
    const view = doc({ uid: 'u-1', anonId: 'a-1', userAgent: UA.edgeMac, build: 'abc1234@2026-10-27T10:00' });
    expect(buildsInField([view, ...signinOnly])).toEqual(buildsInField([view]));
    expect(deviceBreakdown([view, ...signinOnly])).toEqual(deviceBreakdown([view]));
  });
});
