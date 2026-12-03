"""seed_publishers contracts (bundle redesign, #680 deploy order step 2): dry
run writes nothing, apply writes exactly the three fields a client claim
writes, a held slug is never taken over without --overwrite, an owner must be
a real account in the target project and may hold one slug, and any refusal
stops every write."""
import argparse
import io
import sys
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path

import pytest
from google.api_core.exceptions import AlreadyExists

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fake_firestore import FakeFirestore  # noqa: E402
from tools import seed_publishers as mod  # noqa: E402

T = datetime(2026, 10, 4, tzinfo=timezone.utc)
ERIC, NICO, STRANGER = 'uid-eric', 'uid-nico', 'uid-stranger'

# What the Auth lookup returns per uid; a uid missing here has no account.
ACCOUNTS = {
    ERIC: {'displayName': None, 'who': '(no name) [apple.com]'},
    NICO: {'displayName': 'Nico L', 'who': 'Nico L [google.com]'},
    STRANGER: {'displayName': 'Someone', 'who': 'Someone [google.com]'},
}


def claim(uid, name):
    return {'uid': uid, 'displayName': name, 'claimedAt': T}


def run(db, owners=(), reserved=(), **kw):
    out = io.StringIO()
    kw.setdefault('lookup', ACCOUNTS.get)
    rows = mod.run(db, list(owners), list(reserved), now=T, out=out, **kw)
    return rows, out.getvalue()


def actions(rows):
    return {slug: action for slug, action, _uid, _body in rows}


SEED = dict(owners=[('eric', ERIC), ('nico', NICO)], reserved=['musicforge'])


def test_dry_run_plans_a_create_per_slug_and_writes_nothing():
    db = FakeFirestore()
    rows, out = run(db, **SEED)
    assert actions(rows) == {'eric': mod.CREATE, 'nico': mod.CREATE, 'musicforge': mod.CREATE}
    assert db.docs == {}
    assert 'DRY-RUN: 3 docs to write' in out


def test_dry_run_names_the_account_behind_each_uid():
    _rows, out = run(FakeFirestore(), **SEED)
    assert 'Nico L [google.com]' in out
    assert '(no name) [apple.com]' in out


def test_apply_writes_exactly_the_fields_a_client_claim_writes():
    db = FakeFirestore()
    run(db, apply=True, **SEED)
    assert db.docs == {
        'publishers/eric': claim(ERIC, 'eric'),  # no account name: falls back to the slug
        'publishers/nico': claim(NICO, 'Nico L'),
        'publishers/musicforge': claim(mod.RESERVED_UID, 'musicforge'),
    }


def test_display_name_overrides_the_account_name():
    db = FakeFirestore()
    run(db, owners=[('eric', ERIC)], reserved=['musicforge'], apply=True,
        display_names={'eric': 'Eric', 'musicforge': 'MusicForge'})
    assert db.docs['publishers/eric']['displayName'] == 'Eric'
    assert db.docs['publishers/musicforge']['displayName'] == 'MusicForge'


def test_a_second_run_skips_what_is_already_seeded():
    db = FakeFirestore()
    run(db, apply=True, **SEED)
    before = deepcopy(db.docs)
    rows, out = run(db, apply=True, **SEED)
    assert set(actions(rows).values()) == {mod.SKIP_EXISTS}
    assert db.docs == before
    assert 'APPLY: 0 docs written' in out


def test_a_slug_held_by_another_account_is_taken_and_stops_every_write():
    db = FakeFirestore()
    db.docs = {'publishers/eric': claim(STRANGER, 'Someone')}
    before = deepcopy(db.docs)
    rows, out = run(db, apply=True, **SEED)
    assert actions(rows)['eric'] == mod.TAKEN
    assert db.docs == before
    assert 'nothing written' in out
    assert 'Someone [google.com]' in out  # who holds it today


def test_overwrite_replaces_a_slug_held_by_another_account():
    db = FakeFirestore()
    db.docs = {'publishers/eric': claim(STRANGER, 'Someone')}
    rows, _out = run(db, owners=[('eric', ERIC)], overwrite=True, apply=True)
    assert actions(rows) == {'eric': mod.OVERWRITE}
    assert db.docs == {'publishers/eric': claim(ERIC, 'eric')}


def test_an_owner_uid_with_no_account_in_this_project_is_refused():
    db = FakeFirestore()
    rows, out = run(db, owners=[('nico', 'uid-from-the-other-project')], reserved=['musicforge'], apply=True)
    assert actions(rows)['nico'] == mod.REFUSE_NO_ACCOUNT
    assert db.docs == {}
    assert 'nothing written' in out


def test_an_account_that_already_holds_a_slug_is_refused_a_second():
    db = FakeFirestore()
    db.docs = {'publishers/eric': claim(ERIC, 'Eric')}
    before = deepcopy(db.docs)
    rows, _out = run(db, owners=[('eb', ERIC)], apply=True)
    assert actions(rows) == {'eb': mod.REFUSE_HAS_SLUG}
    assert db.docs == before


def test_one_uid_for_two_slugs_in_one_run_is_refused():
    db = FakeFirestore()
    rows, _out = run(db, owners=[('eric', ERIC), ('eb', ERIC)], apply=True)
    assert actions(rows) == {'eric': mod.REFUSE_HAS_SLUG, 'eb': mod.REFUSE_HAS_SLUG}
    assert db.docs == {}


def test_an_account_moves_to_a_new_slug_when_the_old_one_is_reserved_in_the_same_run():
    db = FakeFirestore()
    db.docs = {'publishers/eric': claim(ERIC, 'Eric')}
    rows, _out = run(db, owners=[('eb', ERIC)], reserved=['eric'], overwrite=True, apply=True,
                     display_names={'eb': 'Eric'})
    assert actions(rows) == {'eb': mod.CREATE, 'eric': mod.OVERWRITE}
    assert db.docs == {
        'publishers/eb': claim(ERIC, 'Eric'),
        'publishers/eric': claim(mod.RESERVED_UID, 'eric'),
    }


def test_a_slug_named_twice_is_an_error():
    with pytest.raises(ValueError, match='eric'):
        run(FakeFirestore(), owners=[('eric', ERIC)], reserved=['eric'])


def test_a_display_name_for_a_slug_not_being_seeded_is_an_error():
    with pytest.raises(ValueError, match='erik'):
        run(FakeFirestore(), owners=[('eric', ERIC)], display_names={'erik': 'Eric'})


def test_a_create_never_clobbers_a_claim_made_after_the_plan_was_read():
    db = FakeFirestore()
    rows, _notes = mod.plan_rows(db, [('eric', ERIC)], [], lookup=ACCOUNTS.get, now=T)
    db.docs['publishers/eric'] = claim(STRANGER, 'Someone')  # a client claims it in between
    with pytest.raises(AlreadyExists):
        mod.execute(db, rows)
    assert db.docs == {'publishers/eric': claim(STRANGER, 'Someone')}


def test_parse_owner_splits_slug_and_uid():
    assert mod.parse_owner('eric=g4BfZQ') == ('eric', 'g4BfZQ')


@pytest.mark.parametrize('spec', ['eric', 'eric=', 'Eric=uid', '-eric=uid', 'a' * 33 + '=uid'])
def test_parse_owner_rejects_a_bad_spec(spec):
    with pytest.raises(argparse.ArgumentTypeError):
        mod.parse_owner(spec)


@pytest.mark.parametrize('slug', ['Eric', 'eric!', '', '-eric', 'a' * 33])
def test_parse_slug_rejects_what_the_rules_grammar_rejects(slug):
    with pytest.raises(argparse.ArgumentTypeError):
        mod.parse_slug(slug)


@pytest.mark.parametrize('slug', ['eric', 'eb', '7th-ave', 'a' * 32])
def test_parse_slug_accepts_the_rules_grammar(slug):
    assert mod.parse_slug(slug) == slug


def test_parse_display_name_rejects_a_name_over_the_rules_cap():
    assert mod.parse_display_name('eric=Eric B') == ('eric', 'Eric B')
    with pytest.raises(argparse.ArgumentTypeError):
        mod.parse_display_name('eric=' + 'x' * 101)
