// @vitest-environment happy-dom
//
// #1074: the Chords row in Your view, at its mount site (BarstockViewer hands
// ChartOptionsModal `yourView.chordNames`). Per song, per account: read from
// the profile's `barstockChordNames` map (songID-first), written through
// `setChordNames`, never through onUpdateRendition or Groove Sync. The page
// and the print draw the same numerals. Scaffold from
// BarstockViewer.writtenPitch.test.tsx (paged-body stubs) and
// BarstockViewer.print.test.tsx (the drawing stubbed, happy-dom has no canvas).
import { describe, it, expect, vi, afterEach, beforeEach, type Mock } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BarstockViewer } from './BarstockViewer';
import type { RasterizeOptions } from './print/rasterizeSheet';
import { stubFramePrint } from '@/test/printFrame';
import type { Setlist } from '@/types/setlist';

const profile = vi.hoisted(() => ({
  barstockChordNames: undefined as Record<string, 'numerals'> | undefined,
  setChordNames: vi.fn<(ref: unknown, choice: unknown) => Promise<void>>(async () => {}),
  setBarstockDefaults: vi.fn(async () => {}),
  lowercaseMinorNumerals: false,
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    profile: { barstockChordNames: profile.barstockChordNames },
    metronomeAutoStart: false,
    metronomePreview: undefined,
    loading: false,
    getBarstockDefaults: () => undefined,
    setBarstockDefaults: profile.setBarstockDefaults,
    setChordNames: profile.setChordNames,
    getPreferredKey: (_song: string, defaultKey: string) => defaultKey,
    printNoteNames: false,
    setPrintNoteNames: vi.fn(async () => {}),
    multiMeasureChords: false,
    setMultiMeasureChords: vi.fn(async () => {}),
    barstockWrittenPitch: true,
    lowercaseMinorNumerals: profile.lowercaseMinorNumerals,
  }),
}));

vi.mock('@/services/chartOptionsRegistry', () => ({
  getChartOptionsRegistry: () => Promise.resolve({ options: [], choices: [] }),
}));

const setlistsState = vi.hoisted(() => ({ setlists: [] as Setlist[], addItem: vi.fn() }));
vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: setlistsState.setlists,
    loading: false,
    addItem: setlistsState.addItem,
    createSetlist: vi.fn(),
    updateItemNotes: vi.fn(),
  }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [{ id: 'g1', name: 'Test Band' }] }) }));
vi.mock('@/services/chartOpenWatch', () => ({ markChartRendered: vi.fn(), markChartClosed: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/services/api', () => ({
  api: { setPersonalRenderParams: vi.fn(), updateSongMetadata: vi.fn() },
  setPersonalRenderParams: vi.fn(),
}));

// Leading, so the test can read what the viewer shares: the numerals must
// never be in it.
const grooveSync = vi.hoisted(() => ({ shareSong: vi.fn<(groupId: unknown, song: unknown, opts?: unknown) => Promise<void>>(async () => {}) }));
vi.mock('@/contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isLeading: true,
    leadingGroupId: 'g1',
    leaderTakeoverName: null,
    shareSong: grooveSync.shareSong,
    stopSharing: vi.fn(),
    syncPage: vi.fn(),
    dismissTakeoverToast: vi.fn(),
    getSessionForGroup: vi.fn(() => null),
    updatePlayhead: vi.fn(),
  }),
}));

type Images = { url: string; widthPt: number; heightPt: number }[];
type Rasterize = (els: readonly HTMLElement[], opts: RasterizeOptions) => Promise<Images>;
const raster = vi.hoisted(() => ({ fn: null as unknown as Mock<Rasterize>, printedChords: [] as string[] }));
vi.mock('./print/rasterizeSheet', async importOriginal => ({
  ...(await importOriginal<typeof import('./print/rasterizeSheet')>()),
  rasterizeElements: (els: readonly HTMLElement[], opts: RasterizeOptions) => raster.fn(els, opts),
}));

const SUNNY = 'Title: Sunny\nKey: Am\n\n[A]\n| Am7 | C7 | Fmaj7 | E7#9 |\nSunny ^yesterday ^my life ^was ^filled\n| Bb7 | Bm7b5 E7 |\n';
const KEYLESS = 'Title: Sunny\n\n[A]\n| Am7 | C7 |\n';
const SONG_ID = 'sng_sunny';

let observers: Array<() => void> = [];
class FakeResizeObserver {
  private cb: () => void;
  constructor(cb: () => void) { this.cb = cb; }
  observe() { observers.push(this.cb); }
  disconnect() { observers = observers.filter(o => o !== this.cb); }
  unobserve() {}
}

const original = { w: window.innerWidth, h: window.innerHeight };
function setViewport(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true });
}

beforeEach(() => {
  profile.barstockChordNames = undefined;
  profile.lowercaseMinorNumerals = false;
  profile.setChordNames.mockClear();
  profile.setBarstockDefaults.mockClear();
  grooveSync.shareSong.mockClear();
  raster.printedChords = [];
  raster.fn = vi.fn<Rasterize>(async (els) => {
    raster.printedChords = els.flatMap(el => Array.from(el.querySelectorAll('.sb-chord')).map(c => c.textContent ?? ''));
    return els.map((_, i) => ({ url: `blob:sheet-${i + 1}`, widthPt: 720, heightPt: 540 }));
  });
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.stubGlobal('print', vi.fn());
  stubFramePrint(vi.fn<(win: Window) => void>());
  observers = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    let width = 0;
    let height = 0;
    if (this.getAttribute('data-testid') === 'barstock-paged-body') {
      width = window.innerWidth;
      height = window.innerHeight;
    } else if (this.hasAttribute('data-block')) {
      height = 200;
    } else if (this.style.visibility === 'hidden' && (this.querySelector('.sb-head') || this.querySelector('.sb-foot'))) {
      height = 40;
    }
    return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect;
  });
  setViewport(1024, 768);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setViewport(original.w, original.h);
});

function renderChart(props: Partial<React.ComponentProps<typeof BarstockViewer>> = {}) {
  const queryClient = new QueryClient();
  const onUpdateRendition = vi.fn(async () => {});
  const onKeyChange = vi.fn();
  const ui = (p: Partial<React.ComponentProps<typeof BarstockViewer>>) => (
    <QueryClientProvider client={queryClient}>
      <BarstockViewer
        chartContent={SUNNY}
        songTitle="Sunny"
        songID={SONG_ID}
        defaultKey="Am"
        tempoBpm={null}
        tempoStyle={null}
        timeSignature={null}
        composer={null}
        onClose={vi.fn()}
        onUpdateRendition={onUpdateRendition}
        onKeyChange={onKeyChange}
        {...p}
      />
    </QueryClientProvider>
  );
  const result = render(ui(props));
  act(() => { observers.forEach(cb => cb()); });
  return { ...result, onUpdateRendition, onKeyChange, rerenderWith: (p: Partial<React.ComponentProps<typeof BarstockViewer>>) => result.rerender(ui({ ...props, ...p })) };
}

/** Every chord drawn on the on-screen pages, as text. */
const pageChords = () => Array.from(document.querySelectorAll('.sbv-page .sb-chord')).map(c => c.textContent);
const openChartOptions = () => fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));

describe('BarstockViewer Chords row (#1074)', () => {
  it('letters by default; the row shows Letters', () => {
    renderChart();
    expect(pageChords().slice(0, 4)).toEqual(['Am7', 'C7', 'Fmaj7', 'E7♯9']);
    openChartOptions();
    expect(screen.getByRole('radio', { name: 'Letters' }).getAttribute('aria-checked')).toBe('true');
  });

  it('a tap on Numerals redraws the page at once and stores the choice for this song, songID-first', () => {
    const { onUpdateRendition } = renderChart();
    openChartOptions();
    fireEvent.click(screen.getByRole('radio', { name: 'Numerals' }));
    expect(pageChords()).toEqual(['Im7', 'III7', 'VImaj7', 'V7♯9', '♭II7', 'IIm7♭5', 'V7']);
    expect(profile.setChordNames).toHaveBeenCalledTimes(1);
    expect(profile.setChordNames).toHaveBeenCalledWith({ songID: SONG_ID, title: 'Sunny' }, 'numerals');
    // Your view only: no rendition write, no barline or text-size write.
    expect(onUpdateRendition).not.toHaveBeenCalled();
    expect(profile.setBarstockDefaults).not.toHaveBeenCalled();
  });

  it('a song stored in numerals opens in numerals', () => {
    profile.barstockChordNames = { [SONG_ID]: 'numerals' };
    renderChart();
    expect(pageChords()[0]).toBe('Im7');
    openChartOptions();
    expect(screen.getByRole('radio', { name: 'Numerals' }).getAttribute('aria-checked')).toBe('true');
  });

  it('an entry under another song leaves this one in letters', () => {
    profile.barstockChordNames = { sng_other: 'numerals', 'Lush Life': 'numerals' };
    renderChart();
    expect(pageChords()[0]).toBe('Am7');
  });

  it('a transpose keeps the numerals as they were', () => {
    profile.barstockChordNames = { [SONG_ID]: 'numerals' };
    const { onKeyChange } = renderChart();
    const before = pageChords();
    openChartOptions();
    const grid = screen.getByText(/Published key/).parentElement!;
    fireEvent.click(within(grid).getByRole('button', { name: /^Cm?$/ }));
    expect(onKeyChange).toHaveBeenCalled();
    expect(pageChords()).toEqual(before);
  });

  it('Letters on a numerals song clears the choice', () => {
    profile.barstockChordNames = { [SONG_ID]: 'numerals' };
    renderChart();
    openChartOptions();
    fireEvent.click(screen.getByRole('radio', { name: 'Letters' }));
    expect(pageChords()[0]).toBe('Am7');
    expect(profile.setChordNames).toHaveBeenCalledWith({ songID: SONG_ID, title: 'Sunny' }, 'letters');
  });

  it('a chart with no key: letters, the row disabled with the reason, even if numerals were stored', () => {
    profile.barstockChordNames = { [SONG_ID]: 'numerals' };
    renderChart({ chartContent: KEYLESS });
    expect(pageChords()).toEqual(['Am7', 'C7']);
    openChartOptions();
    expect((screen.getByRole('radio', { name: 'Numerals' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('radio', { name: 'Letters' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('This chart has no key')).toBeTruthy();
  });

  it('a tap on one song does not carry to the next song in the viewer', () => {
    const { rerenderWith } = renderChart();
    openChartOptions();
    fireEvent.click(screen.getByRole('radio', { name: 'Numerals' }));
    expect(pageChords()[0]).toBe('Im7');
    rerenderWith({ songTitle: 'Blue Bossa', songID: 'sng_bossa', chartContent: 'Title: Blue Bossa\nKey: Am\n\n[A]\n| Am | Dm |\n' });
    act(() => { observers.forEach(cb => cb()); });
    expect(pageChords()).toEqual(['Am', 'Dm']);
  });

  it('a change stored from another device shows on the open chart', () => {
    const { rerenderWith } = renderChart();
    expect(pageChords()[0]).toBe('Am7');
    profile.barstockChordNames = { [SONG_ID]: 'numerals' };
    rerenderWith({});
    expect(pageChords()[0]).toBe('Im7');
  });

  it('what the leader shares carries no chord names', () => {
    profile.barstockChordNames = { [SONG_ID]: 'numerals' };
    renderChart();
    expect(grooveSync.shareSong).toHaveBeenCalled();
    for (const call of grooveSync.shareSong.mock.calls) {
      expect(JSON.stringify(call)).not.toMatch(/numeral|chordNames/i);
    }
  });

  it('print draws what the page shows: numerals in, numerals out', async () => {
    profile.barstockChordNames = { [SONG_ID]: 'numerals' };
    renderChart();
    const printButton = Array.from(screen.getByTestId('barstock-toolbar').querySelectorAll('button')).find(
      b => b.getAttribute('aria-label') === 'Print' && !b.closest('[data-overflow-menu]'),
    ) ?? screen.getAllByRole('button', { name: 'Print' })[0];
    fireEvent.click(printButton);
    await waitFor(() => expect(raster.fn).toHaveBeenCalledTimes(1));
    expect(raster.printedChords).toEqual(['Im7', 'III7', 'VImaj7', 'V7♯9', '♭II7', 'IIm7♭5', 'V7']);
  });
});

// Tom's T4: the personal "Lowercase numerals for minor chords" switch reaches
// the page through useUserProfile(), and only where a chart shows numerals.
describe('BarstockViewer lowercase numerals for minor chords', () => {
  const IN_C = 'Title: Sunny\nKey: C\n\n[A]\n| Dm7 | G7 | Cmaj7 | Bdim | Bm7b5 E7 |\n';

  it('switch on, chart in numerals: minor, diminished and half-diminished read lower case', () => {
    profile.lowercaseMinorNumerals = true;
    profile.barstockChordNames = { [SONG_ID]: 'numerals' };
    renderChart({ chartContent: IN_C, defaultKey: 'C' });
    expect(pageChords()).toEqual(['iim7', 'V7', 'Imaj7', 'viidim', 'viim7♭5', 'III7']);
  });

  it('switch off: the same chart keeps its upper-case numerals', () => {
    profile.barstockChordNames = { [SONG_ID]: 'numerals' };
    renderChart({ chartContent: IN_C, defaultKey: 'C' });
    expect(pageChords()).toEqual(['IIm7', 'V7', 'Imaj7', 'VIIdim', 'VIIm7♭5', 'III7']);
  });

  it('switch on, chart in letters: nothing changes', () => {
    profile.lowercaseMinorNumerals = true;
    renderChart({ chartContent: IN_C, defaultKey: 'C' });
    expect(pageChords()).toEqual(['Dm7', 'G7', 'Cmaj7', 'Bdim', 'Bm7♭5', 'E7']);
  });
});
