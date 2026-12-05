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
    db.project = 'demo-project'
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


# --- The project: refused when empty, checked against the client ---------

def with_project(db, project='demo-project'):
    db.project = project
    return db


class ReadTrap:
    """A client that fails the test if anything reads through it."""
    def __init__(self, project):
        self.project = project
        self.reads = 0

    def collection(self, name):
        self.reads += 1
        raise AssertionError('read before the project was checked')

    def batch(self):
        raise AssertionError('write before the project was checked')


@pytest.mark.parametrize('project', ['', '  '])
def test_empty_or_blank_project_exits_non_zero_and_touches_nothing(project, monkeypatch):
    called = []
    monkeypatch.setattr(mod, 'get_db', lambda p: called.append(p))
    db = ReadTrap('demo-project')
    with pytest.raises(SystemExit) as exc:
        run(['--project', project, '--apply'], db)
    assert exc.value.code != 0
    assert db.reads == 0
    assert called == []


def test_a_client_on_another_project_raises_before_any_read():
    db = ReadTrap('other-project')
    with pytest.raises(RuntimeError, match='other-project'):
        run(['--project', 'demo-project', '--apply'], db)
    assert db.reads == 0


def test_check_project_raises_on_a_mismatch_and_passes_on_a_match():
    with pytest.raises(RuntimeError):
        mod.check_project(ReadTrap('demo-projectx'), 'demo-project')
    with pytest.raises(RuntimeError):
        mod.check_project(object(), 'demo-project')
    mod.check_project(ReadTrap('demo-project'), 'demo-project')


def test_the_project_line_is_read_from_the_client():
    class Client(FakeFirestore):
        @property
        def project(self):
            return 'demo-project'
    db = Client()
    code, out = run(['--project', 'demo-project'], db)
    assert code == 0
    assert out.splitlines()[0] == 'project: demo-project'


def test_get_db_builds_a_named_app_for_the_project_and_never_reuses_the_default(monkeypatch):
    import firebase_admin
    from firebase_admin import firestore as ff
    made = {}

    class App:
        def __init__(self, name, options):
            self.name, self.options = name, options

    def fake_get_app(name='[DEFAULT]'):
        if name in made:
            return made[name]
        raise ValueError(name)

    def fake_initialize_app(credential=None, options=None, name='[DEFAULT]'):
        assert name != '[DEFAULT]'
        made[name] = App(name, options)
        return made[name]

    def fake_client(app=None):
        assert app is not None, 'client built from the default app'
        return ReadTrap(app.options['projectId'])

    monkeypatch.setattr(firebase_admin, 'get_app', fake_get_app)
    monkeypatch.setattr(firebase_admin, 'initialize_app', fake_initialize_app)
    monkeypatch.setattr(ff, 'client', fake_client)

    db = mod.get_db('demo-project')
    assert db.project == 'demo-project'
    db2 = mod.get_db('demo-project')
    assert db2.project == 'demo-project'
    assert len(made) == 1
    other = mod.get_db('other-project')
    assert other.project == 'other-project'
    assert len(made) == 2


def test_get_db_raises_when_the_client_is_for_another_project(monkeypatch):
    import firebase_admin
    from firebase_admin import firestore as ff

    class App:
        name = 'x'
        options = {'projectId': 'demo-project'}

    monkeypatch.setattr(firebase_admin, 'get_app', lambda name='[DEFAULT]': App())
    monkeypatch.setattr(ff, 'client', lambda app=None: ReadTrap('fallback-project'))
    with pytest.raises(RuntimeError, match='fallback-project'):
        mod.get_db('demo-project')


# --- Failure paths ---------------------------------------------------------

class NoOpBatchDb(FakeFirestore):
    """Every batch commit returns and deletes nothing."""
    class _NoOp:
        def delete(self, ref): pass
        def commit(self, retry=None, timeout=None): pass

    def batch(self):
        return self._NoOp()


class FailingBatchDb(FakeFirestore):
    """The batch commit number `fail_on` (1-based) raises."""
    def __init__(self, fail_on):
        super().__init__()
        self.fail_on = fail_on
        self.commits = 0

    def batch(self):
        real = super().batch()
        outer = self

        class _B:
            def delete(self, ref): real.delete(ref)
            def commit(self, retry=None, timeout=None):
                outer.commits += 1
                if outer.commits == outer.fail_on:
                    raise RuntimeError('commit refused')
                real.commit()
        return _B()


def fill(db, n):
    db.docs.update({f'derivedCharts/d{i}': {'title': f'Song {i}'} for i in range(n)})
    return with_project(db)


def test_a_commit_that_deletes_nothing_exits_non_zero_and_prints_the_count_left():
    db = fill(NoOpBatchDb(), 3)
    code, out = run(['--project', 'demo-project', '--apply'], db)
    assert code != 0
    assert 'left 3' in out
    assert 'left 0' not in out
    assert 'APPLIED' not in out


def test_a_commit_that_raises_exits_non_zero_with_no_success_line():
    db = fill(FailingBatchDb(fail_on=1), 3)
    code, out = run(['--project', 'demo-project', '--apply'], db)
    assert code != 0
    assert 'APPLIED' not in out
    assert 'commit refused' in out
    assert 'deleted 0 before the failure' in out


def test_a_second_batch_failing_says_how_many_were_deleted_before_it():
    db = fill(FailingBatchDb(fail_on=2), 450)
    code, out = run(['--project', 'demo-project', '--apply'], db)
    assert code != 0
    assert 'APPLIED' not in out
    assert 'deleted 400 before the failure' in out
    assert len(derived_paths(db)) == 50


# --- The emulator ----------------------------------------------------------

def test_the_emulator_is_named_on_its_own_line_next_to_the_project(monkeypatch):
    monkeypatch.setenv('FIRESTORE_EMULATOR_HOST', 'localhost:8080')
    code, out = run(['--project', 'demo-project'], with_project(make_db(1)))
    assert code == 0
    lines = out.splitlines()
    assert lines[0] == 'project: demo-project'
    assert lines[1].startswith('emulator: FIRESTORE_EMULATOR_HOST=localhost:8080')


def test_no_emulator_line_without_the_variable(monkeypatch):
    monkeypatch.delenv('FIRESTORE_EMULATOR_HOST', raising=False)
    code, out = run(['--project', 'demo-project'], with_project(make_db(1)))
    assert 'emulator' not in out
