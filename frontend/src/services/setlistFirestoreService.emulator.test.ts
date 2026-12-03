/**
 * Firestore emulator contract tests for setlistFirestoreService.
 *
 * Run: npm run test:emulator (starts emulator, runs tests, shuts down)
 *
 * These tests use the repository firestore.rules and authenticated SDK clients.
 * Fixture setup bypasses rules; every service operation runs as a real user.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import { collection, deleteDoc, doc, getDoc, setDoc, Timestamp } from 'firebase/firestore';
import { createEmulatorClients } from '../test/firestoreEmulator';

const clients = createEmulatorClients();
const fixtureDb = clients.fixtures();
let emulatorDb = clients.asUser('user1');

// Mock the firebase module so services use the emulator db
vi.mock('../firebase', () => ({
  get db() { return emulatorDb; },
  auth: {},
}));

// Import services AFTER mock is set up
const {
  createSetlist,
  getSetlist,
  deleteSetlist,
  addItem,
  importSetlist,
  updateItem,
  copySetlist,
  transferSetlist,
  shareSetlistWithGroup,
  updateSetlist,
} = await import('./setlistFirestoreService');

describe('setlistFirestoreService (emulator)', () => {
  beforeEach(async () => {
    await clients.clear();
    emulatorDb = clients.asUser('user1');
    await setDoc(doc(fixtureDb, 'groups', 'group1'), { name: 'Band', ownerId: 'user1' });
    await Promise.all([
      setDoc(doc(fixtureDb, 'groups', 'group1', 'members', 'user1'), { role: 'admin' }),
      setDoc(doc(fixtureDb, 'groups', 'group1', 'members', 'user2'), { role: 'member' }),
      setDoc(doc(fixtureDb, 'groups', 'group2'), { name: 'Other band', ownerId: 'user2' }),
      setDoc(doc(fixtureDb, 'groups', 'group2', 'members', 'user2'), { role: 'admin' }),
      ...Array.from({ length: 7 }, (_, i) =>
        setDoc(doc(fixtureDb, 'users', `user${i + 1}`), { displayName: `User ${i + 1}` })),
    ]);
  });

  afterAll(async () => {
    await clients.cleanup();
  });

  // 1. Round-trip: create + get
  it('creates a setlist and retrieves it by ID', async () => {
    const id = await createSetlist('Friday Night', 'user1', 'group1');
    expect(id).toBeTruthy();

    const setlist = await getSetlist(id);
    expect(setlist).not.toBeNull();
    expect(setlist!.name).toBe('Friday Night');
    expect(setlist!.ownerId).toBe('user1');
    expect(setlist!.groupId).toBe('group1');
    // #560: groupId is mirrored into shares as a group share.
    expect(setlist!.shares).toEqual([{ kind: 'group', id: 'group1' }]);
    expect(setlist!.items).toEqual([]);
    // serverTimestamp should resolve to a Date
    expect(setlist!.createdAt).toBeInstanceOf(Date);
    expect(setlist!.updatedAt).toBeInstanceOf(Date);
  });

  // 2. Add item to setlist (R-3c: rendition is the canonical shape)
  it('adds an item to an existing setlist', async () => {
    const id = await createSetlist('Rehearsal', 'user1', 'group1');

    await addItem(id, {
      songTitle: 'Blue Bossa',
      concertKey: 'c',
      octaveOffset: 0,
    });

    const setlist = await getSetlist(id);
    expect(setlist!.items).toHaveLength(1);
    const item = setlist!.items[0];
    expect(item.songTitle).toBe('Blue Bossa');
    expect(item.position).toBe(0);
    expect(item.id).toBeTruthy(); // UUID generated
    // R-3c: rendition is the source of truth
    expect(item.rendition?.concertKey).toBe('c');
    expect(item.rendition?.octaveOffset).toBe(0);
    // Legacy top-level mirrors are no longer written
    expect(item.concertKey).toBeUndefined();
    expect(item.octaveOffset).toBeUndefined();
    expect(item.params).toBeUndefined();
  });

  // 3. Delete setlist
  it('deletes a setlist so it is no longer retrievable', async () => {
    const id = await createSetlist('To Delete', 'user1', 'group1');
    expect(await getSetlist(id)).not.toBeNull();

    await deleteSetlist(id);
    expect((await getDoc(doc(fixtureDb, 'setlists', id))).exists()).toBe(false);
    await expect(getSetlist(id)).rejects.toMatchObject({ code: 'permission-denied' });
  });

  // 4. Import setlist with items in a single operation
  it('imports a setlist with multiple items', async () => {
    const id = await importSetlist(
      'Jazz Standards',
      'user1',
      [
        { songTitle: 'Autumn Leaves', concertKey: 'g' },
        { songTitle: 'All The Things You Are', concertKey: 'af' },
        { songTitle: 'Blue Bossa', concertKey: 'c' },
      ],
      'group1'
    );

    const setlist = await getSetlist(id);
    expect(setlist).not.toBeNull();
    expect(setlist!.name).toBe('Jazz Standards');
    expect(setlist!.items).toHaveLength(3);
    expect(setlist!.items[0].songTitle).toBe('Autumn Leaves');
    expect(setlist!.items[1].songTitle).toBe('All The Things You Are');
    expect(setlist!.items[2].songTitle).toBe('Blue Bossa');
    // Positions should be sequential
    expect(setlist!.items.map((i) => i.position)).toEqual([0, 1, 2]);
  });

  // 4b. #560: shares, Copy and Transfer
  it('creates a setlist with no group as unshared', async () => {
    const id = await createSetlist('Solo Book', 'user1');
    const setlist = await getSetlist(id);
    expect(setlist!.shares).toEqual([]);
    expect(setlist!.groupId).toBeUndefined();
  });

  it('defaults shares to [] on a document written before #560', async () => {
    const { doc: docRef, setDoc, Timestamp } = await import('firebase/firestore');
    const ref = docRef(collection(fixtureDb, 'setlists'));
    await setDoc(ref, {
      name: 'Legacy',
      ownerId: 'user1',
      groupId: 'group1',
      items: [],
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
    const setlist = await getSetlist(ref.id);
    expect(setlist!.shares).toEqual([]);
  });

  it('copySetlist gives the copy to the caller, unshared, with copiedFrom', async () => {
    const sourceId = await createSetlist('Shared Gig', 'user1', 'group1');
    await addItem(sourceId, { songTitle: 'Blue Bossa', concertKey: 'c' });
    const source = await getSetlist(sourceId);

    emulatorDb = clients.asUser('user2');
    const copyId = await copySetlist(sourceId, 'Shared Gig (Copy)', 'user2');
    const copy = await getSetlist(copyId);

    expect(copy!.name).toBe('Shared Gig (Copy)');
    expect(copy!.ownerId).toBe('user2');
    expect(copy!.shares).toEqual([]);
    expect(copy!.groupId).toBeUndefined();
    expect(copy!.copiedFrom!.id).toBe(sourceId);
    expect(copy!.copiedFrom!.updatedAt.getTime()).toBe(source!.updatedAt.getTime());
    // Items are cloned with fresh ids, same content.
    expect(copy!.items).toHaveLength(1);
    expect(copy!.items[0].songTitle).toBe('Blue Bossa');
    expect(copy!.items[0].id).not.toBe(source!.items[0].id);
  });

  it.each([
    {
      shape: 'pre-migration group setlist',
      sharing: { groupId: 'group1' },
      expectedShares: [{ kind: 'group', id: 'group1' }, { kind: 'user', id: 'user1' }],
    },
    {
      shape: 'migrated group setlist with existing grants',
      sharing: { groupId: 'group1', shares: [{ kind: 'group', id: 'group1' }, { kind: 'group', id: 'group2' }, { kind: 'user', id: 'user3' }] },
      expectedShares: [{ kind: 'group', id: 'group1' }, { kind: 'group', id: 'group2' }, { kind: 'user', id: 'user3' }, { kind: 'user', id: 'user1' }],
    },
    {
      shape: 'pre-migration setlist with no group',
      sharing: {},
      expectedShares: [{ kind: 'user', id: 'user1' }],
    },
    {
      shape: 'migrated setlist with no group',
      sharing: { shares: [{ kind: 'user', id: 'user3' }] },
      expectedShares: [{ kind: 'user', id: 'user3' }, { kind: 'user', id: 'user1' }],
    },
  ])('transfers a $shape and preserves its stored content', async ({ sharing, expectedShares }) => {
    const ref = doc(collection(fixtureDb, 'setlists'));
    const before = {
      name: 'Transfer fixture',
      ownerId: 'user1',
      ...sharing,
      items: [{ id: 'song1', songTitle: 'Blue Bossa', position: 0, rendition: { concertKey: 'c' } }],
      sourceBook: 'book1',
      createdAt: Timestamp.fromMillis(1000),
      updatedAt: Timestamp.fromMillis(2000),
    };
    await setDoc(ref, before);

    await transferSetlist(ref.id, 'user2', 'user1');

    const after = (await getDoc(ref)).data()!;
    expect(after).toEqual({
      ...before,
      ownerId: 'user2',
      shares: expectedShares,
      updatedAt: expect.any(Timestamp),
    });
    expect(after.updatedAt.toMillis()).toBeGreaterThan(before.updatedAt.toMillis());
    expect((await getSetlist(ref.id))?.ownerId).toBe('user2');
    emulatorDb = clients.asUser('user2');
    await updateSetlist(ref.id, { name: 'New owner edit' });
    expect((await getDoc(ref)).data()?.name).toBe('New owner edit');
  });

  it.each([false, true])('documents departed-owner transfer rules (migrated=%s)', async (migrated) => {
    const ref = doc(collection(fixtureDb, 'setlists'));
    const before = {
      name: 'Departed owner', ownerId: 'user1', groupId: 'group1', items: [],
      createdAt: Timestamp.fromMillis(1000), updatedAt: Timestamp.fromMillis(2000),
      ...(migrated ? { shares: [{ kind: 'group', id: 'group1' }] } : {}),
    };
    await setDoc(ref, before);
    await deleteDoc(doc(fixtureDb, 'groups', 'group1', 'members', 'user1'));

    if (migrated) {
      await transferSetlist(ref.id, 'user2', 'user1');
      expect((await getDoc(ref)).data()).toEqual({
        ...before, ownerId: 'user2', updatedAt: expect.any(Timestamp),
        shares: [{ kind: 'group', id: 'group1' }, { kind: 'user', id: 'user1' }],
      });
    } else {
      // Existing rules treat the materialized legacy group grant as NEW and
      // require membership. This frontend-only lane cannot relax that rule.
      await expect(transferSetlist(ref.id, 'user2', 'user1'))
        .rejects.toMatchObject({ code: 'permission-denied' });
      expect((await getDoc(ref)).data()).toEqual(before);
    }
  });

  it('transferSetlist moves ownerId and gives the previous owner a user share', async () => {
    const id = await createSetlist('Handoff', 'user1', 'group1');
    await transferSetlist(id, 'user2', 'user1');
    const setlist = await getSetlist(id);
    expect(setlist!.ownerId).toBe('user2');
    // Previous owner (user1) keeps read access via a new user share; the
    // group share is untouched.
    expect(setlist!.shares).toEqual([
      { kind: 'group', id: 'group1' },
      { kind: 'user', id: 'user1' },
    ]);
    expect(setlist!.groupId).toBe('group1');
  });

  it('transferSetlist does not duplicate a previous-owner share after transferring back', async () => {
    const id = await createSetlist('Handoff twice', 'user1');
    await transferSetlist(id, 'user2', 'user1');
    emulatorDb = clients.asUser('user2');
    await transferSetlist(id, 'user1', 'user2');
    emulatorDb = clients.asUser('user1');
    await transferSetlist(id, 'user2', 'user1');
    expect((await getDoc(doc(fixtureDb, 'setlists', id))).data()).toMatchObject({
      ownerId: 'user2',
      shares: [{ kind: 'user', id: 'user1' }, { kind: 'user', id: 'user2' }],
    });
  });

  it('transferSetlist refuses, before writing, a previous-owner share that would be the sixth (#566 re-review 4)', async () => {
    const id = await createSetlist('Crowded', 'user1');
    // Four transfers leave user1..user4 as user shares; user5 owns it.
    await transferSetlist(id, 'user2', 'user1');
    emulatorDb = clients.asUser('user2');
    await transferSetlist(id, 'user3', 'user2');
    emulatorDb = clients.asUser('user3');
    await transferSetlist(id, 'user4', 'user3');
    emulatorDb = clients.asUser('user4');
    await transferSetlist(id, 'user5', 'user4');
    emulatorDb = clients.asUser('user5');
    await transferSetlist(id, 'user6', 'user5'); // fifth share: still legal
    emulatorDb = clients.asUser('user6');
    await expect(transferSetlist(id, 'user7', 'user6')).rejects.toThrow(/at most 5 shares/);
    const setlist = await getSetlist(id);
    expect(setlist!.ownerId).toBe('user6');
    expect(setlist!.shares).toHaveLength(5);
  });

  it('shareSetlistWithGroup attaches a group share and mirrors groupId', async () => {
    const id = await createSetlist('Unshared', 'user1');
    await shareSetlistWithGroup(id, 'group1');
    const setlist = await getSetlist(id);
    expect(setlist!.groupId).toBe('group1');
    expect(setlist!.shares).toEqual([{ kind: 'group', id: 'group1' }]);
  });

  it('shareSetlistWithGroup replaces an existing group share and preserves user shares', async () => {
    const id = await createSetlist('Reshared', 'user1', 'group1');
    await transferSetlist(id, 'user2', 'user1'); // adds a user share alongside the group share
    emulatorDb = clients.asUser('user2');
    await shareSetlistWithGroup(id, 'group2');
    const setlist = await getSetlist(id);
    expect(setlist!.groupId).toBe('group2');
    expect(setlist!.shares).toEqual([
      { kind: 'group', id: 'group2' },
      { kind: 'user', id: 'user1' },
    ]);
  });

  it('shareSetlistWithGroup(null) detaches the group and clears the groupId mirror', async () => {
    const id = await createSetlist('To unshare', 'user1', 'group1');
    await shareSetlistWithGroup(id, null);
    const setlist = await getSetlist(id);
    expect(setlist!.groupId).toBeUndefined();
    expect(setlist!.shares).toEqual([]);
  });

  // Rules cannot establish membership from a nonexistent document.
  it('denies reading a nonexistent setlist ID', async () => {
    await expect(getSetlist('nonexistent-id-12345')).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it.each([null, 'outsider'])('denies setlist reads and writes as %s', async uid => {
    const id = await createSetlist('Private rehearsal', 'user1', 'group1');
    emulatorDb = uid === null ? clients.unauthenticated() : clients.asUser(uid);
    await expect(getSetlist(id)).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(createSetlist('Forbidden', uid ?? 'user1', 'group1'))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await expect(updateSetlist(id, { name: 'Changed' }))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await expect(deleteSetlist(id)).rejects.toMatchObject({ code: 'permission-denied' });
    expect((await getDoc(doc(fixtureDb, 'setlists', id))).data()?.name).toBe('Private rehearsal');
  });

  it('denies creating a setlist owned by someone else', async () => {
    await expect(createSetlist('Spoofed owner', 'user2', 'group1'))
      .rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('lets another band member read but denies rename and deletion', async () => {
    const id = await createSetlist('Shared rehearsal', 'user1', 'group1');
    emulatorDb = clients.asUser('user2');
    expect((await getSetlist(id))?.name).toBe('Shared rehearsal');
    await expect(updateSetlist(id, { name: 'Renamed' }))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await expect(deleteSetlist(id)).rejects.toMatchObject({ code: 'permission-denied' });
    expect((await getSetlist(id))?.name).toBe('Shared rehearsal');
  });

  // ==========================================================================
  // R-3c: updateItem patches the canonical `rendition` and writes nothing else.
  // No top-level concertKey / octaveOffset / params / lyricsLanguage mirrors.
  // ==========================================================================

  function assertNoLegacyMirrors(item: import('@/types/setlist').SetlistItem) {
    expect(item.concertKey).toBeUndefined();
    expect(item.octaveOffset).toBeUndefined();
    expect(item.params).toBeUndefined();
    expect(item.lyricsLanguage).toBeUndefined();
  }

  it('R-3c: concertKey patch writes rendition only', async () => {
    const id = await createSetlist('R3c-key', 'user1', 'group1');
    await addItem(id, { songTitle: 'Blue Bossa', concertKey: 'c' });
    const before = (await getSetlist(id))!;
    const itemId = before.items[0].id;

    await updateItem(id, itemId, { concertKey: 'g' });

    const item = (await getSetlist(id))!.items[0];
    expect(item.rendition?.concertKey).toBe('g');
    assertNoLegacyMirrors(item);
  });

  // #240 follow-up: setlist-item concertKey writes must land in canonical
  // API form regardless of what spelling the caller hands updateItem — the
  // barstock picker (and any other viewer-form caller) used to write "Ebm"
  // straight through. applyRenditionPatch normalizes at the persistence
  // chokepoint now, so a chart-form/mode-carrying patch still lands as "efm".
  it('normalizes a chart-form concertKey patch to API form at write time', async () => {
    const id = await createSetlist('R3c-key-normalize', 'user1', 'group1');
    await addItem(id, { songTitle: 'Sunny', concertKey: 'am' });
    const before = (await getSetlist(id))!;
    const itemId = before.items[0].id;

    await updateItem(id, itemId, { concertKey: 'Ebm' });

    const item = (await getSetlist(id))!.items[0];
    expect(item.rendition?.concertKey).toBe('efm');
    assertNoLegacyMirrors(item);
  });

  it('R-3c: octaveOffset patch writes rendition only', async () => {
    const id = await createSetlist('R3c-octave', 'user1', 'group1');
    await addItem(id, { songTitle: 'Blue Bossa', concertKey: 'c' });
    const before = (await getSetlist(id))!;
    const itemId = before.items[0].id;

    await updateItem(id, itemId, { octaveOffset: 1 });

    const item = (await getSetlist(id))!.items[0];
    expect(item.rendition?.octaveOffset).toBe(1);
    assertNoLegacyMirrors(item);
  });

  it('R-3c: options patch replaces chart-option keys and keeps barstock presentation keys', async () => {
    const id = await createSetlist('R3c-options', 'user1', 'group1');
    await addItem(id, {
      songTitle: 'Blue Bossa',
      concertKey: 'c',
      params: { hideLyrics: true, barstockTextScale: '1.2' },
    });
    const before = (await getSetlist(id))!;
    const itemId = before.items[0].id;

    await updateItem(id, itemId, { options: { singerGender: 'female' } });

    const item = (await getSetlist(id))!.items[0];
    expect(item.rendition?.options).toEqual({ singerGender: 'female', barstockTextScale: '1.2' });
    assertNoLegacyMirrors(item);
  });

  it('R-3c: lyricsLanguage patch writes rendition only', async () => {
    const id = await createSetlist('R3c-lang', 'user1', 'group1');
    await addItem(id, { songTitle: 'Blue Bossa', concertKey: 'c' });
    const before = (await getSetlist(id))!;
    const itemId = before.items[0].id;

    await updateItem(id, itemId, { lyricsLanguage: 'fr' });

    const item = (await getSetlist(id))!.items[0];
    expect(item.rendition?.lyricsLanguage).toBe('fr');
    assertNoLegacyMirrors(item);
  });

  it('R-3c: tempoBpm + timeSignature patch writes rendition only', async () => {
    const id = await createSetlist('R3c-tempo', 'user1', 'group1');
    await addItem(id, { songTitle: 'Blue Bossa', concertKey: 'c' });
    const before = (await getSetlist(id))!;
    const itemId = before.items[0].id;

    await updateItem(id, itemId, { tempoBpm: 140, timeSignature: '3/4' });

    const item = (await getSetlist(id))!.items[0];
    expect(item.rendition?.tempoBpm).toBe(140);
    expect(item.rendition?.timeSignature).toBe('3/4');
    assertNoLegacyMirrors(item);
  });

  it('R-3c: patch preserves untouched rendition fields', async () => {
    const id = await createSetlist('R3c-preserve', 'user1', 'group1');
    await addItem(id, {
      songTitle: 'Blue Bossa',
      concertKey: 'c',
      octaveOffset: 2,
      params: { hideLyrics: true, lyricsLanguage: 'es' },
    });
    const before = (await getSetlist(id))!;
    const itemId = before.items[0].id;

    await updateItem(id, itemId, { concertKey: 'g' });

    const item = (await getSetlist(id))!.items[0];
    expect(item.rendition?.concertKey).toBe('g');
    expect(item.rendition?.octaveOffset).toBe(2);
    expect(item.rendition?.options).toEqual({ hideLyrics: true });
    expect(item.rendition?.lyricsLanguage).toBe('es');
  });

  it('R-3c: updating an un-migrated legacy item normalizes it to canonical shape', async () => {
    // Seed a legacy-shape doc directly (simulating what was in Firestore before
    // the migration script ran).
    const { doc, setDoc, serverTimestamp } = await import('firebase/firestore');
    const id = crypto.randomUUID();
    const legacyItemId = crypto.randomUUID();
    await setDoc(doc(fixtureDb, 'setlists', id), {
      name: 'Legacy',
      ownerId: 'user1',
      groupId: 'group1',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      items: [
        {
          id: legacyItemId,
          songTitle: 'Autumn Leaves',
          position: 0,
          notes: null,
          octaveOffset: 1,
          concertKey: 'g',
          params: { whatKey: 'g', hideLyrics: true, lyricsLanguage: 'fr' },
        },
      ],
    });

    await updateItem(id, legacyItemId, { octaveOffset: 2 });

    const item = (await getSetlist(id))!.items[0];
    // Rendition seeded from legacy fields, then patch applied.
    expect(item.rendition?.concertKey).toBe('g');
    expect(item.rendition?.octaveOffset).toBe(2);
    expect(item.rendition?.options).toEqual({ hideLyrics: true });
    expect(item.rendition?.lyricsLanguage).toBe('fr');
    // Legacy fields stripped on the write.
    assertNoLegacyMirrors(item);
  });
});
