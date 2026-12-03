// @vitest-environment happy-dom
//
// #197: BarStock chord symbols in the player's written pitch. Scaffold from
// BarstockViewer.paged.test.tsx (mocks, ResizeObserver and
// getBoundingClientRect stubs, so pages appear in vitest). The profile mock
// carries `barstockWrittenPitch` (default on) and the viewer gets an
// `instrument` prop as App passes it.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BarstockViewer } from './BarstockViewer';
import type { Instrument } from '@/types/catalog';
import type { Setlist } from '@/types/setlist';

const profile = vi.hoisted(() => ({
  barstockWrittenPitch: true,
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    metronomeAutoStart: false,
    metronomePreview: undefined,
    loading: false,
    getBarstockDefaults: () => undefined,
    setBarstockDefaults: vi.fn(async () => {}),
    getPreferredKey: (_song: string, defaultKey: string) => defaultKey,
    printNoteNames: false,
    setPrintNoteNames: vi.fn(async () => {}),
    multiMeasureChords: false,
    setMultiMeasureChords: vi.fn(async () => {}),
    barstockWrittenPitch: profile.barstockWrittenPitch,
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

// The leader share is how a written key could leak: the viewer shares its
// rendition whole while leading, so the test leads and reads the payload.
const grooveSync = vi.hoisted(() => ({ shareSong: vi.fn(async () => {}) }));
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

const PIANO: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };
const TRUMPET: Instrument = { id: 'trumpet', label: 'Trumpet', transposition: 'Bb', clef: 'treble' };
const ALTO_SAX: Instrument = { id: 'alto-sax', label: 'Alto Sax', transposition: 'Eb', clef: 'treble' };

const CHART = 'Title: Every Morning\nKey: C\n\n[A]\n| C | F | G7 | C |\n^ Every ^morning ^when I ^rise';
const KEYLESS_CHART = 'Title: Every Morning\n\n[A]\n| C | F | G7 | C |\n^ Every ^morning ^when I ^rise';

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
  profile.barstockWrittenPitch = true;
  grooveSync.shareSong.mockClear();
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
  const onKeyChange = vi.fn();
  const result = render(
    <QueryClientProvider client={queryClient}>
      <BarstockViewer
        chartContent={CHART}
        songTitle="Every Morning"
        defaultKey="C"
        tempoBpm={null}
        tempoStyle={null}
        timeSignature={null}
        composer={null}
        onClose={vi.fn()}
        onKeyChange={onKeyChange}
        {...props}
      />
    </QueryClientProvider>,
  );
  act(() => { observers.forEach(cb => cb()); });
  return { ...result, onKeyChange };
}

/** The first chord drawn on the page, as text ('D', 'F♯'). */
const firstChord = () => document.querySelector('.sbv-page .sb-chord')?.textContent ?? document.querySelector('.sb-chord')?.textContent;
const chip = () => screen.getByRole('button', { name: 'Chart Options' });
const header = () => document.querySelector('.sb-head .sb-meta')?.textContent ?? '';
const lastShared = () => {
  const calls = grooveSync.shareSong.mock.calls as unknown as Array<[string, { concertKey?: string }]>;
  return calls[calls.length - 1]?.[1];
};

describe('BarstockViewer written pitch (#197)', () => {
  it('Trumpet with the setting on: chords, chip and header read the written key, with the concert key named', () => {
    renderChart({ instrument: TRUMPET });
    expect(firstChord()).toBe('D');
    expect(chip().textContent).toBe('D');
    expect(header()).toContain('Key of D (Concert C)');
  });

  it('Alto Sax reads A', () => {
    renderChart({ instrument: ALTO_SAX });
    expect(firstChord()).toBe('A');
    expect(chip().textContent).toBe('A');
    expect(header()).toContain('Key of A (Concert C)');
  });

  it('with the setting off, Trumpet reads concert', () => {
    profile.barstockWrittenPitch = false;
    renderChart({ instrument: TRUMPET });
    expect(firstChord()).toBe('C');
    expect(chip().textContent).toBe('C');
    expect(header()).toContain('Key of C');
    expect(header()).not.toContain('Concert');
  });

  it('Piano reads concert with the setting on', () => {
    renderChart({ instrument: PIANO });
    expect(firstChord()).toBe('C');
    expect(chip().textContent).toBe('C');
    expect(header()).toContain('Key of C');
    expect(header()).not.toContain('Concert');
  });

  it('no instrument (a bare render) reads concert', () => {
    renderChart();
    expect(firstChord()).toBe('C');
    expect(chip().textContent).toBe('C');
    expect(header()).not.toContain('Concert');
  });

  it('a chart with no Key: header is left alone on Trumpet (ruling 7)', () => {
    renderChart({ instrument: TRUMPET, chartContent: KEYLESS_CHART });
    expect(firstChord()).toBe('C');
    expect(chip().textContent).toBe('C');
    expect(header()).not.toContain('Concert');
    fireEvent.click(chip());
    expect(screen.getByText('Key')).toBeTruthy();
    expect(screen.queryByText(/Written key/)).toBeNull();
  });

  it('a grid tap on concert D calls onKeyChange("D"), the first chord reads E, and the shared rendition stays concert (ruling 3)', () => {
    const { onKeyChange } = renderChart({ instrument: TRUMPET });
    expect(lastShared()?.concertKey).toBe('C');
    fireEvent.click(chip());
    expect(screen.getByText('Concert Key')).toBeTruthy();
    expect(screen.getByText('Published key: C')).toBeTruthy();
    expect(screen.getByText('Written key: D (Concert C)')).toBeTruthy();
    const grid = screen.getByText(/Published key/).parentElement!;
    // The concert grid highlights the concert key, not the written one.
    expect(within(grid).getByRole('button', { name: 'C' }).className).toContain('outline-accent-strong');
    fireEvent.click(within(grid).getByRole('button', { name: 'D' }));
    expect(onKeyChange).toHaveBeenCalledWith('D');
    expect(firstChord()).toBe('E');
    expect(chip().textContent).toBe('E');
    expect(header()).toContain('Key of E (Concert D)');
    expect(lastShared()?.concertKey).toBe('D');
  });

  it('concert E on Trumpet spells sharp: chords F♯, chip F♯ with a sharp glyph', () => {
    renderChart({ instrument: TRUMPET, initialViewKey: 'E' });
    expect(firstChord()).toBe('F♯');
    expect(chip().textContent).toBe('F');
    expect(chip().querySelector('svg')).not.toBeNull();
    expect(header()).toContain('Key of F♯ (Concert E)');
  });
});
