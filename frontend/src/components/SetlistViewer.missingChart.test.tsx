// @vitest-environment happy-dom
//
// Bundle redesign, review round 2 (I1): an imported item that names a chart
// the user does not hold (chartId, no songID) must not resolve by title to a
// same-titled catalog song, must not render by title, and the row says where
// the chart comes from. Harness follows SetlistViewer.uploadedPdfGuard.test.tsx.
// Since chart import Phase 3, Part B, the reader's own chart of the song (a
// same-titled catalog song among them) stands in, with a line saying so: that
// is SetlistViewer.standIn.test.tsx. These rows have no chart of the song.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import type { Setlist } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';
import { ReaderPublisherContext } from '@/contexts/ReaderPublisherContext';

const h = vi.hoisted(() => ({ setlist: null as unknown, generatePDF: vi.fn(), getCachedKeys: vi.fn() }));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlist: () => ({ setlist: h.setlist, loading: false }),
  useSetlists: () => ({ removeItem: vi.fn(), reorderItems: vi.fn(), updateItem: vi.fn(), updateItemNotes: vi.fn() }),
}));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'nico' } }) }));
vi.mock('@/services/setlistFirestoreService', () => ({ copySetlist: vi.fn(), shareSetlistWithGroup: vi.fn(), transferSetlist: vi.fn() }));
vi.mock('@/services/userProfileService', () => ({ getUserDisplayNames: vi.fn(async () => new Map()) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/services/chartOptionsRegistry', () => ({ useChartOptionsRegistry: () => null }));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => ({ publisher: null, loading: false, error: null, claim: vi.fn() }) }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/services/api', () => ({ getPersonalRenderParams: (() => { const held = {}; return () => held; })(), api: { generatePDF: h.generatePDF, getCachedKeys: h.getCachedKeys } }));
vi.mock('@/services/pdfDownload', () => ({ downloadPdfBlob: vi.fn() }));
vi.mock('./pdfCacheStorage', () => ({
  getCachedPdf: vi.fn().mockResolvedValue(null),
  putCachedPdf: vi.fn().mockResolvedValue(true),
  listCachedPdfKeys: vi.fn().mockResolvedValue([]),
  sweepPdfCache: vi.fn().mockResolvedValue(undefined),
  requestPersistentStorage: vi.fn().mockResolvedValue(false),
}));

import { SetlistViewer } from './SetlistViewer';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

// A catalog song of another title: nothing on the shelf stands in for the chart nobody holds.
const otherSong = { title: 'Autumn Leaves', song_id: 'cat-autumn-leaves', default_key: 'c', available_params: [] } as unknown as SongSummary;

beforeEach(() => {
  vi.stubGlobal('alert', vi.fn());
  h.setlist = {
    id: 'sl-1', name: 'Imported', ownerId: 'nico', createdAt: new Date(), updatedAt: new Date(),
    items: [{ id: 'i-1', songTitle: 'All of Me', chartId: 'eric/all-of-me', position: 0, notes: null, rendition: { title: 'All of Me', concertKey: 'c', octaveOffset: 0 } }],
  } as Setlist;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('SetlistViewer row for a chart nobody holds', () => {
  it('says where to get it and never opens or renders anything, with no chart of the song on the shelf', async () => {
    const onOpenPdfUrl = vi.fn();
    const onOpenBarstock = vi.fn();
    render(
      <SetlistViewer
        setlist={h.setlist as Setlist}
        instrument={piano}
        catalog={[otherSong]}
        providers={undefined}
        onOpenPdfUrl={onOpenPdfUrl}
        onOpenBarstock={onOpenBarstock}
        onSetlistNav={vi.fn()}
        onBack={vi.fn()}
        songViewerOpen={false}
      />,
    );

    expect(screen.getByText('Get this chart from eric')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 10)); // let the mount prefetch run
    fireEvent.click(screen.getByText('All of Me'));
    await new Promise((r) => setTimeout(r, 10));

    expect(h.getCachedKeys).not.toHaveBeenCalled();
    expect(h.generatePDF).not.toHaveBeenCalled();
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
    expect(onOpenBarstock).not.toHaveBeenCalled();
    expect(window.alert).not.toHaveBeenCalled();
  });

  it('a chartId row carrying the owner\'s drv: id, opened by someone else, is missing here too: the label, never an alert (Review Focus 1)', async () => {
    h.setlist = {
      ...(h.setlist as Setlist),
      ownerId: 'someone-else',
      items: [{ id: 'i-1', songTitle: 'All of Me', chartId: 'eric/ghost', songID: 'drv:owners-file', position: 0, notes: null, rendition: { title: 'All of Me', concertKey: 'c', octaveOffset: 0 } }],
    } as Setlist;
    const onOpenPdfUrl = vi.fn();
    const onOpenBarstock = vi.fn();
    render(
      <SetlistViewer
        setlist={h.setlist as Setlist}
        instrument={piano}
        catalog={[otherSong]}
        providers={undefined}
        onOpenPdfUrl={onOpenPdfUrl}
        onOpenBarstock={onOpenBarstock}
        onSetlistNav={vi.fn()}
        onBack={vi.fn()}
        songViewerOpen={false}
      />,
    );

    expect(screen.getByText('Get this chart from eric')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 10)); // let the mount prefetch run
    fireEvent.click(screen.getByText('All of Me'));
    await new Promise((r) => setTimeout(r, 10));

    expect(h.getCachedKeys).not.toHaveBeenCalled();
    expect(h.generatePDF).not.toHaveBeenCalled();
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
    expect(onOpenBarstock).not.toHaveBeenCalled();
    expect(window.alert).not.toHaveBeenCalled();
  });

  it('the same row never says "Get this chart from" while the Drive list is still loading, and opens once the Drive copy is on the shelf', async () => {
    h.setlist = {
      ...(h.setlist as Setlist),
      ownerId: 'nico',
      items: [{ id: 'i-1', songTitle: 'All of Me', chartId: 'eric/ghost', songID: 'drv:owners-file', position: 0, notes: null, rendition: { title: 'All of Me', concertKey: 'c', octaveOffset: 0 } }],
    } as Setlist;
    const onOpenBarstock = vi.fn();
    const props = {
      setlist: h.setlist as Setlist,
      instrument: piano,
      providers: undefined,
      onOpenPdfUrl: vi.fn(),
      onOpenBarstock,
      onSetlistNav: vi.fn(),
      onBack: vi.fn(),
      songViewerOpen: false,
    };
    // A same-titled catalog song: while the list loads it does not stand in,
    // and once the exact chart is on the shelf the exact chart wins.
    const sameTitle = { title: 'All of Me', song_id: 'cat-all-of-me', default_key: 'c', available_params: [] } as unknown as SongSummary;
    const { rerender } = render(<SetlistViewer {...props} catalog={[sameTitle]} driveListed={false} />);

    expect(screen.queryByText(/Get this chart from/)).toBeNull();
    expect(screen.queryByText('The catalog\'s chart')).toBeNull();

    // useCatalog's listCharts resolves: the owner's own Drive copy arrives.
    const ownCopy = { title: 'All of Me', song_id: 'drv:owners-file', chart_id: 'eric/ghost', format: 'barstock', chart_content: '| C |', default_key: 'c', available_params: [] } as unknown as SongSummary;
    rerender(<SetlistViewer {...props} catalog={[sameTitle, ownCopy]} driveListed />);
    await new Promise((r) => setTimeout(r, 10));
    fireEvent.click(screen.getByText('All of Me'));
    await new Promise((r) => setTimeout(r, 10));

    expect(onOpenBarstock).toHaveBeenCalledTimes(1);
    expect(onOpenBarstock.mock.calls[0][0]).toBe(ownCopy);
    expect(h.generatePDF).not.toHaveBeenCalled();
  });

  it('a copied setlist the viewer owns, whose drv: id names the source owner\'s file: once the Drive list has settled, the label, never an alert', async () => {
    // copySetlist keeps each row's drv: songID and chartId, so the copier
    // owns a row that names someone else's file.
    h.setlist = {
      ...(h.setlist as Setlist),
      ownerId: 'nico',
      items: [{ id: 'i-1', songTitle: 'All of Me', chartId: 'eric/ghost', songID: 'drv:leaders-file', position: 0, notes: null, rendition: { title: 'All of Me', concertKey: 'c', octaveOffset: 0 } }],
    } as Setlist;
    const onOpenBarstock = vi.fn();
    render(
      <SetlistViewer
        setlist={h.setlist as Setlist}
        instrument={piano}
        catalog={[otherSong]}
        driveListed
        providers={undefined}
        onOpenPdfUrl={vi.fn()}
        onOpenBarstock={onOpenBarstock}
        onSetlistNav={vi.fn()}
        onBack={vi.fn()}
        songViewerOpen={false}
      />,
    );

    expect(screen.getByText('Get this chart from eric')).toBeTruthy();
    fireEvent.click(screen.getByText('All of Me'));
    await new Promise((r) => setTimeout(r, 10));

    expect(onOpenBarstock).not.toHaveBeenCalled();
    expect(h.generatePDF).not.toHaveBeenCalled();
    expect(window.alert).not.toHaveBeenCalled();
  });

  it('a reader whose row is the owner\'s drv: file, not on their shelf: "Not in your library", and the tap does nothing', async () => {
    h.setlist = {
      ...(h.setlist as Setlist),
      ownerId: 'someone-else',
      items: [{ id: 'i-1', songTitle: 'All of Me', songID: 'drv:owners-file', position: 0, notes: null, rendition: { title: 'All of Me', concertKey: 'c', octaveOffset: 0 } }],
    } as Setlist;
    const onOpenPdfUrl = vi.fn();
    const onOpenBarstock = vi.fn();
    render(
      <SetlistViewer
        setlist={h.setlist as Setlist}
        instrument={piano}
        catalog={[otherSong]}
        driveListed
        providers={undefined}
        onOpenPdfUrl={onOpenPdfUrl}
        onOpenBarstock={onOpenBarstock}
        onSetlistNav={vi.fn()}
        onBack={vi.fn()}
        songViewerOpen={false}
      />,
    );

    expect(screen.getByText('Not in your library')).toBeTruthy();
    fireEvent.click(screen.getByText('All of Me'));
    await new Promise((r) => setTimeout(r, 10));

    expect(h.getCachedKeys).not.toHaveBeenCalled();
    expect(h.generatePDF).not.toHaveBeenCalled();
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
    expect(onOpenBarstock).not.toHaveBeenCalled();
    expect(window.alert).not.toHaveBeenCalled();
  });

  it('the same row shows no label while the Drive list is still loading', () => {
    h.setlist = {
      ...(h.setlist as Setlist),
      ownerId: 'someone-else',
      items: [{ id: 'i-1', songTitle: 'All of Me', songID: 'drv:owners-file', position: 0, notes: null, rendition: { title: 'All of Me', concertKey: 'c', octaveOffset: 0 } }],
    } as Setlist;
    render(
      <SetlistViewer
        setlist={h.setlist as Setlist}
        instrument={piano}
        catalog={[otherSong]}
        driveListed={false}
        providers={undefined}
        onOpenPdfUrl={vi.fn()}
        onOpenBarstock={vi.fn()}
        onSetlistNav={vi.fn()}
        onBack={vi.fn()}
        songViewerOpen={false}
      />,
    );

    expect(screen.queryByText('Not in your library')).toBeNull();
  });

  it('a tap on that row while the Drive list is still loading does nothing: no alert, nothing opened', async () => {
    h.setlist = {
      ...(h.setlist as Setlist),
      ownerId: 'nico',
      items: [{ id: 'i-1', songTitle: 'All of Me', songID: 'drv:owners-file', position: 0, notes: null, rendition: { title: 'All of Me', concertKey: 'c', octaveOffset: 0 } }],
    } as Setlist;
    const onOpenPdfUrl = vi.fn();
    const onOpenBarstock = vi.fn();
    render(
      <SetlistViewer
        setlist={h.setlist as Setlist}
        instrument={piano}
        catalog={[otherSong]}
        driveListed={false}
        providers={undefined}
        onOpenPdfUrl={onOpenPdfUrl}
        onOpenBarstock={onOpenBarstock}
        onSetlistNav={vi.fn()}
        onBack={vi.fn()}
        songViewerOpen={false}
      />,
    );

    fireEvent.click(screen.getByText('All of Me'));
    await new Promise((r) => setTimeout(r, 10));

    expect(h.getCachedKeys).not.toHaveBeenCalled();
    expect(h.generatePDF).not.toHaveBeenCalled();
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
    expect(onOpenBarstock).not.toHaveBeenCalled();
    expect(window.alert).not.toHaveBeenCalled();
  });

  // The publisher of the row's chart is the one reading, and the chart is
  // gone from their library: the row never tells them to get it from themselves.
  describe('a row whose chart its own publisher no longer holds', () => {
    const ownGone = (ownerId: string) => ({
      ...(h.setlist as Setlist),
      ownerId,
      items: [{ id: 'i-1', songTitle: 'All of Me', chartId: 'nico/all-of-me', songID: 'drv:deleted-file', position: 0, notes: null, rendition: { title: 'All of Me', concertKey: 'c', octaveOffset: 0 } }],
    } as Setlist);
    const renderAs = (readerPublisher: string | null, onOpenBarstock = vi.fn()) => render(
      <ReaderPublisherContext.Provider value={readerPublisher}>
        <SetlistViewer
          setlist={h.setlist as Setlist}
          instrument={piano}
          catalog={[otherSong]}
          driveListed
          providers={undefined}
          onOpenPdfUrl={vi.fn()}
          onOpenBarstock={onOpenBarstock}
          onSetlistNav={vi.fn()}
          onBack={vi.fn()}
          songViewerOpen={false}
        />
      </ReaderPublisherContext.Provider>,
    );

    it('the setlist owner who published it: the chart is gone, remove the line or import it again; never their own name, and the tap does nothing', async () => {
      h.setlist = ownGone('nico');
      const onOpenBarstock = vi.fn();
      renderAs('nico', onOpenBarstock);

      expect(screen.getByText('You no longer have this chart. Remove this line, or import the chart again.')).toBeTruthy();
      expect(screen.queryByText(/Get this chart from/)).toBeNull();
      fireEvent.click(screen.getByText('All of Me'));
      await new Promise((r) => setTimeout(r, 10));

      expect(onOpenBarstock).not.toHaveBeenCalled();
      expect(h.generatePDF).not.toHaveBeenCalled();
      expect(window.alert).not.toHaveBeenCalled();
    });

    it('the publisher reading someone else\'s setlist cannot remove the line: only the import', () => {
      h.setlist = ownGone('someone-else');
      renderAs('nico');

      expect(screen.getByText('You no longer have this chart. Import it again to open this line.')).toBeTruthy();
      expect(screen.queryByText(/Get this chart from/)).toBeNull();
    });

    it('any other reader still sees "Get this chart from" with the publisher\'s name', () => {
      h.setlist = ownGone('someone-else');
      renderAs('eric');

      expect(screen.getByText('Get this chart from nico')).toBeTruthy();
      expect(screen.queryByText(/You no longer have this chart/)).toBeNull();
    });
  });
});
