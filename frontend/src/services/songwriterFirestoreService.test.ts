import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * `updateDraftCatalogStatus` (#947). Firestore's `updateDoc` throws on an
 * `undefined` field value ("Unsupported field value: undefined"; the app does
 * not set `ignoreUndefinedProperties`), so a caller clearing a field by passing
 * `undefined` used to fail the whole write. The service turns `undefined` into
 * the `deleteField()` sentinel.
 *
 * Firebase is mocked with a FACTORY so the module graph never reaches
 * `src/firebase`, which calls `initializeApp` at load and throws on CI.
 */

const DELETE = { __sentinel: 'deleteField' };

const h = vi.hoisted(() => ({
  updateDoc: vi.fn<(ref: unknown, data: Record<string, unknown>) => Promise<void>>(async () => {}),
  doc: vi.fn((_db: unknown, c: string, id: string) => ({ __path: `${c}/${id}` })),
}));

vi.mock('../firebase', () => ({ db: { __db: true } }));

vi.mock('firebase/firestore', () => ({
  addDoc: vi.fn(),
  collection: vi.fn(),
  doc: h.doc,
  deleteDoc: vi.fn(),
  deleteField: () => DELETE,
  onSnapshot: vi.fn(),
  setDoc: vi.fn(),
  updateDoc: h.updateDoc,
  serverTimestamp: () => '__ts__',
  query: vi.fn(),
  orderBy: vi.fn(),
  where: vi.fn(),
}));

const { updateDraftCatalogStatus } = await import('./songwriterFirestoreService');

beforeEach(() => { vi.clearAllMocks(); });

describe('updateDraftCatalogStatus', () => {
  it('clears a field passed as undefined with deleteField(), never sending undefined to updateDoc', async () => {
    await updateDraftCatalogStatus('d1', 'draft', { catalogTitle: undefined, savedAt: undefined });
    expect(h.updateDoc).toHaveBeenCalledTimes(1);
    const [ref, data] = h.updateDoc.mock.calls[0];
    expect(ref).toEqual({ __path: 'songwriterDrafts/d1' });
    expect(data).toEqual({ catalogStatus: 'draft', updatedAt: '__ts__', catalogTitle: DELETE, savedAt: DELETE });
    expect(Object.values(data).includes(undefined)).toBe(false);
  });

  it('writes defined extra fields as given', async () => {
    const savedAt = new Date('2026-11-13T00:00:00Z');
    await updateDraftCatalogStatus('d1', 'saved', { catalogTitle: 'Smoke Lane 2', savedAt });
    expect(h.updateDoc.mock.calls[0][1]).toEqual({
      catalogStatus: 'saved', updatedAt: '__ts__', catalogTitle: 'Smoke Lane 2', savedAt,
    });
  });

  it('writes only the status and the timestamp when there is no extra', async () => {
    await updateDraftCatalogStatus('d1', 'previewing');
    expect(h.updateDoc.mock.calls[0][1]).toEqual({ catalogStatus: 'previewing', updatedAt: '__ts__' });
  });
});
