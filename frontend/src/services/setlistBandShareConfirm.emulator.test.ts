/**
 * #1099: an email-and-password account shares a setlist with a band only once
 * its address is confirmed. Firestore emulator tests against the repository's
 * firestore.rules.
 *
 * Run: npm run test:emulator (starts emulator, runs tests, shuts down)
 *
 * Each identity is an emulator ID token that names its sign-in provider and
 * its `email_verified` claim, as Firebase Auth's tokens do. Fixtures bypass
 * the rules; every service call runs as the signed-in user.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import { collection, doc, getDoc, getDocs, setDoc, Timestamp, updateDoc, type Firestore } from 'firebase/firestore';
import { createEmulatorClients } from '../test/firestoreEmulator';

const clients = createEmulatorClients();
const fixtureDb = clients.fixtures();
let emulatorDb: Firestore = clients.asUser('user1');

vi.mock('../firebase', () => ({
  get db() { return emulatorDb; },
  auth: {},
}));

const {
  createSetlist,
  shareSetlistWithGroup,
  updateSetlist,
  addItem,
  upsertMyCompositions,
} = await import('./setlistFirestoreService');

const unconfirmed = () => clients.asSignedIn('user1', 'password', false);
const confirmed = () => clients.asSignedIn('user1', 'password', true);
// A Google token with `email_verified` false: the provider alone lets it pass.
const google = () => clients.asSignedIn('user1', 'google.com', false);

/** A setlist owned by user1 and already shared with group1, seeded past the rules. */
async function seedShared(name = 'Already shared'): Promise<string> {
  const ref = doc(collection(fixtureDb, 'setlists'));
  await setDoc(ref, {
    name,
    ownerId: 'user1',
    groupId: 'group1',
    shares: [{ kind: 'group', id: 'group1' }],
    items: [],
    createdAt: Timestamp.fromMillis(1000),
    updatedAt: Timestamp.fromMillis(2000),
  });
  return ref.id;
}

async function stored(id: string) {
  return (await getDoc(doc(fixtureDb, 'setlists', id))).data();
}

describe('sharing with a band needs a confirmed address (#1099, emulator)', () => {
  beforeEach(async () => {
    await clients.clear();
    await Promise.all([
      setDoc(doc(fixtureDb, 'groups', 'group1'), { name: 'Band', ownerId: 'user1' }),
      setDoc(doc(fixtureDb, 'groups', 'group1', 'members', 'user1'), { role: 'admin' }),
      setDoc(doc(fixtureDb, 'groups', 'group2'), { name: 'Other band', ownerId: 'user1' }),
      setDoc(doc(fixtureDb, 'groups', 'group2', 'members', 'user1'), { role: 'admin' }),
      setDoc(doc(fixtureDb, 'users', 'user1'), { displayName: 'User 1' }),
    ]);
  });

  afterAll(async () => {
    await clients.cleanup();
  });

  describe('an email-and-password account, unconfirmed', () => {
    beforeEach(() => { emulatorDb = unconfirmed(); });

    it('is refused a new setlist in a band', async () => {
      await expect(createSetlist('Gig', 'user1', 'group1'))
        .rejects.toMatchObject({ code: 'permission-denied' });
      expect((await getDocs(collection(fixtureDb, 'setlists'))).size).toBe(0);
    });

    it('may create a setlist in no band', async () => {
      const id = await createSetlist('Solo', 'user1');
      expect(await stored(id)).toMatchObject({ name: 'Solo', shares: [] });
    });

    it('is refused attaching an unshared setlist to a band', async () => {
      const id = await createSetlist('Solo', 'user1');
      await expect(shareSetlistWithGroup(id, 'group1'))
        .rejects.toMatchObject({ code: 'permission-denied' });
      const after = await stored(id);
      expect(after?.groupId).toBeUndefined();
      expect(after?.shares).toEqual([]);
    });

    it('is refused switching a shared setlist to another band', async () => {
      const id = await seedShared();
      await expect(shareSetlistWithGroup(id, 'group2'))
        .rejects.toMatchObject({ code: 'permission-denied' });
      expect((await stored(id))?.groupId).toBe('group1');
    });

    it('is refused a band through a raw write, not only through the app', async () => {
      const id = await createSetlist('Solo', 'user1');
      await expect(updateDoc(doc(emulatorDb, 'setlists', id), {
        groupId: 'group1',
        shares: [{ kind: 'group', id: 'group1' }],
      })).rejects.toMatchObject({ code: 'permission-denied' });
    });

    it('still renames, and adds to, a setlist already shared', async () => {
      const id = await seedShared();
      await updateSetlist(id, { name: 'Renamed' });
      await addItem(id, { songTitle: 'Blue Bossa', concertKey: 'c' });
      const after = await stored(id);
      expect(after?.name).toBe('Renamed');
      expect(after?.groupId).toBe('group1');
      expect(after?.items).toHaveLength(1);
    });

    it('may detach a shared setlist from its band', async () => {
      const id = await seedShared();
      await shareSetlistWithGroup(id, null);
      const after = await stored(id);
      expect(after?.groupId).toBeUndefined();
      expect(after?.shares).toEqual([]);
    });

    it('a SongForge publish files the song in an unshared My Compositions, and reuses it', async () => {
      await upsertMyCompositions('First Tune', 'user1', 'group1', 'F', false);
      await upsertMyCompositions('Second Tune', 'user1', 'group1', 'C', false);
      const all = (await getDocs(collection(fixtureDb, 'setlists'))).docs.map((d) => d.data());
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ name: 'My Compositions', ownerId: 'user1', shares: [] });
      expect(all[0].groupId).toBeUndefined();
      expect(all[0].items.map((i: { songTitle: string }) => i.songTitle)).toEqual(['First Tune', 'Second Tune']);
    });

    it('a SongForge publish still adds to a My Compositions already in the band', async () => {
      const id = await seedShared('My Compositions');
      await upsertMyCompositions('New Tune', 'user1', 'group1', 'F', false);
      expect((await getDocs(collection(fixtureDb, 'setlists'))).size).toBe(1);
      const after = await stored(id);
      expect(after?.groupId).toBe('group1');
      expect(after?.items.map((i: { songTitle: string }) => i.songTitle)).toEqual(['New Tune']);
    });

    it('the publish that would have made a band list is the write the rules refuse', async () => {
      // Guards the app-side change: without it, this is what a publish sends.
      await expect(upsertMyCompositions('New Tune', 'user1', 'group1', 'F', true))
        .rejects.toMatchObject({ code: 'permission-denied' });
    });
  });

  describe.each([
    ['an email-and-password account, confirmed', confirmed],
    ['a Google account', google],
  ])('%s', (_label, signIn) => {
    beforeEach(() => { emulatorDb = signIn(); });

    it('may create a setlist in a band', async () => {
      const id = await createSetlist('Gig', 'user1', 'group1');
      expect((await stored(id))?.groupId).toBe('group1');
    });

    it('may attach and switch a band', async () => {
      const id = await createSetlist('Solo', 'user1');
      await shareSetlistWithGroup(id, 'group1');
      expect((await stored(id))?.groupId).toBe('group1');
      await shareSetlistWithGroup(id, 'group2');
      expect((await stored(id))?.groupId).toBe('group2');
    });

    it('a SongForge publish makes My Compositions in the band', async () => {
      await upsertMyCompositions('New Tune', 'user1', 'group1', 'F', true);
      const all = (await getDocs(collection(fixtureDb, 'setlists'))).docs.map((d) => d.data());
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ name: 'My Compositions', groupId: 'group1' });
    });
  });

  it('band membership is still required of a confirmed account', async () => {
    emulatorDb = confirmed();
    await expect(createSetlist('Gig', 'user1', 'not-my-band'))
      .rejects.toMatchObject({ code: 'permission-denied' });
  });
});
