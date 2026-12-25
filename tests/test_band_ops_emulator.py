"""Real Python SDK coverage; run under firebase emulators:exec (demo project only).

No FakeFirestore: server transforms, missing fields, merging sets and atomic
commit failure must be exercised by Firestore itself. CI runs this separately
from the client rules suites, which reset their own fixtures.
"""
import os
import time
import unittest
from contextlib import contextmanager
from unittest.mock import patch
from uuid import uuid4
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, local

from google.auth.credentials import AnonymousCredentials
from google.cloud import firestore
from google.api_core.exceptions import Aborted, NotFound

import band_ops

# Two transactions that read the same band and member docs and then both write
# one of them deadlock at commit. Production Firestore settles that at once and
# keeps a retried transaction's place in line, which is why the SDK retries an
# aborted commit with no backoff. The emulator does neither: it waits out a
# fixed 2 s lock timeout, usually aborts both sides, and gives the retry no
# priority, so the two retries start together and deadlock again, up to the
# SDK's five attempts (CI 12-16; 14 of 50 local runs). The concurrent tests
# below let one side wait this long after an abort, standing in for the
# priority the emulator lacks, so the other side's retry runs alone.
YIELD_AFTER_ABORT_SECONDS = 0.5


@contextmanager
def one_side_yields_after_abort():
    """Patch commit so a thread that set `role.yields` waits after an abort."""
    role = local()
    original = firestore.Transaction._commit

    def commit(transaction, *args, **kwargs):
        try:
            return original(transaction, *args, **kwargs)
        except Aborted:
            if getattr(role, 'yields', False):
                time.sleep(YIELD_AFTER_ABORT_SECONDS)
            raise

    with patch.object(firestore.Transaction, '_commit', commit):
        yield role


class BandOpsEmulatorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        host = os.environ.get('FIRESTORE_EMULATOR_HOST', '')
        if host not in ('127.0.0.1:8181', 'localhost:8181'):
            raise RuntimeError('Run with the Firestore emulator on loopback:8181')
        cls.db = firestore.Client(project='demo-musicforge', credentials=AnonymousCredentials())

    @classmethod
    def tearDownClass(cls):
        cls.db.close()

    def setUp(self):
        self.uid = f'b10-{uuid4().hex}'
        self.profile = self.db.collection('users').document(self.uid)

    def test_create_missing_profile_and_resolved_timestamps(self):
        band = band_ops.create_band(self.db, '  New Band  ', self.uid)['band']
        ref = self.db.collection('groups').document(band['id'])
        group = ref.get().to_dict()
        member = ref.collection('members').document(self.uid).get().to_dict()
        profile = self.profile.get().to_dict()
        self.assertEqual(band, band_ops.band_to_json(ref.id, group))
        self.assertEqual((band['name'], band['ownerId']), ('New Band', self.uid))
        self.assertIsNotNone(band['createdAt'])
        self.assertEqual(member['role'], 'admin')
        self.assertEqual(profile['groups'], [ref.id])
        self.assertEqual(profile['lastUsedGroupId'], ref.id)
        self.assertEqual(group['createdAt'], group['updatedAt'])
        self.assertEqual(group['createdAt'], member['joinedAt'])
        self.assertEqual(group['createdAt'], profile['updatedAt'])
        events = list(self.db.collection('auditLog').where('groupId', '==', ref.id).stream())
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0].get('metadata'), {'role': 'admin', 'isCreator': True})

    def test_create_merges_profile_and_array_union(self):
        self.profile.set({'groups': ['existing'], 'displayName': 'Keep me', 'lastUsedGroupId': 'existing'})
        band = band_ops.create_band(self.db, 'New', self.uid)['band']
        self.assertEqual(self.profile.get().get('groups'), ['existing', band['id']])
        self.assertEqual(self.profile.get().get('displayName'), 'Keep me')
        self.assertEqual(self.profile.get().get('lastUsedGroupId'), band['id'])

    def test_create_with_conflicting_band_present_takes_the_next_code(self):
        # #420: the conflict check is the real `where('code', '==', ...)` query.
        # Clear this name's candidates first so a rerun against a kept emulator
        # still sees exactly one conflicting band.
        name = 'Emulator Conflict Band'
        candidates = band_ops.band_code_candidates(name)
        self.assertEqual(candidates[:2], ['emulat', 'emula2'])
        for code in candidates[:band_ops.MAX_CODE_ATTEMPTS]:
            for snap in self.db.collection('groups').where('code', '==', code).stream():
                snap.reference.delete()
        existing = self.db.collection('groups').document(f'conflict-{self.uid}')
        existing.set({'name': name, 'code': 'emulat', 'ownerId': 'someone-else'})
        band = band_ops.create_band(self.db, name, self.uid)['band']
        self.assertEqual(band['code'], 'emula2')
        self.assertEqual(self.db.collection('groups').document(band['id']).get().get('code'), 'emula2')
        self.assertEqual(band_ops.lookup_band(self.db, 'EMULAT')['id'], existing.id)
        self.assertEqual(band_ops.lookup_band(self.db, 'emula2')['id'], band['id'])

    def test_failed_commit_leaves_none_of_the_three_writes_or_audit(self):
        # Inject a failing precondition into the REAL batch. A sequential
        # implementation strands documents; a single atomic batch writes none.
        code = f'collision-proof-{uuid4().hex}'
        group_ref = self.db.collection('groups').document(f'failed-{self.uid}')
        real_collection = self.db.collection
        groups = real_collection('groups')
        batch = self.db.batch()
        batch.update(self.db.collection('missing').document(self.uid), {'fail': True})
        with patch.object(self.db, 'batch', return_value=batch), \
             patch.object(groups, 'document', return_value=group_ref), \
             patch.object(self.db, 'collection', side_effect=lambda *path: groups if path == ('groups',) else real_collection(*path)), \
             patch.object(band_ops, 'band_code_candidates', return_value=[code]), \
             self.assertRaises(NotFound):
            band_ops.create_band(self.db, 'Must not exist', self.uid)
        self.assertFalse(self.profile.get().exists)
        self.assertEqual(list(self.db.collection('groups').where('code', '==', code).stream()), [])
        self.assertFalse(group_ref.collection('members').document(self.uid).get().exists)
        self.assertEqual(list(self.db.collection('auditLog').where('actorId', '==', self.uid).stream()), [])

    def _seed_joinable_band(self):
        code = f'join-{uuid4().hex}'
        ref = self.db.collection('groups').document(f'joinable-{self.uid}')
        ref.set({'name': 'Joinable', 'code': code, 'ownerId': 'someone-else'})
        return ref, code

    def test_join_failed_commit_leaves_neither_write_nor_audit(self):
        # #664: member + profile go in ONE batch. Inject a failing precondition
        # into the real batch; a sequential join would strand the member doc.
        ref, code = self._seed_joinable_band()
        batch = self.db.batch()
        batch.update(self.db.collection('missing').document(self.uid), {'fail': True})
        with patch.object(self.db, 'batch', return_value=batch), self.assertRaises(NotFound):
            band_ops.join_band(self.db, code, self.uid)
        self.assertFalse(ref.collection('members').document(self.uid).get().exists)
        self.assertFalse(self.profile.get().exists)
        self.assertEqual(list(self.db.collection('auditLog').where('actorId', '==', self.uid).stream()), [])

    def test_join_already_member_repairs_profile_and_still_409s(self):
        ref, code = self._seed_joinable_band()
        ref.collection('members').document(self.uid).set({'role': 'member'})
        for profile in [None, {'groups': ['other'], 'displayName': 'Keep me'}]:
            with self.subTest(profile=profile):
                self.profile.delete()
                if profile is not None:
                    self.profile.set(profile)
                with self.assertRaises(band_ops.BandOpError) as cm:
                    band_ops.join_band(self.db, code, self.uid)
                self.assertEqual(cm.exception.status, 409)
                self.assertEqual(self.profile.get().get('groups'), ([] if profile is None else profile['groups']) + [ref.id])
                if profile is not None:
                    self.assertEqual(self.profile.get().get('displayName'), 'Keep me')
        self.assertEqual(list(self.db.collection('auditLog').where('actorId', '==', self.uid).stream()), [])

    def test_leave_profile_variants_with_real_snapshot_strictness(self):
        for profile in [None, {}, {'lastUsedGroupId': 'leaving'}, {'lastUsedGroupId': 'elsewhere'}]:
            with self.subTest(profile=profile):
                ref = self.db.collection('groups').document(f'leave-{uuid4().hex}')
                ref.set({'name': 'Leave', 'ownerId': 'someone-else'})
                member = ref.collection('members').document(self.uid)
                member.set({'role': 'member'})
                if profile is None:
                    self.profile.delete()
                else:
                    fields = {**profile, 'groups': [ref.id, 'elsewhere']}
                    if fields.get('lastUsedGroupId') == 'leaving':
                        fields['lastUsedGroupId'] = ref.id
                    self.profile.set(fields)
                    if 'lastUsedGroupId' not in fields:
                        with self.assertRaises(KeyError):
                            self.profile.get().get('lastUsedGroupId')
                band_ops.leave_band(self.db, ref.id, self.uid)
                self.assertFalse(member.get().exists)
                if profile is None:
                    self.assertFalse(self.profile.get().exists)
                else:
                    data = self.profile.get().to_dict()
                    self.assertEqual(data['groups'], ['elsewhere'])
                    self.assertEqual(data.get('lastUsedGroupId'), 'elsewhere' if profile.get('lastUsedGroupId') == 'elsewhere' else None)

    def _race_band(self):
        owner = f'owner-{self.uid}'
        ref = self.db.collection('groups').document(f'race-{uuid4().hex}')
        ref.set({'name': 'Race', 'ownerId': owner})
        ref.collection('members').document(owner).set({'role': 'admin'})
        ref.collection('members').document(self.uid).set({'role': 'member'})
        self.profile.set({'groups': [ref.id], 'lastUsedGroupId': ref.id})
        return ref, owner

    def _assert_owner_reachable(self, ref, owner):
        current_owner = ref.get().get('ownerId')
        self.assertTrue(ref.collection('members').document(current_owner).get().exists)
        if current_owner != owner:
            self.assertIn(ref.id, self.profile.get().get('groups'))
            self.assertEqual(self.profile.get().get('lastUsedGroupId'), ref.id)

    def test_owner_leave_refusals_use_transactional_member_query(self):
        ref, owner = self._race_band()
        for message in [
            'Transfer ownership to another member before leaving.',
            'Delete the band instead — you are its only member.',
        ]:
            with self.assertRaises(band_ops.BandOpError) as cm:
                band_ops.leave_band(self.db, ref.id, owner)
            self.assertEqual((cm.exception.status, cm.exception.message), (400, message))
            self._assert_owner_reachable(ref, owner)
            ref.collection('members').document(self.uid).delete()

    def test_leave_cannot_use_owner_read_from_before_a_transfer(self):
        ref, owner = self._race_band()
        original = firestore.DocumentReference.get
        injected = False

        def interleave(doc, *args, **kwargs):
            nonlocal injected
            snap = original(doc, *args, **kwargs)
            # Force the race at an unprotected read. Transactional reads hold
            # server locks instead; the concurrent test below exercises those.
            if doc.path == ref.path and kwargs.get('transaction') is None and not injected:
                injected = True
                band_ops.transfer_ownership(self.db, ref.id, owner, self.uid)
            return snap

        with patch.object(firestore.DocumentReference, 'get', interleave):
            try:
                band_ops.leave_band(self.db, ref.id, self.uid)
            except band_ops.BandOpError as error:
                self.assertEqual(error.status, 400)
        self._assert_owner_reachable(ref, owner)

    def test_transfer_cannot_use_membership_read_from_before_leave(self):
        ref, owner = self._race_band()
        target = ref.collection('members').document(self.uid)
        original = firestore.DocumentReference.get
        injected = False

        def interleave(doc, *args, **kwargs):
            nonlocal injected
            snap = original(doc, *args, **kwargs)
            if doc.path == target.path and kwargs.get('transaction') is None and not injected:
                injected = True
                band_ops.leave_band(self.db, ref.id, self.uid)
            return snap

        with patch.object(firestore.DocumentReference, 'get', interleave):
            try:
                band_ops.transfer_ownership(self.db, ref.id, owner, self.uid)
            except (band_ops.BandOpError, NotFound):
                pass  # Even a failed transfer must never leave a dangling owner.
        self._assert_owner_reachable(ref, owner)

    def test_evict_cannot_use_owner_read_from_before_transfer(self):
        ref, owner = self._race_band()
        original = firestore.DocumentReference.get
        injected = False

        def interleave(doc, *args, **kwargs):
            nonlocal injected
            snap = original(doc, *args, **kwargs)
            if doc.path == ref.path and kwargs.get('transaction') is None and not injected:
                injected = True
                band_ops.transfer_ownership(self.db, ref.id, owner, self.uid)
            return snap

        with patch.object(firestore.DocumentReference, 'get', interleave):
            try:
                band_ops.evict_member(self.db, ref.id, owner, self.uid)
            except band_ops.BandOpError as error:
                self.assertIn(error.status, (400, 403))
        self._assert_owner_reachable(ref, owner)

    def test_concurrent_leave_and_transfer_keep_owner_reachable(self):
        # The yielding side alternates, so when the emulator aborts both, either
        # order can win.
        for i in range(5):
            ref, owner = self._race_band()
            start = Barrier(2)

            with one_side_yields_after_abort() as role:
                def run(operation, yields, *args):
                    role.yields = yields
                    start.wait(timeout=10)
                    try:
                        return operation(self.db, ref.id, *args)
                    except band_ops.BandOpError as error:
                        self.assertEqual(error.status, 400)
                        return None

                with ThreadPoolExecutor(max_workers=2) as pool:
                    leave = pool.submit(run, band_ops.leave_band, i % 2 == 1, self.uid)
                    transfer = pool.submit(run, band_ops.transfer_ownership, i % 2 == 0, owner, self.uid)
                    results = [leave.result(timeout=30), transfer.result(timeout=30)]
            self.assertEqual(sum(result is not None for result in results), 1)
            self._assert_owner_reachable(ref, owner)

    def test_concurrent_evict_and_transfer_keep_owner_reachable(self):
        for i in range(5):
            ref, owner = self._race_band()
            start = Barrier(2)

            with one_side_yields_after_abort() as role:
                def run(operation, yields, *args):
                    role.yields = yields
                    start.wait(timeout=10)
                    try:
                        return operation(self.db, ref.id, *args)
                    except band_ops.BandOpError as error:
                        self.assertIn(error.status, (400, 403))
                        return None

                with ThreadPoolExecutor(max_workers=2) as pool:
                    evict = pool.submit(run, band_ops.evict_member, i % 2 == 1, owner, self.uid)
                    transfer = pool.submit(run, band_ops.transfer_ownership, i % 2 == 0, owner, self.uid)
                    results = [evict.result(timeout=30), transfer.result(timeout=30)]
            self.assertEqual(sum(result is not None for result in results), 1)
            self._assert_owner_reachable(ref, owner)


if __name__ == '__main__':
    unittest.main()
