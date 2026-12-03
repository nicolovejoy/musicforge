// @vitest-environment happy-dom
//
// #537: the one-time banner for the macOS "Data Access Blocked" prompt. The
// decision is pinned in macDataAccessNoticeLogic.test.ts; this file pins the
// shell: it reads the real globals (display mode, user agent, touch points,
// localStorage), renders the ruled copy, and Dismiss writes the flag.

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MacDataAccessNotice } from './MacDataAccessNotice';
import { MAC_DATA_ACCESS_COPY, MAC_DATA_ACCESS_NOTICE_SEEN_KEY } from './macDataAccessNoticeLogic';

const MAC_CHROME_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
// iPadOS Safari sends the Mac Safari UA word for word; only its touch points mark it an iPad.
const IPAD_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

const realMatchMedia = window.matchMedia;
const realUserAgent = Object.getOwnPropertyDescriptor(window.navigator, 'userAgent');
const realMaxTouchPoints = Object.getOwnPropertyDescriptor(window.navigator, 'maxTouchPoints');

function setDevice({ ua, touchPoints, standalone }: { ua: string; touchPoints: number; standalone: boolean }) {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true });
  Object.defineProperty(window.navigator, 'maxTouchPoints', { value: touchPoints, configurable: true });
  window.matchMedia = ((query: string) => ({
    matches: standalone && query === '(display-mode: standalone)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

/** Swap `window.localStorage` for one test; happy-dom's Storage is a Proxy that vi.restoreAllMocks cannot unspy. */
function withLocalStorage(get: () => unknown, run: () => void) {
  const real = Object.getOwnPropertyDescriptor(window, 'localStorage');
  Object.defineProperty(window, 'localStorage', { configurable: true, get });
  try {
    run();
  } finally {
    if (real) Object.defineProperty(window, 'localStorage', real);
  }
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.matchMedia = realMatchMedia;
  if (realUserAgent) Object.defineProperty(window.navigator, 'userAgent', realUserAgent);
  else delete (window.navigator as unknown as Record<string, unknown>).userAgent;
  if (realMaxTouchPoints) Object.defineProperty(window.navigator, 'maxTouchPoints', realMaxTouchPoints);
  else delete (window.navigator as unknown as Record<string, unknown>).maxTouchPoints;
  window.localStorage.clear();
});

describe('MacDataAccessNotice (#537)', () => {
  it('renders the ruled copy in the installed app on a Mac', () => {
    setDevice({ ua: MAC_CHROME_UA, touchPoints: 0, standalone: true });
    render(<MacDataAccessNotice heldBack={false} />);

    expect(screen.getByRole('heading', { name: MAC_DATA_ACCESS_COPY.title })).toBeTruthy();
    expect(screen.getByText(MAC_DATA_ACCESS_COPY.body)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeTruthy();
  });

  it('Dismiss hides the banner and writes the seen flag', () => {
    setDevice({ ua: MAC_CHROME_UA, touchPoints: 0, standalone: true });
    render(<MacDataAccessNotice heldBack={false} />);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(screen.queryByRole('heading', { name: MAC_DATA_ACCESS_COPY.title })).toBeNull();
    expect(window.localStorage.getItem(MAC_DATA_ACCESS_NOTICE_SEEN_KEY)).not.toBeNull();
  });

  it('stays hidden once the flag is set', () => {
    setDevice({ ua: MAC_CHROME_UA, touchPoints: 0, standalone: true });
    window.localStorage.setItem(MAC_DATA_ACCESS_NOTICE_SEEN_KEY, '1');
    const { container } = render(<MacDataAccessNotice heldBack={false} />);
    expect(container.innerHTML).toBe('');
  });

  it('shows nothing when localStorage.getItem throws', () => {
    setDevice({ ua: MAC_CHROME_UA, touchPoints: 0, standalone: true });
    const throwing = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => {} };
    withLocalStorage(() => throwing, () => {
      const { container } = render(<MacDataAccessNotice heldBack={false} />);
      expect(container.innerHTML).toBe('');
    });
  });

  it('shows nothing when touching localStorage itself throws (blocked site data)', () => {
    setDevice({ ua: MAC_CHROME_UA, touchPoints: 0, standalone: true });
    withLocalStorage(() => { throw new Error('SecurityError'); }, () => {
      const { container } = render(<MacDataAccessNotice heldBack={false} />);
      expect(container.innerHTML).toBe('');
    });
  });

  it('shows nothing in a browser tab on a Mac', () => {
    setDevice({ ua: MAC_CHROME_UA, touchPoints: 0, standalone: false });
    const { container } = render(<MacDataAccessNotice heldBack={false} />);
    expect(container.innerHTML).toBe('');
  });

  it('shows nothing in the installed app on an iPad that reports Macintosh', () => {
    setDevice({ ua: IPAD_UA, touchPoints: 5, standalone: true });
    const { container } = render(<MacDataAccessNotice heldBack={false} />);
    expect(container.innerHTML).toBe('');
  });

  it('shows nothing while held back (a viewer is open) and does not mark it seen', () => {
    setDevice({ ua: MAC_CHROME_UA, touchPoints: 0, standalone: true });
    const { container, rerender } = render(<MacDataAccessNotice heldBack />);
    expect(container.innerHTML).toBe('');
    expect(window.localStorage.getItem(MAC_DATA_ACCESS_NOTICE_SEEN_KEY)).toBeNull();

    // The viewer closes: the banner comes back, still unseen.
    rerender(<MacDataAccessNotice heldBack={false} />);
    expect(screen.getByRole('heading', { name: MAC_DATA_ACCESS_COPY.title })).toBeTruthy();
  });
});
