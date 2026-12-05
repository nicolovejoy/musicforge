"""delete_derived_charts contracts: with no flag nothing is deleted and the
count is printed after the project id; --apply deletes every derivedCharts doc
in batches and reports 0 left; other collections are untouched; --project is
required."""
import io
import sys
from copy import deepcopy
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fake_firestore import FakeFirestore  # noqa: E402
from tools import delete_derived_charts as mod  # noqa: E402


def make_db(n=3):
    db = FakeFirestore()
    db.docs = {f'derivedCharts/d{i}': {'title': f'Song {i}'} for i in range(n)}
    db.docs['publishedSongs/p1'] = {'title': 'All of Me'}
    db.docs['derivedChartsOld/x'] = {'title': 'Not the collection'}
    return db


def run(argv, db):
    out = io.StringIO()
    code = mod.main(argv, db=db, out=out)
    return code, out.getvalue()


def derived_paths(db):
    return [p for p in db.docs if p.startswith('derivedCharts/')]


def test_no_flag_is_a_dry_run_that_deletes_nothing_and_prints_the_count():
    db = make_db(3)
    before = deepcopy(db.docs)
    code, out = run(['--project', 'demo-project'], db)
    assert code == 0
    assert db.docs == before
    lines = out.splitlines()
    assert lines[0] == 'project: demo-project'
    assert 'derivedCharts: 3 documents' in out
    assert 'DRY RUN' in out


def test_apply_deletes_all_in_batches_and_reports_none_left():
    db = make_db(450)  # more than one batch of 400
    code, out = run(['--project', 'demo-project', '--apply'], db)
    assert code == 0
    assert derived_paths(db) == []
    assert 'deleted 450' in out
    assert 'left 0' in out
    assert out.splitlines()[0] == 'project: demo-project'


def test_apply_touches_only_the_derived_charts_collection():
    db = make_db(2)
    run(['--project', 'demo-project', '--apply'], db)
    assert db.docs == {
        'publishedSongs/p1': {'title': 'All of Me'},
        'derivedChartsOld/x': {'title': 'Not the collection'},
    }


def test_apply_on_an_empty_collection_deletes_nothing():
    db = make_db(0)
    code, out = run(['--project', 'demo-project', '--apply'], db)
    assert code == 0
    assert 'deleted 0' in out and 'left 0' in out


def test_missing_project_exits_non_zero_and_touches_nothing():
    db = make_db(3)
    before = deepcopy(db.docs)
    with pytest.raises(SystemExit) as exc:
        run(['--apply'], db)
    assert exc.value.code != 0
    assert db.docs == before
