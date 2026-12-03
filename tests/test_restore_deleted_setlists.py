import unittest
import sys
import os

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(__file__)), 'tools'))
from restore_deleted_setlists import restorable_body  # noqa: E402


SNAPSHOT = {
    'name': 'Singing',
    'items': [{'title': 'Autumn Leaves'}],
    'groupId': 'dead-band',
    'ownerId': 'u1',
    'deletedFrom': {'bandId': 'dead-band', 'bandName': 'Test Band', 'actorUid': 'u1'},
    'deletedAt': 'a-timestamp',
}


class RestorableBodyTests(unittest.TestCase):
    def test_strips_the_snapshot_bookkeeping_fields(self):
        body = restorable_body(SNAPSHOT)
        self.assertNotIn('deletedFrom', body)
        self.assertNotIn('deletedAt', body)

    def test_keeps_the_setlist_content(self):
        body = restorable_body(SNAPSHOT)
        self.assertEqual(body['name'], 'Singing')
        self.assertEqual(body['items'], [{'title': 'Autumn Leaves'}])
        self.assertEqual(body['ownerId'], 'u1')

    def test_without_into_band_the_recorded_group_id_survives(self):
        self.assertEqual(restorable_body(SNAPSHOT)['groupId'], 'dead-band')

    def test_into_band_repoints_the_group_id(self):
        self.assertEqual(restorable_body(SNAPSHOT, 'live-band')['groupId'], 'live-band')

    def test_into_band_writes_a_group_share(self):
        body = restorable_body(SNAPSHOT, 'live-band')
        self.assertEqual(body['shares'], [{'kind': 'group', 'id': 'live-band'}])

    def test_into_band_replaces_the_dead_group_share_and_keeps_the_others(self):
        snap = {**SNAPSHOT, 'shares': [{'kind': 'group', 'id': 'dead-band'},
                                       {'kind': 'user', 'id': 'u2'}]}
        body = restorable_body(snap, 'live-band')
        self.assertEqual(body['shares'], [{'kind': 'group', 'id': 'live-band'},
                                          {'kind': 'user', 'id': 'u2'}])

    def test_into_band_keeps_shares_with_other_live_groups(self):
        # #566 review 4: disband strips only its own share from setlists it
        # does not delete, so restore drops only the dead band's share too.
        snap = {**SNAPSHOT, 'shares': [{'kind': 'group', 'id': 'dead-band'},
                                       {'kind': 'group', 'id': 'other-live'}]}
        body = restorable_body(snap, 'live-band')
        self.assertEqual(body['groupId'], 'live-band')
        self.assertEqual(body['shares'], [{'kind': 'group', 'id': 'live-band'},
                                          {'kind': 'group', 'id': 'other-live'}])

    def test_into_band_already_shared_is_not_duplicated(self):
        snap = {**SNAPSHOT, 'shares': [{'kind': 'group', 'id': 'dead-band'},
                                       {'kind': 'group', 'id': 'live-band'}]}
        self.assertEqual(restorable_body(snap, 'live-band')['shares'],
                         [{'kind': 'group', 'id': 'live-band'}])

    def test_without_into_band_the_shares_are_untouched(self):
        snap = {**SNAPSHOT, 'shares': [{'kind': 'group', 'id': 'dead-band'}]}
        self.assertEqual(restorable_body(snap)['shares'],
                         [{'kind': 'group', 'id': 'dead-band'}])
        self.assertEqual(restorable_body(SNAPSHOT)['shares'],
                         [{'kind': 'group', 'id': 'dead-band'}])

    def test_does_not_mutate_the_snapshot(self):
        restorable_body(SNAPSHOT, 'live-band')
        self.assertEqual(SNAPSHOT['groupId'], 'dead-band')
        self.assertIn('deletedAt', SNAPSHOT)


if __name__ == '__main__':
    unittest.main()


import pytest
from copy import deepcopy
from firebase_admin import auth
from fake_firestore import FakeFirestore
import restore_deleted_setlists as restore


@pytest.mark.parametrize('into_band', [None, 'live'])
@pytest.mark.parametrize('owner,state', [(None, 'missing'), ('dead', 'deleted'), ('disabled', 'disabled')])
def test_restore_refuses_unreachable_owner_and_preserves_snapshot(monkeypatch, into_band, owner, state):
    db = FakeFirestore()
    snapshot = {**SNAPSHOT, 'ownerId': owner}
    db.collection('deletedSetlists').document('s').set(snapshot)
    db.collection('groups').document('live').set({'name': 'Live'})
    before = deepcopy(db.docs)
    def lookup(uid):
        if state == 'deleted':
            raise auth.UserNotFoundError('deleted')
        return auth.UserRecord({'localId': uid, 'disabled': state == 'disabled'})
    monkeypatch.setattr(auth, 'get_user', lookup)
    monkeypatch.setattr(restore, 'get_db', lambda project: db)
    monkeypatch.setenv('GOOGLE_APPLICATION_CREDENTIALS', 'unused-by-the-fake')
    monkeypatch.setattr(sys, 'argv', ['restore', '--setlist', 's', '--apply',
                                    *(['--into-band', into_band] if into_band else [])])
    with pytest.raises(SystemExit):
        restore.main()
    assert db.docs == before


@pytest.fixture
def restore_cli(monkeypatch, tmp_path):
    import json
    db = FakeFirestore()
    monkeypatch.setattr(restore, 'get_db', lambda project: db)
    monkeypatch.setattr(auth, 'get_user', lambda uid: auth.UserRecord({'localId': uid}))
    monkeypatch.setenv('GOOGLE_APPLICATION_CREDENTIALS', 'unused-by-the-fake')
    def run(rows, reviewed=None, into_band=None, apply=True):
        for sid, row in rows.items():
            db.collection('deletedSetlists').document(sid).set(row)
        argv = ['restore', *(['--apply'] if apply else [])]
        for sid in rows:
            argv += ['--setlist', sid]
        if into_band:
            db.collection('groups').document(into_band).set({'name': 'Live'})
            argv += ['--into-band', into_band]
        if reviewed is not None:
            path = tmp_path / 'restore-owners.json'
            path.write_text(json.dumps(reviewed))
            argv += ['--reviewed-owners', str(path)]
        monkeypatch.setattr(sys, 'argv', argv)
        restore.main()
    return db, run


def test_restore_requires_explicit_owner_review(restore_cli):
    db, run = restore_cli
    with pytest.raises(SystemExit, match='review'):
        run({'s': SNAPSHOT})
    assert db.docs == {'deletedSetlists/s': SNAPSHOT}


@pytest.mark.parametrize('into_band', [None, 'live'])
def test_restore_cap_applies_to_complete_result_without_losing_snapshot(into_band):
    snap = {**SNAPSHOT, 'shares': [{'kind': 'group', 'id': 'dead-band'}] +
            [{'kind': 'user', 'id': f'u{i}'} for i in range(5)]}
    before = deepcopy(snap)
    with pytest.raises(SystemExit):
        restorable_body(snap, into_band)
    assert snap == before


@pytest.mark.parametrize('apply', [False, True])
def test_reviewed_live_restore_preserves_content_and_exact_sharing(restore_cli, apply):
    from datetime import datetime
    db, run = restore_cli
    snap = {**SNAPSHOT, 'shares': [{'kind': 'group', 'id': 'dead-band'}, {'kind': 'user', 'id': 'reader'}]}
    run({'s': snap}, {'s': 'u1'}, into_band='live', apply=apply)
    if not apply:
        assert db.docs == {'groups/live': {'name': 'Live'}, 'deletedSetlists/s': snap}
        return
    body = db.collection('setlists').document('s').get().to_dict()
    updated = body.pop('updatedAt')
    assert isinstance(updated, datetime)
    assert body == {
        'name': 'Singing', 'items': [{'title': 'Autumn Leaves'}], 'ownerId': 'u1',
        'groupId': 'live', 'shares': [{'kind': 'group', 'id': 'live'}, {'kind': 'user', 'id': 'reader'}],
    }
    assert 'deletedSetlists/s' not in db.docs


def test_late_unreviewed_restore_blocks_earlier_valid_row(restore_cli):
    db, run = restore_cli
    with pytest.raises(SystemExit, match='review'):
        run({'first': SNAPSHOT, 'second': SNAPSHOT}, {'first': 'u1'})
    assert db.docs == {'deletedSetlists/first': SNAPSHOT, 'deletedSetlists/second': SNAPSHOT}


def test_auth_outage_preserves_restore_snapshot(restore_cli, monkeypatch):
    db, run = restore_cli
    def unavailable(uid):
        raise RuntimeError('Auth unavailable')
    monkeypatch.setattr(auth, 'get_user', unavailable)
    with pytest.raises(RuntimeError, match='Auth unavailable'):
        run({'s': SNAPSHOT}, {'s': 'u1'})
    assert db.docs == {'deletedSetlists/s': SNAPSHOT}


def test_restore_racing_create_preserves_live_document_and_snapshot(restore_cli, monkeypatch, capsys):
    db, run = restore_cli
    concurrent = {'name': 'Concurrent writer', 'ownerId': 'other', 'items': ['keep']}
    def lookup(uid):
        db.collection('setlists').document('s').set(concurrent)
        return auth.UserRecord({'localId': uid})
    monkeypatch.setattr(auth, 'get_user', lookup)
    run({'s': SNAPSHOT}, {'s': 'u1'})
    assert db.docs == {'setlists/s': concurrent, 'deletedSetlists/s': SNAPSHOT}
    assert '0 setlists restored, 1 skipped' in capsys.readouterr().out


def test_restore_early_existing_doc_needs_no_auth_or_review(restore_cli, monkeypatch):
    db, run = restore_cli
    live = {'name': 'Existing'}
    db.collection('setlists').document('s').set(live)
    def unexpected(uid):
        pytest.fail('Existing rows should be skipped before Auth')
    monkeypatch.setattr(auth, 'get_user', unexpected)
    run({'s': SNAPSHOT})
    assert db.docs == {'setlists/s': live, 'deletedSetlists/s': SNAPSHOT}


def test_restore_legacy_group_persists_synthesized_shares(restore_cli):
    db, run = restore_cli
    before = deepcopy(SNAPSHOT)
    run({'s': SNAPSHOT}, {'s': 'u1'})
    body = db.collection('setlists').document('s').get().to_dict()
    body.pop('updatedAt')
    assert body == {'name': 'Singing', 'items': [{'title': 'Autumn Leaves'}],
                    'groupId': 'dead-band', 'ownerId': 'u1',
                    'shares': [{'kind': 'group', 'id': 'dead-band'}]}
    assert SNAPSHOT == before
    assert 'deletedSetlists/s' not in db.docs
