// @vitest-environment happy-dom
//
// #756 — below Tailwind sm the setlist title row folds its actions into one
// ⋯ menu ("Setlist actions"); from sm up the row is unchanged. Which actions
// show and their disabled rules are pinned in setlistTitleActionsLogic.test.ts;
// this file pins the wiring. Harness follows SetlistViewer.exportBundle.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, act } from '@testing-library/react';
import type { Setlist } from '@/types/setlist';
import type { Instrument } from '@/types/catalog';
import { InMemoryChartStore } from '@/storage/chartStore';

const h = vi.hoisted(() => ({
  setlist: null as unknown,
  navigate: vi.fn(),
  onBack: vi.fn(),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlist: () => ({ setlist: h.setlist, loading: false }),
  useSetlists: () => ({ removeItem: vi.fn(), reorderItems: vi.fn(), updateItem: vi.fn(), updateItemNotes: vi.fn() }),
}));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [], getMembers: vi.fn(async () => []) }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'nico' } }) }));
vi.mock('@/contexts/StorageContext', () => ({
  useOptionalStorage: () => ({ store: new InMemoryChartStore(), mutate: vi.fn() }),
}));
vi.mock('@/services/setlistFirestoreService', () => ({ copySetlist: vi.fn(), shareSetlistWithGroup: vi.fn(), transferSetlist: vi.fn() }));
vi.mock('@/services/userProfileService', () => ({ getUserDisplayNames: vi.fn(async () => new Map()) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/services/chartOptionsRegistry', () => ({ useChartOptionsRegistry: () => null }));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => ({ publisher: null, loading: false, error: null, claim: vi.fn() }) }));
vi.mock('react-router-dom', () => ({ useNavigate: () => h.navigate }));
vi.mock('@/services/api', () => ({ getPersonalRenderParams: (() => { const held = {}; return () => held; })(), api: { generatePDF: vi.fn(), getCachedKeys: vi.fn() } }));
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

const SHARED_SETLIST = {
  id: 'sl-1', name: 'Friday Gig', ownerId: 'nico', createdAt: new Date(), updatedAt: new Date(),
  shares: [{ kind: 'group', id: 'band-1' }],
  items: [{ id: 'item-1', songTitle: 'Blue', songID: 'blue-catalog', position: 0, notes: null, rendition: { title: 'Blue', concertKey: 'c', octaveOffset: 0 } }],
} as unknown as Setlist;

const MENU_ACTIONS = ['Share', 'Transfer', 'Save this setlist for offline use', 'Print', 'Export', 'Copy Link'];

function setWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  window.dispatchEvent(new Event('resize'));
}

function renderViewer({ driveListed = true }: { driveListed?: boolean } = {}) {
  return render(
    <SetlistViewer
      setlist={h.setlist as Setlist}
      instrument={piano}
      catalog={[]}
      driveListed={driveListed}
      providers={undefined}
      onOpenPdfUrl={vi.fn()}
      onOpenBarstock={vi.fn()}
      onSetlistNav={vi.fn()}
      onBack={h.onBack}
      songViewerOpen={false}
    />,
  );
}

const nameOf = (button: HTMLElement) => button.getAttribute('aria-label') ?? button.textContent?.trim() ?? '';
const menuPanel = () => document.querySelector('[data-setlist-actions-menu]') as HTMLElement | null;
const trigger = () => screen.getByRole('button', { name: 'Setlist actions' });

const originalWidth = window.innerWidth;

beforeEach(() => {
  h.setlist = SHARED_SETLIST;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  setWidth(originalWidth);
  vi.restoreAllMocks();
  h.navigate.mockReset();
  h.onBack.mockReset();
});

describe('SetlistViewer title row at a phone width (#756)', () => {
  beforeEach(() => setWidth(390));

  it('shows the title and one ⋯ button, with no action inline', () => {
    renderViewer();
    expect(screen.getByRole('heading', { name: 'Friday Gig' })).toBeTruthy();
    expect(trigger().getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    for (const name of MENU_ACTIONS) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('the ⋯ menu lists the six actions in row order, as buttons', () => {
    renderViewer();
    fireEvent.click(trigger());
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    const menu = menuPanel();
    expect(menu).not.toBeNull();
    expect(within(menu!).getAllByRole('button').map(nameOf)).toEqual(MENU_ACTIONS);
  });

  it('Export in the menu is disabled while the Drive list has not come back, and the waiting line stays', () => {
    renderViewer({ driveListed: false });
    fireEvent.click(trigger());
    const exportButton = within(menuPanel()!).getByRole('button', { name: 'Export' }) as HTMLButtonElement;
    expect(exportButton.disabled).toBe(true);
    expect(screen.getByText('Waiting for your Google Drive list')).toBeTruthy();
  });

  it('Export in the menu is enabled once the Drive list is in', () => {
    renderViewer();
    fireEvent.click(trigger());
    expect((within(menuPanel()!).getByRole('button', { name: 'Export' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('a non-owner gets only Save offline, Print and Copy Link', () => {
    h.setlist = { ...SHARED_SETLIST, ownerId: 'someone-else' };
    renderViewer();
    fireEvent.click(trigger());
    expect(within(menuPanel()!).getAllByRole('button').map(nameOf)).toEqual(['Save this setlist for offline use', 'Print', 'Copy Link']);
  });

  it('Escape closes the menu with focus on ⋯, and does not leave the setlist', () => {
    renderViewer();
    trigger().focus();
    fireEvent.click(trigger());
    const first = within(menuPanel()!).getAllByRole('button')[0];
    first.focus();
    fireEvent.keyDown(first, { key: 'Escape' });
    expect(menuPanel()).toBeNull();
    expect(document.activeElement).toBe(trigger());
    expect(h.onBack).not.toHaveBeenCalled();
  });

  it('Escape still leaves the setlist when the menu is closed', () => {
    renderViewer();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(h.onBack).toHaveBeenCalledTimes(1);
  });

  it('ArrowDown on ⋯ enters the menu and stops there, so no song row takes it', () => {
    renderViewer();
    trigger().focus();
    fireEvent.click(trigger());
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(within(menuPanel()!).getByRole('button', { name: 'Share' }));
    expect(document.querySelector('.border-forge-500\\/60')).toBeNull();
  });

  it('a row runs its action and closes the menu', () => {
    renderViewer();
    fireEvent.click(trigger());
    fireEvent.click(within(menuPanel()!).getByRole('button', { name: 'Print' }));
    expect(h.navigate).toHaveBeenCalledWith('/setlist/sl-1/print');
    expect(menuPanel()).toBeNull();
  });

  it('a tap outside closes the menu', () => {
    renderViewer();
    fireEvent.click(trigger());
    fireEvent.pointerDown(document.body);
    expect(menuPanel()).toBeNull();
    // The dismissing tap's click is spent on the dismissal, as in the viewers.
    expect(fireEvent.click(document.body)).toBe(false);
  });

  it('Copy Link from the menu confirms with a toast, since the menu closes', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    renderViewer();
    fireEvent.click(trigger());
    await act(async () => {
      fireEvent.click(within(menuPanel()!).getByRole('button', { name: 'Copy Link' }));
    });
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/setlist/sl-1`);
    expect(screen.getByText('Link copied')).toBeTruthy();
  });
});

describe('SetlistViewer title row from sm up (#756)', () => {
  beforeEach(() => setWidth(1280));

  it('keeps the inline buttons and has no ⋯', () => {
    renderViewer();
    expect(screen.queryByRole('button', { name: 'Setlist actions' })).toBeNull();
    for (const name of MENU_ACTIONS) expect(screen.getByRole('button', { name })).toBeTruthy();
  });
});
