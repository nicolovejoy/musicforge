// @vitest-environment happy-dom
//
// Browser zoom (Cmd +) and a window resize change the viewport without
// flipping the orientation. The PDF page re-fits to the new viewport, so its
// top is not cut off in the overflow-hidden chart box; a scale the reader set
// by pinching is kept. The mock scaffold follows PDFViewer.splitView.test.tsx;
// the page mock exposes the scale it was given.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { useEffect } from 'react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import { INSTRUMENTS } from '@/types/catalog';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('react-pdf', () => ({
  Document: ({ children, onLoadSuccess }: { children?: React.ReactNode; onLoadSuccess?: (d: { numPages: number }) => void }) => {
    // Once per document, as react-pdf does: the viewer's handler is a new
    // function every render, and re-running on it would re-fit on every render.
    useEffect(() => { onLoadSuccess?.({ numPages: 4 }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return <div data-testid="pdf-doc">{children}</div>;
  },
  Page: ({ pageNumber, scale }: { pageNumber: number; scale: number }) => (
    <div data-testid="pdf-page" data-page={pageNumber} data-scale={scale} />
  ),
  pdfjs: { GlobalWorkerOptions: {} },
}));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false, setMetronomeAutoStart: vi.fn(), setSongMetronomeSettings: vi.fn() }),
}));
vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], addItem: vi.fn(), updateItemNotes: vi.fn() }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('./ChartOptionsModal', () => ({ ChartOptionsModal: () => null }));
vi.mock('./AddToSetlistModal', () => ({ AddToSetlistModal: () => null }));
vi.mock('@/services/api', () => ({ api: { setPersonalRenderParams: vi.fn(), updateSongMetadata: vi.fn() } }));
vi.mock('@/contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isLeading: false, leadingGroupId: null, leaderTakeoverName: null,
    shareSong: vi.fn().mockResolvedValue(undefined), stopSharing: vi.fn(), dismissTakeoverToast: vi.fn(),
    getSessionForGroup: vi.fn(() => null),
  }),
}));

const METADATA: PdfMetadata = {
  songTitle: 'Refit Song', key: 'c', defaultKey: 'c', clef: 'treble', cached: true, generationTimeMs: 0, format: 'standard',
};

const original = { w: window.innerWidth, h: window.innerHeight };
function setViewport(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true });
}
function resizeTo(w: number, h: number) {
  act(() => {
    setViewport(w, h);
    window.dispatchEvent(new Event('resize'));
  });
}
afterEach(() => {
  cleanup();
  setViewport(original.w, original.h);
});

function renderViewer() {
  return render(
    <PDFViewer pdfUrl="blob:mock-pdf" metadata={METADATA} instrument={INSTRUMENTS[0]} onUpdateRendition={vi.fn(async () => {})} onClose={vi.fn()} />,
  );
}
const pageScale = () => Number(screen.getAllByTestId('pdf-page')[0].getAttribute('data-scale'));

// Two fingers on the chart, then a spread: the scale grows by the pinch.
function pinchOut() {
  const chart = screen.getByTestId('pdf-content');
  const fingers = (gap: number) => [{ clientX: 100, clientY: 100 }, { clientX: 100 + gap, clientY: 100 }];
  fireEvent.touchStart(chart, { touches: fingers(100) });
  fireEvent.touchMove(chart, { touches: fingers(120) });
  fireEvent.touchMove(chart, { touches: fingers(160) });
  fireEvent.touchEnd(chart, { touches: [] });
}

describe('PDF viewer re-fits on a viewport size change', () => {
  it('shrinking the window in the same orientation shrinks the page to fit', () => {
    setViewport(1440, 900);
    renderViewer();
    const before = pageScale();
    resizeTo(720, 450);
    expect(pageScale()).toBeLessThan(before);
  });

  it('a second size change re-fits again: the first re-fit counts as the fitted scale', () => {
    setViewport(1440, 900);
    renderViewer();
    resizeTo(720, 450);
    const small = pageScale();
    resizeTo(1440, 900);
    expect(pageScale()).toBeGreaterThan(small);
  });

  it('a scale the reader pinched to is kept through the same resize', () => {
    setViewport(1440, 900);
    renderViewer();
    const fitted = pageScale();
    pinchOut();
    const pinched = pageScale();
    expect(pinched).toBeGreaterThan(fitted);
    resizeTo(720, 450);
    expect(pageScale()).toBe(pinched);
  });

  it('an orientation flip re-fits even a pinched page', () => {
    setViewport(1440, 900);
    renderViewer();
    pinchOut();
    const pinched = pageScale();
    resizeTo(900, 1440);
    expect(pageScale()).toBeLessThan(pinched);
  });
});
