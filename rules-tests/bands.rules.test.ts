/**
 * Tests for the band (Firestore `groups`) rules in ../firestore.rules.
 *
 * Run with `npm test` in this directory — that wraps vitest in
 * `firebase emulators:exec`, so the emulator is started and torn down for you.
 * These do NOT run in the frontend gate; there is no emulator there.
 *
 * Member writes are server-only (B10). A band is readable by its members only
 * (#429 step 5), and a profile by id only, never by a query. Legacy member
 * writes are deliberately retired.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  type DocumentSnapshot,
  query,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  where,
  arrayUnion,
  deleteField,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));

const BAND = 'band1';
const OWNER = 'owner_uid';
const MEMBER = 'member_uid';
const OUTSIDER = 'outsider_uid';
// One of the two uids `isDashboardViewer()` names in firestore.rules.
const DASHBOARD_VIEWER = 'KzlTHsP7Q9YPiRPv7QkgT30S03X2';
const SETLIST = 'setlist1';
const OWNER_SETLIST = 'setlist_owner';

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-musicforge',
    firestore: {
      rules: readFileSync(join(HERE, '..', 'firestore.rules'), 'utf8'),
      host: '127.0.0.1',
      port: Number(process.env.FIRESTORE_EMULATOR_HOST?.split(':').at(-1) ?? 8080),
    },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

/** Seed a band with an admin and a plain member, bypassing rules. */
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'groups', BAND), {
      name: 'Test Band',
      code: 'blue-note',
      ownerId: OWNER,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'groups', BAND, 'members', OWNER), {
      role: 'admin',
      joinedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'groups', BAND, 'members', MEMBER), {
      role: 'member',
      joinedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'setlists', SETLIST), {
      name: 'Rehearsal',
      ownerId: MEMBER,          // the plain member owns this one
      groupId: BAND,            // mirror of the first group share (migration)
      shares: [{ kind: 'group', id: BAND }],
      items: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'setlists', OWNER_SETLIST), {
      name: 'Book',
      ownerId: OWNER,           // the admin owns this one
      groupId: BAND,
      shares: [{ kind: 'group', id: BAND }],
      items: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });
});

const asMember = () => env.authenticatedContext(MEMBER).firestore();
const asOwner = () => env.authenticatedContext(OWNER).firestore();
const asOutsider = () => env.authenticatedContext(OUTSIDER).firestore();

describe('member role escalation (#428)', () => {
  test('a member cannot raise their own role to admin', async () => {
    await assertFails(
      updateDoc(doc(asMember(), 'groups', BAND, 'members', MEMBER), { role: 'admin' })
    );
  });

  test('a member cannot raise their own role while also writing a legacy field', async () => {
    // The obvious way around a naive fix: bury `role` in a write that also
    // touches the field the self-branch legitimately exists for.
    await assertFails(
      updateDoc(doc(asMember(), 'groups', BAND, 'members', MEMBER), {
        role: 'admin',
        isFollowing: true,
      })
    );
  });

  test('a member cannot demote the admin', async () => {
    await assertFails(
      updateDoc(doc(asMember(), 'groups', BAND, 'members', OWNER), { role: 'member' })
    );
  });

  test('an admin cannot change another member\'s role from the client', async () => {
    await assertFails(
      updateDoc(doc(asOwner(), 'groups', BAND, 'members', MEMBER), { role: 'admin' })
    );
  });
});

describe('legacy member writes are closed (B10)', () => {
  test('a member cannot self-write legacy Groove Sync fields', async () => {
    await assertFails(
      updateDoc(doc(asMember(), 'groups', BAND, 'members', MEMBER), {
        isFollowing: true,
        lastActiveAt: serverTimestamp(),
      })
    );
  });

  test('a member cannot leave by directly deleting their member doc', async () => {
    await assertFails(deleteDoc(doc(asMember(), 'groups', BAND, 'members', MEMBER)));
  });
});

describe('band reads are members-only (#429 step 5)', () => {
  /** A second band that neither MEMBER nor OWNER belongs to. */
  const seedOtherBand = async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'groups', 'other'), {
        name: 'Other', code: 'other-code', ownerId: OUTSIDER,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'groups', 'other', 'members', OUTSIDER), {
        role: 'admin', joinedAt: serverTimestamp(),
      });
    });
  };

  test('a member and the owner can get their band (groupService.getGroup)', async () => {
    const snap = await assertSucceeds(getDoc(doc(asMember(), 'groups', BAND)));
    expect(snap.data()?.name).toBe('Test Band');
    await assertSucceeds(getDoc(doc(asOwner(), 'groups', BAND)));
  });

  test('a member can listen to their band (groupService.subscribeToGroup)', async () => {
    const ref = doc(asMember(), 'groups', BAND);
    const snap = await assertSucceeds(new Promise<DocumentSnapshot>((resolve, reject) => {
      const stop = onSnapshot(ref, (s) => { stop(); resolve(s); }, reject);
    }));
    expect(snap.exists()).toBe(true);
  });

  test('a member can list their band by id', async () => {
    await seedOtherBand();
    const snap = await assertSucceeds(getDocs(query(
      collection(asMember(), 'groups'),
      where(documentId(), 'in', [BAND])
    )));
    expect(snap.docs.map((d) => d.id)).toEqual([BAND]);
  });

  test('an outsider cannot get a band they do not belong to', async () => {
    await assertFails(getDoc(doc(asOutsider(), 'groups', BAND)));
  });

  test('an outsider cannot list bands: unfiltered, by id, or by join code', async () => {
    const groups = collection(asOutsider(), 'groups');
    await assertFails(getDocs(groups));
    await assertFails(getDocs(query(groups, where(documentId(), 'in', [BAND]))));
    await assertFails(getDocs(query(groups, where('code', '==', 'blue-note'))));
  });

  test('a member cannot list every band, or reach another band by id or code', async () => {
    await seedOtherBand();
    const groups = collection(asMember(), 'groups');
    await assertFails(getDocs(groups));
    await assertFails(getDocs(query(groups, where(documentId(), 'in', [BAND, 'other']))));
    await assertFails(getDocs(query(groups, where('code', '==', 'other-code'))));
    await assertFails(getDoc(doc(asMember(), 'groups', 'other')));
  });

  test('a former member loses the read with the member doc', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await deleteDoc(doc(ctx.firestore(), 'groups', BAND, 'members', MEMBER));
    });
    await assertFails(getDoc(doc(asMember(), 'groups', BAND)));
  });

  test('a stale pointer: a get of a band that no longer exists is refused', async () => {
    // groupService.getUserGroups settles each read, so this costs one band,
    // not the whole list.
    await assertFails(getDoc(doc(asMember(), 'groups', 'gone')));
  });

  test('a new member can get the band, and their own member doc (the join confirm read)', async () => {
    await assertSucceeds(getDoc(doc(asOutsider(), 'groups', BAND, 'members', OUTSIDER)));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'groups', BAND, 'members', OUTSIDER), {
        role: 'member', joinedAt: serverTimestamp(),
      });
    });
    await assertSucceeds(getDoc(doc(asOutsider(), 'groups', BAND)));
  });

  test('members still list the members subcollection; an outsider cannot', async () => {
    const snap = await assertSucceeds(getDocs(collection(asMember(), 'groups', BAND, 'members')));
    expect(snap.size).toBe(2);
    await assertFails(getDocs(collection(asOutsider(), 'groups', BAND, 'members')));
  });

  test('a dashboard account can get a band by id, and cannot list bands', async () => {
    const db = env.authenticatedContext(DASHBOARD_VIEWER).firestore();
    await assertSucceeds(getDoc(doc(db, 'groups', BAND)));
    const missing = await assertSucceeds(getDoc(doc(db, 'groups', 'gone')));
    expect(missing.exists()).toBe(false);
    await assertFails(getDocs(collection(db, 'groups')));
  });
});

describe('band self-insertion (#429)', () => {

  test('an outsider cannot insert themselves as ADMIN into a band that has an owner', async () => {
    await assertFails(setDoc(doc(asOutsider(), 'groups', BAND, 'members', OUTSIDER), {
      role: 'admin', joinedAt: serverTimestamp(),
    }));
  });

  test('an outsider cannot insert themselves as MEMBER', async () => {
    await assertFails(setDoc(doc(asOutsider(), 'groups', BAND, 'members', OUTSIDER), {
      role: 'member', joinedAt: serverTimestamp(),
    }));
  });

  test('a member cannot delete or overwrite their doc as admin', async () => {
    await assertFails(deleteDoc(doc(asMember(), 'groups', BAND, 'members', MEMBER)));
    await assertFails(setDoc(doc(asMember(), 'groups', BAND, 'members', MEMBER), {
      role: 'admin', joinedAt: serverTimestamp(),
    }));
  });

  test('legacy band with no ownerId: creator cannot write themselves as admin', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'groups', 'legacy'), {
        name: 'Legacy', code: 'legacy-code', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    });
    await assertFails(setDoc(doc(asOutsider(), 'groups', 'legacy', 'members', OUTSIDER), {
      role: 'admin', joinedAt: serverTimestamp(),
    }));
  });
});

describe('band document', () => {
  test('an outsider cannot delete a band', async () => {
    await assertFails(deleteDoc(doc(asOutsider(), 'groups', BAND)));
  });

  test('a plain member cannot delete a band', async () => {
    await assertFails(deleteDoc(doc(asMember(), 'groups', BAND)));
  });

  test('an unauthenticated caller can do nothing', async () => {
    const db = env.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, 'groups', BAND)));
    await assertFails(deleteDoc(doc(db, 'groups', BAND)));
  });

  test('legacy band with no ownerId: an admin can still delete it (Build 88 behaviour)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'groups', 'legacy'), { name: 'Legacy', code: 'legacy-code', createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      await setDoc(doc(db, 'groups', 'legacy', 'members', OWNER), { role: 'admin', joinedAt: serverTimestamp() });
      await setDoc(doc(db, 'groups', 'legacy', 'members', MEMBER), { role: 'member', joinedAt: serverTimestamp() });
    });
    await assertFails(deleteDoc(doc(asMember(), 'groups', 'legacy')));
    await assertSucceeds(deleteDoc(doc(asOwner(), 'groups', 'legacy')));
  });
});

describe('band doc ownership (#427 step 3)', () => {
  test('group create rule is unchanged but creator cannot write admin membership', async () => {
    const db = asOutsider();
    await assertSucceeds(setDoc(doc(db, 'groups', 'new1'), {
      name: 'New', code: 'new-one', ownerId: OUTSIDER, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(db, 'groups', 'new1', 'members', OUTSIDER), {
      role: 'admin', joinedAt: serverTimestamp(),
    }));
  });

  test('creating a band with someone else as ownerId fails', async () => {
    await assertFails(setDoc(doc(asOutsider(), 'groups', 'new2'), {
      name: 'New', code: 'new-two', ownerId: OWNER, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
  });

  test('legacy group create rule is unchanged but creator cannot write admin membership', async () => {
    await assertSucceeds(setDoc(doc(asOutsider(), 'groups', 'new3'), {
      name: 'New', code: 'new-three', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(asOutsider(), 'groups', 'new3', 'members', OUTSIDER), {
      role: 'admin', joinedAt: serverTimestamp(),
    }));
  });

  test('a member cannot make themselves the band owner', async () => {
    await assertFails(updateDoc(doc(asMember(), 'groups', BAND), { ownerId: MEMBER }));
  });

  test('only the owner can rename a band that has an owner', async () => {
    await assertFails(updateDoc(doc(asMember(), 'groups', BAND), { name: 'Hijacked', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(asOwner(), 'groups', BAND), { name: 'Renamed', updatedAt: serverTimestamp() }));
  });

  test('any member can still rename a legacy band with no ownerId (Build 88 behaviour until backfill)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'groups', 'legacy'), { name: 'Legacy', code: 'legacy-code', createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      await setDoc(doc(db, 'groups', 'legacy', 'members', MEMBER), { role: 'member', joinedAt: serverTimestamp() });
    });
    await assertSucceeds(updateDoc(doc(asMember(), 'groups', 'legacy'), { name: 'Renamed', updatedAt: serverTimestamp() }));
  });

  test('the owner can delete the band doc; a plain member cannot', async () => {
    await assertFails(deleteDoc(doc(asMember(), 'groups', BAND)));
    await assertSucceeds(deleteDoc(doc(asOwner(), 'groups', BAND)));
  });

  test('code is pinned on update — neither a member nor the owner can change it', async () => {
    await assertFails(updateDoc(doc(asMember(), 'groups', BAND), { code: 'stolen' }));
    await assertFails(updateDoc(doc(asOwner(), 'groups', BAND), { code: 'stolen' }));
  });
});

describe('owner authority dies with membership (#427 final review)', () => {
  test('a departed owner cannot delete the band or its setlists', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'groups', 'left'), {
        name: 'Left', code: 'left-code', ownerId: OUTSIDER,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      // No member doc for OUTSIDER — they left. MEMBER is still a member and
      // owns the setlist.
      await setDoc(doc(db, 'groups', 'left', 'members', MEMBER), {
        role: 'member', joinedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'setlists', 'leftSetlist'), {
        name: 'Their Setlist', ownerId: MEMBER, groupId: 'left', items: [],
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    });
    await assertFails(deleteDoc(doc(asOutsider(), 'groups', 'left')));
    await assertFails(deleteDoc(doc(asOutsider(), 'setlists', 'leftSetlist')));
  });
});

describe('setlists: ownership, shares, transfer (#560 wave 2a)', () => {
  // The rules changed on 2026-09-17: authority is OWNERSHIP, not membership.
  // A group share grants READ only. Two inversions from the 2026-09-06 rules
  // are load-bearing and marked INVERTED below — a non-owner who wants to
  // change a shared setlist copies it instead.

  test('a member can read a group-shared setlist', async () => {
    await assertSucceeds(getDoc(doc(asMember(), 'setlists', OWNER_SETLIST)));
  });

  test('an outsider cannot read a group-shared setlist', async () => {
    await assertFails(getDoc(doc(asOutsider(), 'setlists', OWNER_SETLIST)));
  });

  test('a member can create a setlist they own, shared with their group', async () => {
    await assertSucceeds(setDoc(doc(asMember(), 'setlists', 'new1'), {
      name: 'Mine', ownerId: MEMBER, groupId: BAND,
      shares: [{ kind: 'group', id: BAND }], items: [],
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
  });

  test('a member cannot create a setlist owned by someone else', async () => {
    await assertFails(setDoc(doc(asMember(), 'setlists', 'new2'), {
      name: 'Forged', ownerId: OWNER, groupId: BAND,
      shares: [{ kind: 'group', id: BAND }], items: [],
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
  });

  test('a member cannot create a setlist shared with a group they do not belong to', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'groups', 'other'), {
        name: 'Other', code: 'other-code', ownerId: OUTSIDER,
      });
    });
    await assertFails(setDoc(doc(asMember(), 'setlists', 'new3'), {
      name: 'Leak', ownerId: MEMBER,
      shares: [{ kind: 'group', id: 'other' }], items: [],
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
  });

  test('INVERTED: a member cannot edit setlist CONTENTS they do not own', async () => {
    // Was "a member CAN edit contents (rehearsal behaviour)" until 2026-09-17.
    // 2b gives them Copy instead; the swing band needs that on the same day.
    await assertFails(updateDoc(doc(asMember(), 'setlists', OWNER_SETLIST), {
      items: [{ songId: 'x', title: 'All of Me' }],
      updatedAt: serverTimestamp(),
    }));
  });

  test('a member cannot RENAME a setlist they do not own', async () => {
    await assertFails(updateDoc(doc(asMember(), 'setlists', OWNER_SETLIST), {
      name: 'Hijacked', updatedAt: serverTimestamp(),
    }));
  });

  test('the setlist owner can rename their own setlist', async () => {
    await assertSucceeds(updateDoc(doc(asMember(), 'setlists', SETLIST), {
      name: 'Renamed', updatedAt: serverTimestamp(),
    }));
  });

  test('a member cannot reassign ownerId or groupId on a setlist', async () => {
    await assertFails(updateDoc(doc(asMember(), 'setlists', OWNER_SETLIST), { ownerId: MEMBER }));
    await assertFails(updateDoc(doc(asMember(), 'setlists', OWNER_SETLIST), { groupId: 'other' }));
  });

  test('a member cannot set ownerId to themselves on a setlist they do not own', async () => {
    await assertFails(updateDoc(doc(asMember(), 'setlists', OWNER_SETLIST), {
      ownerId: MEMBER, updatedAt: serverTimestamp(),
    }));
  });

  test('the setlist owner cannot move their own setlist into a band they own', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'groups', 'mine'), { name: 'My Band', ownerId: MEMBER });
    });
    await assertFails(updateDoc(doc(asMember(), 'setlists', SETLIST), { groupId: 'mine' }));
  });

  test('an outsider cannot self-insert to gain setlist read access', async () => {
    await assertFails(setDoc(doc(asOutsider(), 'groups', BAND, 'members', OUTSIDER), {
      role: 'member', joinedAt: serverTimestamp(),
    }));
    await assertFails(getDoc(doc(asOutsider(), 'setlists', OWNER_SETLIST)));
  });

  test('a plain member cannot DELETE a setlist they do not own', async () => {
    await assertFails(deleteDoc(doc(asMember(), 'setlists', OWNER_SETLIST)));
  });

  test('the setlist owner can delete their own setlist', async () => {
    await assertSucceeds(deleteDoc(doc(asMember(), 'setlists', SETLIST)));
  });

  test('INVERTED: the band owner cannot delete a setlist they do not own', async () => {
    // Was "the band owner CAN delete any of the band setlists". Disband still
    // snapshots and deletes via the Admin SDK, which bypasses rules.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'groups', BAND), { ownerId: OWNER });
    });
    await assertFails(deleteDoc(doc(asOwner(), 'setlists', SETLIST)));
  });

  test('an admin who is NOT the band owner cannot delete a setlist they do not own', async () => {
    // legacy band with no ownerId; admin role alone buys nothing
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'groups', 'legacy'), {
        name: 'Legacy', code: 'legacy-code', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'groups', 'legacy', 'members', OWNER), { role: 'admin', joinedAt: serverTimestamp() });
      await setDoc(doc(db, 'setlists', 'legacySetlist'), {
        name: 'Legacy Setlist', ownerId: MEMBER, groupId: 'legacy',
        shares: [{ kind: 'group', id: 'legacy' }], items: [],
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    });
    await assertFails(deleteDoc(doc(asOwner(), 'setlists', 'legacySetlist')));
  });

  test('an outsider cannot self-insert or DELETE the setlist', async () => {
    await assertFails(setDoc(doc(asOutsider(), 'groups', BAND, 'members', OUTSIDER), {
      role: 'member', joinedAt: serverTimestamp(),
    }));
    await assertFails(deleteDoc(doc(asOutsider(), 'setlists', OWNER_SETLIST)));
  });

  test('an outsider cannot insert themselves, take the band or delete its setlists', async () => {
    const db = asOutsider();
    await assertFails(setDoc(doc(db, 'groups', BAND, 'members', OUTSIDER), { role: 'member', joinedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db, 'groups', BAND), { ownerId: OUTSIDER }));
    await assertFails(deleteDoc(doc(db, 'setlists', OWNER_SETLIST)));
  });
});

describe('setlists: band-less, user shares, link shares, copy, transfer (#560)', () => {
  /** A setlist owned by MEMBER with no group and no shares at all. */
  const seedPrivate = async (extra: Record<string, unknown> = {}) => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'setlists', 'private1'), {
        name: 'Private', ownerId: MEMBER, shares: [], items: [],
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        ...extra,
      });
    });
  };

  test('a band-less setlist is readable by its owner', async () => {
    await seedPrivate();
    await assertSucceeds(getDoc(doc(asMember(), 'setlists', 'private1')));
  });

  test('a band-less setlist is readable by nobody else', async () => {
    await seedPrivate();
    await assertFails(getDoc(doc(asOwner(), 'setlists', 'private1')));
    await assertFails(getDoc(doc(asOutsider(), 'setlists', 'private1')));
  });

  test('a user share makes a setlist readable by exactly that user', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'setlists', 'shared1'), {
        name: 'Shared', ownerId: OWNER, shares: [{ kind: 'user', id: MEMBER }],
        items: [], createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    });
    await assertSucceeds(getDoc(doc(asMember(), 'setlists', 'shared1')));
    await assertFails(getDoc(doc(asOutsider(), 'setlists', 'shared1')));
  });

  test('a link share grants no read yet (wave 5)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'setlists', 'linked1'), {
        name: 'Linked', ownerId: OWNER, shares: [{ kind: 'link', id: 'tok123' }],
        items: [], createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    });
    await assertFails(getDoc(doc(asOutsider(), 'setlists', 'linked1')));
    await assertFails(getDoc(doc(asMember(), 'setlists', 'linked1')));
  });

  test('a user-shared setlist is still read-only to the named user', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'setlists', 'shared1'), {
        name: 'Shared', ownerId: OWNER, shares: [{ kind: 'user', id: MEMBER }],
        items: [], createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    });
    await assertFails(updateDoc(doc(asMember(), 'setlists', 'shared1'), {
      items: [{ songId: 'x' }], updatedAt: serverTimestamp(),
    }));
  });

  test('copy: a member can create their own copy of a setlist they can read', async () => {
    await assertSucceeds(setDoc(doc(asMember(), 'setlists', 'copy1'), {
      name: 'Book (copy)', ownerId: MEMBER, shares: [], items: [],
      copiedFrom: { id: OWNER_SETLIST, updatedAt: serverTimestamp() },
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
  });

  test('transfer: the owner can hand the setlist to another uid, and then loses it', async () => {
    // Transfer target must exist (review item 3, 2026-09-17 night).
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', MEMBER), { displayName: 'Member' });
    });
    await assertSucceeds(updateDoc(doc(asOwner(), 'setlists', OWNER_SETLIST), {
      ownerId: MEMBER, updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(asOwner(), 'setlists', OWNER_SETLIST), {
      name: 'Taking it back', updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(asMember(), 'setlists', OWNER_SETLIST), {
      name: 'Now mine', updatedAt: serverTimestamp(),
    }));
  });

  test('transfer: a non-owner cannot transfer a setlist', async () => {
    await assertFails(updateDoc(doc(asMember(), 'setlists', OWNER_SETLIST), {
      ownerId: OUTSIDER, updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(asOutsider(), 'setlists', OWNER_SETLIST), {
      ownerId: OUTSIDER, updatedAt: serverTimestamp(),
    }));
  });
});

describe('setlists: share after creation, transfer target exists, mirror invariant (2026-09-17 night review fixes)', () => {
  /** A band-less setlist owned by MEMBER, `shares: []`, no `groupId`. */
  const seedBandless = async (extra: Record<string, unknown> = {}) => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'setlists', 'private2'), {
        name: 'Private', ownerId: MEMBER, shares: [], items: [],
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        ...extra,
      });
    });
  };

  test('owner attaches a band-less setlist to a band they belong to', async () => {
    await seedBandless();
    await assertSucceeds(updateDoc(doc(asMember(), 'setlists', 'private2'), {
      groupId: BAND, shares: [{ kind: 'group', id: BAND }], updatedAt: serverTimestamp(),
    }));
  });

  test('owner detaches a shared setlist from its band', async () => {
    await assertSucceeds(updateDoc(doc(asMember(), 'setlists', SETLIST), {
      groupId: null, shares: [], updatedAt: serverTimestamp(),
    }));
  });

  test('owner cannot attach a setlist to a band they are not a member of', async () => {
    await seedBandless();
    await assertFails(updateDoc(doc(asMember(), 'setlists', 'private2'), {
      groupId: 'other', shares: [{ kind: 'group', id: 'other' }], updatedAt: serverTimestamp(),
    }));
  });

  test('mirror: setting groupId without the matching shares[0] fails', async () => {
    await seedBandless();
    await assertFails(updateDoc(doc(asMember(), 'setlists', 'private2'), {
      groupId: BAND, updatedAt: serverTimestamp(),
    }));
  });

  test('mirror: setting a shares[0] group share without groupId fails', async () => {
    await seedBandless();
    await assertFails(updateDoc(doc(asMember(), 'setlists', 'private2'), {
      shares: [{ kind: 'group', id: BAND }], updatedAt: serverTimestamp(),
    }));
  });

  test('a non-owner cannot change groupId even to a band they belong to', async () => {
    await assertFails(updateDoc(doc(asMember(), 'setlists', OWNER_SETLIST), {
      groupId: BAND, updatedAt: serverTimestamp(),
    }));
  });

  test('update rejects a group share for a band the owner does not belong to', async () => {
    await assertFails(updateDoc(doc(asMember(), 'setlists', SETLIST), {
      shares: [{ kind: 'group', id: BAND }, { kind: 'group', id: 'other' }],
      updatedAt: serverTimestamp(),
    }));
  });

  test('transfer to a uid with a users doc succeeds', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', MEMBER), { displayName: 'Member' });
    });
    await assertSucceeds(updateDoc(doc(asOwner(), 'setlists', OWNER_SETLIST), {
      ownerId: MEMBER, updatedAt: serverTimestamp(),
    }));
  });

  test('transfer to a uid with no users doc fails', async () => {
    await assertFails(updateDoc(doc(asOwner(), 'setlists', OWNER_SETLIST), {
      ownerId: 'ghost_uid', updatedAt: serverTimestamp(),
    }));
  });

  test('transfer that appends a user share for the previous owner: they can still read, not update', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', MEMBER), { displayName: 'Member' });
    });
    await assertSucceeds(updateDoc(doc(asOwner(), 'setlists', OWNER_SETLIST), {
      ownerId: MEMBER,
      shares: [{ kind: 'group', id: BAND }, { kind: 'user', id: OWNER }],
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(getDoc(doc(asOwner(), 'setlists', OWNER_SETLIST)));
    await assertFails(updateDoc(doc(asOwner(), 'setlists', OWNER_SETLIST), {
      name: 'Taking it back', updatedAt: serverTimestamp(),
    }));
  });

  // The exact write shapes the web client sends (setlistFirestoreService):
  // transferSetlist uses arrayUnion for the previous-owner share, and
  // shareSetlistWithGroup detaches with deleteField() rather than null.
  test('client transferSetlist shape: ownerId + arrayUnion(previous-owner user share)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', MEMBER), { displayName: 'Member' });
    });
    await assertSucceeds(updateDoc(doc(asOwner(), 'setlists', OWNER_SETLIST), {
      ownerId: MEMBER,
      shares: arrayUnion({ kind: 'user', id: OWNER }),
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(getDoc(doc(asOwner(), 'setlists', OWNER_SETLIST)));
  });

  test('client transferSetlist shape to a uid with no users doc fails', async () => {
    await assertFails(updateDoc(doc(asOwner(), 'setlists', OWNER_SETLIST), {
      ownerId: 'ghost_uid',
      shares: arrayUnion({ kind: 'user', id: OWNER }),
      updatedAt: serverTimestamp(),
    }));
  });

  test('client shareSetlistWithGroup(null) shape: deleteField() groupId + non-group shares', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'setlists', SETLIST), {
        shares: [{ kind: 'group', id: BAND }, { kind: 'user', id: OWNER }],
      });
    });
    await assertSucceeds(updateDoc(doc(asMember(), 'setlists', SETLIST), {
      groupId: deleteField(),
      shares: [{ kind: 'user', id: OWNER }],
      updatedAt: serverTimestamp(),
    }));
  });

  test('client shareSetlistWithGroup(null) shape fails if a group share is left behind', async () => {
    await assertFails(updateDoc(doc(asMember(), 'setlists', SETLIST), {
      groupId: deleteField(),
      updatedAt: serverTimestamp(),
    }));
  });

  test('client shareSetlistWithGroup(g) on a band-less setlist with a user share: group first, user kept', async () => {
    await seedBandless({ shares: [{ kind: 'user', id: OWNER }] });
    await assertSucceeds(updateDoc(doc(asMember(), 'setlists', 'private2'), {
      groupId: BAND,
      shares: [{ kind: 'group', id: BAND }, { kind: 'user', id: OWNER }],
      updatedAt: serverTimestamp(),
    }));
  });
});

describe('setlists: pre-migration legacy shape (#566 re-review 1)', () => {
  /** A setlist as it exists in prod before the shares migration: groupId, no `shares`. */
  const seedLegacy = async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'setlists', 'legacy'), {
        name: 'Legacy', ownerId: MEMBER, groupId: BAND, items: [],
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    });
  };

  test('the owner can rename a legacy setlist that has groupId and no shares', async () => {
    await seedLegacy();
    await assertSucceeds(updateDoc(doc(asMember(), 'setlists', 'legacy'), {
      name: 'Renamed', updatedAt: serverTimestamp(),
    }));
  });

  test('the owner can add an item to a legacy setlist', async () => {
    await seedLegacy();
    await assertSucceeds(updateDoc(doc(asMember(), 'setlists', 'legacy'), {
      items: [{ id: 'i1', songTitle: 'Autumn Leaves' }], updatedAt: serverTimestamp(),
    }));
  });

  test('a non-owner member still cannot rename a legacy setlist', async () => {
    await seedLegacy();
    await assertFails(updateDoc(doc(asOwner(), 'setlists', 'legacy'), {
      name: 'Hijacked', updatedAt: serverTimestamp(),
    }));
  });

  test('adding shares to a legacy doc must satisfy the mirror', async () => {
    await seedLegacy();
    await assertFails(updateDoc(doc(asMember(), 'setlists', 'legacy'), {
      shares: [], updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(asMember(), 'setlists', 'legacy'), {
      shares: [{ kind: 'group', id: BAND }], updatedAt: serverTimestamp(),
    }));
  });

  test('switching a legacy doc to another group without writing shares is denied (goes through the mirror)', async () => {
    await seedLegacy();
    // MEMBER also belongs to a second band, so membership is not what denies it.
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'groups', 'second'), {
        name: 'Second', code: 'second-code', ownerId: MEMBER,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'groups', 'second', 'members', MEMBER), {
        role: 'admin', joinedAt: serverTimestamp(),
      });
    });
    await assertFails(updateDoc(doc(asMember(), 'setlists', 'legacy'), {
      groupId: 'second', updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(asMember(), 'setlists', 'legacy'), {
      groupId: 'second', shares: [{ kind: 'group', id: 'second' }], updatedAt: serverTimestamp(),
    }));
  });

  test('a migrated doc cannot regress to the shares-less shape', async () => {
    // SETLIST is seeded migrated: groupId BAND with shares[0] the BAND share.
    await assertFails(updateDoc(doc(asMember(), 'setlists', SETLIST), {
      shares: deleteField(), updatedAt: serverTimestamp(),
    }));
  });
});

describe('setlists: an owner who left the band (#566 re-review 2)', () => {
  /** MEMBER owns SETLIST (groupId BAND, shares[0] the BAND share), then leaves BAND. */
  const leaveBand = async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await deleteDoc(doc(db, 'groups', BAND, 'members', MEMBER));
      // A real second band that MEMBER is not in.
      await setDoc(doc(db, 'groups', 'other'), {
        name: 'Other', code: 'other-code', ownerId: OWNER,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'groups', 'other', 'members', OWNER), {
        role: 'admin', joinedAt: serverTimestamp(),
      });
    });
  };

  test('can still rename their setlist while groupId is unchanged', async () => {
    await leaveBand();
    await assertSucceeds(updateDoc(doc(asMember(), 'setlists', SETLIST), {
      name: 'Still Mine', updatedAt: serverTimestamp(),
    }));
  });

  test('can still rename a legacy (no shares) setlist while groupId is unchanged', async () => {
    await leaveBand();
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'setlists', 'legacyLeft'), {
        name: 'Legacy', ownerId: MEMBER, groupId: BAND, items: [],
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    });
    await assertSucceeds(updateDoc(doc(asMember(), 'setlists', 'legacyLeft'), {
      name: 'Still Mine', updatedAt: serverTimestamp(),
    }));
  });

  test('can still detach from the band they left', async () => {
    await leaveBand();
    await assertSucceeds(updateDoc(doc(asMember(), 'setlists', SETLIST), {
      groupId: null, shares: [], updatedAt: serverTimestamp(),
    }));
  });

  test('cannot switch to a band they are not in', async () => {
    await leaveBand();
    await assertFails(updateDoc(doc(asMember(), 'setlists', SETLIST), {
      groupId: 'other', shares: [{ kind: 'group', id: 'other' }], updatedAt: serverTimestamp(),
    }));
  });

  test('cannot add a second group share for a band they are not in', async () => {
    await leaveBand();
    await assertFails(updateDoc(doc(asMember(), 'setlists', SETLIST), {
      shares: [{ kind: 'group', id: BAND }, { kind: 'group', id: 'other' }],
      updatedAt: serverTimestamp(),
    }));
  });

  test('cannot re-attach to the band they left after detaching', async () => {
    await leaveBand();
    await assertSucceeds(updateDoc(doc(asMember(), 'setlists', SETLIST), {
      groupId: null, shares: [], updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(asMember(), 'setlists', SETLIST), {
      groupId: BAND, shares: [{ kind: 'group', id: BAND }], updatedAt: serverTimestamp(),
    }));
  });
});

describe('setlists: the client list queries (#560)', () => {
  // These run the queries the client actually issues. A per-document `get`
  // passing proves nothing about a LIST: one document the rule cannot clear
  // fails the whole query.
  //
  // THE COMBINED Q2 DOES NOT EXIST. The planned single query,
  //   where('shares','array-contains-any',[{group..},{user..}]) + orderBy
  // cannot be secured: the rules engine refuses every method call on the field
  // an array-contains-any filter names, so no rule can look inside `shares`
  // there (see the long note in firestore.rules). The client issues THREE
  // queries instead: Q1 owned, Q2a group-shared via the mirrored `groupId`,
  // Q2b user-shared. The negative test below pins the failure so nobody
  // re-introduces the combined form.

  test('Q1: where(ownerId == uid) orderBy(updatedAt desc) succeeds for the owner', async () => {
    const q = query(
      collection(asOwner(), 'setlists'),
      where('ownerId', '==', OWNER),
      orderBy('updatedAt', 'desc')
    );
    await assertSucceeds(getDocs(q));
  });

  test('Q2a: where(groupId in [...]) orderBy(updatedAt desc) succeeds for a member', async () => {
    const q = query(
      collection(asMember(), 'setlists'),
      where('groupId', 'in', [BAND]),
      orderBy('updatedAt', 'desc')
    );
    const snap = await assertSucceeds(getDocs(q));
    expect(snap.docs.map((d) => d.id).sort()).toEqual([SETLIST, OWNER_SETLIST].sort());
  });

  test('Q2b: where(shares array-contains-any [user share]) orderBy(updatedAt desc) succeeds', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'setlists', 'shared1'), {
        name: 'Shared', ownerId: OWNER, shares: [{ kind: 'user', id: MEMBER }],
        items: [], createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    });
    const q = query(
      collection(asMember(), 'setlists'),
      where('shares', 'array-contains-any', [{ kind: 'user', id: MEMBER }]),
      orderBy('updatedAt', 'desc')
    );
    const snap = await assertSucceeds(getDocs(q));
    expect(snap.docs.map((d) => d.id)).toEqual(['shared1']);
  });

  test('the combined Q2 (group + user in one array-contains-any) is NOT securable', async () => {
    // Emulator: "Function not found error: Name: [size]. for 'list'".
    // If this ever starts passing, the engine gained the ability to inspect an
    // array-contains-any field and the three queries can collapse back to two.
    const q = query(
      collection(asMember(), 'setlists'),
      where('shares', 'array-contains-any', [
        { kind: 'group', id: BAND },
        { kind: 'user', id: MEMBER },
      ]),
      orderBy('updatedAt', 'desc')
    );
    await assertFails(getDocs(q));
  });

  test('a member cannot list another band\'s setlists by groupId', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'setlists', 'notmine'), {
        name: 'Someone else', ownerId: OUTSIDER, groupId: 'other', shares: [{ kind: 'group', id: 'other' }],
        items: [], createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    });
    await assertFails(getDocs(query(
      collection(asMember(), 'setlists'),
      where('groupId', 'in', ['other']),
      orderBy('updatedAt', 'desc')
    )));
  });

  test('an unfiltered list of every setlist fails', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'setlists', 'notmine'), {
        name: 'Someone else', ownerId: OUTSIDER, shares: [], items: [],
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    });
    await assertFails(getDocs(query(collection(asMember(), 'setlists'))));
  });
});

describe('deletedSetlists (#427 step 4)', () => {
  test('deletedSetlists is not client-readable', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'deletedSetlists', 'x'), {
        name: 'Gone', ownerId: MEMBER, groupId: BAND, items: [],
        deletedFrom: { bandId: BAND, bandName: 'Test Band', actorUid: OWNER },
        deletedAt: serverTimestamp(),
      });
    });
    await assertFails(getDoc(doc(asOwner(), 'deletedSetlists', 'x')));
  });
});

describe('Groove Sync sessions', () => {
  test('a band member can write a session doc', async () => {
    await assertSucceeds(
      setDoc(doc(asMember(), 'groups', BAND, 'session', MEMBER), {
        leaderId: MEMBER,
        leaderName: 'Member',
        startedAt: serverTimestamp(),
      })
    );
  });

  test('an outsider cannot write a session doc', async () => {
    await assertFails(
      setDoc(doc(asOutsider(), 'groups', BAND, 'session', OUTSIDER), {
        leaderId: OUTSIDER,
        leaderName: 'Outsider',
        startedAt: serverTimestamp(),
      })
    );
  });
});

describe('user profiles', () => {
  test('a user cannot write another user\'s profile', async () => {
    // This is the wall that makes client-side eviction impossible: removing
    // someone requires pulling the band from THEIR profile's groups[].
    await assertFails(
      updateDoc(doc(asOwner(), 'users', MEMBER), { groups: [] })
    );
  });

  test('a user can write their own profile', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', MEMBER), { groups: [BAND] });
    });
    await assertSucceeds(updateDoc(doc(asMember(), 'users', MEMBER), { groups: [] }));
  });

  test('a signed-in account can get another profile by id (getUserDisplayNames)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', MEMBER), { displayName: 'Member', groups: [BAND] });
    });
    const snap = await assertSucceeds(getDoc(doc(asOutsider(), 'users', MEMBER)));
    expect(snap.data()?.displayName).toBe('Member');
    // A profile that does not exist yet reads as missing (first sign-in).
    const own = await assertSucceeds(getDoc(doc(asOutsider(), 'users', OUTSIDER)));
    expect(own.exists()).toBe(false);
  });

  test('a user can listen to their own profile (subscribeToUserProfile)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', MEMBER), { displayName: 'Member' });
    });
    const ref = doc(asMember(), 'users', MEMBER);
    const snap = await assertSucceeds(new Promise<DocumentSnapshot>((resolve, reject) => {
      const stop = onSnapshot(ref, (s) => { stop(); resolve(s); }, reject);
    }));
    expect(snap.exists()).toBe(true);
  });

  test('nobody can list or query profiles, their own included', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'users', MEMBER), { displayName: 'Member', groups: [BAND] });
      await setDoc(doc(db, 'users', OWNER), { displayName: 'Owner', groups: [BAND] });
    });
    const users = collection(asMember(), 'users');
    await assertFails(getDocs(users));
    await assertFails(getDocs(query(users, where(documentId(), 'in', [MEMBER, OWNER]))));
    await assertFails(getDocs(query(users, where(documentId(), '==', MEMBER))));
    await assertFails(getDocs(query(users, where('groups', 'array-contains', BAND))));
    await assertFails(getDocs(query(users, where('displayName', '==', 'Owner'))));
    await assertFails(getDocs(collection(env.authenticatedContext(DASHBOARD_VIEWER).firestore(), 'users')));
  });

  test('an unauthenticated caller cannot get a profile', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', MEMBER), { displayName: 'Member' });
    });
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'users', MEMBER)));
  });

  test('a user\'s private song annotations are not readable by others', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', MEMBER, 'songAnnotations', 'a1'), {
        text: 'private',
      });
    });
    await assertFails(getDoc(doc(asOwner(), 'users', MEMBER, 'songAnnotations', 'a1')));
    await assertSucceeds(getDoc(doc(asMember(), 'users', MEMBER, 'songAnnotations', 'a1')));
  });
});

describe('catalog is read-only to clients', () => {
  test('a client cannot write publishedSongs', async () => {
    await assertFails(
      setDoc(doc(asOwner(), 'publishedSongs', 'song1'), { title: 'Hacked' })
    );
  });

  test('a signed-in client can read publishedSongs', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'publishedSongs', 'song1'), { title: 'Body and Soul' });
    });
    await assertSucceeds(getDoc(doc(asOwner(), 'publishedSongs', 'song1')));
  });
});

test('the rules file under test is the real one', () => {
  // Guards against this suite silently testing a stale copy.
  const rules = readFileSync(join(HERE, '..', 'firestore.rules'), 'utf8');
  expect(rules).toContain('isGroupAdmin');
  expect(rules).toContain('match /groups/{groupId}');
});
