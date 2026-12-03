import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc, type Firestore } from 'firebase/firestore';
import { createEmulatorClients } from '../test/firestoreEmulator';

const clients = createEmulatorClients();
const BAND = 'b10-band';
const MEMBER = 'b10-member';
const OTHER = 'b10-other-member';
const OWNER = 'b10-owner';
const STRANGER = 'b10-stranger';

beforeEach(async () => {
  await clients.clear();
  const db = clients.fixtures();
  await setDoc(doc(db, 'groups', BAND), { name: 'B10', code: 'smoky-monk-vamp', ownerId: OWNER });
  for (const uid of [MEMBER, OTHER, OWNER]) {
    await setDoc(doc(db, 'groups', BAND, 'members', uid), { role: uid === OWNER ? 'admin' : 'member', joinedAt: serverTimestamp() });
  }
});
afterAll(() => clients.cleanup());

describe.each([
  ['the member', MEMBER], ['another member', OTHER], ['the owner', OWNER], ['a stranger', STRANGER],
])('members writes are server-only for %s', (_label, uid) => {
  // Auth control: the token is live, so a denied write below is the members
  // rule and not a missing sign-in. A member reads the band; a stranger reads
  // a profile by id, which any signed-in account may.
  const authControl = async (db: Firestore) => {
    if (uid === STRANGER) {
      expect((await getDoc(doc(db, 'users', OWNER))).exists()).toBe(false);
    } else {
      expect((await getDoc(doc(db, 'groups', BAND))).exists()).toBe(true);
    }
  };

  it('denies create', async () => {
    const db = clients.asUser(uid);
    await authControl(db);
    await deleteDoc(doc(clients.fixtures(), 'groups', BAND, 'members', MEMBER));
    await expect(setDoc(doc(db, 'groups', BAND, 'members', MEMBER), { role: 'member', joinedAt: serverTimestamp() }))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect((await getDoc(doc(clients.fixtures(), 'groups', BAND, 'members', MEMBER))).exists()).toBe(false);
  });
  it('denies update even when role is unchanged', async () => {
    const db = clients.asUser(uid);
    await authControl(db);
    await expect(updateDoc(doc(db, 'groups', BAND, 'members', MEMBER), { role: 'member', isFollowing: true }))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect((await getDoc(doc(clients.fixtures(), 'groups', BAND, 'members', MEMBER))).data()).not.toHaveProperty('isFollowing');
  });
  it('denies delete', async () => {
    const db = clients.asUser(uid);
    await authControl(db);
    await expect(deleteDoc(doc(db, 'groups', BAND, 'members', MEMBER)))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect((await getDoc(doc(clients.fixtures(), 'groups', BAND, 'members', MEMBER))).exists()).toBe(true);
  });
});

it('also denies the creator writing their own admin membership', async () => {
  await deleteDoc(doc(clients.fixtures(), 'groups', BAND, 'members', OWNER));
  await expect(setDoc(doc(clients.asUser(OWNER), 'groups', BAND, 'members', OWNER), { role: 'admin', joinedAt: serverTimestamp() }))
    .rejects.toMatchObject({ code: 'permission-denied' });
});

it('still allows member reads and denies stranger reads of other members', async () => {
  expect((await getDoc(doc(clients.asUser(MEMBER), 'groups', BAND, 'members', OTHER))).exists()).toBe(true);
  await expect(getDoc(doc(clients.asUser(STRANGER), 'groups', BAND, 'members', MEMBER)))
    .rejects.toMatchObject({ code: 'permission-denied' });
  await expect(getDoc(doc(clients.unauthenticated(), 'groups', BAND)))
    .rejects.toMatchObject({ code: 'permission-denied' });
});

it('lets a member read the band and refuses a stranger', async () => {
  expect((await getDoc(doc(clients.asUser(MEMBER), 'groups', BAND))).data()?.name).toBe('B10');
  await expect(getDoc(doc(clients.asUser(STRANGER), 'groups', BAND)))
    .rejects.toMatchObject({ code: 'permission-denied' });
});
