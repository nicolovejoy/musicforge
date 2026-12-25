// @vitest-environment jsdom
//
// #1099: a SongForge publish by an account in a band. The song goes into
// "My Compositions"; while the account is still asked to confirm its email,
// the publish tells the service it may not share with the band, so the list
// is made unshared (the rules refuse a new one in the band).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import type { SongwriterDraft } from '@/types/songwriter';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

class MockResizeObserver { observe() {} unobserve() {} disconnect() {} }

const auth = vi.hoisted(() => ({ needsEmailConfirmation: false as boolean | undefined }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u', email: 'someone@example.com' }, needsEmailConfirmation: auth.needsEmailConfirmation }),
}));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ profile: { displayName: 'Nico', groups: ['band-1'], lastUsedGroupId: 'band-1' } }),
}));
vi.mock('@/contexts/StorageContext', () => ({
  useStorage: () => ({
    status: 'disconnected', remembered: false, reconnectNeeded: false, version: 0, error: null,
    restore: vi.fn(async () => false), connect: vi.fn(async () => {}), disconnect: vi.fn(), store: null, mutate: vi.fn(),
  }),
}));

const api = vi.hoisted(() => ({ saveToCatalog: vi.fn(async () => ({})), unpublishSong: vi.fn() }));
vi.mock('@/services/api', () => ({ api }));
vi.mock('@/services/songwriterFirestoreService', () => ({
  updateDraftCatalogStatus: vi.fn(async () => {}), updateDraftDisplayKey: vi.fn(async () => {}),
  createDraftVersion: vi.fn(async () => {}), subscribeToDraftVersions: vi.fn(() => () => {}), restoreDraftVersion: vi.fn(async () => {}),
}));
const setlists = vi.hoisted(() => ({ upsertMyCompositions: vi.fn(async () => {}) }));
vi.mock('@/services/setlistFirestoreService', () => setlists);

const songwriter = vi.hoisted(() => ({
  drafts: [] as SongwriterDraft[], loading: false,
  createDraft: vi.fn(async () => 'new-1'), deleteDraft: vi.fn(async () => {}), updateContent: vi.fn(async () => {}),
  sourceOf: vi.fn(() => 'firestore' as const), moveDraftToDrive: vi.fn(),
}));
vi.mock('@/contexts/SongwriterContext', () => ({ useSongwriter: () => songwriter }));

import { SongwriterView } from './SongwriterView';

const DRAFT: SongwriterDraft = {
  id: 'fs-1', ownerId: 'u', title: 'New Tune', source: 'firestore',
  content: 'Title: New Tune\nKey: F\nTempo: 120\nTime: 4/4\n\n[1]\n| F | C |',
  catalogStatus: 'draft',
  createdAt: new Date('2026-11-26T00:00:00Z'), updatedAt: new Date('2026-11-26T00:00:00Z'),
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('ResizeObserver', MockResizeObserver);
  songwriter.drafts = [DRAFT];
  window.history.replaceState({}, '', '/songforge');
});

async function publish() {
  render(<BrowserRouter><SongwriterView /></BrowserRouter>);
  fireEvent.click(screen.getByText('New Tune'));
  fireEvent.click(screen.getByTitle('Preview only'));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Add to Catalog/ })); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Publish$/ })); });
  await waitFor(() => expect(api.saveToCatalog).toHaveBeenCalled());
}

describe('SongForge publish into My Compositions (#1099)', () => {
  it('a confirmed account may share the list with its band', async () => {
    auth.needsEmailConfirmation = false;
    await publish();
    await waitFor(() => expect(setlists.upsertMyCompositions).toHaveBeenCalledWith('New Tune', 'u', 'band-1', 'F', true));
  });

  it('an account asked to confirm its email may not, and the publish still goes through', async () => {
    auth.needsEmailConfirmation = true;
    await publish();
    await waitFor(() => expect(setlists.upsertMyCompositions).toHaveBeenCalledWith('New Tune', 'u', 'band-1', 'F', false));
    expect(screen.queryByText(/Save failed/)).toBeNull();
  });

  it('an unknown answer (a context with no confirmation state) reads as may share', async () => {
    auth.needsEmailConfirmation = undefined;
    await publish();
    await waitFor(() => expect(setlists.upsertMyCompositions).toHaveBeenCalledWith('New Tune', 'u', 'band-1', 'F', true));
  });
});
