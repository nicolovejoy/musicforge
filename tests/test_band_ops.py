import unittest
from unittest.mock import patch
import band_ops
from datetime import datetime, timezone
from firebase_admin import firestore as fb
from fake_firestore import FakeFirestore
from band_ops import (BandOpError, evict_member, transfer_ownership, disband_band, band_to_json,
                      lookup_band, join_band, group_share, unshare_preview,
                      setlists_for_band_unshare)

OWNER, MEMBER, OTHER = 'owner_uid', 'member_uid', 'other_uid'

def seed(db, owner=OWNER, members=(OWNER, MEMBER), setlists=2):
    db.collection('groups').document('b1').set({
        'name': 'Test Band', 'code': 'blue-note', 'ownerId': owner,
        'createdAt': datetime(2026, 1, 1, tzinfo=timezone.utc), 'updatedAt': datetime(2026, 1, 2, tzinfo=timezone.utc)})
    for uid in members:
        db.collection('groups').document('b1').collection('members').document(uid).set({
            'role': 'admin' if uid == owner else 'member', 'joinedAt': datetime(2026, 1, 1, tzinfo=timezone.utc)})
        db.collection('users').document(uid).set({'groups': ['b1', 'zz'], 'displayName': uid})
    for i in range(setlists):
        db.collection('setlists').document(f's{i}').set({
            'name': f'Set {i}', 'ownerId': MEMBER, 'groupId': 'b1', 'items': [{'title': 'All of Me'}]})
    db.collection('setlists').document('elsewhere').set({'name': 'Other', 'ownerId': OTHER, 'groupId': 'zz', 'items': []})

def audit(db):
    return [s.to_dict() for s in db.collection('auditLog').stream()]


class LeaveTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeFirestore()
        seed(self.db)

    def test_member_leaves_and_audits_without_touching_setlists(self):
        before = {s.id: s.to_dict() for s in self.db.collection('setlists').stream()}
        self.assertEqual(band_ops.leave_band(self.db, 'b1', MEMBER), {'removed': MEMBER})
        self.assertFalse(self.db.collection('groups').document('b1').collection('members').document(MEMBER).get().exists)
        self.assertEqual(self.db.collection('users').document(MEMBER).get().get('groups'), ['zz'])
        self.assertEqual(before, {s.id: s.to_dict() for s in self.db.collection('setlists').stream()})
        self.assertEqual(audit(self.db)[0], {
            'groupId': 'b1', 'action': 'member_left', 'actorId': MEMBER,
            'targetId': MEMBER, 'metadata': {}, 'timestamp': audit(self.db)[0]['timestamp'],
        })

    def test_owner_with_other_members_must_transfer(self):
        self.assert_refused(OWNER, 400, 'Transfer ownership to another member before leaving.')

    def test_only_member_owner_must_disband(self):
        self.db.collection('groups').document('b1').collection('members').document(MEMBER).delete()
        self.assert_refused(OWNER, 400, 'Delete the band instead — you are its only member.')

    def test_stranger_cannot_leave(self):
        self.assert_refused(OTHER, 404, 'Not a member of this band')

    def test_missing_band(self):
        self.db.collection('groups').document('b1').delete()
        self.assert_refused(MEMBER, 404, 'Band not found')

    def test_disbanding_band(self):
        self.db.collection('groups').document('b1').update({'disbandedAt': datetime.now(timezone.utc)})
        self.assert_refused(MEMBER, 409, 'This band is being deleted')

    def test_non_owner_can_leave_legacy_band(self):
        self.db.collection('groups').document('b1').update({'ownerId': None})
        self.assertEqual(band_ops.leave_band(self.db, 'b1', MEMBER), {'removed': MEMBER})

    def test_profile_cleanup_variants(self):
        for profile in [None, {}, {'lastUsedGroupId': 'b1'}, {'lastUsedGroupId': 'zz'}]:
            with self.subTest(profile=profile):
                db = FakeFirestore()
                seed(db)
                ref = db.collection('users').document(MEMBER)
                ref.delete() if profile is None else ref.set({'groups': ['b1', 'zz'], **profile})
                band_ops.leave_band(db, 'b1', MEMBER)
                self.assertFalse(db.collection('groups').document('b1').collection('members').document(MEMBER).get().exists)
                if profile is None:
                    self.assertFalse(ref.get().exists)
                else:
                    self.assertEqual(ref.get().get('groups'), ['zz'])
                    self.assertEqual(ref.get().to_dict().get('lastUsedGroupId'), 'zz' if profile.get('lastUsedGroupId') == 'zz' else None)

    def test_profile_read_failure_does_not_remove_member(self):
        from google.api_core.exceptions import ServiceUnavailable
        ref_type = type(self.db.collection('users').document(MEMBER))
        original = ref_type.get
        def fail_profile(ref, **kwargs):
            if ref.path == f'users/{MEMBER}':
                raise ServiceUnavailable('offline')
            return original(ref, **kwargs)
        before = dict(self.db.docs)
        with patch.object(ref_type, 'get', fail_profile), self.assertRaises(ServiceUnavailable):
            band_ops.leave_band(self.db, 'b1', MEMBER)
        self.assertEqual(self.db.docs, before)

    def test_audit_failure_does_not_turn_successful_leave_into_an_error(self):
        collection_type = type(self.db.collection('auditLog'))
        with patch.object(collection_type, 'add', side_effect=RuntimeError('audit unavailable')):
            result = band_ops.leave_band(self.db, 'b1', MEMBER)

        self.assertEqual(result, {'removed': MEMBER})
        self.assertFalse(
            self.db.collection('groups').document('b1')
            .collection('members').document(MEMBER).get().exists
        )

    def assert_refused(self, uid, status, message):
        before = dict(self.db.docs)
        with self.assertRaises(BandOpError) as cm:
            band_ops.leave_band(self.db, 'b1', uid)
        self.assertEqual((cm.exception.status, cm.exception.message), (status, message))
        self.assertEqual(self.db.docs, before)


class CreateTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeFirestore()

    def test_create_with_missing_profile(self):
        out = band_ops.create_band(self.db, '  Test Band  ', OWNER)['band']
        self.assertEqual(out['name'], 'Test Band')
        self.assertEqual(out['ownerId'], OWNER)
        self.assertEqual(out['code'], 'test')  # #420: derived from the name
        self.assertIsNotNone(out['createdAt'])
        self.assertEqual(out['createdAt'], out['updatedAt'])
        band = self.db.collection('groups').document(out['id'])
        self.assertEqual(band.get().get('code'), out['code'])
        self.assertEqual(band.collection('members').document(OWNER).get().get('role'), 'admin')
        profile = self.db.collection('users').document(OWNER).get().to_dict()
        self.assertEqual(profile['groups'], [out['id']])
        self.assertEqual(profile['lastUsedGroupId'], out['id'])
        event = audit(self.db)[0]
        self.assertEqual((event['action'], event['actorId'], event['targetId']), ('member_joined', OWNER, OWNER))
        self.assertEqual(event['metadata'], {'role': 'admin', 'isCreator': True})

    def test_create_preserves_existing_profile(self):
        profile = self.db.collection('users').document(OWNER)
        profile.set({'groups': ['old'], 'displayName': 'Nico', 'lastUsedGroupId': 'old'})
        band = band_ops.create_band(self.db, 'Test', OWNER)['band']
        data = profile.get().to_dict()
        self.assertEqual(data['groups'], ['old', band['id']])
        self.assertEqual(data['displayName'], 'Nico')
        self.assertEqual(data['lastUsedGroupId'], band['id'])

    def test_collision_retries_then_uses_free_code(self):
        seed(self.db)
        self.db.collection('groups').document('b2').set({'name': 'Test', 'code': 'test', 'ownerId': OWNER})
        band = band_ops.create_band(self.db, 'Test', OTHER)['band']
        self.assertEqual(band['code'], 'test2')
        self.assertEqual(lookup_band(self.db, 'test')['id'], 'b2')
        self.assertEqual(self.db.collection('groups').document(band['id']).get().get('code'), 'test2')

    def test_conflict_skips_the_first_two_candidates_claimed(self):
        # #420 ruling 2: a fake lookup claims `swing` and `swing2`.
        seen = []

        def claimed(db, code):
            seen.append(code)
            return object() if code in ('swing', 'swing2') else None

        with patch.object(band_ops, '_find_band_by_code', side_effect=claimed):
            band = band_ops.create_band(self.db, 'Swing Kings', OWNER)['band']
        self.assertEqual(band['code'], 'swing3')
        self.assertEqual(seen, ['swing', 'swing2', 'swing3'])

    def test_collision_exhaustion_writes_nothing(self):
        seed(self.db)
        before = dict(self.db.docs)
        with patch.object(band_ops, '_find_band_by_code', return_value=object()) as find:
            with self.assertRaises(BandOpError) as cm:
                band_ops.create_band(self.db, 'Test', OTHER)
        self.assertEqual(cm.exception.status, 503)
        self.assertEqual(cm.exception.message, 'Failed to generate unique band code')
        self.assertEqual(find.call_count, 10)
        self.assertEqual([c.args[1] for c in find.call_args_list],
                         ['test'] + [f'test{n}' for n in range(2, 10)] + ['test10'])
        self.assertEqual(self.db.docs, before)

    def test_old_three_word_codes_still_resolve(self):
        # #420 ruling 4/5: existing bands keep their slugs; lookup and join take both.
        seed(self.db)
        self.assertEqual(lookup_band(self.db, 'BLUE-NOTE ')['id'], 'b1')
        self.db.collection('groups').document('b3').set({'name': 'Swing Kings', 'code': 'swing', 'ownerId': OWNER})
        self.assertEqual(lookup_band(self.db, ' SWING')['id'], 'b3')

    def test_bad_names_write_nothing(self):
        for name in ['', '  ', None, 1, [], {}]:
            with self.subTest(name=name), self.assertRaises(BandOpError) as cm:
                band_ops.create_band(self.db, name, OWNER)
            self.assertEqual(cm.exception.status, 400)
        self.assertEqual(self.db.docs, {})

    def test_overlong_name_writes_nothing(self):
        with self.assertRaises(BandOpError) as cm:
            band_ops.create_band(self.db, 'x' * 101, OWNER)
        self.assertEqual((cm.exception.status, cm.exception.message), (400, 'name must be 100 characters or fewer'))
        self.assertEqual(self.db.docs, {})

    def test_name_limit_applies_after_trimming(self):
        band = band_ops.create_band(self.db, '  ' + 'é' * 100 + '  ', OWNER)['band']
        self.assertEqual(band['name'], 'é' * 100)


class EvictTests(unittest.TestCase):
    def setUp(self): self.db = FakeFirestore(); seed(self.db)

    def test_owner_evicts_member(self):
        out = evict_member(self.db, 'b1', OWNER, MEMBER)
        self.assertEqual(out, {'removed': MEMBER})
        self.assertFalse(self.db.collection('groups').document('b1').collection('members').document(MEMBER).get().exists)
        self.assertEqual(self.db.collection('users').document(MEMBER).get().get('groups'), ['zz'])
        e = audit(self.db)[0]
        self.assertEqual((e['action'], e['actorId'], e['targetId'], e['groupId']), ('member_evicted', OWNER, MEMBER, 'b1'))

    def test_non_owner_is_403(self):
        with self.assertRaises(BandOpError) as cm: evict_member(self.db, 'b1', MEMBER, OWNER)
        self.assertEqual(cm.exception.status, 403)

    def test_cannot_evict_owner(self):
        with self.assertRaises(BandOpError) as cm: evict_member(self.db, 'b1', OWNER, OWNER)
        self.assertEqual(cm.exception.status, 400)

    def test_target_not_member_is_404(self):
        with self.assertRaises(BandOpError) as cm: evict_member(self.db, 'b1', OWNER, OTHER)
        self.assertEqual(cm.exception.status, 404)

    def test_unknown_band_is_404(self):
        with self.assertRaises(BandOpError) as cm: evict_member(self.db, 'nope', OWNER, MEMBER)
        self.assertEqual(cm.exception.status, 404)

    def test_band_without_owner_is_409(self):
        self.db.collection('groups').document('b1').update({'ownerId': None})
        with self.assertRaises(BandOpError) as cm: evict_member(self.db, 'b1', OWNER, MEMBER)
        self.assertEqual(cm.exception.status, 409)

    def test_survives_missing_profile_doc(self):
        self.db.collection('users').document(MEMBER).delete()
        out = evict_member(self.db, 'b1', OWNER, MEMBER)
        self.assertEqual(out, {'removed': MEMBER})
        self.assertFalse(self.db.collection('groups').document('b1').collection('members').document(MEMBER).get().exists)

    def test_clears_last_used_group_id_when_it_matches(self):
        self.db.collection('users').document(MEMBER).update({'lastUsedGroupId': 'b1'})
        evict_member(self.db, 'b1', OWNER, MEMBER)
        self.assertNotIn('lastUsedGroupId', self.db.collection('users').document(MEMBER).get().to_dict())

    def test_leaves_last_used_group_id_when_it_points_elsewhere(self):
        self.db.collection('users').document(MEMBER).update({'lastUsedGroupId': 'zz'})
        evict_member(self.db, 'b1', OWNER, MEMBER)
        self.assertEqual(self.db.collection('users').document(MEMBER).get().get('lastUsedGroupId'), 'zz')

    def test_survives_profile_with_no_last_used_group_id_field(self):
        # Regression: a profile doc that EXISTS but has never had lastUsedGroupId
        # set (the default shape — see seed()) must not raise. The real Firestore
        # SDK's DocumentSnapshot.get(field) raises KeyError on an absent field
        # (unlike dict.get), so _remove_member must read via to_dict().get(...)
        # rather than profile.get(...) directly.
        self.assertNotIn('lastUsedGroupId', self.db.collection('users').document(MEMBER).get().to_dict())
        out = evict_member(self.db, 'b1', OWNER, MEMBER)
        self.assertEqual(out, {'removed': MEMBER})
        self.assertFalse(self.db.collection('groups').document('b1').collection('members').document(MEMBER).get().exists)


class TransferTests(unittest.TestCase):
    def setUp(self): self.db = FakeFirestore(); seed(self.db)

    def test_owner_transfers_to_member(self):
        out = transfer_ownership(self.db, 'b1', OWNER, MEMBER)
        self.assertEqual(out, {'ownerId': MEMBER})
        self.assertEqual(self.db.collection('groups').document('b1').get().get('ownerId'), MEMBER)
        self.assertEqual(self.db.collection('groups').document('b1').collection('members').document(MEMBER).get().get('role'), 'admin')
        e = audit(self.db)[0]
        self.assertEqual((e['action'], e['actorId'], e['targetId']), ('ownership_transferred', OWNER, MEMBER))

    def test_non_owner_403(self):
        with self.assertRaises(BandOpError) as cm: transfer_ownership(self.db, 'b1', MEMBER, MEMBER)
        self.assertEqual(cm.exception.status, 403)

    def test_target_must_be_member(self):
        with self.assertRaises(BandOpError) as cm: transfer_ownership(self.db, 'b1', OWNER, OTHER)
        self.assertEqual(cm.exception.status, 400)

    def test_transfer_to_self_is_400(self):
        with self.assertRaises(BandOpError) as cm: transfer_ownership(self.db, 'b1', OWNER, OWNER)
        self.assertEqual(cm.exception.status, 400)


class DisbandTests(unittest.TestCase):
    def setUp(self): self.db = FakeFirestore(); seed(self.db)

    def test_owner_disbands_everything(self):
        out = disband_band(self.db, 'b1', OWNER)
        self.assertEqual(out, {'bandId': 'b1', 'membersRemoved': 2, 'setlistsDeleted': 0,
                               'sharesStripped': 2, 'resumed': False})
        self.assertFalse(self.db.collection('groups').document('b1').get().exists)
        self.assertEqual(self.db.collection('groups').document('b1').collection('members').stream(), [])
        self.assertEqual(sorted(s.id for s in self.db.collection('setlists').stream()),
                         ['elsewhere', 's0', 's1'])
        for setlist_id in ('s0', 's1'):
            self.assertNotIn('groupId', self.db.collection('setlists').document(setlist_id).get().to_dict())
        for uid in (OWNER, MEMBER):
            self.assertEqual(self.db.collection('users').document(uid).get().get('groups'), ['zz'])
        self.assertEqual(self.db.collection('deletedSetlists').stream(), [])
        e = audit(self.db)[0]
        self.assertEqual((e['action'], e['actorId'], e['targetId']), ('band_disbanded', OWNER, 'b1'))
        self.assertEqual(e['metadata'], {'name': 'Test Band', 'memberCount': 2,
                                         'sharesStrippedCount': 2,
                                         'sharesStrippedIds': ['s0', 's1']})

    def test_non_owner_403(self):
        with self.assertRaises(BandOpError) as cm: disband_band(self.db, 'b1', MEMBER)
        self.assertEqual(cm.exception.status, 403)

    def test_resume_after_interruption(self):
        # simulate: disbandedAt already set, setlists unshared, one member left behind
        self.db.collection('groups').document('b1').update({'disbandedAt': datetime.now(timezone.utc)})
        self.db.collection('setlists').document('s0').update({'groupId': fb.DELETE_FIELD})
        self.db.collection('setlists').document('s1').update({'groupId': fb.DELETE_FIELD})
        self.db.collection('groups').document('b1').collection('members').document(OWNER).delete()
        out = disband_band(self.db, 'b1', OWNER)
        self.assertEqual(out, {'bandId': 'b1', 'membersRemoved': 1, 'setlistsDeleted': 0,
                               'sharesStripped': 0, 'resumed': True})
        self.assertFalse(self.db.collection('groups').document('b1').get().exists)

    def test_disbanded_at_is_written_before_the_cascade(self):
        # First write must be disbandedAt so clients treat the band as gone even if the cascade dies.
        writes = []
        orig = self.db._resolve
        def spy(existing, patch):
            writes.append(dict(patch)); return orig(existing, patch)
        self.db._resolve = spy
        disband_band(self.db, 'b1', OWNER)
        self.assertIn('disbandedAt', writes[0])

    def test_survives_missing_profile_doc(self):
        self.db.collection('users').document(MEMBER).delete()
        out = disband_band(self.db, 'b1', OWNER)
        self.assertEqual(out['membersRemoved'], 2)
        self.assertFalse(self.db.collection('groups').document('b1').collection('members').document(MEMBER).get().exists)

    def test_deletes_session_subcollection(self):
        self.db.collection('groups').document('b1').collection('session').document('current').set({'leaderId': OWNER})
        disband_band(self.db, 'b1', OWNER)
        self.assertEqual(self.db.collection('groups').document('b1').collection('session').stream(), [])

    def test_clears_last_used_group_id_for_every_member_who_pointed_at_it(self):
        self.db.collection('users').document(OWNER).update({'lastUsedGroupId': 'b1'})
        self.db.collection('users').document(MEMBER).update({'lastUsedGroupId': 'zz'})
        disband_band(self.db, 'b1', OWNER)
        self.assertNotIn('lastUsedGroupId', self.db.collection('users').document(OWNER).get().to_dict())
        self.assertEqual(self.db.collection('users').document(MEMBER).get().get('lastUsedGroupId'), 'zz')

    def test_disbanded_line_is_flushed(self):
        # #832: gunicorn's stdout is a pipe, so Python block-buffers it. The
        # disbanded line is the only record that the route finished (gunicorn
        # writes no access log); unflushed, it reaches the Fly log late, with
        # the flush's timestamp, or never if the worker is killed.
        with patch('builtins.print') as fake_print:
            disband_band(self.db, 'b1', OWNER)
        lines = [c for c in fake_print.call_args_list if 'disbanded by' in str(c.args[0])]
        self.assertEqual(len(lines), 1)
        self.assertIs(lines[0].kwargs.get('flush'), True)

    def test_audit_failure_line_is_flushed(self):
        class Boom:
            def add(self, *args, **kwargs): raise RuntimeError('boom')
        real_collection = self.db.collection
        self.db.collection = lambda name: Boom() if name == 'auditLog' else real_collection(name)
        with patch('builtins.print') as fake_print:
            disband_band(self.db, 'b1', OWNER)
        lines = [c for c in fake_print.call_args_list if 'audit write failed' in str(c.args[0])]
        self.assertEqual(len(lines), 1)
        self.assertIs(lines[0].kwargs.get('flush'), True)

    def test_survives_profiles_with_no_last_used_group_id_field(self):
        # Regression: neither seeded profile has ever had lastUsedGroupId set
        # (see seed()) — disband must not raise a KeyError reading that field.
        self.assertNotIn('lastUsedGroupId', self.db.collection('users').document(OWNER).get().to_dict())
        self.assertNotIn('lastUsedGroupId', self.db.collection('users').document(MEMBER).get().to_dict())
        out = disband_band(self.db, 'b1', OWNER)
        self.assertEqual(out['membersRemoved'], 2)


class SetlistsForBandTests(unittest.TestCase):
    """Deleting a group unshares the union of native and legacy setlists."""

    def setUp(self):
        self.db = FakeFirestore(); seed(self.db)

    def _share(self, doc_id, shares, **extra):
        self.db.collection('setlists').document(doc_id).set(
            {'name': doc_id, 'ownerId': MEMBER, 'items': [], 'shares': shares, **extra})

    def test_union_includes_shares_only_mirrored_elsewhere_and_legacy_without_duplicates(self):
        self._share('shares-only', [group_share('b1')])
        self._share('mirrored', [group_share('b1')], groupId='b1')
        self._share('mirror-elsewhere', [group_share('other'), group_share('b1')], groupId='other')
        self._share('unrelated', [group_share('other')], groupId='other')
        self.assertEqual(sorted(s.id for s in setlists_for_band_unshare(self.db, 'b1')),
                         ['mirror-elsewhere', 'mirrored', 's0', 's1', 'shares-only'])

    def test_disband_unshares_every_union_shape_and_never_deletes(self):
        self._share('shares-only', [group_share('b1')])
        self._share('mirrored', [group_share('b1')], groupId='b1')
        self._share('mirror-elsewhere', [group_share('other'), group_share('b1')], groupId='other')

        out = disband_band(self.db, 'b1', OWNER)

        self.assertEqual(out['setlistsDeleted'], 0)
        self.assertEqual(out['sharesStripped'], 5)
        self.assertEqual(self.db.collection('deletedSetlists').stream(), [])
        self.assertEqual(sorted(s.id for s in self.db.collection('setlists').stream()),
                         ['elsewhere', 'mirror-elsewhere', 'mirrored', 's0', 's1', 'shares-only'])
        self.assertEqual(self.db.collection('setlists').document('shares-only').get().to_dict()['shares'], [])
        self.assertNotIn('groupId', self.db.collection('setlists').document('mirrored').get().to_dict())
        elsewhere = self.db.collection('setlists').document('mirror-elsewhere').get().to_dict()
        self.assertEqual(elsewhere['shares'], [group_share('other')])
        self.assertEqual(elsewhere['groupId'], 'other')

    def test_two_group_shares_move_mirror_to_next_group_share(self):
        self._share('two-groups', [group_share('b1'), {'kind': 'user', 'id': 'reader'},
                                   group_share('other')], groupId='b1')
        disband_band(self.db, 'b1', OWNER)
        survivor = self.db.collection('setlists').document('two-groups').get().to_dict()
        self.assertEqual(survivor['shares'], [group_share('other'), {'kind': 'user', 'id': 'reader'}])
        self.assertEqual(survivor['groupId'], 'other')

    def test_legacy_mirror_moves_to_an_existing_remaining_group_share(self):
        self._share('stale-mirror', [{'kind': 'user', 'id': 'reader'}, group_share('other')],
                    groupId='b1')
        disband_band(self.db, 'b1', OWNER)
        survivor = self.db.collection('setlists').document('stale-mirror').get().to_dict()
        self.assertEqual(survivor['shares'], [group_share('other'), {'kind': 'user', 'id': 'reader'}])
        self.assertEqual(survivor['groupId'], 'other')

    def test_partial_run_retry_audits_the_full_cumulative_set(self):
        self.db = FakeFirestore(); seed(self.db, setlists=0)
        self._share('first', [group_share('b1')])
        self._share('second', [group_share('b1')])
        original_resolve = self.db._resolve
        share_writes = 0

        def fail_second_unshare(existing, patch):
            nonlocal share_writes
            if isinstance(patch.get('shares'), fb.ArrayRemove):
                share_writes += 1
                if share_writes == 2:
                    raise RuntimeError('interrupted')
            return original_resolve(existing, patch)

        self.db._resolve = fail_second_unshare
        with self.assertRaisesRegex(RuntimeError, 'interrupted'):
            disband_band(self.db, 'b1', OWNER)
        self.db._resolve = original_resolve

        out = disband_band(self.db, 'b1', OWNER)

        self.assertTrue(out['resumed'])
        self.assertEqual(out['sharesStripped'], 2)
        self.assertEqual(audit(self.db)[0]['metadata']['sharesStrippedIds'], ['first', 'second'])

    def test_preview_allows_owner_to_resume_interrupted_delete(self):
        self.db.collection('groups').document('b1').update({'disbandedAt': datetime.now(timezone.utc)})
        preview = unshare_preview(self.db, 'b1', OWNER)
        self.assertEqual(preview['count'], 2)
        self.assertEqual(sorted(row['id'] for row in preview['setlists']), ['s0', 's1'])
        with self.assertRaises(BandOpError) as cm:
            unshare_preview(self.db, 'b1', MEMBER)
        self.assertEqual(cm.exception.status, 403)

    def test_preview_and_action_use_the_same_union_set(self):
        self.db = FakeFirestore(); seed(self.db, setlists=0)
        self._share('zulu', [group_share('b1')], ownerId='z-owner')
        self._share('alpha', [group_share('b1')], groupId='b1', ownerId='a-owner')
        self._share('legacy', [], groupId='b1', ownerId='l-owner')
        self._share('other', [group_share('other')], groupId='other')

        preview = unshare_preview(self.db, 'b1', OWNER)
        disband_band(self.db, 'b1', OWNER)

        self.assertEqual(preview, {'count': 3, 'setlists': [
            {'id': 'alpha', 'title': 'alpha', 'ownerId': 'a-owner'},
            {'id': 'legacy', 'title': 'legacy', 'ownerId': 'l-owner'},
            {'id': 'zulu', 'title': 'zulu', 'ownerId': 'z-owner'},
        ]})
        self.assertEqual(audit(self.db)[0]['metadata']['sharesStrippedIds'],
                         [row['id'] for row in preview['setlists']])


class FakeArrayContainsTests(unittest.TestCase):
    """The fake's `array_contains` against the real SDK's documented
    semantics: the field must BE an array and one element must equal the
    value. A missing field, a scalar field, or a value that only appears
    nested inside an element does not match; unlike `==`, the array is never
    matched whole."""

    def setUp(self):
        self.db = FakeFirestore()
        self.db.collection('c').document('list').set({'shares': [{'kind': 'group', 'id': 'b1'}]})
        self.db.collection('c').document('scalar').set({'shares': {'kind': 'group', 'id': 'b1'}})
        self.db.collection('c').document('absent').set({'name': 'x'})
        self.db.collection('c').document('nested').set({'shares': [{'wrapped': {'kind': 'group', 'id': 'b1'}}]})

    def _ids(self, value):
        return [s.id for s in self.db.collection('c').where('shares', 'array_contains', value).stream()]

    def test_matches_an_equal_map_element(self):
        self.assertEqual(self._ids({'kind': 'group', 'id': 'b1'}), ['list'])

    def test_partial_map_does_not_match(self):
        # Real SDK compares map elements by deep equality, not by subset.
        self.assertEqual(self._ids({'id': 'b1'}), [])

    def test_whole_array_as_the_value_does_not_match(self):
        self.assertEqual(self._ids([{'kind': 'group', 'id': 'b1'}]), [])

    def test_equality_filter_still_matches_the_whole_array(self):
        got = [s.id for s in self.db.collection('c')
               .where('shares', '==', [{'kind': 'group', 'id': 'b1'}]).stream()]
        self.assertEqual(got, ['list'])

    def test_unsupported_operator_is_rejected_rather_than_silently_wrong(self):
        with self.assertRaises(AssertionError):
            self.db.collection('c').where('shares', 'array_contains_any', [{'kind': 'group', 'id': 'b1'}])


class FakeArrayRemoveDictTests(unittest.TestCase):
    """The fake's ArrayRemove must remove a dict element by deep equality
    (used to strip one {'kind':'group','id':…} share entry, #560 item 4)."""

    def setUp(self):
        self.db = FakeFirestore()
        self.db.collection('c').document('d').set(
            {'shares': [{'kind': 'group', 'id': 'b1'}, {'kind': 'user', 'id': 'u1'}]})

    def test_removes_the_matching_dict_leaves_others(self):
        self.db.collection('c').document('d').update(
            {'shares': fb.ArrayRemove([{'kind': 'group', 'id': 'b1'}])})
        self.assertEqual(self.db.collection('c').document('d').get().to_dict()['shares'],
                         [{'kind': 'user', 'id': 'u1'}])

    def test_removing_an_absent_dict_is_a_no_op(self):
        self.db.collection('c').document('d').update(
            {'shares': fb.ArrayRemove([{'kind': 'group', 'id': 'zz'}])})
        self.assertEqual(self.db.collection('c').document('d').get().to_dict()['shares'],
                         [{'kind': 'group', 'id': 'b1'}, {'kind': 'user', 'id': 'u1'}])


class JsonTests(unittest.TestCase):
    def test_band_to_json(self):
        out = band_to_json('b1', {'name': 'N', 'code': 'c', 'ownerId': 'o',
                                  'createdAt': datetime(2026, 1, 1, tzinfo=timezone.utc),
                                  'updatedAt': datetime(2026, 1, 2, 3, 4, 5, tzinfo=timezone.utc)})
        self.assertEqual(out, {'id': 'b1', 'name': 'N', 'code': 'c', 'ownerId': 'o',
                               'createdAt': '2026-01-01T00:00:00Z', 'updatedAt': '2026-01-02T03:04:05Z'})

    def test_band_to_json_without_owner_or_dates(self):
        out = band_to_json('b1', {'name': 'N', 'code': 'c'})
        self.assertEqual(out['ownerId'], None)
        self.assertEqual(out['createdAt'], None)


class LookupJoinTests(unittest.TestCase):
    def setUp(self): self.db = FakeFirestore(); seed(self.db)

    def test_lookup_is_case_insensitive(self):
        self.assertEqual(lookup_band(self.db, '  BLUE-note ')['id'], 'b1')
        self.assertIsNone(lookup_band(self.db, 'nope'))

    def test_join_writes_membership_profile_and_audit(self):
        out = join_band(self.db, 'blue-note', OTHER)
        self.assertEqual(out['band']['id'], 'b1'); self.assertFalse(out['alreadyMember'])
        m = self.db.collection('groups').document('b1').collection('members').document(OTHER).get().to_dict()
        self.assertEqual(m['role'], 'member'); self.assertEqual(m['grantedBy'], 'join-code'); self.assertIn('joinedAt', m)

    def test_join_creates_profile_groups_when_profile_missing(self):
        join_band(self.db, 'blue-note', OTHER)
        self.assertIn('b1', self.db.collection('users').document(OTHER).get().get('groups'))

    def test_join_sets_last_used_and_audit(self):
        join_band(self.db, 'blue-note', OTHER)
        self.assertEqual(self.db.collection('users').document(OTHER).get().get('lastUsedGroupId'), 'b1')
        e = audit(self.db)[0]
        self.assertEqual((e['action'], e['actorId'], e['targetId']), ('member_joined', OTHER, OTHER))

    def test_join_writes_member_and_profile_in_one_batch(self):
        # #664: a failed commit must strand nothing — no member doc, no profile
        # change, no audit. Sequential writes leave the member doc behind.
        before = dict(self.db.docs)
        batch = self.db.batch()
        with patch.object(batch, 'commit', side_effect=RuntimeError('stalled')), \
             patch.object(self.db, 'batch', return_value=batch), \
             self.assertRaises(RuntimeError):
            join_band(self.db, 'blue-note', OTHER)
        self.assertEqual(self.db.docs, before)
        self.assertEqual(audit(self.db), [])

    def test_already_member_409(self):
        with self.assertRaises(BandOpError) as cm: join_band(self.db, 'blue-note', MEMBER)
        self.assertEqual(cm.exception.status, 409)
        self.assertEqual(audit(self.db), [])

    def test_already_member_repairs_profile_missing_the_group(self):
        # #664: member doc exists but the profile never got the group (a stalled
        # earlier join). The retry still 409s, but heals users/{uid}.groups.
        profile = self.db.collection('users').document(MEMBER)
        profile.set({'groups': ['zz'], 'displayName': 'keep'})
        with self.assertRaises(BandOpError) as cm: join_band(self.db, 'blue-note', MEMBER)
        self.assertEqual(cm.exception.status, 409)
        self.assertEqual(profile.get().get('groups'), ['zz', 'b1'])
        self.assertEqual(profile.get().get('displayName'), 'keep')

    def test_already_member_repairs_a_missing_profile_doc(self):
        profile = self.db.collection('users').document(MEMBER)
        profile.delete()
        with self.assertRaises(BandOpError) as cm: join_band(self.db, 'blue-note', MEMBER)
        self.assertEqual(cm.exception.status, 409)
        self.assertEqual(profile.get().get('groups'), ['b1'])

    def test_unknown_code_404(self):
        with self.assertRaises(BandOpError) as cm: join_band(self.db, 'nope', OTHER)
        self.assertEqual(cm.exception.status, 404)

    def test_disbanding_band_409(self):
        self.db.collection('groups').document('b1').update({'disbandedAt': datetime.now(timezone.utc)})
        with self.assertRaises(BandOpError) as cm: join_band(self.db, 'blue-note', OTHER)
        self.assertEqual(cm.exception.status, 409)


class BandCodeDerivationTests(unittest.TestCase):
    """#420: a band's join code comes from its name (band_ops.band_code_base)."""

    CASES = [
        ('Swing Kings', 'swing'),          # first word of 4+ letters, first 6
        ('The Mellowtones', 'mellow'),     # leading "the" dropped
        ('Eric & Nico', 'eric'),           # initials "en" too short; first word wins anyway
        ('Sun Band', 'sunb'),              # short first word padded from the next
        ('Nico Solo', 'nico'),
        ('server buzz', 'server'),
        ("Ólafur's Band", 'olafur'),       # accents folded, apostrophe joins the word
        ('Ólafur\u2019s Band', 'olafur'),  # curly apostrophe too
        ('A B', 'ab12'),                   # fewer than 4 letters: pad with 1, 2, 3
        ('The Big Red Machine', 'bigr'),   # "big" short, initials "brm" short: leading 4 letters
        ('Big Red Machine Band', 'brmb'),  # short first word, initials 4 to 6
        ('Café Society', 'cafe'),
        ('4 Tops', '4top'),
        ('The', 'the1'),                   # "the" is kept when it is the only word
        ('!!! ???', '1234'),               # nothing usable: digits only
        ('Бэнд', '1234'),                  # nothing folds to ASCII: digits only
    ]

    def test_examples(self):
        for name, code in self.CASES:
            with self.subTest(name=name):
                self.assertEqual(band_ops.band_code_base(name), code)

    def test_sixty_character_name(self):
        name = 'Supercalifragilistic Quintet of the Greater Bay Area Society'
        self.assertEqual(len(name), 60)
        self.assertEqual(band_ops.band_code_base(name), 'superc')
        long_initials = 'Al Be Cy Di Ed Fa Go Hu Io Ja Ku Lo Mu No Ox Pa Qu Ro Su Ta'
        self.assertEqual(len(long_initials), 59)
        # 20 initials is more than 6: fall through to the leading letters.
        self.assertEqual(band_ops.band_code_base(long_initials + '!'), 'albe')

    def test_every_code_is_4_to_6_lowercase_letters_or_digits(self):
        names = [n for n, _ in self.CASES] + ['x' * 100, 'ÀÉÎÕÜ ÀÉÎÕÜ', '  ', 'a', 'Jazz-Band 2026']
        for name in names:
            for code in band_ops.band_code_candidates(name):
                with self.subTest(name=name, code=code):
                    self.assertRegex(code, r'^[a-z0-9]{4,6}$')

    def test_candidates_append_a_digit_then_two_trimming_the_base(self):
        self.assertEqual(band_ops.band_code_candidates('Swing Kings')[:11],
                         ['swing'] + [f'swing{n}' for n in range(2, 10)] + ['swin10', 'swin11'])
        self.assertEqual(band_ops.band_code_candidates('The Mellowtones')[:2], ['mellow', 'mello2'])
        self.assertEqual(band_ops.band_code_candidates('The Mellowtones')[9], 'mell10')
        self.assertEqual(band_ops.band_code_candidates('Sun Band')[9], 'sunb10')

    def test_candidates_are_unique(self):
        for name in ['Swing Kings', 'A B', 'abcd1', '!!!', 'The Mellowtones']:
            with self.subTest(name=name):
                candidates = band_ops.band_code_candidates(name)
                self.assertEqual(len(candidates), len(set(candidates)))
                self.assertEqual(candidates[0], band_ops.band_code_base(name))

