"""sync_catalog contracts: dry run by default, refusals before any write
(truncated catalog.db, no registry files, no Include version), a claim held by
another run is not reported as synced, and a read-back after --apply decides
the exit code."""
import hashlib
import io
import json
import sqlite3
import subprocess
import sys
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO))
import build_catalog  # noqa: E402
import db as _db  # noqa: E402
from fake_firestore import FakeFirestore  # noqa: E402
from tools import sync_catalog as mod  # noqa: E402

TITLES = ['All of Me', 'Body and Soul', 'Cherokee']


@pytest.fixture
def world(tmp_path):
    db_path = tmp_path / 'catalog.db'
    conn = build_catalog.create_database(db_path)
    for t in TITLES:
        build_catalog.insert_song(conn, {'title': t, 'default_key': 'c'})
    conn.execute("INSERT INTO metadata (key, value) VALUES ('providers', ?)",
                 (json.dumps({'standard': {'id': 'standard', 'name': 'Eric Royer', 'includeVersion': 'abc123'}}),))
    conn.execute("INSERT INTO metadata (key, value) VALUES ('built_at', '2026-11-09T16:51:00')")
    conn.commit(); conn.close()
    wrappers = tmp_path / 'Wrappers'
    wrappers.mkdir()
    (wrappers / 'options.json').write_text('[{"name": "noIntro", "type": "toggle", "description": "Skip the intro"}]')
    (wrappers / 'choices.json').write_text('[]')
    saved = {n: getattr(_db, n) for n in dir(_db) if n.startswith('_has_') or n == '_db_path'}
    yield SimpleNamespace(fs=FakeFirestore(), db_path=db_path, wrappers=wrappers,
                          hash=hashlib.md5(db_path.read_bytes()).hexdigest())
    for n, v in saved.items():
        setattr(_db, n, v)


def go(world, **kw):
    out = io.StringIO()
    args = dict(project='demo-musicforge', db_path=world.db_path, wrappers_dir=world.wrappers, min_rows=3, out=out)
    args.update(kw)
    return mod.run(world.fs, **args), out.getvalue()


def test_the_default_is_a_dry_run(world):
    assert mod.parse_args(['--project', 'p', '--db', 'c.db', '--wrappers', 'w']).apply is False
    code, text = go(world)
    assert code == 0 and world.fs.docs == {}
    assert text.startswith('DRY-RUN: demo-musicforge')
    assert 'rows: 3 to create, 0 to update, 0 unchanged, 0 duplicates to prune, 0 to remove' in text
    assert 'meta: catalogMeta/current would be written' in text
    assert 're-run with --apply' in text


def test_apply_writes_rows_and_meta_and_reads_back(world):
    code, text = go(world, apply=True)
    assert code == 0
    assert sorted(d['title'] for p, d in world.fs.docs.items() if p.startswith('publishedSongs/')) == TITLES
    assert world.fs.docs['catalogMeta/current']['catalogDbHash'] == world.hash
    assert 'rows: 3 created, 0 updated, 0 unchanged, 0 duplicates pruned, 0 removed' in text
    assert 'read-back passed: 3 synced rows, no duplicate public titles, meta hash matches' in text


def test_a_second_apply_writes_nothing_and_passes(world):
    go(world, apply=True)
    before = deepcopy(world.fs.docs)
    code, text = go(world, apply=True)
    assert code == 0 and world.fs.docs == before
    assert 'rows: already synced for this catalog.db, nothing to write' in text
    assert 'meta: catalogMeta/current up to date' in text


def test_too_few_rows_is_refused_before_any_write(world):
    world.fs.docs['publishedSongs/keep'] = {'title': 'Keep', 'syncedFrom': 'catalog.db', 'audiences': ['public']}
    before = deepcopy(world.fs.docs)
    code, text = go(world, apply=True, min_rows=100)
    assert code == 2 and world.fs.docs == before
    assert 'refused: catalog.db holds 3 rows, fewer than --min-rows 100' in text


def test_a_wrappers_dir_without_the_registry_is_refused(world):
    (world.wrappers / 'options.json').unlink()
    code, text = go(world, apply=True)
    assert code == 2 and world.fs.docs == {}
    assert 'refused: no usable options.json and choices.json' in text


def test_a_missing_db_file_is_refused(world):
    code, text = go(world, apply=True, db_path=world.db_path.with_name('nope.db'))
    assert code == 2 and world.fs.docs == {}


def test_a_file_that_is_not_a_catalog_is_refused(world):
    world.db_path.write_bytes(b'not a sqlite file, a download that stopped early')
    code, text = go(world, apply=True)
    assert code == 2 and world.fs.docs == {}
    assert 'refused: catalog.db is not a readable catalog' in text


def test_a_catalog_without_providers_is_refused(world):
    conn = sqlite3.connect(world.db_path)
    conn.execute("DELETE FROM metadata WHERE key = 'providers'")
    conn.commit(); conn.close()
    code, text = go(world, apply=True)
    assert code == 2 and world.fs.docs == {}
    assert 'refused: catalogMeta: providers is empty' in text


def test_read_back_fails_on_a_duplicate_public_title(world):
    world.fs.docs['publishedSongs/songforge'] = {'title': 'Cherokee', 'format': 'barstock', 'audiences': ['public']}
    code, text = go(world, apply=True)
    assert code == 1
    assert 'read-back FAILED' in text and 'Cherokee' in text


def test_a_fresh_claim_held_by_another_run_is_not_reported_as_synced(world):
    world.fs.docs['_metadata/catalogSync'] = {'syncingHash': world.hash, 'claimedAt': datetime.now(timezone.utc)}
    code, text = go(world, apply=True)
    assert code == 1
    assert 'claimed by another run' in text
    assert 'catalogMeta/current' not in world.fs.docs


def test_read_back_checks_the_meta_hash(world):
    go(world, apply=True)
    world.fs.docs['catalogMeta/current']['catalogDbHash'] = 'stale'
    assert mod.read_back(world.fs, expected_rows=3, min_rows=3, db_hash=world.hash) != []
    assert mod.read_back(world.fs, expected_rows=3, min_rows=3, db_hash='stale') == []


def _drop_titles(world, *titles):
    conn = sqlite3.connect(world.db_path)
    for t in titles:
        conn.execute('DELETE FROM songs WHERE title = ?', (t,))
    conn.commit(); conn.close()


@pytest.mark.parametrize('floor', ['0', '-5'])
def test_a_min_rows_below_one_is_a_usage_error_and_nothing_is_touched(world, monkeypatch, floor):
    monkeypatch.setattr(mod, 'get_client', lambda project: world.fs)
    called = []
    monkeypatch.setattr(mod, 'run', lambda *a, **k: called.append(1) or 0)
    with pytest.raises(SystemExit) as exc:
        mod.main(['--project', 'p', '--db', str(world.db_path), '--wrappers', str(world.wrappers),
                  '--apply', '--min-rows', floor])
    assert exc.value.code == 2
    assert called == [] and world.fs.docs == {}


def test_a_max_removed_below_zero_is_a_usage_error(world, monkeypatch):
    monkeypatch.setattr(mod, 'get_client', lambda project: world.fs)
    with pytest.raises(SystemExit) as exc:
        mod.main(['--project', 'p', '--db', str(world.db_path), '--wrappers', str(world.wrappers),
                  '--apply', '--max-removed', '-1'])
    assert exc.value.code == 2
    assert world.fs.docs == {}


def test_max_removed_defaults_to_25():
    assert mod.parse_args(['--project', 'p', '--db', 'c.db', '--wrappers', 'w']).max_removed == 25


def test_an_apply_that_removes_more_than_the_cap_is_refused_before_any_write(world):
    go(world, apply=True)
    _drop_titles(world, 'Body and Soul', 'Cherokee')
    before = deepcopy(world.fs.docs)
    code, text = go(world, apply=True, min_rows=1, max_removed=1)
    assert code == 2 and world.fs.docs == before
    assert ('refused: this run would remove 2 synced charts, more than --max-removed 1. '
            'Check catalog.db; raise --max-removed only if the removal is intended.') in text


def test_the_same_apply_with_the_cap_raised_succeeds(world):
    go(world, apply=True)
    _drop_titles(world, 'Body and Soul', 'Cherokee')
    code, text = go(world, apply=True, min_rows=1, max_removed=2)
    assert code == 0
    assert sorted(d['title'] for p, d in world.fs.docs.items() if p.startswith('publishedSongs/')) == ['All of Me']
    assert '2 removed' in text


def test_a_removal_at_exactly_the_cap_is_allowed(world):
    go(world, apply=True)
    _drop_titles(world, 'Cherokee')
    code, text = go(world, apply=True, min_rows=1, max_removed=1)
    assert code == 0
    assert 'refused' not in text
    assert sorted(d['title'] for p, d in world.fs.docs.items() if p.startswith('publishedSongs/')) == \
        ['All of Me', 'Body and Soul']


def test_a_dry_run_over_the_cap_warns_writes_nothing_and_exits_0(world):
    go(world, apply=True)
    _drop_titles(world, 'Body and Soul', 'Cherokee')
    before = deepcopy(world.fs.docs)
    code, text = go(world, min_rows=1, max_removed=1)
    assert code == 0 and world.fs.docs == before
    assert '2 to remove' in text
    assert '--apply would be refused: 2 synced charts to remove, more than --max-removed 1' in text


def _after_the_real_write(monkeypatch, then):
    """Run the real sync, then `then(client)` after a non-dry write: a stand-in
    for another writer landing between the sync and the read-back."""
    real_sync = mod.sync_catalog_to_firestore

    def wrapped(client, db_path, catalog, *, dry_run=False):
        result = real_sync(client, db_path, catalog, dry_run=dry_run)
        if not dry_run:
            then(client)
        return result

    monkeypatch.setattr(mod, 'sync_catalog_to_firestore', wrapped)


def test_read_back_fails_when_the_synced_count_differs_from_the_catalog(world, monkeypatch):
    def add_one(client):
        client.docs['publishedSongs/late'] = {'title': 'Late', 'syncedFrom': 'catalog.db', 'audiences': []}

    _after_the_real_write(monkeypatch, add_one)
    code, text = go(world, apply=True)
    assert code == 1
    assert "read-back FAILED: 4 docs have syncedFrom 'catalog.db', catalog.db has 3 rows" in text


def test_read_back_fails_when_the_synced_count_is_below_min_rows(world, monkeypatch):
    def delete_one(client):
        del client.docs[next(p for p in client.docs if p.startswith('publishedSongs/'))]

    _after_the_real_write(monkeypatch, delete_one)
    code, text = go(world, apply=True)
    assert code == 1
    assert 'read-back FAILED: 2 synced docs, fewer than --min-rows 3' in text


def test_imports_without_flask_or_the_aws_sdk():
    code = ("import sys; sys.modules['boto3'] = None; sys.modules['botocore'] = None; "
            "sys.modules['flask'] = None; from tools import sync_catalog")
    result = subprocess.run([sys.executable, '-c', code], cwd=REPO, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr[-2000:]
