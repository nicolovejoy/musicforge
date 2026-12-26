// @vitest-environment happy-dom
//
// #753: BarStock Print opens the print dialog in one tap. The songbook sheet
// the paged viewer draws, laid out for letter paper (#786), is drawn to page
// images (#856; the drawing is stubbed here, happy-dom has no canvas) that
// the shared print surface prints, with the PDF viewer's "Preparing…" toast
// meanwhile; the frame's print() is called once; there is no print-preview
// screen and no new tab. Mock scaffold follows BarstockViewer.toolbarWidth.test.tsx.
import { describe, it, expect, vi, afterEach, beforeEach, type Mock } from 'vitest';
import { act, render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react';
import { BarstockViewer } from './BarstockViewer';
import { PRINT_COPY, PRINT_SURFACE_BODY_CLASS } from './print/printSurfaceLogic';
import type { RasterizeOptions } from './print/rasterizeSheet';
import { frameSurface, printFrame, stubFramePrint } from '@/test/printFrame';

type Images = { url: string; widthPt: number; heightPt: number }[];
type Rasterize = (els: readonly HTMLElement[], opts: RasterizeOptions) => Promise<Images>;
const raster = vi.hoisted(() => ({ fn: null as unknown as Mock<Rasterize> }));
vi.mock('./print/rasterizeSheet', async importOriginal => ({
  ...(await importOriginal<typeof import('./print/rasterizeSheet')>()),
  rasterizeElements: (els: readonly HTMLElement[], opts: RasterizeOptions) => raster.fn(els, opts),
}));
const drawSheets = async (els: readonly HTMLElement[], opts: RasterizeOptions): Promise<Images> => {
  opts.onProgress?.(0, els.length);
  return els.map((_, i) => ({ url: `blob:sheet-${i + 1}`, widthPt: 720, heightPt: 540 }));
};
/** A drawing held until `release()`. */
function heldDrawing() {
  const held: { release: (() => void) | null } = { release: null };
  raster.fn = vi.fn<Rasterize>((els, opts) => new Promise<Images>(resolve => {
    held.release = () => { void drawSheets(els, opts).then(resolve); };
  }));
  return held;
}

const originalWidth = window.innerWidth;
const setWidth = (w: number) => {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
};

/** Stub `matchMedia`: `(pointer: coarse)` is true on a touch tablet, false on a PC; any other query is false. */
const stubPointer = (coarse: boolean) => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: coarse && query === '(pointer: coarse)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
};

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    metronomeAutoStart: false,
    // #197: default on; with no instrument prop the viewer still draws concert.
    barstockWrittenPitch: true,
    getBarstockDefaults: () => undefined,
    setBarstockDefaults: vi.fn(async () => {}),
  }),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], loading: false, addItem: vi.fn(), createSetlist: vi.fn(), updateItemNotes: vi.fn() }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: [] }),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
}));

vi.mock('@/services/api', () => ({
  api: { setPersonalRenderParams: vi.fn(), updateSongMetadata: vi.fn() },
}));

vi.mock('@/contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isLeading: false,
    leadingGroupId: null,
    leaderTakeoverName: null,
    shareSong: vi.fn(),
    stopSharing: vi.fn(),
    syncPage: vi.fn(),
    dismissTakeoverToast: vi.fn(),
    getSessionForGroup: vi.fn(() => null),
    updatePlayhead: vi.fn(),
  }),
}));

const CHART = 'Title: All of Me\nKey: C\n\n[A]\n| C | C | E7 | E7 |\n^ You took my heart';

function renderChart() {
  return render(
    <BarstockViewer
      chartContent={CHART}
      songTitle="All of Me"
      defaultKey="C"
      tempoBpm={null}
      tempoStyle={null}
      timeSignature={null}
      composer={null}
      onClose={vi.fn()}
    />,
  );
}

const rowPrint = () =>
  Array.from(screen.getByTestId('barstock-toolbar').querySelectorAll('button')).find(
    b => b.getAttribute('aria-label') === 'Print' && !b.closest('[data-overflow-menu]'),
  );
// The Print button's surface is in the print frame (#775); Cmd+P's is in the top document.
const surface = frameSurface;
const topSurface = () => document.querySelector<HTMLElement>('[data-testid="print-surface"]');

let print: ReturnType<typeof vi.fn<(win: Window) => void>>;
let topPrint: ReturnType<typeof vi.fn<() => void>>;
let open: ReturnType<typeof vi.fn>;

beforeEach(() => {
  raster.fn = vi.fn(drawSheets);
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  print = vi.fn<(win: Window) => void>();
  topPrint = vi.fn<() => void>();
  open = vi.fn();
  vi.stubGlobal('print', topPrint);
  stubFramePrint(print);
  vi.stubGlobal('open', open);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setWidth(originalWidth);
  document.body.classList.remove(PRINT_SURFACE_BODY_CLASS);
});

describe('BarstockViewer Print (#753)', () => {
  it('one tap: draws the songbook sheet to images and calls the frame\'s print once, no preview, no tab', async () => {
    setWidth(1440);
    stubPointer(true);
    renderChart();
    expect(surface()).toBeNull();
    fireEvent.click(rowPrint()!);

    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(raster.fn).toHaveBeenCalledTimes(1);
    expect(surface()!.querySelectorAll('.print-surface-page img').length).toBeGreaterThan(0);
    // #786: a touch tablet in a window wider than tall prints a landscape sheet.
    expect(surface()!.innerHTML).toContain('size: letter landscape');
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(false);
    expect(topPrint).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: /Print preview/ })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Print layout' })).toBeNull();
  });

  it('a PC (fine pointer) in a wide window prints portrait', async () => {
    setWidth(1440);
    stubPointer(false);
    renderChart();
    fireEvent.click(rowPrint()!);

    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(surface()!.querySelectorAll('.print-surface-page img').length).toBeGreaterThan(0);
    expect(surface()!.innerHTML).not.toContain('landscape');
  });

  it('the ⋯ row prints the same way at a narrow phone width (320, where Print folds)', async () => {
    setWidth(320);
    renderChart();
    fireEvent.click(screen.getByLabelText('More options'));
    const menu = within(screen.getByLabelText('More options').closest('[data-overflow-menu]') as HTMLElement);
    fireEvent.click(menu.getByLabelText('Print'));

    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(surface()!.querySelectorAll('.print-surface-page img').length).toBeGreaterThan(0);
    // #786: the phone layout prints portrait.
    expect(surface()!.innerHTML).not.toContain('landscape');
    expect(screen.getByLabelText('More options').getAttribute('aria-expanded')).toBe('false');
  });

  // #856: like the PDF viewer, a toast while the pages are drawn, and both
  // Print controls busy and disabled until the print is up.
  it('shows "Preparing…" and holds both Print controls busy while the pages are drawn', async () => {
    setWidth(1440);
    const held = heldDrawing();
    renderChart();
    fireEvent.click(rowPrint()!);
    await waitFor(() => expect(held.release).not.toBeNull());
    expect(screen.getByText('Preparing the print…')).toBeTruthy();
    expect(rowPrint()!.disabled).toBe(true);
    expect(rowPrint()!.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(rowPrint()!);
    expect(raster.fn).toHaveBeenCalledTimes(1);

    act(() => { held.release!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/^Preparing/)).toBeNull();
    expect(rowPrint()!.disabled).toBe(false);
    expect(rowPrint()!.hasAttribute('aria-busy')).toBe(false);
  });

  it('the ⋯ row is busy and disabled too while the pages are drawn', async () => {
    setWidth(320);
    const held = heldDrawing();
    renderChart();
    const more = screen.getByLabelText('More options');
    const menuPrint = () =>
      within(more.closest('[data-overflow-menu]') as HTMLElement).getByLabelText('Print') as HTMLButtonElement;
    fireEvent.click(more);
    fireEvent.click(menuPrint());
    await waitFor(() => expect(held.release).not.toBeNull());
    fireEvent.click(more);
    expect(menuPrint().disabled).toBe(true);
    expect(menuPrint().getAttribute('aria-busy')).toBe('true');
    act(() => { held.release!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
  });

  it('a failed drawing shows the print failure toast', async () => {
    setWidth(1440);
    raster.fn = vi.fn(async () => { throw Object.assign(new Error('no'), { name: 'RasterTaintedError' }); });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderChart();
    fireEvent.click(rowPrint()!);
    expect(await screen.findByText(PRINT_COPY.failed)).toBeTruthy();
    expect(print).not.toHaveBeenCalled();
    expect(rowPrint()!.disabled).toBe(false);
  });

  it('closing the viewer tears the surface down', async () => {
    setWidth(1440);
    const { unmount } = renderChart();
    fireEvent.click(rowPrint()!);
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(surface()).not.toBeNull();
    unmount();
    expect(printFrame()).toBeNull();
  });

  it('a browser-started print (Cmd+P) mounts the songbook sheet on beforeprint and releases it on afterprint', () => {
    renderChart();
    window.dispatchEvent(new Event('beforeprint'));
    expect(topSurface()!.querySelector('.print-page.sb-sheet')).not.toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(true);
    expect(print).not.toHaveBeenCalled();
    expect(topPrint).not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(new Event('afterprint')); });
    expect(topSurface()).toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(false);
  });

  it('no longer sets the retired chart-viewer-open print class', () => {
    renderChart();
    expect(document.body.classList.contains('chart-viewer-open')).toBe(false);
  });
});
