"""tools/build_core_forms.py: compile every Core, write one form file per Core and a report.

Each test builds a small catalog.db and a fake chart repo in tmp_path and passes
a fake `run` that writes a recorded log from tools/fixtures/core-form where a
real compile would write `<output name>.form.tsv` (or misbehaves). Only the
last test runs LilyPond.
"""
import errno
import hashlib
import json
import re
import shutil
import sqlite3
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

TOOLS = Path(__file__).resolve().parent
REPO = TOOLS.parent
sys.path.insert(0, str(REPO))
sys.path.insert(0, str(TOOLS))
import build_catalog  # noqa: E402
import build_core_forms as mod  # noqa: E402

FIXTURES = TOOLS / 'fixtures' / 'core-form'
MAN_I_LOVE = (FIXTURES / 'manilove.form.tsv').read_text()
CORE = REPO / 'lilypond-data' / 'Core' / 'The Man I Love - Ly Core - Eb.ly'

CORE_A = b'% Song A\n{ c4 d e f }\n'
CORE_B = b'% Song B\n{ g4 a b c }\n'
CORE_C = b'% Song C\n\\refrainLeadingEighth = ##t\n{ e4 f g a }\n'

UNNAMED = '1\tchord\t4/1\tStdChords\t1/1\t0.0.0 0.1.0 0.6.0\t- - -\t0 0 0'
SOLOS = '1\ttext-mark\t4/1\t\t1\tSolos on A'
DS = '1\ttext-mark\t4/1\t\t-1\tD.S. al Coda'


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def with_lines(log: str, *lines: str) -> str:
    """The log with extra lines put before its final `end` line."""
    head, end = log.rstrip('\n').rsplit('\n', 1)
    return '\n'.join([head, *lines, end]) + '\n'


def add_row(db_path: Path, *, source: str = 'standard', **song):
    conn = sqlite3.connect(db_path)
    build_catalog.insert_song(conn, {'default_key': 'c', **song}, source=source)
    conn.commit()
    conn.close()


def make_repo(tmp_path, cores):
    repo = tmp_path / 'lilypond-data'
    (repo / 'Core').mkdir(parents=True)
    (repo / 'Include').mkdir()
    (repo / 'Include' / 'utilities.ily').write_bytes(b'% utilities\n')
    for name, data in cores.items():
        (repo / 'Core' / name).write_bytes(data)
    return repo


def make_db(tmp_path, repo, rows):
    db = tmp_path / 'catalog.db'
    conn = build_catalog.create_database(db)
    conn.commit()
    conn.close()
    for row in rows:
        add_row(db, **row)
    version = build_catalog.compute_include_version(repo / 'Include')
    conn = sqlite3.connect(db)
    conn.execute("INSERT INTO metadata (key, value) VALUES ('providers', ?)",
                 (json.dumps({'standard': {'id': 'standard', 'includeVersion': version}}),))
    conn.commit()
    conn.close()
    return db, version


def eric_row(title, core_name, data, **extra):
    return {'title': title, 'core_files': [core_name], 'chart_id': f'neonscribe/{title.lower()}',
            'chart_sha256': sha(data), **extra}


class FakeRun:
    """Stands in for subprocess.run. `logs` maps a Core file name to the log
    text (or bytes) to write, or to 'timeout', 'exit-1', 'no-log' or an
    exception to raise; any other Core gets The Man I Love's recorded log."""

    def __init__(self, logs=None):
        self.logs = logs or {}
        self.calls = []

    def __call__(self, cmd, *, cwd, timeout, **kwargs):
        wrapper = (Path(cwd) / cmd[-1]).read_text()
        core = re.search(r'\\include "\.\./Core/(.*)"', wrapper).group(1)
        self.calls.append(SimpleNamespace(cmd=cmd, cwd=Path(cwd), wrapper=wrapper, core=core))
        behaviour = self.logs.get(core, MAN_I_LOVE)
        if isinstance(behaviour, Exception):
            raise behaviour
        if behaviour == 'timeout':
            raise subprocess.TimeoutExpired(cmd, timeout)
        if behaviour == 'exit-1':
            return subprocess.CompletedProcess(cmd, 1, '', 'error: syntax error')
        if behaviour != 'no-log':
            log = Path(cwd) / f"{cmd[cmd.index('-o') + 1]}.form.tsv"
            if isinstance(behaviour, bytes):
                log.write_bytes(behaviour)
            else:
                log.write_text(behaviour)
        return subprocess.CompletedProcess(cmd, 0, '', '')


@pytest.fixture(autouse=True)
def lilypond_on_path(monkeypatch):
    real = shutil.which
    monkeypatch.setattr(shutil, 'which',
                        lambda name, *a, **k: '/fake/bin/lilypond' if name == 'lilypond' else real(name, *a, **k))


@pytest.fixture
def two(tmp_path):
    cores = {'Song A - C.ly': CORE_A, 'Song B - C.ly': CORE_B}
    repo = make_repo(tmp_path, cores)
    db, version = make_db(tmp_path, repo, [eric_row('SongA', 'Song A - C.ly', CORE_A),
                                           eric_row('SongB', 'Song B - C.ly', CORE_B)])
    return SimpleNamespace(repo=repo, db=db, out=tmp_path / 'out', version=version, tmp=tmp_path)


def cli(f, run, *extra, min_forms='1'):
    return mod.main(['--db', str(f.db), '--repo', str(f.repo), '--out', str(f.out),
                     '--min-forms', min_forms, '--jobs', '2', *extra], run=run)


def report(f):
    return json.loads((f.out / 'report.json').read_text())


def forms_dir(f):
    return f.out / 'json' / 'neonscribe' / 'forms' / 'v1'


def test_writes_one_file_per_distinct_hash_under_the_v1_path(two):
    assert cli(two, FakeRun()) == 0
    files = sorted(p.name for p in forms_dir(two).iterdir())
    assert files == sorted([f'{sha(CORE_A)}.json', f'{sha(CORE_B)}.json'])
    form = json.loads((forms_dir(two) / f'{sha(CORE_A)}.json').read_text())
    assert form['schema'] == 1 and form['builder'] == 'core-form@1'
    assert form['coreSha256'] == sha(CORE_A) and form['includeVersion'] == two.version
    assert form['title'] == 'SongA' and len(form['measures']) == 32
    r = report(two)
    assert (r['cores'], r['built'], r['resolved'], r['failed']) == (2, 2, 2, [])
    assert r['includeVersion'] == two.version


def test_the_catalog_time_and_tempo_reach_the_file(tmp_path):
    repo = make_repo(tmp_path, {'Song A - C.ly': CORE_A})
    db, _ = make_db(tmp_path, repo, [eric_row('SongA', 'Song A - C.ly', CORE_A,
                                              time_signature='4/4', tempo_bpm=110)])
    f = SimpleNamespace(repo=repo, db=db, out=tmp_path / 'out')
    assert cli(f, FakeRun()) == 0
    form = json.loads((forms_dir(f) / f'{sha(CORE_A)}.json').read_text())
    assert (form['time'], form['tempoBpm'], form['midiLeadIn']) == ('4/4', 110, '0')


def test_a_leading_eighth_core_gets_a_lead_in(tmp_path):
    repo = make_repo(tmp_path, {'Song C - C.ly': CORE_C})
    db, _ = make_db(tmp_path, repo, [eric_row('SongC', 'Song C - C.ly', CORE_C)])
    f = SimpleNamespace(repo=repo, db=db, out=tmp_path / 'out')
    assert cli(f, FakeRun()) == 0
    form = json.loads((forms_dir(f) / f'{sha(CORE_C)}.json').read_text())
    assert form['midiLeadIn'] == '1/8'


def test_keep_weird_accidentals_in_a_core_keeps_its_c_flat_roots(tmp_path):
    core_w = b'% Song W\nkeepWeirdAccidentals = ##t\n{ c4 d e f }\n'
    cb7 = '1\tchord\t4/1\tStdChords\t1/1\t0.0.-1/2 0.2.-1/2 0.4.-1/2 0.6.-1\t- - - -\t0 0 0 0'
    log = with_lines(MAN_I_LOVE, cb7)
    repo = make_repo(tmp_path, {'Song A - C.ly': CORE_A, 'Song W - C.ly': core_w})
    db, _ = make_db(tmp_path, repo, [eric_row('SongA', 'Song A - C.ly', CORE_A),
                                     eric_row('SongW', 'Song W - C.ly', core_w)])
    f = SimpleNamespace(repo=repo, db=db, out=tmp_path / 'out')
    assert cli(f, FakeRun({'Song A - C.ly': log, 'Song W - C.ly': log})) == 0

    def roots(data):
        form = json.loads((forms_dir(f) / f'{sha(data)}.json').read_text())
        return [h['root'] for h in form['measures'][4]['harmony'] if h['pitches'][0] == 'Cb']
    assert roots(CORE_A) == ['B'] and roots(core_w) == ['Cb']


def test_two_rows_on_one_core_compile_once(tmp_path):
    repo = make_repo(tmp_path, {'Song A - C.ly': CORE_A})
    db, _ = make_db(tmp_path, repo, [eric_row('SongA', 'Song A - C.ly', CORE_A),
                                     eric_row('SongA2', 'Song A - C.ly', CORE_A)])
    f = SimpleNamespace(repo=repo, db=db, out=tmp_path / 'out')
    run = FakeRun()
    assert cli(f, run) == 0
    assert len(run.calls) == 1
    assert [p.name for p in forms_dir(f).iterdir()] == [f'{sha(CORE_A)}.json']
    assert report(f)['cores'] == 1


def test_a_timeout_is_reported_and_the_rest_are_built(two):
    assert cli(two, FakeRun({'Song A - C.ly': 'timeout'})) == 0
    r = report(two)
    assert r['failed'] == [{'title': 'SongA', 'core': 'Song A - C.ly', 'reason': 'timeout'}]
    assert r['built'] == 1 and (forms_dir(two) / f'{sha(CORE_B)}.json').is_file()


def test_a_lilypond_error_is_reported_and_the_rest_are_built(two):
    assert cli(two, FakeRun({'Song B - C.ly': 'exit-1'})) == 0
    r = report(two)
    assert r['failed'] == [{'title': 'SongB', 'core': 'Song B - C.ly', 'reason': 'lilypond-exit-1'}]
    assert r['built'] == 1 and (forms_dir(two) / f'{sha(CORE_A)}.json').is_file()


def test_a_missing_log_is_reported(two):
    assert cli(two, FakeRun({'Song B - C.ly': 'no-log'})) == 0
    assert report(two)['failed'] == [{'title': 'SongB', 'core': 'Song B - C.ly', 'reason': 'no-log'}]


def test_lilypond_that_will_not_start_is_reported_and_the_rest_are_built(two):
    run = FakeRun({'Song A - C.ly': OSError(errno.EACCES, 'Permission denied')})
    assert cli(two, run) == 0
    r = report(two)
    assert r['failed'] == [{'title': 'SongA', 'core': 'Song A - C.ly', 'reason': 'lilypond-start: EACCES'}]
    assert r['built'] == 1 and (forms_dir(two) / f'{sha(CORE_B)}.json').is_file()


def test_a_log_that_is_not_utf8_is_reported_and_the_rest_are_built(two):
    latin1 = with_lines(MAN_I_LOVE, '1\tlyric\t4/1\t\t1\tcaf\u00e9').encode('latin-1')
    assert cli(two, FakeRun({'Song B - C.ly': latin1})) == 0
    r = report(two)
    assert r['failed'] == [{'title': 'SongB', 'core': 'Song B - C.ly', 'reason': 'unreadable-log: not UTF-8'}]
    assert r['built'] == 1 and (forms_dir(two) / f'{sha(CORE_A)}.json').is_file()


def test_any_other_error_on_one_core_is_reported_and_the_rest_are_built(two):
    assert cli(two, FakeRun({'Song A - C.ly': RuntimeError('unexpected')})) == 0
    r = report(two)
    assert r['failed'] == [{'title': 'SongA', 'core': 'Song A - C.ly', 'reason': 'error: RuntimeError: unexpected'}]
    assert r['built'] == 1


def test_a_builder_error_is_reported(two):
    assert cli(two, FakeRun({'Song A - C.ly': ''})) == 0
    r = report(two)
    assert r['failed'] == [{'title': 'SongA', 'core': 'Song A - C.ly', 'reason': 'builder: no bars'}]
    assert r['built'] == 1


def test_a_hash_mismatch_is_reported_not_built(tmp_path):
    repo = make_repo(tmp_path, {'Song A - C.ly': CORE_A, 'Song B - C.ly': CORE_B})
    db, _ = make_db(tmp_path, repo, [eric_row('SongA', 'Song A - C.ly', CORE_A),
                                     {**eric_row('SongB', 'Song B - C.ly', CORE_B), 'chart_sha256': sha(b'x')}])
    f = SimpleNamespace(repo=repo, db=db, out=tmp_path / 'out')
    run = FakeRun()
    assert cli(f, run) == 0
    assert [c.core for c in run.calls] == ['Song A - C.ly']
    r = report(f)
    assert r['failed'] == [{'title': 'SongB', 'core': 'Song B - C.ly', 'reason': 'hash-mismatch'}]
    assert [p.name for p in forms_dir(f).iterdir()] == [f'{sha(CORE_A)}.json']


def test_a_core_path_outside_the_core_folder_fails(tmp_path):
    repo = make_repo(tmp_path, {'Song A - C.ly': CORE_A})
    (tmp_path / 'Elsewhere.ly').write_bytes(CORE_B)
    db, _ = make_db(tmp_path, repo, [eric_row('SongA', 'Song A - C.ly', CORE_A),
                                     eric_row('SongB', '../../Elsewhere.ly', CORE_B)])
    f = SimpleNamespace(repo=repo, db=db, out=tmp_path / 'out')
    run = FakeRun()
    assert cli(f, run) == 0
    assert [c.core for c in run.calls] == ['Song A - C.ly']
    assert report(f)['failed'] == [{'title': 'SongB', 'core': '../../Elsewhere.ly', 'reason': 'outside-core'}]


def test_exit_2_below_the_floor_leaves_no_json(two, capsys):
    assert cli(two, FakeRun(), min_forms='3') == 2
    assert not (two.out / 'json').exists()
    assert report(two)['built'] == 2
    assert 'fewer than --min-forms 3' in capsys.readouterr().err


def test_exit_2_when_out_is_not_empty(two):
    two.out.mkdir()
    (two.out / 'old.txt').write_text('x')
    run = FakeRun()
    assert cli(two, run) == 2
    assert run.calls == [] and sorted(p.name for p in two.out.iterdir()) == ['old.txt']


def test_exit_2_when_lilypond_is_not_found(two, monkeypatch, capsys):
    monkeypatch.setattr(shutil, 'which', lambda name, *a, **k: None)
    run = FakeRun()
    assert cli(two, run) == 2
    assert run.calls == [] and not two.out.exists()
    assert 'lilypond' in capsys.readouterr().err


def test_exit_2_when_the_catalog_is_not_usable(two):
    two.db.write_bytes(b'not a database')
    assert cli(two, FakeRun()) == 2


def test_exit_2_on_bad_arguments(two):
    assert cli(two, FakeRun(), '--jobs', '0') == 2


def test_the_report_counts_unresolved_by_reason_and_unnamed_chords(tmp_path, capsys):
    cores = {'Song A - C.ly': CORE_A, 'Song B - C.ly': CORE_B, 'Song C - C.ly': CORE_C}
    repo = make_repo(tmp_path, cores)
    db, _ = make_db(tmp_path, repo, [eric_row('SongA', 'Song A - C.ly', CORE_A),
                                     eric_row('SongB', 'Song B - C.ly', CORE_B),
                                     eric_row('SongC', 'Song C - C.ly', CORE_C)])
    f = SimpleNamespace(repo=repo, db=db, out=tmp_path / 'out')
    run = FakeRun({'Song B - C.ly': with_lines(MAN_I_LOVE, SOLOS, UNNAMED),
                   'Song C - C.ly': with_lines(MAN_I_LOVE, DS, SOLOS, UNNAMED, UNNAMED)})
    assert cli(f, run) == 0
    r = report(f)
    assert (r['cores'], r['built'], r['resolved']) == (3, 3, 1)
    assert r['unresolved'] == {'instruction': 2, 'ds-dc': 1}
    assert r['unnamedChords'] == {'0,2,11': 3}
    assert r['instructions'] == {'Solos on A': 2, 'D.S. al Coda': 1}
    form = json.loads((forms_dir(f) / f'{sha(CORE_B)}.json').read_text())
    unnamed = [h for m in form['measures'] for h in m['harmony'] if h['kind'] is None]
    assert [h['intervalSet'] for h in unnamed] == ['0,2,11']
    out = capsys.readouterr().out
    assert out.splitlines()[0] == '3 cores, 3 built, 1 resolved, 0 failed'
    assert '0,2,11' in out and 'Solos on A' in out


def test_the_summary_names_each_failed_core(two, capsys):
    assert cli(two, FakeRun({'Song A - C.ly': 'timeout'})) == 0
    out = capsys.readouterr().out
    assert out.splitlines()[0] == '2 cores, 1 built, 1 resolved, 1 failed'
    assert 'SongA (Song A - C.ly): timeout' in out


def test_the_wrapper_names_the_key_without_the_minor_m(tmp_path):
    repo = make_repo(tmp_path, {'Song A - Am.ly': CORE_A})
    db, _ = make_db(tmp_path, repo, [eric_row('SongA', 'Song A - Am.ly', CORE_A, default_key='am')])
    f = SimpleNamespace(repo=repo, db=db, out=tmp_path / 'out')
    run = FakeRun()
    assert cli(f, run) == 0
    wrapper = run.calls[0].wrapper
    assert 'whatKey = a\n' in wrapper
    assert '\\include "../Core/Song A - Am.ly"' in wrapper
    assert run.calls[0].cmd[:2] == ['/fake/bin/lilypond', '-dno-print-pages']
    form = json.loads((forms_dir(f) / f'{sha(CORE_A)}.json').read_text())
    assert form['key'] == 'am'


def test_nothing_is_written_inside_the_repo(two):
    before = sorted(str(p.relative_to(two.repo)) for p in two.repo.rglob('*'))
    run = FakeRun()
    assert cli(two, run) == 0
    assert sorted(str(p.relative_to(two.repo)) for p in two.repo.rglob('*')) == before
    work = run.calls[0].cwd.parent
    assert two.repo.resolve() not in work.resolve().parents
    assert not work.exists()  # the temp folder is removed at the end


def test_rows_that_are_not_erics_are_skipped(tmp_path):
    repo = make_repo(tmp_path, {'Song A - C.ly': CORE_A, 'Song B - C.ly': CORE_B})
    db, _ = make_db(tmp_path, repo, [
        eric_row('SongA', 'Song A - C.ly', CORE_A),
        {**eric_row('Custom', 'Song B - C.ly', CORE_B), 'chart_id': 'musicforge/custom', 'source': 'custom'},
        {**eric_row('NoHash', 'Song B - C.ly', CORE_B), 'chart_sha256': None},
        {**eric_row('NoCore', 'Song B - C.ly', CORE_B), 'core_files': []},
    ])
    f = SimpleNamespace(repo=repo, db=db, out=tmp_path / 'out')
    run = FakeRun()
    assert cli(f, run) == 0
    assert [c.core for c in run.calls] == ['Song A - C.ly']
    assert report(f)['cores'] == 1


def test_only_keeps_the_titles_that_match(two):
    run = FakeRun()
    assert cli(two, run, '--only', 'songb') == 0
    assert [c.core for c in run.calls] == ['Song B - C.ly']


@pytest.mark.skipif(shutil.which('lilypond') is None or not CORE.is_file(),
                    reason='needs LilyPond and the submodule')
def test_the_man_i_love_end_to_end(tmp_path, monkeypatch):
    monkeypatch.undo()  # the real lilypond, not the autouse stand-in
    data = CORE.read_bytes()
    repo = REPO / 'lilypond-data'
    db, version = make_db(tmp_path, repo, [eric_row('The Man I Love', CORE.name, data, default_key='ef')])
    out = tmp_path / 'out'
    assert mod.main(['--db', str(db), '--repo', str(repo), '--out', str(out), '--min-forms', '1']) == 0
    form = json.loads((out / 'json' / 'neonscribe' / 'forms' / 'v1' / f'{sha(data)}.json').read_text())
    assert len(form['measures']) == 32 and form['resolved'] is True
    assert form['includeVersion'] == version
