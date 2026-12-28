// @vitest-environment happy-dom
//
// #267 P3 chart switcher — the two viewer-side controls. Each appears only
// when its counterpart exists: "Chord chart" on a sheet that has a chords view
// (#1087; App decides), "Sheet music" on a derived chart that was reached
// through the switcher. The chords view's Lyrics switch sits under Your view. Mock setup follows
// PDFViewer.metronomeOverlay.test.tsx.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PDFViewer } from './PDFViewer';
import { BarstockViewer } from './BarstockViewer';
import type { PdfMetadata } from '@/types/app';

afterEach(cleanup);

vi.mock('react-pdf', () => ({
  Document: ({ children }: { children?: React.ReactNode }) => <div data-testid="pdf-doc">{children}</div>,
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    metronomeAutoStart: false,
    getBarstockDefaults: () => undefined,
    setBarstockDefaults: vi.fn(async () => {}),
  }),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], addItem: vi.fn(), updateItemNotes: vi.fn() }),
  // #290: the viewers read the band gig note through this hook. A mock that
  // omits it throws "No export is defined on the mock" rather than falling
  // through to the real module — which is the point, since the real one
  // reaches Firestore.
  useSetlist: () => ({ setlist: null, loading: false }),
}));

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: [] }),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
}));

vi.mock('@/services/chartOptionsRegistry', () => ({
  getChartOptionsRegistry: () => Promise.resolve({ options: [], choices: [] }),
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

const METADATA: PdfMetadata = {
  songTitle: 'All of Me',
  key: 'c',
  defaultKey: 'c',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  format: 'standard',
};

const CHART = 'Title: All of Me\nKey: C\n\n[A]\n| C | C | E7 | E7 |\n^ You took my heart';

describe('sheet -> chord chart control', () => {
  it('is absent when the song has no derived chart', () => {
    render(<PDFViewer pdfUrl="blob:x" metadata={METADATA} onClose={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.queryByLabelText('Chord chart')).toBeNull();
  });

  it('opens the derived chart when the song has one', () => {
    const onOpenChordChart = vi.fn();
    render(<PDFViewer pdfUrl="blob:x" metadata={METADATA} onClose={vi.fn()} onOpenChordChart={onOpenChordChart} />);
    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByLabelText('Chord chart'));
    expect(onOpenChordChart).toHaveBeenCalledTimes(1);
  });

  it('is disabled and busy while the chords view is being fetched, and one tap opens it once', () => {
    const onOpenChordChart = vi.fn();
    const { rerender } = render(
      <PDFViewer pdfUrl="blob:x" metadata={METADATA} onClose={vi.fn()} onOpenChordChart={onOpenChordChart} />,
    );
    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByLabelText('Chord chart'));
    expect(onOpenChordChart).toHaveBeenCalledTimes(1);

    rerender(
      <PDFViewer pdfUrl="blob:x" metadata={METADATA} onClose={vi.fn()} onOpenChordChart={onOpenChordChart} chordChartBusy />,
    );
    fireEvent.click(screen.getByLabelText('More options'));
    const row = screen.getByLabelText('Chord chart') as HTMLButtonElement;
    expect(row.disabled).toBe(true);
    expect(row.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(row);
    expect(onOpenChordChart).toHaveBeenCalledTimes(1);
  });

  it('is neither disabled nor busy when not busy', () => {
    render(<PDFViewer pdfUrl="blob:x" metadata={METADATA} onClose={vi.fn()} onOpenChordChart={vi.fn()} chordChartBusy={false} />);
    fireEvent.click(screen.getByLabelText('More options'));
    const row = screen.getByLabelText('Chord chart') as HTMLButtonElement;
    expect(row.disabled).toBe(false);
    expect(row.getAttribute('aria-busy')).toBeNull();
  });
});

describe('derived chart -> sheet control', () => {
  function renderChart(props: Partial<React.ComponentProps<typeof BarstockViewer>> = {}) {
    // Chart Options reads the query client (the chart-options registry).
    return render(
      <QueryClientProvider client={new QueryClient()}>
      <BarstockViewer
        chartContent={CHART}
        songTitle="All of Me"
        defaultKey="C"
        tempoBpm={null}
        tempoStyle={null}
        timeSignature={null}
        composer={null}
        onClose={vi.fn()}
        {...props}
      />
      </QueryClientProvider>
    );
  }

  it('shows neither the return control nor the derived label on an authored chart', () => {
    renderChart();
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.queryByLabelText('Sheet music')).toBeNull();
    expect(screen.queryByText('Auto-converted')).toBeNull();
  });

  it('returns to the sheet and marks the chart as converted, in ⋯ only', () => {
    const onBackToSheet = vi.fn();
    renderChart({ derived: true, onBackToSheet });
    // No visible tag in the chrome: the line heads the ⋯ menu, at every width.
    expect(screen.queryByText('Auto-converted')).toBeNull();
    fireEvent.click(screen.getByLabelText('More options'));
    const menu = screen.getByLabelText('More options').closest('[data-overflow-menu]') as HTMLElement;
    const header = within(menu).getByText('Auto-converted');
    expect(header.className).not.toContain('sm:hidden');
    fireEvent.click(screen.getByLabelText('Sheet music'));
    expect(onBackToSheet).toHaveBeenCalledTimes(1);
  });

  it('says the chords are from the current version, in ⋯ only and only when told so', () => {
    const line = 'These chords are from the current version of this chart. Your copy is older.';
    const first = renderChart({ derived: true, onBackToSheet: vi.fn() });
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.queryByText(line)).toBeNull();
    first.unmount();

    renderChart({ derived: true, onBackToSheet: vi.fn(), chordsFromCurrentVersion: true });
    expect(screen.queryByText(line)).toBeNull();
    fireEvent.click(screen.getByLabelText('More options'));
    const menu = screen.getByLabelText('More options').closest('[data-overflow-menu]') as HTMLElement;
    expect(within(menu).getByText(line)).toBeTruthy();
    expect(within(menu).getByText('Auto-converted')).toBeTruthy();
  });

  it('never shows that line on an authored chart', () => {
    renderChart({ chordsFromCurrentVersion: true });
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.queryByText(/from the current version/)).toBeNull();
  });

  it('keeps a derived chart read-only even when the viewer would name the user as owner', () => {
    renderChart({ derived: true, onBackToSheet: vi.fn(), ownerId: 'u1', onDelete: vi.fn() });
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.queryByLabelText('Delete song')).toBeNull();
  });

  const openChartOptions = () => fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
  const yourViewSection = () => screen.getByText('Your view').parentElement as HTMLElement;

  it('shows a Lyrics switch under Your view on the chords view; it never writes the rendition', () => {
    const onChange = vi.fn();
    const onUpdateRendition = vi.fn(async () => {});
    renderChart({ derived: true, onBackToSheet: vi.fn(), onUpdateRendition, chordsViewLyrics: { on: true, onChange } });
    openChartOptions();
    const toggle = within(yourViewSection()).getByRole('button', { name: 'Lyrics' });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    // Above the Barlines row.
    const barlines = within(yourViewSection()).getByRole('radiogroup', { name: 'Barlines' });
    expect(toggle.compareDocumentPosition(barlines) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(false);
    expect(onUpdateRendition).not.toHaveBeenCalled();
  });

  it('shows no Lyrics switch without chordsViewLyrics', () => {
    renderChart({ derived: true, onBackToSheet: vi.fn() });
    openChartOptions();
    expect(within(yourViewSection()).queryByRole('button', { name: 'Lyrics' })).toBeNull();
  });
});
