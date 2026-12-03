// @vitest-environment happy-dom
//
// Spin must choose a saved row, then use that row's existing loadSong path.
// This pins the seam App uses rather than reconstructing an arrangement from
// a catalog title (which loses the saved rendition and duplicate identity).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Instrument, SongSummary } from '@/types/catalog';
import type { PdfMetadata } from '@/types/app';
import type { Setlist } from '@/types/setlist';

const liveSetlist = vi.hoisted(() => ({ value: null as unknown }));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlist: () => ({ setlist: liveSetlist.value, loading: false }),
  useSetlists: () => ({ removeItem: vi.fn(), reorderItems: vi.fn(), updateItem: vi.fn(), updateItemNotes: vi.fn() }),
}));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [], getMembers: vi.fn(async () => []) }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'nico' } }) }));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => ({ publisher: null, loading: false, error: null, claim: vi.fn() }) }));
vi.mock('@/services/setlistFirestoreService', () => ({
  copySetlist: vi.fn(), shareSetlistWithGroup: vi.fn(), transferSetlist: vi.fn(),
}));
vi.mock('@/services/userProfileService', () => ({ getUserDisplayNames: vi.fn(async () => new Map()) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/services/chartOptionsRegistry', () => ({ useChartOptionsRegistry: () => null }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/services/api', () => ({ getPersonalRenderParams: (() => { const held = {}; return () => held; })(),
  api: {
    getCachedKeys: vi.fn().mockResolvedValue({ default_key: 'c' }),
    generatePDF: vi.fn().mockResolvedValue({ url: 'https://test.local/chart.pdf', cached: false, generation_time_ms: 1 }),
  },
}));
vi.mock('@/services/pdfDownload', () => ({ downloadPdfBlob: vi.fn().mockResolvedValue(new Blob(['pdf'])) }));
vi.mock('./pdfCacheStorage', () => ({
  getCachedPdf: vi.fn().mockResolvedValue(null), putCachedPdf: vi.fn().mockResolvedValue(undefined),
  listCachedPdfKeys: vi.fn().mockResolvedValue([]), sweepPdfCache: vi.fn().mockResolvedValue(undefined),
  requestPersistentStorage: vi.fn().mockResolvedValue(false),
}));

import { SetlistViewer } from './SetlistViewer';
import { api } from '@/services/api';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };
const song: SongSummary = { title: 'Spin Arrangement', song_id: 'spin-arrangement', default_key: 'c', format: 'standard', available_params: ['lyricsLanguage', 'alternateChords'], has_lyrics: true };

const setlist: Setlist = {
  id: 'setlist-spin', name: 'Spin', ownerId: 'nico', shares: [], createdAt: new Date(), updatedAt: new Date(),
  items: [{
    id: 'saved-g', songTitle: song.title, songID: song.song_id, position: 0, notes: null,
    rendition: { title: song.title, concertKey: 'g', octaveOffset: 2, lyricsLanguage: 'fr', options: { alternateChords: 'oldreal' } },
  }],
};

beforeEach(() => {
  liveSetlist.value = setlist;
  if (!URL.createObjectURL) {
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => {};
  }
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('SetlistViewer Spin controller', () => {
  it('selects the saved item and opens its saved arrangement through loadSong', async () => {
    const onOpenPdfUrl = vi.fn();
    const onSetlistNav = vi.fn();
    const onRegisterSpinHandler = vi.fn();

    render(<SetlistViewer
      setlist={setlist} instrument={piano} catalog={[song]} onOpenPdfUrl={onOpenPdfUrl}
      onOpenBarstock={vi.fn()} onSetlistNav={onSetlistNav} onBack={vi.fn()} songViewerOpen={false}
      onRegisterSpinHandler={onRegisterSpinHandler}
    />);

    await waitFor(() => expect(onRegisterSpinHandler).toHaveBeenCalled());
    const pick = onRegisterSpinHandler.mock.calls.find(([handler]) => handler)?.[0];
    expect(pick).toBeTypeOf('function');
    const selection = pick();
    expect(selection.songTitle).toBe(song.title);

    await selection.open();
    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
    expect(onOpenPdfUrl.mock.calls[0][1]).toMatchObject({ key: 'g', initialChoiceValues: { alternateChords: 'oldreal', lyricsLanguage: 'fr' } });
    expect(onOpenPdfUrl.mock.calls[0][2]).toBe(2);
    expect(onSetlistNav.mock.calls.find(([nav]) => nav)?.[0]).toMatchObject({ itemId: 'saved-g' });
    expect(onSetlistNav.mock.invocationCallOrder[0]).toBeLessThan(onOpenPdfUrl.mock.invocationCallOrder[0]);
  });

  it('prefetches the saved lyrics language along with the other chart options', async () => {
    render(<SetlistViewer
      setlist={setlist} instrument={piano} catalog={[song]} onOpenPdfUrl={vi.fn()}
      onOpenBarstock={vi.fn()} onSetlistNav={vi.fn()} onBack={vi.fn()} songViewerOpen={false}
    />);
    await waitFor(() => expect(api.generatePDF).toHaveBeenCalled());
    expect(vi.mocked(api.generatePDF).mock.calls[0][6]).toEqual({ alternateChords: 'oldreal', lyricsLanguage: 'fr' });
    expect(vi.mocked(api.generatePDF).mock.calls[0][8]).toEqual({ source: 'prefetch' });
  });

  it('keeps duplicate entries distinct and routes next/previous through the chosen item', async () => {
    const duplicated: Setlist = {
      ...setlist,
      items: [
        { ...setlist.items[0], id: 'saved-g', rendition: { ...setlist.items[0].rendition!, concertKey: 'g' } },
        { ...setlist.items[0], id: 'saved-a', position: 1, rendition: { ...setlist.items[0].rendition!, concertKey: 'a' } },
      ],
    };
    liveSetlist.value = duplicated;
    const onOpenPdfUrl = vi.fn();
    const onSetlistNav = vi.fn();
    const onRegisterSpinHandler = vi.fn();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    try {
      render(<SetlistViewer
        setlist={duplicated} instrument={piano} catalog={[song]} onOpenPdfUrl={onOpenPdfUrl}
        onOpenBarstock={vi.fn()} onSetlistNav={onSetlistNav} onBack={vi.fn()} songViewerOpen={false}
        onRegisterSpinHandler={onRegisterSpinHandler}
      />);
      await waitFor(() => expect(onRegisterSpinHandler).toHaveBeenCalled());
      const pick = onRegisterSpinHandler.mock.calls[0][0];
      await pick()!.open();
      await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
      expect(onOpenPdfUrl.mock.calls[0][1]).toMatchObject({ key: 'a' });
      const selectedNav = onSetlistNav.mock.calls.find(([nav]) => nav)?.[0];
      expect(selectedNav).toMatchObject({ itemId: 'saved-a', currentIndex: 1 });

      await selectedNav.onPrevSong();
      await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalledTimes(2));
      expect(onOpenPdfUrl.mock.calls[1][1]).toMatchObject({ key: 'g' });
      expect(onSetlistNav.mock.calls.filter(([nav]) => nav?.itemId === 'saved-g')).toHaveLength(1);
    } finally {
      random.mockRestore();
    }
  });

  it('preserves the BarStock key instead of opening catalog defaults; stored presentation options are tolerated and no longer read (#738)', async () => {
    const barstock: SongSummary = {
      title: 'Spin BarStock', song_id: 'spin-barstock', default_key: 'c', format: 'barstock',
      chart_content: 'C7 | F7', available_params: [],
    };
    const barstockSetlist: Setlist = {
      ...setlist,
      items: [{
        id: 'barstock-g', songTitle: barstock.title, songID: barstock.song_id, position: 0, notes: null,
        rendition: { title: barstock.title, concertKey: 'g', octaveOffset: 0, options: { barstockTextScale: '1.2', barstockShowBarlines: true } },
      }],
    };
    liveSetlist.value = barstockSetlist;
    const onOpenBarstock = vi.fn();
    const onRegisterSpinHandler = vi.fn();
    render(<SetlistViewer
      setlist={barstockSetlist} instrument={piano} catalog={[barstock]} onOpenPdfUrl={vi.fn()}
      onOpenBarstock={onOpenBarstock} onSetlistNav={vi.fn()} onBack={vi.fn()} songViewerOpen={false}
      onRegisterSpinHandler={onRegisterSpinHandler}
    />);
    await waitFor(() => expect(onRegisterSpinHandler).toHaveBeenCalled());
    await onRegisterSpinHandler.mock.calls[0][0]()!.open();
    expect(onOpenBarstock).toHaveBeenCalledWith(
      barstock, 'g', undefined, { bpm: null, timeSignature: null },
    );
  });

  it('Spin can land on a Drive-held BarStock row, and opens it in the BarStock viewer (chart library stage 1)', async () => {
    // Same harness as the BarStock test above, with the chart held in Drive:
    // catalog entry `song_id: 'drv:bs1'`, setlist item `songID: 'drv:bs1'`.
    const driveBarstock: SongSummary = {
      title: 'Drive BarStock', song_id: 'drv:bs1', default_key: 'c', format: 'barstock',
      chart_content: 'C7 | F7', available_params: [],
    };
    const driveSetlist: Setlist = {
      ...setlist,
      items: [{
        id: 'drive-barstock', songTitle: driveBarstock.title, songID: 'drv:bs1', position: 0, notes: null,
        rendition: { title: driveBarstock.title, concertKey: 'g', octaveOffset: 0 },
      }],
    };
    liveSetlist.value = driveSetlist;
    const onOpenBarstock = vi.fn();
    const register = vi.fn();
    render(<SetlistViewer
      setlist={driveSetlist} instrument={piano} catalog={[driveBarstock]} onOpenPdfUrl={vi.fn()}
      onOpenBarstock={onOpenBarstock} onSetlistNav={vi.fn()} onBack={vi.fn()} songViewerOpen={false}
      onRegisterSpinHandler={register}
    />);
    await waitFor(() => expect(register).toHaveBeenCalled());
    const selection = register.mock.calls[0][0]();
    expect(selection).not.toBeNull();
    await selection!.open();
    expect(onOpenBarstock).toHaveBeenCalledWith(driveBarstock, expect.anything(), undefined, expect.anything());
  });

  describe('an uploaded PDF row (#708)', () => {
    const drivePdf: SongSummary = {
      title: 'Drive PDF', song_id: 'drv:pdf1', default_key: 'c', format: 'pdf-upload', pdf_file_id: 'pdf1', available_params: [],
    };
    const pdfSetlist: Setlist = {
      ...setlist,
      items: [{
        id: 'drive-pdf', songTitle: drivePdf.title, songID: 'drv:pdf1', position: 0, notes: null,
        rendition: { title: drivePdf.title, concertKey: '', octaveOffset: 0 },
      }],
    };
    const pdfMetadata: PdfMetadata = {
      songTitle: drivePdf.title, songID: 'drv:pdf1', key: 'c', defaultKey: 'c', clef: 'treble', cached: true, generationTimeMs: 0, uploaded: true,
    };
    const latestHandler = (register: ReturnType<typeof vi.fn>) => register.mock.calls.filter(([handler]) => handler).at(-1)![0];

    it('Spin can land on a held one, and opens it from the holder\'s Drive', async () => {
      liveSetlist.value = pdfSetlist;
      const onOpenPdfUrl = vi.fn();
      const onOpenUploadedPdf = vi.fn(async () => ({ pdfUrl: 'blob:drive-pdf', metadata: pdfMetadata }));
      const register = vi.fn();
      render(<SetlistViewer
        setlist={pdfSetlist} instrument={piano} catalog={[drivePdf]} onOpenPdfUrl={onOpenPdfUrl}
        onOpenBarstock={vi.fn()} onSetlistNav={vi.fn()} onBack={vi.fn()} songViewerOpen={false}
        onOpenUploadedPdf={onOpenUploadedPdf} onRegisterSpinHandler={register}
      />);
      await waitFor(() => expect(register).toHaveBeenCalled());
      const selection = latestHandler(register)();
      expect(selection).not.toBeNull();
      expect(selection.songTitle).toBe(drivePdf.title);
      await selection.open();
      expect(onOpenUploadedPdf).toHaveBeenCalledWith(drivePdf);
      expect(onOpenPdfUrl).toHaveBeenCalledWith('blob:drive-pdf', expect.objectContaining({ uploaded: true }), 0, {});
      expect(api.generatePDF).not.toHaveBeenCalled();
    });

    it('Spin does not offer one that nothing here can open', async () => {
      liveSetlist.value = pdfSetlist;
      const register = vi.fn();
      render(<SetlistViewer
        setlist={pdfSetlist} instrument={piano} catalog={[drivePdf]} onOpenPdfUrl={vi.fn()}
        onOpenBarstock={vi.fn()} onSetlistNav={vi.fn()} onBack={vi.fn()} songViewerOpen={false}
        onRegisterSpinHandler={register}
      />);
      await waitFor(() => expect(register).toHaveBeenCalled());
      expect(latestHandler(register)()).toBeNull();
    });

    it('a Spin cancelled while the PDF is being read opens nothing and revokes the late URL', async () => {
      liveSetlist.value = pdfSetlist;
      const onOpenPdfUrl = vi.fn();
      const onSetlistNav = vi.fn();
      const pending = deferred<{ pdfUrl: string; metadata: PdfMetadata }>();
      const onOpenUploadedPdf = vi.fn(() => pending.promise);
      const register = vi.fn();
      const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
      try {
        render(<SetlistViewer
          setlist={pdfSetlist} instrument={piano} catalog={[drivePdf]} onOpenPdfUrl={onOpenPdfUrl}
          onOpenBarstock={vi.fn()} onSetlistNav={onSetlistNav} onBack={vi.fn()} songViewerOpen={false}
          onOpenUploadedPdf={onOpenUploadedPdf} onRegisterSpinHandler={register}
        />);
        await waitFor(() => expect(register).toHaveBeenCalled());
        let spinCurrent = true;
        const opening = latestHandler(register)().open(() => spinCurrent);
        await waitFor(() => expect(onOpenUploadedPdf).toHaveBeenCalled());
        spinCurrent = false; // Escape increments App's generation before the read lands.
        pending.resolve({ pdfUrl: 'blob:late-pdf', metadata: pdfMetadata });
        await opening;
        expect(onOpenPdfUrl).not.toHaveBeenCalled();
        expect(onSetlistNav).not.toHaveBeenCalledWith(expect.objectContaining({ itemId: 'drive-pdf' }));
        expect(revoke).toHaveBeenCalledWith('blob:late-pdf');
      } finally {
        revoke.mockRestore();
      }
    });
  });

  it('does not offer unavailable rows and clears its registered callback on unmount', async () => {
    const onOpenPdfUrl = vi.fn();
    const onRegisterSpinHandler = vi.fn();
    const rendered = render(<SetlistViewer
      setlist={setlist} instrument={piano} catalog={[song]} onOpenPdfUrl={onOpenPdfUrl}
      onOpenBarstock={vi.fn()} onSetlistNav={vi.fn()} onBack={vi.fn()} songViewerOpen={false}
      onRegisterSpinHandler={onRegisterSpinHandler}
    />);
    await waitFor(() => expect(onRegisterSpinHandler).toHaveBeenCalled());
    const staleSelection = onRegisterSpinHandler.mock.calls[0][0]()!;
    rendered.unmount();
    await staleSelection.open();
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
    expect(onRegisterSpinHandler.mock.calls.at(-1)?.[0]).toBeNull();

    liveSetlist.value = setlist;
    const unavailableRegister = vi.fn();
    render(<SetlistViewer
      setlist={setlist} instrument={piano} catalog={[]} onOpenPdfUrl={vi.fn()}
      onOpenBarstock={vi.fn()} onSetlistNav={vi.fn()} onBack={vi.fn()} songViewerOpen={false}
      onRegisterSpinHandler={unavailableRegister}
    />);
    await waitFor(() => expect(unavailableRegister).toHaveBeenCalled());
    expect(unavailableRegister.mock.calls[0][0]()).toBeNull();

    const drvRegister = vi.fn();
    const drvSetlist: Setlist = {
      ...setlist,
      items: [{ ...setlist.items[0], songID: 'drv:private-pdf' }],
    };
    liveSetlist.value = drvSetlist;
    // Another song only: a same-titled one would stand in for the Drive file
    // and open (chart import Phase 3, Part B), so Spin would offer it.
    render(<SetlistViewer
      setlist={drvSetlist} instrument={piano} catalog={[{ ...song, title: 'Another Tune', song_id: 'another-tune' }]} onOpenPdfUrl={vi.fn()}
      onOpenBarstock={vi.fn()} onSetlistNav={vi.fn()} onBack={vi.fn()} songViewerOpen={false}
      onRegisterSpinHandler={drvRegister}
    />);
    await waitFor(() => expect(drvRegister).toHaveBeenCalled());
    expect(drvRegister.mock.calls[0][0]()).toBeNull();
  });

  it('suppresses a late PDF open after Spin cancellation or setlist unmount', async () => {
    // The normal window prefetch takes the first four rows. Pick row five so
    // this test owns the in-flight render instead of observing a cache hit.
    const delayedSetlist: Setlist = {
      ...setlist,
      items: Array.from({ length: 5 }, (_, position) => ({
        ...setlist.items[0], id: `delayed-${position}`, position,
      })),
    };
    liveSetlist.value = delayedSetlist;
    const onOpenPdfUrl = vi.fn();
    const onSetlistNav = vi.fn();
    const onRegisterSpinHandler = vi.fn();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    const rendered = render(<SetlistViewer
      setlist={delayedSetlist} instrument={piano} catalog={[song]} onOpenPdfUrl={onOpenPdfUrl}
      onOpenBarstock={vi.fn()} onSetlistNav={onSetlistNav} onBack={vi.fn()} songViewerOpen={false}
      onRegisterSpinHandler={onRegisterSpinHandler}
    />);
    await waitFor(() => expect(onRegisterSpinHandler).toHaveBeenCalled());
    // Let the ordinary window prefetch finish before this test installs its
    // deferred response; the deferred call below then belongs only to Spin.
    await waitFor(() => expect(api.generatePDF).toHaveBeenCalledTimes(4));
    vi.mocked(api.generatePDF).mockClear();
    const pending = deferred<{ url: string; cached: boolean; generation_time_ms: number }>();
    vi.mocked(api.generatePDF).mockImplementationOnce(() => pending.promise);
    let spinCurrent = true;
    const opening = onRegisterSpinHandler.mock.calls[0][0]()!.open(() => spinCurrent);
    await waitFor(() => expect(api.generatePDF).toHaveBeenCalled());
    spinCurrent = false; // Escape increments App's generation before this resolves.
    pending.resolve({ url: 'https://test.local/late.pdf', cached: false, generation_time_ms: 1 });
    await opening;
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
    expect.soft(onSetlistNav).not.toHaveBeenCalledWith(expect.objectContaining({ itemId: 'delayed-4' }));

    rendered.unmount();
    const unmountSetlist: Setlist = {
      ...delayedSetlist,
      id: 'unmount-setlist',
      items: delayedSetlist.items.map((item, position) => ({ ...item, id: `unmount-${position}` })),
    };
    liveSetlist.value = unmountSetlist;
    const afterUnmountOpen = vi.fn();
    const afterUnmountNav = vi.fn();
    const afterUnmountRegister = vi.fn();
    const beforeUnmountPrefetch = vi.mocked(api.generatePDF).mock.calls.length;
    const afterUnmountRender = render(<SetlistViewer
      setlist={unmountSetlist} instrument={piano} catalog={[song]} onOpenPdfUrl={afterUnmountOpen}
      onOpenBarstock={vi.fn()} onSetlistNav={afterUnmountNav} onBack={vi.fn()} songViewerOpen={false}
      onRegisterSpinHandler={afterUnmountRegister}
    />);
    await waitFor(() => expect(afterUnmountRegister).toHaveBeenCalled());
    await waitFor(() => expect(vi.mocked(api.generatePDF).mock.calls.length).toBeGreaterThan(beforeUnmountPrefetch));
    const afterUnmount = deferred<{ url: string; cached: boolean; generation_time_ms: number }>();
    vi.mocked(api.generatePDF).mockClear();
    vi.mocked(api.generatePDF).mockImplementationOnce(() => afterUnmount.promise);
    const selection = afterUnmountRegister.mock.calls[0][0]()!;
    const staleOpening = selection.open();
    await waitFor(() => expect(api.generatePDF).toHaveBeenCalledTimes(1));
    afterUnmountRender.unmount();
    afterUnmount.resolve({ url: 'https://test.local/after-unmount.pdf', cached: false, generation_time_ms: 1 });
    await staleOpening;
    expect(afterUnmountOpen).not.toHaveBeenCalled();
    expect(afterUnmountNav).not.toHaveBeenCalledWith(expect.objectContaining({ itemId: 'unmount-4' }));
    random.mockRestore();
  });

  it('does not let a selection from a replaced setlist use the new setlist loader', async () => {
    const replacement: Setlist = {
      ...setlist,
      id: 'replacement-setlist',
      items: [{ ...setlist.items[0], id: 'replacement-item', rendition: { ...setlist.items[0].rendition!, concertKey: 'a' } }],
    };
    const onOpenPdfUrl = vi.fn();
    const onRegisterSpinHandler = vi.fn();
    const rendered = render(<SetlistViewer
      setlist={setlist} instrument={piano} catalog={[song]} onOpenPdfUrl={onOpenPdfUrl}
      onOpenBarstock={vi.fn()} onSetlistNav={vi.fn()} onBack={vi.fn()} songViewerOpen={false}
      onRegisterSpinHandler={onRegisterSpinHandler}
    />);
    await waitFor(() => expect(onRegisterSpinHandler).toHaveBeenCalled());
    const staleSelection = onRegisterSpinHandler.mock.calls[0][0]()!;

    liveSetlist.value = replacement;
    rendered.rerender(<SetlistViewer
      setlist={replacement} instrument={piano} catalog={[song]} onOpenPdfUrl={onOpenPdfUrl}
      onOpenBarstock={vi.fn()} onSetlistNav={vi.fn()} onBack={vi.fn()} songViewerOpen={false}
      onRegisterSpinHandler={onRegisterSpinHandler}
    />);
    await waitFor(() => expect(onRegisterSpinHandler.mock.calls.filter(([handler]) => handler).length).toBeGreaterThan(1));
    await staleSelection.open();
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
  });
});


describe('SetlistViewer live ownership', () => {
  it.each([
    { routeOwner: 'nico', nextOwner: 'receiver', before: true, after: false },
    { routeOwner: 'giver', nextOwner: 'nico', before: false, after: true },
  ])('updates owner controls from $routeOwner to $nextOwner without a route reload', ({ routeOwner, nextOwner, before, after }) => {
    const route = { ...setlist, ownerId: routeOwner, items: [] };
    liveSetlist.value = route;
    const viewer = <SetlistViewer
      setlist={route} instrument={piano} catalog={[]} onOpenPdfUrl={vi.fn()}
      onOpenBarstock={vi.fn()} onSetlistNav={vi.fn()} onBack={vi.fn()} songViewerOpen={false}
    />;
    const { rerender } = render(viewer);
    expect(Boolean(screen.queryByRole('button', { name: 'Share' }))).toBe(before);
    expect(Boolean(screen.queryByRole('button', { name: 'Export' }))).toBe(before);
    liveSetlist.value = { ...route, ownerId: nextOwner };
    rerender(<SetlistViewer {...viewer.props} />);
    expect(Boolean(screen.queryByRole('button', { name: 'Share' }))).toBe(after);
    expect(Boolean(screen.queryByRole('button', { name: 'Export' }))).toBe(after);
  });
});


it.each(['Share', 'Transfer'])('hides an open %s sheet when live ownership moves away', async (action) => {
  const route: Setlist = { ...setlist, shares: [{ kind: 'group', id: 'group1' }], items: [] };
  liveSetlist.value = route;
  const props = {
    setlist: route, instrument: piano, catalog: [], onOpenPdfUrl: vi.fn(),
    onOpenBarstock: vi.fn(), onSetlistNav: vi.fn(), onBack: vi.fn(), songViewerOpen: false,
  };
  const { rerender } = render(<SetlistViewer {...props} />);
  fireEvent.click(screen.getByRole('button', { name: action }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: `${action} setlist` })).not.toBeNull());
  liveSetlist.value = { ...route, ownerId: 'receiver' };
  rerender(<SetlistViewer {...props} />);
  expect(screen.queryByRole('dialog', { name: `${action} setlist` })).toBeNull();
});


it('lets a reader open an existing note but hides empty-note affordances', () => {
  const route: Setlist = {
    ...setlist,
    ownerId: 'someone-else',
    items: [
      { ...setlist.items[0], id: 'with-note', notes: 'Start softly' },
      { ...setlist.items[0], id: 'without-note', songTitle: 'No Note', notes: null, position: 1 },
    ],
  };
  liveSetlist.value = route;
  render(<SetlistViewer
    setlist={route} instrument={piano} catalog={[]} onOpenPdfUrl={vi.fn()}
    onOpenBarstock={vi.fn()} onSetlistNav={vi.fn()} onBack={vi.fn()} songViewerOpen={false}
  />);

  fireEvent.click(screen.getByRole('button', { name: `Setlist note for ${song.title}` }));
  expect(screen.getByText('Start softly')).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: 'Setlist note for this song in this setlist' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Add a setlist note for No Note' })).toBeNull();
});

it('closes an open note editor when live ownership moves away', () => {
  const route: Setlist = { ...setlist, items: [{ ...setlist.items[0], notes: 'Start softly' }] };
  liveSetlist.value = route;
  const props = {
    setlist: route, instrument: piano, catalog: [], onOpenPdfUrl: vi.fn(),
    onOpenBarstock: vi.fn(), onSetlistNav: vi.fn(), onBack: vi.fn(), songViewerOpen: false,
  };
  const { rerender } = render(<SetlistViewer {...props} />);
  fireEvent.click(screen.getByRole('button', { name: `Setlist note for ${song.title}` }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit the setlist note for this song' }));
  expect(screen.queryByRole('textbox', { name: 'Setlist note for this song in this setlist' })).not.toBeNull();
  liveSetlist.value = { ...route, ownerId: 'receiver' };
  rerender(<SetlistViewer {...props} />);
  expect(screen.queryByRole('textbox', { name: 'Setlist note for this song in this setlist' })).toBeNull();
  expect(screen.getByText('Start softly')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Edit the setlist note for this song' })).toBeNull();
});
