"""Tests for the --ownership tally in tools/inspect_setlists.py (rethink 2a, #560).

Mostly pure-function tests: `ownership_tally` takes plain dicts. The one
main() test reads through fake_firestore, whose snapshots mirror the real
SDK (to_dict/get semantics).
"""
import os
import sys
import json
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(__file__))
from inspect_setlists import ownership_tally, predicted_owner, print_ownership  # noqa: E402


def ts(day):
    return datetime(2026, 1, day, tzinfo=timezone.utc)


def band(owner=None, members=()):
    return {
        'name': 'B',
        'ownerId': owner,
        'members': [{'uid': uid, 'joinedAt': joined} for uid, joined in members],
    }


def setlist(id, owner=None, group=None, name=None):
    return {'id': id, 'name': name or id, 'ownerId': owner, 'groupId': group}


def test_counts_missing_owner_and_per_group():
    bands = {'g1': band('u1', [('u1', ts(1)), ('u2', ts(2))])}
    setlists = [
        setlist('s1', owner='u1', group='g1'),
        setlist('s2', owner=None, group='g1'),
        setlist('s3', owner='u9', group=None),
    ]
    t = ownership_tally(setlists, bands)
    assert t['total'] == 3
    assert [s['id'] for s in t['missing_owner']] == ['s2']
    assert t['per_group'] == {'g1': 2, None: 1}


def test_owner_not_a_member_of_its_band():
    bands = {'g1': band('u1', [('u1', ts(1))])}
    setlists = [
        setlist('s1', owner='u1', group='g1'),
        setlist('s2', owner='gone', group='g1'),
    ]
    t = ownership_tally(setlists, bands)
    assert [s['id'] for s in t['owner_not_member']] == ['s2']


def test_dangling_group_is_reported_not_counted_as_non_member():
    bands = {}
    setlists = [setlist('s1', owner='u1', group='nope')]
    t = ownership_tally(setlists, bands)
    assert [s['id'] for s in t['dangling_group']] == ['s1']
    assert t['owner_not_member'] == []


def test_missing_owner_classified_for_review_without_assigning_members():
    """Missing ownership needs review; group membership is context only."""
    bands = {
        'has_owner': band('bo', [('m1', ts(3)), ('bo', ts(5))]),
        'no_owner': band(None, [('late', ts(9)), ('early', ts(2))]),
        'empty': band(None, []),
    }
    setlists = [
        setlist('a', group='has_owner'),
        setlist('b', group='no_owner'),
        setlist('c', group='empty'),
        setlist('d', group=None),
        setlist('e', group='dangling'),
    ]
    t = ownership_tally(setlists, bands)
    by_id = {s['id']: (s['predicted_owner'], s['reason']) for s in t['missing_owner']}
    assert by_id == {
        'a': (None, 'review-required'),
        'b': (None, 'review-required'),
        'c': (None, 'no-members'),
        'd': (None, 'no-group'),
        'e': (None, 'dangling-group'),
    }
    assert t['fallback_counts'] == {
        'review-required': 2, 'no-members': 1, 'no-group': 1, 'dangling-group': 1,
    }


def test_departed_band_owner_does_not_make_remaining_member_the_setlist_owner():
    b = band('left', [('stay', ts(4))])
    assert predicted_owner(b) == (None, 'review-required')


def test_join_date_does_not_determine_setlist_ownership():
    b = band(None, [('x', None), ('y', ts(5))])
    assert predicted_owner(b) == (None, 'review-required')


def test_a_setlist_doc_with_name_key_present_but_none_does_not_crash_the_tally():
    # Review item 9: main() builds rows with `.get('name')`, which is None
    # for a doc that carries the key with a None value (not merely a
    # missing key) — dict.get(k, default) does NOT catch that case.
    setlists = [{'id': 's1', 'name': None, 'ownerId': None, 'groupId': None}]
    t = ownership_tally(setlists, {})
    assert t['missing_owner'][0]['name'] == '<unnamed>'


def test_print_ownership_does_not_raise_on_a_none_named_anomalous_row(capsys):
    # The `:<40` format on a None name is exactly what raised TypeError
    # before the fix — this exercises print_ownership end to end, not just
    # the tally.
    setlists = [{'id': 's1', 'name': None, 'ownerId': None, 'groupId': None}]
    t = ownership_tally(setlists, {})
    print_ownership(t, {})
    out = capsys.readouterr().out
    assert '<unnamed>' in out
    assert 's1' in out


def test_main_ownership_writes_json_and_prints_a_nameless_row(monkeypatch, capsys, tmp_path):
    # Review item 9 end to end: main() over the in-memory fake (init_firestore
    # patched, nothing reaches Firestore) with a nameless, ownerless row.
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    import inspect_setlists
    from fake_firestore import FakeFirestore
    db = FakeFirestore()
    db.collection('setlists').document('s1').set({'name': None, 'groupId': 'b_gone'})
    monkeypatch.setattr(inspect_setlists, 'init_firestore', lambda: db)
    out_path = tmp_path / 'ownership.json'
    monkeypatch.setattr(sys, 'argv', ['inspect_setlists.py', '--ownership', '--json', str(out_path)])
    inspect_setlists.main()
    assert '<unnamed>' in capsys.readouterr().out
    report = json.loads(out_path.read_text())
    assert report['ownership']['dangling_group'][0]['name'] == '<unnamed>'


def test_integrity_tally_preserves_missing_vs_null_and_empty_group():
    from copy import deepcopy
    rows = [
        {'id': 'missing', 'ownerId': 'u', 'groupId': ''},
        {'id': 'null', 'ownerId': 'u', 'updatedAt': None},
        {'id': 'wrong', 'ownerId': 'u', 'updatedAt': '2026-01-01'},
        {'id': 'ok', 'ownerId': 'u', 'updatedAt': ts(1)},
        {'id': 'invalid', 'ownerId': 'u', 'updatedAt': ts(1), 'groupId': ['ghost']},
    ]
    before = deepcopy(rows)
    tally = ownership_tally(rows, {})
    assert tally['integrity'] == [
        {'id': 'missing', 'issues': ['MISSING_UPDATED_AT', 'EMPTY_GROUP_ID']},
        {'id': 'null', 'issues': ['NULL_UPDATED_AT']},
        {'id': 'wrong', 'issues': ['WRONG_UPDATED_AT_TYPE']},
        {'id': 'invalid', 'issues': ['INVALID_GROUP_ID']},
    ]
    assert rows == before


def test_membership_alone_never_assigns_an_owner():
    rows = [setlist('missing', group='g')]
    report = ownership_tally(rows, {'g': band('dead', [('dead', ts(1)), ('live', ts(2))])})
    assert report['missing_owner'][0]['predicted_owner'] is None
    assert rows == [setlist('missing', group='g')]


def test_null_timestamp_audit_is_warning_not_blocker(capsys):
    tally = ownership_tally([{'id': 's', 'ownerId': 'u', 'updatedAt': None}], {})
    print_ownership(tally, {})
    out = capsys.readouterr().out
    assert 'NULL_UPDATED_AT' in out
    assert 'BLOCKED s' not in out


def test_share_cap_exception_retains_actionable_message():
    import pytest
    from inspect_setlists import validate_admin_setlist
    with pytest.raises(SystemExit, match='at most 5 shares'):
        validate_admin_setlist({'shares': [{'kind': 'user', 'id': str(i)} for i in range(6)]})


def test_audit_uses_document_id_when_stored_id_collides(monkeypatch, tmp_path, capsys):
    import inspect_setlists
    from fake_firestore import FakeFirestore
    db = FakeFirestore()
    row = {'id': 'misleading-source-id', 'name': 'Collision', 'groupId': 'gone'}
    db.collection('setlists').document('actual-document-id').set(row)
    monkeypatch.setattr(inspect_setlists, 'init_firestore', lambda: db)
    report_path = tmp_path / 'ownership.json'
    monkeypatch.setattr(sys, 'argv', ['inspect', '--ownership', '--json', str(report_path)])
    inspect_setlists.main()
    report = json.loads(report_path.read_text())['ownership']
    for section in ['missing_owner', 'dangling_group', 'owner_auth', 'integrity']:
        assert report[section][0]['id'] == 'actual-document-id'
    assert 'actual-document-id' in capsys.readouterr().out
    assert db.docs == {'setlists/actual-document-id': row}
