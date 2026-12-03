// Device library, Phase 3: the one-time notice "Charts now draw on your device".
// Who is owed it, when it is held back, and its words.
import { describe, it, expect } from 'vitest';
import { deviceRenderNoticeOwed, deviceRenderNoticeHeldBack } from './deviceRenderNoticeLogic';
import { DEVICE_RENDER_NOTICE_COPY } from './deviceRenderNoticeCopy';

describe('deviceRenderNoticeOwed', () => {
  const owed = { switchesConfirmed: true, switchOn: true, deviceLibraryOn: true, profile: {}, closedThisLoad: false };

  // #1051: a cached doc or a give-up can say on while the server says off. A
  // notice shown then blinks away, or is stamped for a thing that is not true.
  it('is not owed until the server has answered for both switches', () => {
    expect(deviceRenderNoticeOwed({ ...owed, switchesConfirmed: false })).toBe(false);
  });

  // Ruled 2026-11-21: the notice is owed only when what it says is true. With
  // the device library off for everyone, nothing of Eric's is kept on the
  // device for an account with no Drive, and nothing arrives by itself.
  it('is not owed while the device library is off', () => {
    expect(deviceRenderNoticeOwed({ ...owed, deviceLibraryOn: false })).toBe(false);
  });

  it('is owed again when the device library comes back on', () => {
    const off = { ...owed, deviceLibraryOn: false };
    expect(deviceRenderNoticeOwed(off)).toBe(false);
    expect(deviceRenderNoticeOwed({ ...off, deviceLibraryOn: true })).toBe(true);
  });

  it('is owed on the switch, confirmed, with a loaded profile that has no stamp', () => {
    expect(deviceRenderNoticeOwed(owed)).toBe(true);
  });

  it('is not owed off the switch', () => {
    expect(deviceRenderNoticeOwed({ ...owed, switchOn: false })).toBe(false);
  });

  it('is not owed while the profile is loading or absent', () => {
    expect(deviceRenderNoticeOwed({ ...owed, profile: null })).toBe(false);
  });

  it('is not owed once the profile holds a stamp', () => {
    expect(deviceRenderNoticeOwed({ ...owed, profile: { deviceRenderNoticeSeenAt: '2026-11-21T00:00:00.000Z' } })).toBe(false);
  });

  it('reads a null stamp as absent', () => {
    expect(deviceRenderNoticeOwed({ ...owed, profile: { deviceRenderNoticeSeenAt: null } })).toBe(true);
  });

  it('is not owed once it was closed in this page load', () => {
    expect(deviceRenderNoticeOwed({ ...owed, closedThisLoad: true })).toBe(false);
  });
});

describe('deviceRenderNoticeHeldBack', () => {
  const clear = { chartOpen: false, chartLoading: false, whatsNewOpen: false, otherDialogOpen: false, pathname: '/' };

  // A loading chart is a chart being opened: the notice must not show over its
  // spinner, vanish when the chart draws and return when it closes.
  it('is held back while a chart is loading', () => {
    expect(deviceRenderNoticeHeldBack({ ...clear, chartLoading: true })).toBe(true);
  });

  it('is held back over an open chart', () => {
    expect(deviceRenderNoticeHeldBack({ ...clear, chartOpen: true })).toBe(true);
  });

  it('is held back while Updated Charts is open', () => {
    expect(deviceRenderNoticeHeldBack({ ...clear, whatsNewOpen: true })).toBe(true);
  });

  it('is held back while another dialog is open', () => {
    expect(deviceRenderNoticeHeldBack({ ...clear, otherDialogOpen: true })).toBe(true);
  });

  it.each(['/song/all-of-me', '/setlist/abc/print', '/songforge', '/songforge/abc', '/settings'])(
    'is held back on %s',
    (pathname) => {
      expect(deviceRenderNoticeHeldBack({ ...clear, pathname })).toBe(true);
    },
  );

  it.each(['/', '/browse', '/setlists', '/setlist/abc'])('shows on %s with nothing open', (pathname) => {
    expect(deviceRenderNoticeHeldBack({ ...clear, pathname })).toBe(false);
  });
});

describe('DEVICE_RENDER_NOTICE_COPY', () => {
  it('holds the words of the spec, whole', () => {
    expect(DEVICE_RENDER_NOTICE_COPY.title).toBe('Charts now draw on your device');
    expect(DEVICE_RENDER_NOTICE_COPY.body).toBe(
      "MusicForge now keeps Eric's charts on this device and draws them here, so key changes are faster and work with a weak connection. New and changed charts arrive by themselves. If a chart looks wrong or slow, tell us.",
    );
    expect(DEVICE_RENDER_NOTICE_COPY.gotIt).toBe('Got it');
    expect(DEVICE_RENDER_NOTICE_COPY.feedback).toBe('Send feedback');
  });

  it('holds no exclamation mark', () => {
    for (const text of Object.values(DEVICE_RENDER_NOTICE_COPY)) expect(text).not.toContain('!');
  });
});
