/**
 * Tests for the cutover write fence, rules half: a ruleset that makes
 * setlists read-only and refuses a client's group delete for the length of a
 * rules cutover. It was built for the setlist ownership cutover, to close
 * "the B12 hole": under the rules of that time any group member could write a
 * setlist's `shares`, and the new rules would then read a planted entry as
 * the owner's grant. The operator deploys the fence before anything else
 * changes; the new rules replace it. The backend half is the
 * BANDS_CUTOVER_FENCE gate in app.py.
 *
 * The ruleset under test is NOT a committed file. It is generated here by
 * `tools/build_fence_rules.py` from the committed `firestore.rules`, exactly as
 * the operator generates it on the day from the captured live ruleset. That
 * keeps these tests honest about what the builder actually emits rather than
 * about a fixture someone hand-wrote to match.
 *
 * The two things these lock down:
 *
 *   1. Writes really are fenced. Firestore rules are a permissive union with no
 *      `deny`, so APPENDING `allow create, update, delete: if false` would have
 *      fenced nothing — the existing allows would still grant. Only replacing
 *      each condition works, and "the fence silently does not fence" is the
 *      failure mode worth paying for tests to catch.
 *   2. Reads still work. The announced promise is "read-only", not "gone".
 *      Setlists, charts, Groove Sync, annotations and history all keep working
 *      through the window. A fence that breaks reads breaks the gig.
 *
 * A distinct projectId keeps this ruleset from clobbering the one
 * bands.rules.test.ts loads into the same emulator.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, test } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');

const BAND = 'band1';
const OWNER = 'owner_uid';
const MEMBER = 'member_uid';
const OUTSIDER = 'outsider_uid';
const MEMBER_SETLIST = 'setlist_member';
const OWNER_SETLIST = 'setlist_owner';

let env: RulesTestEnvironment;
let scratch: string;

/** Generate the fenced ruleset the way the operator will on the day. */
function buildFencedRules(): string {
  scratch = mkdtempSync(join(tmpdir(), 'fence-rules-'));
  const out = join(scratch, 'firestore.fence.rules');
  execFileSync(
    'python3',
    [join(REPO, 'tools', 'build_fence_rules.py'), join(REPO, 'firestore.rules'), '-o', out],
    { stdio: 'pipe' },
  );
  return readFileSync(out, 'utf8');
}

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-musicforge-fence',
    firestore: {
      rules: buildFencedRules(),
      host: '127.0.0.1',
      port: 8080,
    },
  });
});

afterAll(async () => {
  await env?.cleanup();
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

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
    await setDoc(doc(db, 'groups', BAND, 'members', OWNER), { role: 'admin', joinedAt: serverTimestamp() });
    await setDoc(doc(db, 'groups', BAND, 'members', MEMBER), { role: 'member', joinedAt: serverTimestamp() });
    await setDoc(doc(db, 'setlists', MEMBER_SETLIST), {
      name: 'Rehearsal', ownerId: MEMBER, groupId: BAND, items: [],
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'setlists', OWNER_SETLIST), {
      name: 'Book', ownerId: OWNER, groupId: BAND, items: [],
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
  });
});

const asOwner = () => env.authenticatedContext(OWNER).firestore();
const asMember = () => env.authenticatedContext(MEMBER).firestore();
const asOutsider = () => env.authenticatedContext(OUTSIDER).firestore();

describe('setlist writes are fenced', () => {
  test("a setlist's own owner cannot update it", async () => {
    await assertFails(updateDoc(doc(asMember(), 'setlists', MEMBER_SETLIST), { name: 'Renamed' }));
  });

  test("a setlist's own owner cannot delete it", async () => {
    await assertFails(deleteDoc(doc(asMember(), 'setlists', MEMBER_SETLIST)));
  });

  test("a setlist's own owner cannot create a new one", async () => {
    await assertFails(
      setDoc(doc(asMember(), 'setlists', 'brand_new'), {
        name: 'New', ownerId: MEMBER, groupId: BAND, items: [],
      }),
    );
  });

  test('the band owner cannot update or delete a member-owned setlist either', async () => {
    await assertFails(updateDoc(doc(asOwner(), 'setlists', MEMBER_SETLIST), { name: 'Renamed' }));
    await assertFails(deleteDoc(doc(asOwner(), 'setlists', MEMBER_SETLIST)));
  });

  test('a group member cannot write a `shares` entry — this is the B12 hole', async () => {
    // The whole reason the fence exists: on the live OLD rules this write
    // succeeds, and the rules deploy then reads the planted entry as the
    // owner's authorization, granting a stranger read the owner never approved.
    await assertFails(
      updateDoc(doc(asMember(), 'setlists', OWNER_SETLIST), { shares: [{ uid: OUTSIDER }] }),
    );
  });

  test('an outsider still cannot touch anything', async () => {
    await assertFails(updateDoc(doc(asOutsider(), 'setlists', MEMBER_SETLIST), { name: 'x' }));
    await assertFails(deleteDoc(doc(asOutsider(), 'setlists', MEMBER_SETLIST)));
  });
});

describe('reads keep working — the promise is read-only, not gone', () => {
  test('a group member can still read a setlist in their group', async () => {
    await assertSucceeds(getDoc(doc(asMember(), 'setlists', OWNER_SETLIST)));
  });

  test('the band owner can still read a member-owned setlist in the group', async () => {
    await assertSucceeds(getDoc(doc(asOwner(), 'setlists', MEMBER_SETLIST)));
  });

  test('an outsider still cannot read — the fence loosens nothing', async () => {
    await assertFails(getDoc(doc(asOutsider(), 'setlists', MEMBER_SETLIST)));
  });
});

describe('group deletion is fenced, but groups are not frozen', () => {
  test('the group owner cannot delete the group from the client', async () => {
    await assertFails(deleteDoc(doc(asOwner(), 'groups', BAND)));
  });

  test('a member cannot delete the group either', async () => {
    await assertFails(deleteDoc(doc(asMember(), 'groups', BAND)));
  });

  test('the group owner can still rename the group', async () => {
    // The fence closes group DELETE only. A group-wide freeze was never the
    // ruling, and renaming writes no setlist document.
    await assertSucceeds(updateDoc(doc(asOwner(), 'groups', BAND), { name: 'Renamed Band' }));
  });

  test('a group is still readable', async () => {
    await assertSucceeds(getDoc(doc(asMember(), 'groups', BAND)));
  });

  test('member removal stays server-only under the fence', async () => {
    // B10 already closes client membership writes. The fence preserves that
    // boundary; Leave itself stays available through the authenticated backend.
    await assertFails(deleteDoc(doc(asMember(), 'groups', BAND, 'members', MEMBER)));
  });
});
