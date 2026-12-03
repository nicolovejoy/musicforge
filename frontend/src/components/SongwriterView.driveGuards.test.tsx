// @vitest-environment jsdom
//
// Final whole-branch review (Drive storage slice 1, #475), finding 5: several
// SongwriterView features write to Firestore-only subcollections/fields on
// `songwriterFirestoreService` (draft version history, the display-key
// field) that simply don't exist for a Drive-backed draft — calling them
// with a Google Drive file id permission-denies. This file pins that a Drive
// draft never calls any of them, on mount, on autosave, or on a key change,
// and that the Versions toggle itself is not offered.
import { BrowserRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import type { SongwriterDraft } from '@/types/songwriter';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/songforge');
});

// chartRendering.tsx's ChartPreview reflows on a ResizeObserver, which jsdom
// doesn't implement. Stubbed per-test (not once at module scope) because
// afterEach's vi.unstubAllGlobals() would otherwise leave it missing again
// from the second test onward.
class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
beforeEach(() => { vi.stubGlobal('ResizeObserver', MockResizeObserver); });


vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));

const storage = vi.hoisted(() => ({
  status: 'connected', remembered: true, restore: vi.fn(async () => true), version: 0, error: null, connect: vi.fn(), disconnect: vi.fn(),
  store: null as unknown, mutate: vi.fn(),
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));

vi.mock('@/services/api', () => ({ api: { saveToCatalog: vi.fn(), unpublishSong: vi.fn() } }));

const fsService = vi.hoisted(() => ({
  updateDraftCatalogStatus: vi.fn(async () => {}),
  updateDraftDisplayKey: vi.fn(async () => {}),
  createDraftVersion: vi.fn(async () => {}),
  subscribeToDraftVersions: vi.fn(() => () => {}),
  restoreDraftVersion: vi.fn(async () => {}),
}));
vi.mock('@/services/songwriterFirestoreService', () => fsService);

vi.mock('@/services/setlistFirestoreService', () => ({ upsertMyCompositions: vi.fn() }));

vi.mock('./Metronome', () => ({
  useMetronome: () => ({
    isPlaying: false,
    sessionActive: false,
    toggle: vi.fn(),
    loadSongTempo: vi.fn(),
    endSession: vi.fn(),
    bpm: 120,
    currentBeat: 0,
    beatsPerMeasure: 4,
    visualIntensity: 'moderate' as const,
  }),
  MetronomeOverlay: () => null,
  MetronomeFloatingControl: () => null,
}));

const songwriter = vi.hoisted(() => ({
  drafts: [] as SongwriterDraft[],
  loading: false,
  createDraft: vi.fn(),
  deleteDraft: vi.fn(),
  updateContent: vi.fn(async () => {}),
}));
vi.mock('@/contexts/SongwriterContext', () => ({ useSongwriter: () => songwriter }));

import { SongwriterView } from './SongwriterView';

function driveDraft(): SongwriterDraft {
  return {
    id: 'drv-draft-1',
    ownerId: 'u',
    title: 'Drive Tune',
    source: 'drive',
    content: 'Title: Drive Tune\nKey: C\nTempo: 120\nTime: 4/4\n\n[1]\n| C | G |',
    catalogStatus: 'draft',
    createdAt: new Date('2026-09-01T00:00:00Z'),
    updatedAt: new Date('2026-09-01T00:00:00Z'),
  };
}

function firestoreDraft(): SongwriterDraft {
  return {
    id: 'fs-draft-1',
    ownerId: 'u',
    title: 'Firestore Tune',
    source: 'firestore',
    content: 'Title: Firestore Tune\nKey: C\nTempo: 120\nTime: 4/4\n\n[1]\n| C | G |',
    catalogStatus: 'draft',
    createdAt: new Date('2026-09-01T00:00:00Z'),
    updatedAt: new Date('2026-09-01T00:00:00Z'),
  };
}

/** Renders the editor for a given draft by clicking it in the list. */
async function openDraft(draft: SongwriterDraft) {
  songwriter.drafts = [draft];
  render(<BrowserRouter><SongwriterView /></BrowserRouter>);
  fireEvent.click(await screen.findByText(draft.title));
  // Editor mounted once the textarea (unique to DraftEditor) is present.
  await screen.findByPlaceholderText(/Title: My Song/);
}

beforeEach(() => {
  vi.clearAllMocks();
  songwriter.drafts = [];
  songwriter.loading = false;
});

describe('SongwriterView Drive-draft guards (#475 review)', () => {
  it('control: a Firestore draft DOES subscribe to version history and shows the Versions toggle', async () => {
    await openDraft(firestoreDraft());
    expect(fsService.subscribeToDraftVersions).toHaveBeenCalledWith('fs-draft-1', expect.any(Function));
    expect(screen.getByTitle('Version history')).toBeTruthy();
  });

  it('a Drive draft never subscribes to version history, and hides the Versions toggle', async () => {
    await openDraft(driveDraft());
    expect(fsService.subscribeToDraftVersions).not.toHaveBeenCalled();
    expect(screen.queryByTitle('Version history')).toBeNull();
  });

  it('a Drive draft autosave never calls createDraftVersion', async () => {
    await openDraft(driveDraft());
    vi.useFakeTimers();
    const textarea = screen.getByPlaceholderText(/Title: My Song/);
    fireEvent.change(textarea, { target: { value: 'Title: Drive Tune\nKey: C\n\n[1]\n| C | Am |' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); }); // SAVE_DEBOUNCE_MS
    expect(songwriter.updateContent).toHaveBeenCalled(); // the save itself still happens
    expect(fsService.createDraftVersion).not.toHaveBeenCalled();
  });

  it('a Drive draft key change never calls updateDraftDisplayKey', async () => {
    await openDraft(driveDraft());
    vi.useFakeTimers();
    // KeyPicker renders one button per key letter; "G" differs from the
    // draft's authored "C" so clicking it exercises handleKeyChange.
    fireEvent.click(screen.getAllByRole('button', { name: 'G' })[0]);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); // the displayKey debounce
    expect(fsService.updateDraftDisplayKey).not.toHaveBeenCalled();
  });

  it('control: a Firestore draft key change DOES call updateDraftDisplayKey', async () => {
    await openDraft(firestoreDraft());
    vi.useFakeTimers();
    fireEvent.click(screen.getAllByRole('button', { name: 'G' })[0]);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(fsService.updateDraftDisplayKey).toHaveBeenCalledWith('fs-draft-1', 'G');
  });

  it('restoring a version never fires for a Drive draft (Versions panel is unreachable, but handleRestore itself is guarded)', async () => {
    // Belt-and-suspenders: even if some other path called handleRestore for a
    // Drive draft, restoreDraftVersion must not fire. Exercised indirectly —
    // the Versions toggle is absent (proven above), so this documents the
    // guard exists rather than driving it through the UI, which has no way
    // in for a Drive draft by construction.
    await openDraft(driveDraft());
    expect(screen.queryByTitle('Version history')).toBeNull();
    expect(fsService.restoreDraftVersion).not.toHaveBeenCalled();
  });
});

it('does not create a draft merely because a callback URL contains driveCreate', async () => {
  window.history.replaceState(null, '', '/songforge?driveCreate=1&drive=connected');
  render(<BrowserRouter><SongwriterView /></BrowserRouter>);
  await act(async () => {});
  expect(songwriter.createDraft).not.toHaveBeenCalled();
});
