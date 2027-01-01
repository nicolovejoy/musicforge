// @vitest-environment happy-dom
//
// Book-style page back, part 3: paging back from a chart's first page opens
// the previous chart on its last page. App hands the viewer `arriveAtEnd`;
// the viewer puts the page on the last view in the same commit that learns
// the page count, then calls `onArrivalConsumed`. A follower consumes it
// without moving. The viewer's own page-backs ask for it; the toolbar's
// Previous song does not. Mocks follow PDFViewer.pageRange.test.tsx and
// PDFViewer.navLinger.test.tsx; the react-pdf Document loads (or fails) per
// file on a timer, after the viewer's own reset-on-URL effect.
import { describe, it, expect, vi, afterEach, beforeEach, onTestFinished } from 'vitest';
import React, { useState } from 'react';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import { createRoot } from 'react-dom/client';
import { PDFViewer } from './PDFViewer';
import { NAV_HIDE_MS, pageIndicatorText } from './pdfViewerLogic';
import type { PdfMetadata, SetlistNavigation } from '@/types/app';
import type { MetronomeState } from './Metronome';

// Every indicator text any render worked out, so a flash of page one is caught.
vi.mock('./pdfViewerLogic', async () => {
  const actual = await vi.importActual<typeof import('./pdfViewerLogic')>('./pdfViewerLogic');
  return { ...actual, pageIndicatorText: vi.fn(actual.pageIndicatorText) };
});
const indicatorTexts = () => vi.mocked(pageIndicatorText).mock.results.map((r) => r.value as string);

const pdfDocs = vi.hoisted(() => ({
  pages: {} as Record<string, number>,
  fails: new Set<string>(),
  /** Fail the first load of these, then load: a stale URL or a first-load hiccup. */
  failsOnce: new Set<string>(),
}));
vi.mock('react-pdf', async () => {
  const { useEffect } = await vi.importActual<typeof import('react')>('react');
  function Document({ children, file, onLoadSuccess, onLoadError }: {
    children?: React.ReactNode; file: string;
    onLoadSuccess?: (doc: unknown) => void; onLoadError?: (e: Error) => void;
  }) {
    useEffect(() => {
      const t = setTimeout(() => {
        if (pdfDocs.failsOnce.delete(file)) onLoadError?.(new Error('load failed'));
        else if (pdfDocs.fails.has(file)) onLoadError?.(new Error('load failed'));
        else onLoadSuccess?.({ numPages: pdfDocs.pages[file] ?? 4 });
      }, 0);
      return () => clearTimeout(t);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once per mount, like a load
    return <div data-testid="pdf-doc">{children}</div>;
  }
  return {
    Document,
    Page: ({ pageNumber }: { pageNumber: number }) => <div data-testid="pdf-page">{pageNumber}</div>,
    pdfjs: { GlobalWorkerOptions: {} },
  };
});

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ metronomeAutoStart: false }) }));
vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], loading: false, addItem: vi.fn(), createSetlist: vi.fn(), updateItemNotes: vi.fn() }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('@/services/api', () => ({ api: { setPersonalRenderParams: vi.fn(), updateSongMetadata: vi.fn() } }));

const grooveSync = vi.hoisted(() => ({
  isLeading: false,
  leadingGroupId: null as string | null,
  shareSong: null as unknown as ReturnType<typeof vi.fn>,
}));
vi.mock('@/contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isLeading: grooveSync.isLeading,
    leadingGroupId: grooveSync.leadingGroupId,
    leaderTakeoverName: null,
    shareSong: grooveSync.shareSong,
    stopSharing: vi.fn(),
    syncPage: vi.fn(),
    dismissTakeoverToast: vi.fn(),
    getSessionForGroup: vi.fn(() => null),
  }),
}));

function baseMetronome(): MetronomeState {
  return {
    isPlaying: false, currentBeat: 0, totalBeatsPlayed: 0, songBeatsPlayed: 0, songMeasure: 0,
    isCountingIn: false, countInBeatsRemaining: 0, currentCountInBeat: -1, countInBars: 0,
    bpm: 120, timeSignature: '4/4', beatsPerMeasure: 4, soundType: 'woodBlock',
    subdivisionFeel: 'straight', volume: 0.8, visualIntensity: 'moderate',
    beatLevels: ['accent', 'normal', 'normal', 'normal'], tempoStyle: null,
    catalogBpm: 120, catalogTimeSig: '4/4', hasUserOverride: false, tempoLoaded: true,
    sessionActive: false, setBpm: vi.fn(), adjustBpm: vi.fn(), setTimeSignature: vi.fn(),
    setSoundType: vi.fn(), setSubdivisionFeel: vi.fn(), setVolume: vi.fn(),
    setVisualIntensity: vi.fn(), setCountInBars: vi.fn(), cycleBeatLevel: vi.fn(),
    toggle: vi.fn(), start: vi.fn(), stop: vi.fn(), tap: vi.fn(), endSession: vi.fn(),
    resetToDefaults: vi.fn(), loadSongTempo: vi.fn(), songChanged: vi.fn(), syncFromRendition: vi.fn(), visualActive: false, startPreview: vi.fn(),
  };
}
vi.mock('./Metronome', async () => {
  const actual = await vi.importActual<typeof import('./Metronome')>('./Metronome');
  return { ...actual, useMetronome: () => baseMetronome(), MetronomeOverlay: () => null };
});

const original = { w: window.innerWidth, h: window.innerHeight };
function setViewport(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true });
}

const metaOf = (songTitle: string, extra: Partial<PdfMetadata> = {}): PdfMetadata => ({
  songTitle, key: 'c', defaultKey: 'c', clef: 'treble', cached: true, generationTimeMs: 0, format: 'standard', ...extra,
});

interface HarnessProps {
  pdfUrl: string;
  metadata?: PdfMetadata;
  arriveAtEnd?: boolean;
  isFollowing?: boolean;
  setlistNav?: SetlistNavigation | null;
  /** The fresh URL the parent hands over when the viewer asks for a refresh. */
  refreshTo?: string;
}

let onArrivalConsumed: ReturnType<typeof vi.fn<() => void>>;

// As App does: the intent stays set until the viewer consumes it, then reads false.
// A refresh swaps the URL and keeps the intent, as PDF_REFRESHED does.
function Harness({ pdfUrl, metadata, arriveAtEnd = false, isFollowing, setlistNav, refreshTo }: HarnessProps) {
  const token = `${pdfUrl}|${arriveAtEnd}`;
  const [consumed, setConsumed] = useState<string | null>(null);
  const [refreshed, setRefreshed] = useState<string | null>(null);
  return (
    <PDFViewer
      pdfUrl={refreshed ?? pdfUrl}
      onRefresh={refreshTo ? () => setRefreshed(refreshTo) : undefined}
      metadata={metadata ?? metaOf('Song')}
      onClose={vi.fn()}
      isFollowing={isFollowing}
      setlistNav={setlistNav}
      arriveAtEnd={arriveAtEnd && consumed !== token}
      onArrivalConsumed={() => { onArrivalConsumed(); setConsumed(token); }}
    />
  );
}

const indicator = () => screen.getByTestId('page-indicator').textContent;
const waitIndicator = (text: string) => waitFor(() => expect(indicator()).toBe(text));

function swipe(direction: 'left' | 'right') {
  const content = screen.getByTestId('pdf-content');
  const startX = 200;
  const endX = direction === 'left' ? startX - 100 : startX + 100;
  fireEvent.touchStart(content, { touches: [{ clientX: startX, clientY: 0 }], targetTouches: [{ clientX: startX, clientY: 0 }] });
  fireEvent.touchMove(content, { touches: [{ clientX: endX, clientY: 0 }], targetTouches: [{ clientX: endX, clientY: 0 }] });
  fireEvent.touchEnd(content);
}

function nav(extra: Partial<SetlistNavigation> = {}): SetlistNavigation {
  return { currentIndex: 1, totalSongs: 3, onPrevSong: vi.fn(), onNextSong: vi.fn(), onPageTurn: vi.fn(), ...extra };
}

beforeEach(() => {
  setViewport(768, 1024);
  pdfDocs.pages = { 'url-a': 3, 'url-b': 4, 'url-b2': 4 };
  pdfDocs.fails = new Set();
  pdfDocs.failsOnce = new Set();
  grooveSync.isLeading = false;
  grooveSync.leadingGroupId = null;
  grooveSync.shareSong = vi.fn(() => Promise.resolve());
  onArrivalConsumed = vi.fn();
  vi.mocked(pageIndicatorText).mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setViewport(original.w, original.h);
  vi.restoreAllMocks();
});

describe('PDFViewer: arriving at the end of a chart', () => {
  it('1. portrait, 4 pages: opens on page 4, never draws page 1, consumes once', async () => {
    render(<Harness pdfUrl="url-b" arriveAtEnd />);
    await waitIndicator('(page 4 of 4)');
    expect(indicatorTexts()[0]).toBe('(page 4 of 4)');
    expect(indicatorTexts()).not.toContain('(page 1 of 4)');
    expect(onArrivalConsumed).toHaveBeenCalledTimes(1);
  });

  it.each([
    [4, '(page 3 of 4)'],
    [3, '(page 2 of 3)'],
    [2, '(page 1 of 2)'],
  ])('2. landscape pairs, %i pages: %s', async (pages, text) => {
    setViewport(1024, 768);
    pdfDocs.pages['url-b'] = pages;
    render(<Harness pdfUrl="url-b" arriveAtEnd />);
    await waitIndicator(text);
    expect(indicatorTexts()[0]).toBe(text);
    expect(onArrivalConsumed).toHaveBeenCalledTimes(1);
  });

  it('3. one page: (1 page), consumed once', async () => {
    pdfDocs.pages['url-b'] = 1;
    render(<Harness pdfUrl="url-b" arriveAtEnd />);
    await waitIndicator('(1 page)');
    expect(onArrivalConsumed).toHaveBeenCalledTimes(1);
  });

  it("4. one song of a PDF with many songs: the last page of the song's own range", async () => {
    pdfDocs.pages['url-col'] = 10;
    render(<Harness pdfUrl="url-col" metadata={metaOf('Third', { uploaded: true, songID: 'drv:col#p3-5', pageRange: { first: 3, last: 5 } })} arriveAtEnd />);
    await waitIndicator('(page 3 of 3)');
    expect(indicatorTexts()).not.toContain('(page 1 of 3)');
    expect(screen.getAllByTestId('pdf-page').map((p) => p.textContent)).toEqual(['5']);
  });

  it('5. without the intent: page 1, nothing consumed', async () => {
    render(<Harness pdfUrl="url-b" />);
    await waitIndicator('(page 1 of 4)');
    expect(onArrivalConsumed).not.toHaveBeenCalled();
  });

  it('6. following: page 1, the intent consumed once without moving', async () => {
    render(<Harness pdfUrl="url-b" arriveAtEnd isFollowing />);
    await waitIndicator('(page 1 of 4)');
    expect(onArrivalConsumed).toHaveBeenCalledTimes(1);
  });

  it("7. from chart A to chart B with the intent: B's last page; then a key change of B opens page 1", async () => {
    const view = render(<Harness pdfUrl="url-a" metadata={metaOf('A')} />);
    await waitIndicator('(page 1 of 3)');
    view.rerender(<Harness pdfUrl="url-b" metadata={metaOf('B')} arriveAtEnd />);
    await waitIndicator('(page 4 of 4)');
    expect(indicatorTexts()).not.toContain('(page 1 of 4)');
    expect(onArrivalConsumed).toHaveBeenCalledTimes(1);
    view.rerender(<Harness pdfUrl="url-b2" metadata={metaOf('B', { key: 'd' })} arriveAtEnd={false} />);
    await waitIndicator('(page 1 of 4)');
    expect(onArrivalConsumed).toHaveBeenCalledTimes(1);
  });

  it('8. a load error the reader sees drops the intent: consumed once, when the error shows', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    pdfDocs.fails.add('url-b');
    render(<Harness pdfUrl="url-b" arriveAtEnd />);
    // The automatic retry fails too: the error shows and the intent goes with it.
    await screen.findByText('load failed');
    expect(onArrivalConsumed).toHaveBeenCalledTimes(1);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(onArrivalConsumed).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a stale blob with no refresh to ask for', 'blob:b', undefined, 'blob:b'],
    ['a stale blob whose fresh URL fails too', 'blob:b', 'blob:b-fresh', 'blob:b-fresh'],
  ])('8b. %s: the expired error shows, consumed once', async (_label, url, refreshTo, failing) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    pdfDocs.fails.add(url);
    pdfDocs.fails.add(failing);
    render(<Harness pdfUrl={url} refreshTo={refreshTo} arriveAtEnd />);
    await screen.findByText('PDF expired. Close and reopen the song to reload.');
    expect(onArrivalConsumed).toHaveBeenCalledTimes(1);
  });

  it('8c. fails, then the automatic retry succeeds: the last page, consumed once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    pdfDocs.failsOnce.add('url-b');
    render(<Harness pdfUrl="url-b" arriveAtEnd />);
    await waitIndicator('(page 4 of 4)');
    expect(indicatorTexts()).not.toContain('(page 1 of 4)');
    expect(onArrivalConsumed).toHaveBeenCalledTimes(1);
  });

  it('8d. a stale blob, then the refreshed URL loads: the last page, consumed once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    pdfDocs.fails.add('blob:b');
    pdfDocs.pages['blob:b-fresh'] = 4;
    render(<Harness pdfUrl="blob:b" refreshTo="blob:b-fresh" arriveAtEnd />);
    await waitIndicator('(page 4 of 4)');
    expect(indicatorTexts()).not.toContain('(page 1 of 4)');
    expect(onArrivalConsumed).toHaveBeenCalledTimes(1);
  });

  it('9. the count already known: the same document given the intent goes to its last page', async () => {
    const view = render(<Harness pdfUrl="url-b" />);
    await waitIndicator('(page 1 of 4)');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitIndicator('(page 2 of 4)');
    view.rerender(<Harness pdfUrl="url-b" arriveAtEnd />);
    await waitIndicator('(page 4 of 4)');
    expect(onArrivalConsumed).toHaveBeenCalledTimes(1);
  });
});

describe('PDFViewer: paging back between two songs of one PDF', () => {
  // The songs share a URL, so the document stays mounted and no load fires.
  // A render alone cannot show a flash (a layout-effect fix re-renders too),
  // so this reads what the screen holds when the commit's task ends: a
  // MutationObserver callback runs in the microtask after the commit, before
  // the scheduler's next task (passive effects) and before a browser paints.
  it('17. from pages 3 to 5 back to pages 1 to 2 of the same PDF: lands on page 2, page 1 is never on screen', async () => {
    pdfDocs.pages['url-col'] = 10;
    const songOf = (first: number, last: number) => metaOf(`Song ${first}`, { uploaded: true, songID: `drv:col#p${first}-${last}`, pageRange: { first, last } });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    onTestFinished(async () => {
      await act(async () => { root.unmount(); });
      container.remove();
    });
    await act(async () => { root.render(<Harness pdfUrl="url-col" metadata={songOf(3, 5)} />); });
    await waitIndicator('(page 1 of 3)');

    const seen: string[] = [];
    const observer = new MutationObserver(() => {
      const el = container.querySelector('[data-testid="page-indicator"]');
      if (el) seen.push(el.textContent ?? '');
    });
    observer.observe(container, { subtree: true, childList: true, characterData: true });
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    env.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      root.render(<Harness pdfUrl="url-col" metadata={songOf(1, 2)} arriveAtEnd />);
      await waitFor(() => expect(container.querySelector('[data-testid="page-indicator"]')?.textContent).toBe('(page 2 of 2)'));
    } finally {
      env.IS_REACT_ACT_ENVIRONMENT = true;
      observer.disconnect();
    }
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter((t) => t !== '(page 2 of 2)')).toEqual([]);
    expect(onArrivalConsumed).toHaveBeenCalledTimes(1);
  });
});

describe('PDFViewer: who asks for the arrival', () => {
  it('10. ArrowLeft on page 1 asks for it; while following it does not', async () => {
    const setlistNav = nav();
    const view = render(<Harness pdfUrl="url-b" setlistNav={setlistNav} />);
    await waitIndicator('(page 1 of 4)');
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(setlistNav.onPrevSong).toHaveBeenCalledTimes(1);
    expect(setlistNav.onPrevSong).toHaveBeenCalledWith({ arriveAtEnd: true, quietToolbar: true });

    const following = nav();
    view.rerender(<Harness pdfUrl="url-b" setlistNav={following} isFollowing />);
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(following.onPrevSong).toHaveBeenCalledTimes(1);
    expect(following.onPrevSong).toHaveBeenCalledWith({ arriveAtEnd: false, quietToolbar: false });
  });

  it('11. a swipe right on page 1 asks for it', async () => {
    const setlistNav = nav();
    render(<Harness pdfUrl="url-b" setlistNav={setlistNav} />);
    await waitIndicator('(page 1 of 4)');
    swipe('right');
    expect(setlistNav.onPrevSong).toHaveBeenCalledTimes(1);
    expect(setlistNav.onPrevSong).toHaveBeenCalledWith({ arriveAtEnd: true, quietToolbar: true });
  });

  it("12. the toolbar's Previous song calls onPrevSong with nothing", async () => {
    const setlistNav = nav({ setlistId: 'sl1' });
    render(<Harness pdfUrl="url-b" setlistNav={setlistNav} />);
    await waitIndicator('(page 1 of 4)');
    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByRole('button', { name: 'Previous song' }));
    expect(setlistNav.onPrevSong).toHaveBeenCalledTimes(1);
    expect(setlistNav.onPrevSong).toHaveBeenCalledWith();
  });

  it('13. a key or swipe page turn reports a page turn; an arrival does not', async () => {
    const setlistNav = nav();
    const view = render(<Harness pdfUrl="url-b" setlistNav={setlistNav} />);
    await waitIndicator('(page 1 of 4)');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitIndicator('(page 2 of 4)');
    expect(setlistNav.onPageTurn).toHaveBeenCalledTimes(1);
    swipe('left');
    await waitIndicator('(page 3 of 4)');
    expect(setlistNav.onPageTurn).toHaveBeenCalledTimes(2);

    const arriving = nav();
    view.rerender(<Harness pdfUrl="url-a" setlistNav={arriving} arriveAtEnd />);
    await waitIndicator('(page 3 of 3)');
    expect(arriving.onPageTurn).not.toHaveBeenCalled();
  });
});

describe('PDFViewer: what an arrival shows', () => {
  const toast = () => screen.queryByTestId('page-count-toast');

  it('14. no "Page 1 of N" toast on an arrival; a plain open still shows it', async () => {
    const view = render(<Harness pdfUrl="url-b" arriveAtEnd />);
    await waitIndicator('(page 4 of 4)');
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(toast()).toBeNull();
    view.unmount();

    render(<Harness pdfUrl="url-b" />);
    await waitIndicator('(page 1 of 4)');
    await waitFor(() => expect(toast()).not.toBeNull());
  });

  it('15. the toolbar stays hidden through a page-back to the previous chart', () => {
    vi.useFakeTimers();
    const view = render(<Harness pdfUrl="url-a" metadata={metaOf('A')} />);
    act(() => { vi.advanceTimersByTime(0); });
    const toolbar = screen.getByTestId('pdf-toolbar');
    act(() => { vi.advanceTimersByTime(NAV_HIDE_MS); });
    expect(toolbar.className).toContain('opacity-0');

    view.rerender(<Harness pdfUrl="url-b" metadata={metaOf('B')} arriveAtEnd />);
    act(() => { vi.advanceTimersByTime(0); });
    expect(indicator()).toBe('(page 4 of 4)');
    expect(screen.getByTestId('pdf-toolbar').className).toContain('opacity-0');
  });

  it("16. leading: no share pairs B's page count with its first page; the share after the load carries the last view", async () => {
    grooveSync.isLeading = true;
    grooveSync.leadingGroupId = 'g1';
    const view = render(<Harness pdfUrl="url-a" metadata={metaOf('A')} />);
    await waitIndicator('(page 1 of 3)');
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalled());
    const before = grooveSync.shareSong.mock.calls.length;

    view.rerender(<Harness pdfUrl="url-b" metadata={metaOf('B')} arriveAtEnd />);
    await waitIndicator('(page 4 of 4)');
    await waitFor(() => {
      const last = grooveSync.shareSong.mock.calls.at(-1)![1] as { title: string; currentPage: number; pageCount?: number };
      expect(last).toMatchObject({ title: 'B', currentPage: 3, pageCount: 4 });
    });
    const songsForB = grooveSync.shareSong.mock.calls.slice(before)
      .map((c) => c[1] as { title: string; currentPage: number; pageCount?: number })
      .filter((s) => s.title === 'B');
    expect(songsForB.length).toBeGreaterThan(0);
    expect(songsForB.filter((s) => !!s.pageCount && s.currentPage === 0)).toEqual([]);
  });
});
