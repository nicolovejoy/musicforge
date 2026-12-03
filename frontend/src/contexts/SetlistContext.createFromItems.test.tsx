// @vitest-environment happy-dom
/**
 * `createSetlistFromItems` (#943): a setlist made from the songs Browse shows
 * lands in ONE write, the creating `setDoc`, with its items in it. The real
 * service runs under a mocked Firestore so the count is of actual writes: a
 * create followed by an update (the shape `importSetlist` has) would show as
 * an `updateDoc` here.
 *
 * Firebase is mocked with a FACTORY so the module graph never reaches
 * `src/firebase` (CI blanks VITE_FIREBASE_*).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { useEffect } from 'react';
import { render, cleanup } from '@testing-library/react';
import type { SetlistItem } from '@/types/setlist';

const h = vi.hoisted(() => ({
  user: { uid: 'u1' } as { uid: string } | null,
  setDoc: vi.fn(async () => {}),
  updateDoc: vi.fn(async () => {}),
}));

vi.mock('./AuthContext', () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock('./UserProfileContext', () => ({
  useUserProfile: () => ({ profile: { groups: ['g1'], lastUsedGroupId: 'g1' }, loading: false }),
}));
vi.mock('@/e2e/seam', () => ({ IS_E2E: false, e2eProfile: null }));
vi.mock('../firebase', () => ({ db: { __db: true } }));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({ __collection: true })),
  doc: vi.fn(() => ({ id: 'new-id' })),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  setDoc: h.setDoc,
  updateDoc: h.updateDoc,
  deleteDoc: vi.fn(),
  deleteField: vi.fn(() => '__deleteField__'),
  onSnapshot: vi.fn(() => () => {}),
  runTransaction: vi.fn(),
  serverTimestamp: () => '__ts__',
  query: vi.fn(),
  orderBy: vi.fn(),
  where: vi.fn(),
  Timestamp: { fromDate: vi.fn() },
}));

import { SetlistProvider, useSetlists } from './SetlistContext';

type Ctx = ReturnType<typeof useSetlists>;

function Probe({ onContext }: { onContext: (ctx: Ctx) => void }) {
  const ctx = useSetlists();
  useEffect(() => {
    onContext(ctx);
  });
  return null;
}

function mount(): Ctx {
  let held: Ctx | null = null;
  render(
    <SetlistProvider>
      <Probe onContext={(ctx) => { held = ctx; }} />
    </SetlistProvider>
  );
  return held!;
}

const ITEMS: SetlistItem[] = [
  { id: 'a', songTitle: 'Blue Moon', songID: 'id-blue', position: 0, notes: null, rendition: { title: 'Blue Moon', concertKey: '', octaveOffset: 0 } },
  { id: 'b', songTitle: 'Moon River', position: 1, notes: null, rendition: { title: 'Moon River', concertKey: '', octaveOffset: 0 } },
];

beforeEach(() => {
  h.user = { uid: 'u1' };
  vi.clearAllMocks();
});

afterEach(cleanup);

describe('SetlistProvider.createSetlistFromItems (#943)', () => {
  it('creates the setlist with its items in one write and never updates it', async () => {
    const ctx = mount();

    const id = await ctx.createSetlistFromItems('moon', ITEMS);

    expect(id).toBe('new-id');
    expect(h.setDoc).toHaveBeenCalledTimes(1);
    expect(h.updateDoc).not.toHaveBeenCalled();
    const [, data] = h.setDoc.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    expect(data.name).toBe('moon');
    expect(data.ownerId).toBe('u1');
    expect(data.items).toEqual(ITEMS);
  });

  it('makes a personal setlist: shared with nobody, in no group', async () => {
    const ctx = mount();

    await ctx.createSetlistFromItems('moon', ITEMS);

    const [, data] = h.setDoc.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    expect(data.shares).toEqual([]);
    expect(data).not.toHaveProperty('groupId');
    expect(data).not.toHaveProperty('copiedFrom');
  });

  it('refuses when signed out, without writing', async () => {
    h.user = null;
    const ctx = mount();

    await expect(ctx.createSetlistFromItems('moon', ITEMS)).rejects.toThrow(/signed in/);
    expect(h.setDoc).not.toHaveBeenCalled();
  });
});
