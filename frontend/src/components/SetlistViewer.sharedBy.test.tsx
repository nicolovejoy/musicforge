// @vitest-environment happy-dom
//
// #886: a non-owner sees who owns the setlist and which account they are.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import type { Setlist } from '@/types/setlist';
import type { Instrument } from '@/types/catalog';

const auth = vi.hoisted(() => ({ user: null as unknown }));
const live = vi.hoisted(() => ({ setlist: null as unknown }));
const profileState = vi.hoisted(() => ({ profile: null as unknown }));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlist: () => ({ setlist: live.setlist, loading: false }),
  useSetlists: () => ({ removeItem: vi.fn(), reorderItems: vi.fn(), updateItem: vi.fn(), updateItemNotes: vi.fn() }),
}));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: auth.user }) }));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => ({ publisher: null, loading: false, error: null, claim: vi.fn() }) }));
vi.mock('@/services/setlistFirestoreService', () => ({
  copySetlist: vi.fn(), shareSetlistWithGroup: vi.fn(), transferSetlist: vi.fn(),
}));
vi.mock('@/services/userProfileService', () => ({
  getUserDisplayNames: vi.fn(async () => new Map([['u2', 'Eric']])),
}));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: profileState.profile }) }));
vi.mock('@/services/chartOptionsRegistry', () => ({ useChartOptionsRegistry: () => null }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/services/api', () => ({ getPersonalRenderParams: (() => { const held = {}; return () => held; })(), api: { generatePDF: vi.fn(), getCachedKeys: vi.fn().mockResolvedValue({}) } }));
vi.mock('@/services/pdfDownload', () => ({ downloadPdfBlob: vi.fn() }));
vi.mock('./pdfCacheStorage', () => ({
  getCachedPdf: vi.fn().mockResolvedValue(null),
  putCachedPdf: vi.fn().mockResolvedValue(undefined),
  listCachedPdfKeys: vi.fn().mockResolvedValue([]),
  sweepPdfCache: vi.fn().mockResolvedValue(undefined),
  requestPersistentStorage: vi.fn().mockResolvedValue(false),
}));

import { SetlistViewer } from './SetlistViewer';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

function renderAs(user: unknown) {
  auth.user = user;
  live.setlist = {
    id: 'sl-1', name: 'Eric Set', ownerId: 'u2', items: [], createdAt: new Date(), updatedAt: new Date(),
  } as unknown as Setlist;
  render(
    <SetlistViewer
      setlist={live.setlist as Setlist}
      instrument={piano}
      catalog={[]}
      onOpenPdfUrl={vi.fn()}
      onOpenBarstock={vi.fn()}
      onSetlistNav={vi.fn()}
      onBack={vi.fn()}
      songViewerOpen={false}
    />,
  );
}

afterEach(() => {
  profileState.profile = null;
  cleanup();
});

// The line renders at once with a fallback owner ("another MusicForge user");
// the owner's name lands after getUserDisplayNames resolves, in a render React
// commits on its own scheduler outside act. findByRole('status') resolves on the
// first render, so reading its text then can see the fallback. Wait on the text.
describe('SetlistViewer shared-by line (#886)', () => {
  it('tells a non-owner who owns it and who they are', async () => {
    renderAs({ uid: 'u1', displayName: 'Nico' });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(
      "Shared by Eric. You're signed in as Nico, so this setlist is read-only here.",
    ));
  });

  it('falls back to the email when there is no display name', async () => {
    renderAs({ uid: 'u1', displayName: null, email: 'n@x.org' });
    expect((await screen.findByText(/Shared by Eric/)).textContent).toContain('signed in as n@x.org');
  });

  // #1095: an email-and-password account has no auth display name; the name it
  // gave at onboarding is the profile's.
  it('names the reader by the profile name when the account has no auth display name', async () => {
    profileState.profile = { displayName: 'Pat Example' };
    renderAs({ uid: 'u1', displayName: null, email: 'pat@example.com' });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(
      "Shared by Eric. You're signed in as Pat Example, so this setlist is read-only here.",
    ));
    expect(screen.queryByText(/pat@example\.com/)).toBeNull();
  });

  it('prefers the profile name to the sign-in provider name', async () => {
    profileState.profile = { displayName: 'Pat Example' };
    renderAs({ uid: 'u1', displayName: 'Google Name', email: 'n@x.org' });
    expect((await screen.findByRole('status')).textContent).toContain('signed in as Pat Example,');
  });
});
