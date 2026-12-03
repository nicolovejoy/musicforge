"""Migration contracts: reviewed/live ownership, full preflight and exact write shapes."""
from copy import deepcopy
from datetime import datetime, timezone
import json
import sys

import pytest
from firebase_admin import auth
from fake_firestore import FakeFirestore
from tools import migrate_setlist_shares as mod

T = datetime(2026, 1, 1, tzinfo=timezone.utc)
BAND = {'ownerId': 'band-owner', 'members': [{'uid': 'band-owner'}]}


def plan(data, band=None, **kwargs):
    return mod.plan_setlist({'updatedAt': T, **data}, band,
                           reviewed_owner=kwargs.get('reviewed_owner', data.get('ownerId')),
                           auth_status=kwargs.get('auth_status', 'ENABLED'))


@pytest.mark.parametrize('data,band,fields', [
    ({'ownerId': 'u'}, None, {'shares': []}),
    ({'ownerId': 'u', 'groupId': 'g'}, BAND, {'shares': [{'kind': 'group', 'id': 'g'}]}),
])
def test_exact_shares_payload_preserves_owner_group_and_timestamp(data, band, fields):
    before = deepcopy(data)
    result = plan(data, band)
    assert result.action == mod.PLAN
    assert result.fields == fields
    assert data == before
    after = {'updatedAt': T, **data, **result.fields}
    assert after['ownerId'] == 'u'
    assert plan(after, band).action == mod.SKIP
    assert plan(after, band).fields == {}


def test_departed_owner_is_preserved_even_when_group_owner_is_different():
    result = plan({'ownerId': 'departed', 'groupId': 'g'}, BAND)
    assert result.owner_id == 'departed'
    assert result.fields == {'shares': [{'kind': 'group', 'id': 'g'}]}


@pytest.mark.parametrize('data', [{'groupId': 'g'}, {'shares': []}, {'groupId': 'g', 'shares': []}])
def test_missing_owner_never_guessed_from_membership(data):
    result = plan(data, BAND)
    assert result.action == mod.BLOCKED
    assert result.fields == {}
    assert result.owner_id is None


def test_missing_owner_filled_only_from_explicit_live_review():
    result = plan({'groupId': 'g'}, BAND, reviewed_owner='chosen')
    assert result.fields == {'ownerId': 'chosen', 'shares': [{'kind': 'group', 'id': 'g'}]}
    assert result.owner_id == 'chosen'


@pytest.mark.parametrize('status', ['UNVERIFIED_OWNER', 'DELETED_OWNER', 'DISABLED_OWNER'])
def test_owner_status_blocks_even_already_migrated_doc(status):
    result = plan({'ownerId': 'u', 'shares': []}, auth_status=status)
    assert result.action == mod.BLOCKED
    assert result.fields == {}
    assert status in result.note


def test_review_cannot_silently_transfer_an_existing_owner():
    result = plan({'ownerId': 'old'}, reviewed_owner='new')
    assert result.action == mod.BLOCKED
    assert result.fields == {}
    assert result.owner_id == 'old'


@pytest.mark.parametrize('shares', [None, [], [{'kind': 'user', 'id': 'u2'}]])
def test_dangling_group_always_refused_and_preserved(shares):
    data = {'ownerId': 'u', 'groupId': 'ghost'}
    if shares is not None:
        data['shares'] = shares
    before = deepcopy(data)
    result = plan(data)
    assert result.action == mod.DANGLING
    assert result.fields == {}
    assert data == before


@pytest.mark.parametrize('shares', [None, 'bad', {'bad': True}, [1], [{'kind': 'group', 'id': 'g'}]])
def test_existing_shares_never_overwritten_silently(shares):
    result = plan({'ownerId': 'u', 'shares': shares})
    assert result.action == mod.CONFLICT
    assert result.fields == {}
    assert mod.format_line('s', 'S', result, True).startswith('CONFLICT')


@pytest.mark.parametrize('data,issue', [
    ({'ownerId': 'u'}, 'MISSING_UPDATED_AT'),
    ({'ownerId': 'u', 'updatedAt': 'today'}, 'WRONG_UPDATED_AT_TYPE'),
    ({'ownerId': 'u', 'updatedAt': T, 'groupId': ''}, 'EMPTY_GROUP_ID'),
    ({'ownerId': 'u', 'updatedAt': T, 'groupId': {}}, 'INVALID_GROUP_ID'),
])
def test_invalid_query_shape_has_no_migration_payload(data, issue):
    before = deepcopy(data)
    result = mod.plan_setlist(data, None, reviewed_owner='u', auth_status='ENABLED')
    assert result.action == mod.BLOCKED
    assert result.fields == {}
    assert issue in result.note
    assert data == before


@pytest.fixture
def run(monkeypatch, tmp_path):
    db = FakeFirestore()
    monkeypatch.setattr(mod, 'get_db', lambda project: db)
    monkeypatch.setattr(auth, 'get_user', lambda uid: auth.UserRecord({'localId': uid, 'disabled': False}))
    monkeypatch.setenv('GOOGLE_APPLICATION_CREDENTIALS', 'unused-by-the-fake')
    def invoke(rows=None, reviewed=None, apply=True, extra=()):
        for sid, data in (rows or {}).items():
            db.collection('setlists').document(sid).set(data)
        argv = ['migration', *(['--apply'] if apply else []), *extra]
        if reviewed is not None:
            path = tmp_path / 'owners.json'
            path.write_text(json.dumps(reviewed))
            argv += ['--reviewed-owners', str(path)]
        monkeypatch.setattr(sys, 'argv', argv)
        mod.main()
    return db, invoke


def test_removed_dangling_flag_refuses_without_mutating(run):
    db, invoke = run
    row = {'ownerId': 'u', 'groupId': 'ghost', 'items': ['keep']}
    with pytest.raises(SystemExit) as exc:
        invoke({'s': row}, extra=['--allow-dangling'])
    assert exc.value.code == 2
    assert db.docs == {'setlists/s': row}


@pytest.mark.parametrize('apply', [False, True])
@pytest.mark.parametrize('bad', [
    {'ownerId': None, 'updatedAt': T},
    {'ownerId': 'u', 'updatedAt': T, 'groupId': ''},
    {'ownerId': 'u', 'updatedAt': T, 'groupId': ['ghost']},
    {'ownerId': 'u', 'updatedAt': T, 'groupId': {'id': 'ghost'}},
    {'ownerId': 'u'},
    {'ownerId': 'u', 'updatedAt': T, 'groupId': 'ghost'},
    {'ownerId': 'u', 'updatedAt': T, 'shares': [{'kind': 'group', 'id': 'other'}]},
])
def test_whole_scan_blocks_without_any_partial_write(run, bad, apply):
    db, invoke = run
    rows = {'first': {'ownerId': 'u', 'updatedAt': T}, 'bad': bad}
    reviewed = {'first': 'u'}
    if bad.get('ownerId'):
        reviewed['bad'] = bad['ownerId']
    with pytest.raises(SystemExit, match='CUTOVER BLOCKED'):
        invoke(rows, reviewed, apply=apply)
    assert db.docs == {f'setlists/{sid}': data for sid, data in rows.items()}


@pytest.mark.parametrize('disabled,deleted', [(True, False), (False, True)])
def test_auth_check_blocks_even_reviewed_already_migrated_rows(run, monkeypatch, disabled, deleted):
    db, invoke = run
    def get_user(uid):
        if deleted:
            raise auth.UserNotFoundError('deleted')
        return auth.UserRecord({'localId': uid, 'disabled': disabled})
    monkeypatch.setattr(auth, 'get_user', get_user)
    row = {'ownerId': 'bad', 'updatedAt': T, 'shares': [], 'items': ['keep']}
    with pytest.raises(SystemExit, match='CUTOVER BLOCKED'):
        invoke({'s': row}, {'s': 'bad'})
    assert db.docs == {'setlists/s': row}


def test_auth_outage_aborts_before_any_write(run, monkeypatch):
    db, invoke = run
    def get_user(uid):
        if uid == 'second':
            raise RuntimeError('Auth unavailable')
        return auth.UserRecord({'localId': uid})
    monkeypatch.setattr(auth, 'get_user', get_user)
    rows = {uid: {'ownerId': uid, 'updatedAt': T} for uid in ['first', 'second']}
    with pytest.raises(RuntimeError, match='Auth unavailable'):
        invoke(rows, {'first': 'first', 'second': 'second'})
    assert db.docs == {f'setlists/{sid}': data for sid, data in rows.items()}


def test_legacy_live_owner_without_review_still_blocks(run):
    db, invoke = run
    row = {'ownerId': 'u', 'updatedAt': T}
    with pytest.raises(SystemExit, match='CUTOVER BLOCKED'):
        invoke({'s': row})
    assert db.docs == {'setlists/s': row}


def test_apply_exact_shapes_no_timestamp_bump_and_idempotent_rerun(run, capsys):
    db, invoke = run
    rows = {'existing': {'ownerId': 'u', 'updatedAt': T, 'items': ['keep']},
            'missing': {'updatedAt': T, 'items': ['also keep']}}
    reviews = {'existing': 'u', 'missing': 'chosen'}
    invoke(rows, reviews, apply=False)
    assert db.docs == {f'setlists/{sid}': data for sid, data in rows.items()}
    invoke(reviewed=reviews)
    assert db.docs == {
        'setlists/existing': {'ownerId': 'u', 'updatedAt': T, 'items': ['keep'], 'shares': []},
        'setlists/missing': {'ownerId': 'chosen', 'updatedAt': T, 'items': ['also keep'], 'shares': []},
    }
    before = deepcopy(db.docs)
    invoke(reviewed=reviews)
    assert db.docs == before
    assert '0 setlists updated, 2 already migrated' in capsys.readouterr().out


@pytest.mark.parametrize('sharing', [
    {'shares': []},
    {'shares': [{'kind': 'user', 'id': 'reader'}]},
    {'groupId': 'g', 'shares': [{'kind': 'group', 'id': 'g'},
                              {'kind': 'group', 'id': 'other'},
                              {'kind': 'user', 'id': 'reader'}]},
])
def test_resweep_preserves_native_shares_without_owner_review(run, sharing, capsys):
    db, invoke = run
    db.collection('groups').document('g').set(BAND)
    row = {'ownerId': 'u', 'updatedAt': T, 'items': ['keep'], **sharing}
    invoke({'s': row})
    assert db.docs['setlists/s'] == row
    assert 'SKIP' in capsys.readouterr().out


def test_resweep_still_checks_auth_without_review(run, monkeypatch):
    db, invoke = run
    monkeypatch.setattr(auth, 'get_user', lambda uid: auth.UserRecord({'localId': uid, 'disabled': True}))
    row = {'ownerId': 'u', 'updatedAt': T, 'shares': []}
    with pytest.raises(SystemExit, match='CUTOVER BLOCKED'):
        invoke({'s': row})
    assert db.docs == {'setlists/s': row}


def test_conflict_dry_run_explains_concrete_separate_repair(run, capsys):
    db, invoke = run
    db.collection('groups').document('g').set(BAND)
    row = {'ownerId': 'u', 'updatedAt': T, 'groupId': 'g',
           'shares': [{'kind': 'user', 'id': 'reader'}]}
    with pytest.raises(SystemExit, match='CUTOVER BLOCKED'):
        invoke({'s': row}, {'s': 'u'}, apply=False)
    report = capsys.readouterr().out
    assert 'first group share' in report
    assert 'preserve' in report.lower()
    assert 'separate' in report.lower()
    assert db.docs['setlists/s'] == row


@pytest.mark.parametrize('migrated', [False, True])
def test_explicit_null_timestamp_reported_without_blocking_or_rewriting(run, capsys, migrated):
    db, invoke = run
    row = {'ownerId': 'u', 'updatedAt': None, 'items': ['keep']}
    if migrated:
        row['shares'] = []
    invoke({'s': row}, None if migrated else {'s': 'u'})
    assert db.docs == {'setlists/s': {**row, 'shares': []}}
    assert 'NULL_UPDATED_AT' in capsys.readouterr().out


@pytest.mark.parametrize('timestamp', [{}, {'updatedAt': None}])
def test_dry_run_reports_all_row_defects_together(run, capsys, timestamp):
    db, invoke = run
    row = {'groupId': 'ghost', 'shares': [{'kind': 'user', 'id': 'reader'}], **timestamp}
    with pytest.raises(SystemExit, match='CUTOVER BLOCKED'):
        invoke({'s': row}, apply=False)
    report = capsys.readouterr().out
    for defect in ['MISSING_OR_INVALID_OWNER', 'OWNER_REVIEW_REQUIRED',
                   'DANGLING', 'CONFLICT', 'first group share',
                   'NULL_UPDATED_AT' if timestamp else 'MISSING_UPDATED_AT']:
        assert defect in report
    assert 'was=[user:reader]' in report
    assert db.docs == {'setlists/s': row}


def test_dry_run_reports_cap_invalid_entry_and_mirror_in_same_row(run, capsys):
    db, invoke = run
    row = {'ownerId': 'u', 'updatedAt': T, 'groupId': 'ghost',
           'shares': [{'kind': 'user', 'id': str(i)} for i in range(5)] + [42]}
    with pytest.raises(SystemExit, match='CUTOVER BLOCKED'):
        invoke({'s': row}, {'s': 'u'}, apply=False)
    report = capsys.readouterr().out
    for defect in ['at most 5 shares', 'invalid share entry', 'mirror', 'DANGLING']:
        assert defect in report
    assert db.docs == {'setlists/s': row}
