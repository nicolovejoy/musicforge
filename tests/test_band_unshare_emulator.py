"""B2 contract against real Firestore, restricted to the local demo emulator.

Run with firebase emulators:exec --project demo-musicforge --only firestore.
No fake query implementation: these tests exercise map array_contains,
DELETE_FIELD, ArrayRemove, and the persisted mirror and audit after retries.
"""
import os
import unittest
from unittest.mock import patch
from uuid import uuid4

from google.auth.credentials import AnonymousCredentials
from google.cloud import firestore

import band_ops


class BandUnshareEmulatorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.environ.get('FIRESTORE_EMULATOR_HOST') not in (
            '127.0.0.1:8181', 'localhost:8181',
        ):
            raise RuntimeError('Run with the Firestore emulator on loopback:8181')
        cls.db = firestore.Client(project='demo-musicforge', credentials=AnonymousCredentials())

    @classmethod
    def tearDownClass(cls):
        cls.db.close()

    def setUp(self):
        self.band_id = f'b2-{uuid4().hex}'
        self.owner = f'owner-{self.band_id}'
        self.group = self.db.collection('groups').document(self.band_id)
        self.group.set({'name': 'Delete me', 'ownerId': self.owner})
        self.share = band_ops.group_share(self.band_id)
        self.other = band_ops.group_share(f'other-{self.band_id}')
        self.docs = {}

    def seed(self, name, **fields):
        ref = self.db.collection('setlists').document(f'{self.band_id}-{name}')
        data = {'name': name, 'ownerId': 'setlist-owner',
                'items': [{'title': 'Keep this chart'}], **fields}
        ref.set(data)
        self.docs[name] = (ref, data)
        return ref

    def fixture(self):
        self.seed('A shares only', shares=[self.share])
        self.seed('B mirrored', shares=[self.share], groupId=self.band_id)
        self.seed('C mirror elsewhere', shares=[self.other, self.share], groupId=self.other['id'])
        self.seed('D legacy', groupId=self.band_id)
        self.seed('E mirror moves', shares=[self.share, {'kind': 'user', 'id': 'reader'}, self.other], groupId=self.band_id)
        self.seed('F untouched', shares=[self.other], groupId=self.other['id'])
        # Exact map equality: a user with the same id is not this group.
        self.seed('G user only', shares=[{'kind': 'user', 'id': self.band_id}])

    def assert_survivors(self):
        for name, (ref, before) in self.docs.items():
            with self.subTest(name=name):
                after = ref.get().to_dict()
                self.assertIsNotNone(after)
                for field in ('name', 'ownerId', 'items'):
                    self.assertEqual(after[field], before[field])
                self.assertNotIn(self.share, after.get('shares', []))
                self.assertFalse(self.db.collection('deletedSetlists').document(ref.id).get().exists)
        for name in ('A shares only', 'B mirrored', 'D legacy'):
            self.assertNotIn('groupId', self.docs[name][0].get().to_dict())
        for name in ('C mirror elsewhere', 'E mirror moves', 'F untouched'):
            self.assertEqual(self.docs[name][0].get().get('groupId'), self.other['id'])
        for name in ('F untouched', 'G user only'):
            ref, before = self.docs[name]
            self.assertEqual(ref.get().to_dict(), before)

    def test_real_query_preview_and_delete_preserve_all_setlists_and_repair_mirrors(self):
        self.fixture()
        preview = band_ops.unshare_preview(self.db, self.band_id, self.owner)
        expected = sorted(ref.id for name, (ref, _) in self.docs.items() if name[0] in 'ABCDE')
        self.assertEqual(preview['count'], 5)
        self.assertEqual(sorted(row['id'] for row in preview['setlists']), expected)
        self.assertEqual([row['title'] for row in preview['setlists']], sorted(name for name in self.docs if name[0] in 'ABCDE'))
        self.assertTrue(all(row['ownerId'] == 'setlist-owner' for row in preview['setlists']))
        result = band_ops.disband_band(self.db, self.band_id, self.owner)
        self.assertEqual(result['setlistsDeleted'], 0)
        self.assertEqual(result['sharesStripped'], 5)
        self.assert_survivors()
        events = list(self.db.collection('auditLog').where('groupId', '==', self.band_id).stream())
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0].get('metadata')['sharesStrippedIds'], expected)
        self.assertFalse(self.group.get().exists)

    def test_concurrent_share_after_stream_survives_strip_and_mirror_repair(self):
        added = {'kind': 'link', 'id': 'added-by-setlist-owner'}
        # A pure strip and a mirrored strip must both preserve the new share.
        for mirrored in (False, True):
            self.seed(f'race-{mirrored}', shares=[self.share, self.other],
                      **({'groupId': self.band_id} if mirrored else {}))
        original = band_ops.setlists_for_band_unshare

        def add_after_stream(db, band_id):
            snapshots = original(db, band_id)
            for ref, _ in self.docs.values():
                ref.update({'shares': firestore.ArrayUnion([added])})
            return snapshots

        with patch.object(band_ops, 'setlists_for_band_unshare', add_after_stream):
            band_ops.disband_band(self.db, self.band_id, self.owner)
        for name, (ref, _) in self.docs.items():
            with self.subTest(name=name):
                data = ref.get().to_dict()
                self.assertEqual(data['shares'], [self.other, added])
                if name == 'race-True':
                    self.assertEqual(data['groupId'], self.other['id'])

    def test_resume_preserves_full_audit_after_real_partial_write(self):
        self.fixture()
        expected = sorted(ref.id for name, (ref, _) in self.docs.items() if name[0] in 'ABCDE')
        original = firestore.DocumentReference.update
        writes = 0

        def interrupt(ref, *args, **kwargs):
            nonlocal writes
            if ref.parent.id == 'setlists' and ref.id.startswith(self.band_id):
                writes += 1
                if writes == 2:
                    raise RuntimeError('injected interruption after first unshare')
            return original(ref, *args, **kwargs)

        with patch.object(firestore.DocumentReference, 'update', interrupt):
            with self.assertRaisesRegex(RuntimeError, 'injected interruption'):
                band_ops.disband_band(self.db, self.band_id, self.owner)
        self.assertEqual(writes, 2)
        self.assertIn('disbandedAt', self.group.get().to_dict())
        preview = band_ops.unshare_preview(self.db, self.band_id, self.owner)
        self.assertGreater(preview['count'], 0)
        result = band_ops.disband_band(self.db, self.band_id, self.owner)
        self.assertTrue(result['resumed'])
        self.assertEqual(result['setlistsDeleted'], 0)
        self.assert_survivors()
        events = list(self.db.collection('auditLog').where('groupId', '==', self.band_id).stream())
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0].get('metadata')['sharesStrippedIds'], expected)


if __name__ == '__main__':
    unittest.main()
