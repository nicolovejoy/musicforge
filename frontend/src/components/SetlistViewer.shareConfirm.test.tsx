// @vitest-environment happy-dom
//
// #1097: an account that has not confirmed its email cannot share a setlist
// with a band. Its share sheet says why and offers the resend line in place of
// the band picker; once the address is confirmed the picker is there with no
// reload. Harness follows SetlistViewer.exportBusy.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, act } from '@testing-library/react';
import type { Setlist } from '@/types/setlist';
import type { Instrument } from '@/types/catalog';

const h = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>,
  setlist: null as unknown,
  groups: [] as { id: string; name: string }[],
  navigate: vi.fn(),
  shareSetlistWithGroup: vi.fn(),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlist: () => ({ setlist: h.setlist, loading: false }),
  useSetlists: () => ({ removeItem: vi.fn(), reorderItems: vi.fn(), updateItem: vi.fn(), updateItemNotes: vi.fn() }),
}));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: h.groups, getMembers: vi.fn(async () => []) }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => h.auth }));
vi.mock('@/contexts/StorageContext', () => ({ useOptionalStorage: () => null }));
vi.mock('@/services/setlistFirestoreService', () => ({ copySetlist: vi.fn(), shareSetlistWithGroup: h.shareSetlistWithGroup, transferSetlist: vi.fn() }));
vi.mock('@/services/userProfileService', () => ({ getUserDisplayNames: vi.fn(async () => new Map()) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/services/chartOptionsRegistry', () => ({ useChartOptionsRegistry: () => null }));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => ({ publisher: { slug: 'nico', displayName: 'Nico' }, loading: false, error: null, claim: vi.fn() }) }));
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

function catalogSetlist(): Setlist {
  return {
    id: 'sl-1', name: 'Friday Gig', ownerId: 'nico', createdAt: new Date(), updatedAt: new Date(),
    items: [{ id: 'item-1', songTitle: 'Blue', songID: 'blue-catalog', position: 0, notes: null, rendition: { title: 'Blue', concertKey: 'c', octaveOffset: 0 } }],
  } as Setlist;
}

function viewer() {
  return (
    <SetlistViewer
      setlist={h.setlist as Setlist}
      instrument={piano}
      catalog={[]}
      providers={undefined}
      onOpenPdfUrl={vi.fn()}
      onOpenBarstock={vi.fn()}
      onSetlistNav={vi.fn()}
      onBack={vi.fn()}
      songViewerOpen={false}
    />
  );
}

const owner = { uid: 'nico', email: 'nico@example.com', metadata: { creationTime: 'Mon, 01 Sep 2025 10:00:00 GMT' } };

function account(needsEmailConfirmation: boolean | undefined) {
  return {
    user: owner,
    needsEmailConfirmation,
    confirmationSentThisLoad: false,
    resendVerification: vi.fn(() => Promise.resolve()),
  };
}

const REFUSED = 'Confirm your email before sharing a setlist with a band.';
const sheet = () => within(screen.getByRole('dialog'));

beforeEach(() => {
  h.setlist = catalogSetlist();
  h.groups = [{ id: 'band-1', name: 'The Band' }];
  h.shareSetlistWithGroup.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  h.shareSetlistWithGroup.mockReset();
});

describe('SetlistViewer Share for an unconfirmed account (#1097)', () => {
  it('an unconfirmed owner opens Share and sees the refusal and the resend line, with no band picker and no Share button', () => {
    h.auth = account(true);
    render(viewer());

    fireEvent.click(screen.getByRole('button', { name: 'Share' }));

    expect(sheet().getByText(REFUSED)).toBeTruthy();
    expect(sheet().getByText('Confirm your email to share setlists and get email updates.')).toBeTruthy();
    // Made long ago and sent nothing this load: the button offers a first send.
    expect(sheet().getByRole('button', { name: 'Send the link' })).toBeTruthy();
    expect(sheet().queryByRole('combobox')).toBeNull();
    expect(sheet().queryByRole('button', { name: 'Share' })).toBeNull();
    expect(h.shareSetlistWithGroup).not.toHaveBeenCalled();
  });

  it('sends from the sheet through the auth context', async () => {
    const auth = account(true);
    h.auth = auth;
    render(viewer());
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));

    await act(async () => { fireEvent.click(sheet().getByRole('button', { name: 'Send the link' })); });

    expect(auth.resendVerification).toHaveBeenCalledTimes(1);
    expect(sheet().getByText('Sent. Check Spam too.')).toBeTruthy();
    expect(h.shareSetlistWithGroup).not.toHaveBeenCalled();
  });

  it('confirmed while the sheet is open, the picker appears with no reload, and the share goes through', async () => {
    h.auth = account(true);
    const { rerender } = render(viewer());
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(sheet().getByText(REFUSED)).toBeTruthy();

    h.auth = account(false);
    rerender(viewer());

    expect(sheet().queryByText(REFUSED)).toBeNull();
    expect(sheet().getByRole('combobox')).toBeTruthy();
    await act(async () => { fireEvent.click(sheet().getByRole('button', { name: 'Share' })); });
    expect(h.shareSetlistWithGroup).toHaveBeenCalledWith('sl-1', 'band-1');
  });

  it('a confirmed owner shares as today', async () => {
    h.auth = account(false);
    render(viewer());
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));

    expect(sheet().queryByText(REFUSED)).toBeNull();
    await act(async () => { fireEvent.click(sheet().getByRole('button', { name: 'Share' })); });

    expect(h.shareSetlistWithGroup).toHaveBeenCalledTimes(1);
    expect(h.shareSetlistWithGroup).toHaveBeenCalledWith('sl-1', 'band-1');
    expect(screen.getByText('Setlist shared')).toBeTruthy();
  });

  it('a `{ user }`-only auth context neither refuses nor shows the line, and shares', async () => {
    h.auth = { user: { uid: 'nico' } };
    render(viewer());
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));

    expect(sheet().queryByText(REFUSED)).toBeNull();
    expect(sheet().queryByRole('button', { name: 'Resend the link' })).toBeNull();
    expect(sheet().queryByRole('button', { name: 'Send the link' })).toBeNull();
    await act(async () => { fireEvent.click(sheet().getByRole('button', { name: 'Share' })); });
    expect(h.shareSetlistWithGroup).toHaveBeenCalledWith('sl-1', 'band-1');
  });
});
