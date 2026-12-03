// @vitest-environment happy-dom
//
// Render on device, Task 3.2 (the prefetch wiring owed from Phase 2b): on the
// switch, a Drive-held LilyPond row whose score and Include set the mirror
// holds is engraved here, so the setlist prefetches it through renderChart
// (the drive request shape of a first open) and counts it for Save offline.
// Off the switch nothing changes: the row is neither counted nor prefetched,
// and the mirror is not read. Harness follows SetlistViewer.driveLilypond.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, act, fireEvent } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { Setlist } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';
import { InMemoryScoreMirror, type ScoreMirror } from '@/storage/scoreMirror';
import { MirrorProvider } from '@/contexts/MirrorContext';
import { RenderSwitchContext } from '@/contexts/RenderSwitchContext';

const liveSetlist = vi.hoisted(() => ({ value: null as unknown }));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlist: () => ({ setlist: liveSetlist.value, loading: false }),
  useSetlists: () => ({
    removeItem: vi.fn(),
    reorderItems: vi.fn(),
    updateItem: vi.fn(),
    updateItemNotes: vi.fn(),
  }),
}));

vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'nico' } }) }));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => ({ publisher: null, loading: false, error: null, claim: vi.fn() }) }));
vi.mock('@/services/setlistFirestoreService', () => ({ copySetlist: vi.fn(), shareSetlistWithGroup: vi.fn(), transferSetlist: vi.fn() }));
vi.mock('@/services/userProfileService', () => ({ getUserDisplayNames: vi.fn(async () => new Map()) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/services/chartOptionsRegistry', () => ({ useChartOptionsRegistry: () => null }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));

const generatePDF = vi.hoisted(() => vi.fn());
const getCachedKeys = vi.hoisted(() => vi.fn());
const renderChart = vi.hoisted(() => vi.fn());
const mirroredCoreText = vi.hoisted(() => vi.fn());

vi.mock('@/services/api', () => ({ getPersonalRenderParams: (() => { const held = {}; return () => held; })(), api: { generatePDF, getCachedKeys } }));
vi.mock('@/services/renderChart', () => ({
  renderChart,
  mirroredCoreText,
  releaseOwnedUrl: (r: { url: string; ownsObjectUrl: boolean }) => { if (r.ownsObjectUrl) URL.revokeObjectURL(r.url); },
}));
vi.mock('@/services/pdfDownload', () => ({ downloadPdfBlob: vi.fn() }));

vi.mock('./pdfCacheStorage', () => ({
  getCachedPdf: vi.fn().mockResolvedValue(null),
  putCachedPdf: vi.fn().mockResolvedValue(true),
  listCachedPdfKeys: vi.fn().mockResolvedValue(new Set()),
  sweepPdfCache: vi.fn().mockResolvedValue(undefined),
  requestPersistentStorage: vi.fn().mockResolvedValue(false),
}));

import { SetlistViewer } from './SetlistViewer';
import { putCachedPdf } from './pdfCacheStorage';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };
const CORE = 'songID = "body-and-soul"\nrefrainKey = df\n';

const bodyAndSoul = {
  title: 'Body and Soul', song_id: 'drv:ly1', default_key: 'c', format: 'lilypond', ly_file_id: 'ly1', chart_id: 'neonscribe/body-and-soul',
} as SongSummary;

const setlist = {
  id: 'sl-1',
  name: 'Eric Book',
  ownerId: 'nico',
  createdAt: new Date(),
  updatedAt: new Date(),
  items: [
    {
      id: 'item-1', songTitle: bodyAndSoul.title, songID: bodyAndSoul.song_id, position: 0, notes: null,
      rendition: { title: bodyAndSoul.title, concertKey: 'g', octaveOffset: 1 },
    },
  ],
} as Setlist;

async function mirrorHolding(): Promise<InMemoryScoreMirror> {
  const mirror = new InMemoryScoreMirror();
  await mirror.putScores([{
    key: 'drv:ly1', chartId: 'neonscribe/body-and-soul', fileId: 'ly1', form: 'lilypond',
    version: 'abc', updatedAt: '2026-11-05T00:00:00Z', text: CORE, includeVersion: 'inc-1', release: 12,
  }]);
  await mirror.putInclude({ includeVersion: 'inc-1', release: 12, files: { 'a.ily': '' } });
  return mirror;
}

const saveOffline = () => screen.getByRole('button', { name: 'Save this setlist for offline use' }) as HTMLButtonElement;

function renderViewer(opts: { switchOn: boolean; mirror: ScoreMirror | null }) {
  const wrap = (children: ReactNode) => (
    <RenderSwitchContext.Provider value={opts.switchOn}>
      <MirrorProvider mirror={opts.mirror}>{children}</MirrorProvider>
    </RenderSwitchContext.Provider>
  );
  render(wrap(
    <SetlistViewer
      setlist={liveSetlist.value as Setlist}
      instrument={piano}
      catalog={[bodyAndSoul]}
      providers={undefined}
      onOpenPdfUrl={vi.fn()}
      onOpenBarstock={vi.fn()}
      onSetlistNav={vi.fn()}
      onRenderLilypond={vi.fn()}
      onBack={vi.fn()}
      songViewerOpen={false}
    />,
  ));
}

beforeEach(() => {
  liveSetlist.value = setlist;
  vi.stubGlobal('alert', vi.fn());
  renderChart.mockResolvedValue({ url: 'blob:engraved', cached: false, generation_time_ms: 5, engravedHere: true, ownsObjectUrl: true });
  mirroredCoreText.mockResolvedValue(CORE);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('setlist prefetch engraves mirrored charts on the switch (render on device, Task 3.2)', () => {
  it('on the switch a mirrored chart counts as cacheable and is prefetched by engraving', async () => {
    renderViewer({ switchOn: true, mirror: await mirrorHolding() });

    await waitFor(() => expect(renderChart).toHaveBeenCalledTimes(1));
    const req = renderChart.mock.calls[0][0];
    // The first-open request shape (Task 2.10), at the item's rendition, so
    // the engraved PDF is cached under the key the row's open will ask for.
    expect(req).toMatchObject({
      title: 'Body and Soul', entry: bodyAndSoul, chartId: 'neonscribe/body-and-soul',
      concertKey: 'g', octaveOffset: 1, instrument: piano,
      drive: { fileId: 'ly1', baseOctave: expect.any(Number) },
      telemetry: { source: 'prefetch' },
    });
    await expect(req.drive.readCore()).resolves.toBe(CORE);
    expect(mirroredCoreText).toHaveBeenCalledWith('ly1');
    expect(generatePDF).not.toHaveBeenCalled();
    expect(getCachedKeys).not.toHaveBeenCalled();
    // Save offline counts it (with nothing cacheable the control is disabled).
    await waitFor(() => expect(saveOffline().disabled).toBe(false));
  });

  it('off the switch a Drive LilyPond row is not cacheable and not prefetched', async () => {
    const mirror = await mirrorHolding();
    const listHeads = vi.spyOn(mirror, 'listHeads');
    const getScore = vi.spyOn(mirror, 'getScore');
    renderViewer({ switchOn: false, mirror });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

    expect(renderChart).not.toHaveBeenCalled();
    expect(generatePDF).not.toHaveBeenCalled();
    expect(listHeads).not.toHaveBeenCalled();
    expect(getScore).not.toHaveBeenCalled();
    expect(saveOffline().disabled).toBe(true);
  });

  it('on the switch a chart whose Include set the mirror lacks is not prefetched', async () => {
    const mirror = new InMemoryScoreMirror();
    await mirror.putScores([{
      key: 'drv:ly1', chartId: 'neonscribe/body-and-soul', fileId: 'ly1', form: 'lilypond',
      version: 'abc', updatedAt: '2026-11-05T00:00:00Z', text: CORE, includeVersion: 'inc-missing',
    }]);
    renderViewer({ switchOn: true, mirror });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

    expect(renderChart).not.toHaveBeenCalled();
    expect(saveOffline().disabled).toBe(true);
  });

  it('Save offline stores the engraved chart pinned, under the setlist signature the offline check counts', async () => {
    const fetchStub = vi.fn(async () => new Response(new Blob(['%PDF'], { type: 'application/pdf' })));
    vi.stubGlobal('fetch', fetchStub);
    renderViewer({ switchOn: true, mirror: await mirrorHolding() });
    await waitFor(() => expect(saveOffline().disabled).toBe(false));
    await waitFor(() => expect(renderChart).toHaveBeenCalledTimes(1));
    fireEvent.click(saveOffline());

    await waitFor(() => expect(putCachedPdf).toHaveBeenCalledWith(expect.any(String), expect.any(Blob), expect.objectContaining({ driveLilypond: true }), { pinned: true }));
    // The window prefetch engraved once; the pinned save engraves again (renderChart's own cache answers it).
    expect(renderChart).toHaveBeenCalledTimes(2);
    expect(generatePDF).not.toHaveBeenCalled();
    expect(fetchStub).toHaveBeenCalledWith('blob:engraved');
  });

  it('releases the render result only when it owns the URL (engraved here, not a server URL)', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    renderViewer({ switchOn: true, mirror: await mirrorHolding() });
    await waitFor(() => expect(renderChart).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:engraved'));
    cleanup();
    revoke.mockClear();
    renderChart.mockClear();

    // The engine was down and the hosted twin answered: the server's URL is not ours to revoke.
    renderChart.mockResolvedValue({ url: 'https://s3.example/twin.pdf', cached: true, generation_time_ms: 5, engravedHere: false, ownsObjectUrl: false });
    renderViewer({ switchOn: true, mirror: await mirrorHolding() });
    await waitFor(() => expect(renderChart).toHaveBeenCalledTimes(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(revoke).not.toHaveBeenCalledWith('https://s3.example/twin.pdf');
    revoke.mockRestore();
  });
});
