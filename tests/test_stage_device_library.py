"""tools/stage_device_library.py: Eric's Cores and Include set, staged under hash names."""
import hashlib
import json
import shutil
import sqlite3
import sys
import zipfile
from pathlib import Path
from types import SimpleNamespace

import pytest

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO))
import build_catalog  # noqa: E402
from tools import stage_device_library as mod  # noqa: E402
from tools.stage_device_library import StageRefused, main, stage  # noqa: E402

CORE_A = b'\\version "2.24.0"\n% songID a\n{ c4 d e f }\n'
CORE_B = b'\\version "2.24.0"\n% songID b\n{ g4 a b c }\n'
UTILITIES = b'% utilities\n#(define x 1)\n'
CHORDS = b'% chords\nchordNames = {}\n'


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def write_providers(db_path: Path, include_version: str):
    conn = sqlite3.connect(db_path)
    conn.execute("DELETE FROM metadata WHERE key = 'providers'")
    conn.execute("INSERT INTO metadata (key, value) VALUES ('providers', ?)",
                 (json.dumps({'standard': {'id': 'standard', 'name': 'Eric Royer',
                                           'includeVersion': include_version}}),))
    conn.commit()
    conn.close()


def add_row(db_path: Path, *, source: str = 'standard', **song):
    conn = sqlite3.connect(db_path)
    build_catalog.insert_song(conn, {'default_key': 'c', **song}, source=source)
    conn.commit()
    conn.close()


@pytest.fixture
def fixture(tmp_path):
    repo = tmp_path / 'lilypond-data'
    (repo / 'Core').mkdir(parents=True)
    (repo / 'Include').mkdir()
    (repo / 'Core' / 'Song A - C.ly').write_bytes(CORE_A)
    (repo / 'Core' / 'Song B - C.ly').write_bytes(CORE_B)
    (repo / 'Include' / 'utilities.ily').write_bytes(UTILITIES)
    (repo / 'Include' / 'chords.ily').write_bytes(CHORDS)
    (repo / 'Include' / 'songbook.tex').write_bytes(b'\\documentclass{article}\n')

    db_path = tmp_path / 'catalog.db'
    conn = build_catalog.create_database(db_path)
    conn.commit()
    conn.close()
    add_row(db_path, title='Song A', core_files=['Song A - C.ly'],
            chart_id='neonscribe/song-a', chart_sha256=sha(CORE_A))
    add_row(db_path, title='Song B', core_files=['Song B - C.ly'],
            chart_id='neonscribe/song-b', chart_sha256=sha(CORE_B))
    # Not staged: a custom chart (musicforge publisher) and a row with no identity.
    add_row(db_path, title='Custom Chart', core_files=['Song A - C.ly'], source='custom',
            chart_id='musicforge/custom-chart', chart_sha256=sha(CORE_A))
    add_row(db_path, title='Unstamped Chart', core_files=['Song B - C.ly'], source='barstock')
    write_providers(db_path, build_catalog.compute_include_version(repo / 'Include'))

    return SimpleNamespace(
        repo=repo, db=db_path, out=tmp_path / 'out', tmp=tmp_path,
        cores=[SimpleNamespace(bytes=CORE_A), SimpleNamespace(bytes=CORE_B)],
        utilities_bytes=UTILITIES,
    )


def staged_core(fixture, data: bytes) -> Path:
    return fixture.out / 'ly' / 'neonscribe' / 'cores' / f'{sha(data)}.ly'


def include_zip(fixture, version: str) -> Path:
    return fixture.out / 'zip' / 'neonscribe' / 'includes' / f'{version}.zip'


def test_stages_each_core_under_its_hash(fixture):
    result = stage(fixture.db, fixture.repo, fixture.out, min_cores=1)
    for core in fixture.cores:
        assert staged_core(fixture, core.bytes).read_bytes() == core.bytes
    assert result.cores == len(fixture.cores)


def test_include_zip_is_named_by_version_and_holds_include_paths(fixture):
    result = stage(fixture.db, fixture.repo, fixture.out, min_cores=1)
    z = zipfile.ZipFile(include_zip(fixture, result.include_version))
    assert sorted(z.namelist()) == ['Include/chords.ily', 'Include/utilities.ily']  # songbook.tex is left out
    assert z.read('Include/utilities.ily') == fixture.utilities_bytes


def test_include_zip_bytes_are_the_same_on_a_second_run(fixture):
    first = stage(fixture.db, fixture.repo, fixture.out, min_cores=1)
    again = fixture.tmp / 'out2'
    stage(fixture.db, fixture.repo, again, min_cores=1)
    name = f'{first.include_version}.zip'
    assert (fixture.out / 'zip' / 'neonscribe' / 'includes' / name).read_bytes() == \
        (again / 'zip' / 'neonscribe' / 'includes' / name).read_bytes()


def test_zip_entries_are_sorted_with_a_fixed_date_and_mode(fixture):
    result = stage(fixture.db, fixture.repo, fixture.out, min_cores=1)
    z = zipfile.ZipFile(include_zip(fixture, result.include_version))
    infos = z.infolist()
    assert [i.filename for i in infos] == sorted(i.filename for i in infos)
    for i in infos:
        assert i.date_time == (1980, 1, 1, 0, 0, 0)
        assert i.compress_type == zipfile.ZIP_DEFLATED
        assert i.external_attr == 0o644 << 16
        assert i.create_system == 3


def test_a_file_the_version_does_not_hash_changes_neither_the_version_nor_the_zip(fixture):
    first = stage(fixture.db, fixture.repo, fixture.out, min_cores=1)
    (fixture.repo / 'Include' / 'songbook.tex').write_bytes(b'rewritten\n')
    (fixture.repo / 'Include' / 'trim.sh').write_bytes(b'#!/bin/sh\n')
    again = fixture.tmp / 'out2'
    second = stage(fixture.db, fixture.repo, again, min_cores=1)
    assert second.include_version == first.include_version
    name = f'{first.include_version}.zip'
    assert (fixture.out / 'zip' / 'neonscribe' / 'includes' / name).read_bytes() == \
        (again / 'zip' / 'neonscribe' / 'includes' / name).read_bytes()


def test_changing_a_zipped_file_changes_the_version(fixture):
    before = build_catalog.compute_include_version(fixture.repo / 'Include')
    (fixture.repo / 'Include' / 'chords.ily').write_bytes(CHORDS + b'% edited\n')
    assert build_catalog.compute_include_version(fixture.repo / 'Include') != before


def test_refuses_an_ily_below_the_top_level_of_include(fixture):
    (fixture.repo / 'Include' / 'sub').mkdir()
    (fixture.repo / 'Include' / 'sub' / 'extra.ily').write_bytes(b'% extra\n')
    with pytest.raises(StageRefused, match='extra.ily'):
        stage(fixture.db, fixture.repo, fixture.out, min_cores=1)
    assert not fixture.out.exists()


def test_refuses_an_include_directory_with_no_ily_files(fixture):
    (fixture.repo / 'Include' / 'utilities.ily').unlink()
    (fixture.repo / 'Include' / 'chords.ily').unlink()
    with pytest.raises(StageRefused, match='no .ily files'):
        stage(fixture.db, fixture.repo, fixture.out, min_cores=1)


def test_custom_and_barstock_rows_are_skipped_and_counted(fixture):
    result = stage(fixture.db, fixture.repo, fixture.out, min_cores=1)
    assert result.skipped == 2
    staged = sorted(p.name for p in (fixture.out / 'ly' / 'neonscribe' / 'cores').iterdir())
    assert staged == sorted(f'{sha(c.bytes)}.ly' for c in fixture.cores)


def test_two_rows_on_the_same_bytes_stage_one_file(fixture):
    add_row(fixture.db, title='Song A Again', core_files=['Song A - C.ly'],
            chart_id='neonscribe/song-a-again', chart_sha256=sha(CORE_A))
    result = stage(fixture.db, fixture.repo, fixture.out, min_cores=1)
    assert result.cores == 2
    assert result.skipped == 2  # the second row on the same bytes is staged, not skipped
    assert len(list((fixture.out / 'ly' / 'neonscribe' / 'cores').iterdir())) == 2


def test_a_standard_row_with_a_hash_and_no_chart_id_is_named_as_skipped(fixture):
    add_row(fixture.db, title='Orphan Standard', core_files=['Song A - C.ly'], chart_sha256=sha(CORE_A))
    result = stage(fixture.db, fixture.repo, fixture.out, min_cores=1)
    assert result.skipped == 3
    assert result.skipped_standard == ('Orphan Standard',)


def test_skipped_standard_titles_are_sorted(fixture):
    add_row(fixture.db, title='Zebra', core_files=['Song A - C.ly'])
    add_row(fixture.db, title='Aardvark', core_files=['Song A - C.ly'])
    result = stage(fixture.db, fixture.repo, fixture.out, min_cores=1)
    assert result.skipped_standard == ('Aardvark', 'Zebra')


def test_custom_and_barstock_rows_are_counted_but_not_named(fixture):
    result = stage(fixture.db, fixture.repo, fixture.out, min_cores=1)
    assert result.skipped == 2
    assert result.skipped_standard == ()


def test_a_catalog_in_a_directory_with_odd_characters_stages_normally(fixture):
    odd = fixture.tmp / 'odd #50%'
    odd.mkdir()
    odd_db = odd / 'catalog.db'
    shutil.copy(fixture.db, odd_db)
    assert stage(odd_db, fixture.repo, fixture.out, min_cores=1).cores == 2


def test_a_catalog_in_a_directory_with_a_question_mark_stages_normally(fixture):
    odd = fixture.tmp / 'what? now'
    odd.mkdir()
    odd_db = odd / 'catalog.db'
    shutil.copy(fixture.db, odd_db)
    assert stage(odd_db, fixture.repo, fixture.out, min_cores=1).cores == 2


def test_refuses_a_core_whose_bytes_do_not_match_the_row(fixture):
    (fixture.repo / 'Core' / 'Song B - C.ly').write_bytes(CORE_B + b'% edited\n')
    with pytest.raises(StageRefused, match='Song B - C.ly'):
        stage(fixture.db, fixture.repo, fixture.out, min_cores=1)
    assert not (fixture.out / 'ly').exists()
    assert not (fixture.out / 'zip').exists()


def test_refuses_a_core_that_is_missing(fixture):
    (fixture.repo / 'Core' / 'Song B - C.ly').unlink()
    with pytest.raises(StageRefused, match='Song B - C.ly'):
        stage(fixture.db, fixture.repo, fixture.out, min_cores=1)
    assert not fixture.out.exists()


def test_refuses_a_core_path_that_leaves_the_core_directory(fixture):
    (fixture.repo / 'outside.ly').write_bytes(CORE_A)
    add_row(fixture.db, title='Escapee', core_files=['../outside.ly'],
            chart_id='neonscribe/escapee', chart_sha256=sha(CORE_A))
    with pytest.raises(StageRefused, match='outside.ly'):
        stage(fixture.db, fixture.repo, fixture.out, min_cores=1)
    assert not fixture.out.exists()


def test_refuses_fewer_cores_than_min(fixture):
    with pytest.raises(StageRefused, match='3'):
        stage(fixture.db, fixture.repo, fixture.out, min_cores=3)
    assert not fixture.out.exists()


def test_refuses_an_include_version_the_catalog_does_not_hold(fixture):
    write_providers(fixture.db, 'abcdef123456')
    with pytest.raises(StageRefused, match='abcdef123456'):
        stage(fixture.db, fixture.repo, fixture.out, min_cores=1)
    assert not fixture.out.exists()


def test_refuses_a_catalog_with_no_standard_provider(fixture):
    conn = sqlite3.connect(fixture.db)
    conn.execute("DELETE FROM metadata WHERE key = 'providers'")
    conn.commit()
    conn.close()
    with pytest.raises(StageRefused, match='standard'):
        stage(fixture.db, fixture.repo, fixture.out, min_cores=1)


def test_refuses_a_missing_include_directory(fixture):
    for f in (fixture.repo / 'Include').iterdir():
        f.unlink()
    (fixture.repo / 'Include').rmdir()
    with pytest.raises(StageRefused, match='Include'):
        stage(fixture.db, fixture.repo, fixture.out, min_cores=1)


def test_refuses_an_unsafe_include_path(fixture, monkeypatch):
    monkeypatch.setattr(mod, 'is_safe_include_path', lambda p: False)
    with pytest.raises(StageRefused, match='chords.ily'):
        stage(fixture.db, fixture.repo, fixture.out, min_cores=1)
    assert not fixture.out.exists()


def test_refuses_a_non_empty_out_directory(fixture):
    fixture.out.mkdir()
    (fixture.out / 'leftover.txt').write_text('x')
    with pytest.raises(StageRefused, match='not empty'):
        stage(fixture.db, fixture.repo, fixture.out, min_cores=1)


def test_an_empty_out_directory_is_fine(fixture):
    fixture.out.mkdir()
    assert stage(fixture.db, fixture.repo, fixture.out, min_cores=1).cores == 2


def test_refuses_a_missing_catalog_db(fixture):
    with pytest.raises(StageRefused, match='catalog.db'):
        stage(fixture.tmp / 'nope.db', fixture.repo, fixture.out, min_cores=1)


def test_refuses_a_catalog_db_without_the_chart_identity_columns(fixture):
    old = fixture.tmp / 'old.db'
    conn = sqlite3.connect(old)
    conn.executescript("""
        CREATE TABLE songs (id INTEGER PRIMARY KEY, title TEXT, core_files TEXT);
        CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT);
    """)
    conn.commit()
    conn.close()
    with pytest.raises(StageRefused, match='chart_sha256'):
        stage(old, fixture.repo, fixture.out, min_cores=1)


def test_refuses_a_file_that_is_not_a_database(fixture):
    junk = fixture.tmp / 'junk.db'
    junk.write_bytes(b'this is not sqlite' * 100)
    with pytest.raises(StageRefused, match='junk.db'):
        stage(junk, fixture.repo, fixture.out, min_cores=1)


def cli(fixture, *extra):
    return main(['--db', str(fixture.db), '--repo', str(fixture.repo),
                 '--out', str(fixture.out), '--min-cores', '1', *extra])


def test_cli_exits_2_and_writes_the_reason_to_stderr(fixture, capsys):
    (fixture.repo / 'Core' / 'Song B - C.ly').write_bytes(b'changed')
    assert cli(fixture) == 2
    captured = capsys.readouterr()
    assert 'Song B - C.ly' in captured.err
    assert captured.out == ''


def test_cli_prints_the_summary_line(fixture, capsys):
    assert cli(fixture) == 0
    version = build_catalog.compute_include_version(fixture.repo / 'Include')
    captured = capsys.readouterr()
    assert captured.out == f'staged 2 cores, Include {version}; skipped 2 rows\n'
    assert captured.err == ''


def test_cli_names_each_skipped_standard_row_on_stderr(fixture, capsys):
    add_row(fixture.db, title='Orphan Standard', core_files=['Song A - C.ly'], chart_sha256=sha(CORE_A))
    assert cli(fixture) == 0
    captured = capsys.readouterr()
    assert captured.err == 'skipped standard row (no neonscribe chart id or no hash): Orphan Standard\n'
    assert captured.out.endswith('skipped 3 rows\n')
    assert 'Custom Chart' not in captured.err


def test_cli_default_floor_refuses_a_small_catalog(fixture, capsys):
    code = main(['--db', str(fixture.db), '--repo', str(fixture.repo), '--out', str(fixture.out)])
    assert code == 2
    assert '700' in capsys.readouterr().err
