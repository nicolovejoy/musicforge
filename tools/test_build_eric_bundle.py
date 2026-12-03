"""Tests for tools/build_eric_bundle.py — Eric's Core bundle from a lilypond-data checkout.

Pure-function tests use synthetic Core files under tmp_path. The one CLI test
that reads the real checkout skips when the submodule is not initialised; set
MF_LILYPOND_DATA_DIR to point it at another checkout. Nothing here writes into
any lilypond-data directory.
"""
import hashlib
import json
import os
import re
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))

from build_eric_bundle import (  # noqa: E402
    build_bundle, build_manifest, main, song_id_from_core_filename, title_from_core_filename,
)

REPO = Path(os.environ.get('MF_LILYPOND_DATA_DIR') or TOOLS.parent / 'lilypond-data')
COMMIT = 'abc123'


@pytest.fixture(autouse=True)
def _no_default_id_map(tmp_path_factory, monkeypatch):
    """Synthetic repos must not meet the committed catalog/chart_ids.json; tests that want a map pass --chart-ids."""
    monkeypatch.setattr('build_eric_bundle.DEFAULT_ID_MAP', tmp_path_factory.mktemp('nomap') / 'chart_ids.json')

EXPORTED_AT = '2026-10-03T21:00:00Z'


def _core(dir_: Path, name: str, body: str = 'refrainKey = c\n') -> Path:
    p = dir_ / name
    p.write_text(body)
    return p


def test_song_id_and_title_from_filename():
    assert song_id_from_core_filename('502 Blues - Ly Core - Am.ly') == '502-blues'
    assert title_from_core_filename('502 Blues - Ly Core - Am.ly') == '502 Blues'
    assert title_from_core_filename("Ain't Misbehavin' - Ly Core - C.ly") == "Ain't Misbehavin'"
    assert song_id_from_core_filename("Ain't Misbehavin' - Ly Core - C.ly") == 'ain-t-misbehavin'
    assert song_id_from_core_filename('Baby, It\'s Cold Outside - Ly Core - Eb.ly') == 'baby-it-s-cold-outside'
    # A '/' cannot occur in a real filename, but a title string can carry one.
    assert title_from_core_filename('AC/DC Medley - Ly Core - E.ly') == 'AC/DC Medley'
    assert song_id_from_core_filename('AC/DC Medley - Ly Core - E.ly') == 'ac-dc-medley'
    assert song_id_from_core_filename('(Back Home Again in) Indiana - Ly Core - F.ly') == 'back-home-again-in-indiana'


SONG_RE = re.compile(r'^[a-z0-9][a-z0-9-]{0,31}/[a-z0-9][a-z0-9._-]{0,63}$')


def test_non_ascii_titles_fold_to_ascii():
    assert song_id_from_core_filename('Águas de Março - Ly Core - C.ly') == 'aguas-de-marco'
    assert song_id_from_core_filename('Bésame Mucho - Ly Core - Dm.ly') == 'besame-mucho'
    assert title_from_core_filename('Águas de Março - Ly Core - C.ly') == 'Águas de Março'


def test_song_id_capped_at_64_and_suffix_fits(tmp_path, capsys):
    long_title = 'A Very Long Song Title That Goes On And On And On Past Sixty Four Chars'
    assert len(song_id_from_core_filename(f'{long_title} - Ly Core - C.ly')) <= 64
    cores = [_core(tmp_path, f'{long_title} - Ly Core - {k}.ly', k) for k in ('C', 'D', 'Eb')]
    m = build_manifest(cores, COMMIT, [], exported_at=EXPORTED_AT)
    ids = [c['id'] for c in m['charts']]
    assert len(set(ids)) == 3
    for chart_id in ids:
        assert SONG_RE.match(chart_id), chart_id
        assert len(chart_id.split('/')[1]) <= 64
    assert ids[1].endswith('-2') and ids[2].endswith('-3')
    songs = [i.split('/')[1] for i in ids]
    assert len(songs[0]) == 64
    assert songs[1] == songs[0][:62].rstrip('-') + '-2'
    assert capsys.readouterr().err.count('already taken') == 2


def test_variant_word_in_the_key_segment_goes_into_the_id(tmp_path, capsys):
    # Eric on #685: the chords-and-lyrics chart carries "chords" in its
    # generated name; the lead sheet keeps the plain id and is what a setlist
    # line opens.
    variant = _core(tmp_path, 'Act Naturally - Ly Core - G Chords.ly', 'chords')
    bare = _core(tmp_path, 'Act Naturally - Ly Core - G.ly', 'bare')
    manifest, files = build_bundle([variant, bare], COMMIT, [('Book', ['Act Naturally'])],
                                   exported_at=EXPORTED_AT)
    by_id = {c['id']: c for c in manifest['charts']}
    assert set(by_id) == {'neonscribe/act-naturally', 'neonscribe/act-naturally-chords'}
    assert by_id['neonscribe/act-naturally']['sha256'] == hashlib.sha256(b'bare').hexdigest()
    assert by_id['neonscribe/act-naturally-chords']['sha256'] == hashlib.sha256(b'chords').hexdigest()
    assert by_id['neonscribe/act-naturally-chords']['path'] == 'charts/neonscribe/act-naturally-chords.ly'
    assert 'already taken' not in capsys.readouterr().err
    songs = json.loads(files['setlists/book.json'])['songs']
    assert songs == [{'title': 'Act Naturally', 'chartId': 'neonscribe/act-naturally'}]


def test_variant_word_goes_into_the_id_when_the_title_is_unique(tmp_path, capsys):
    # The id must not have to change the day a lead sheet for the title appears.
    only = _core(tmp_path, 'Farewell Party - Ly Core - E Chords.ly')
    manifest, files = build_bundle([only], COMMIT, [('Book', ['Farewell Party'])], exported_at=EXPORTED_AT)
    assert [c['id'] for c in manifest['charts']] == ['neonscribe/farewell-party-chords']
    songs = json.loads(files['setlists/book.json'])['songs']
    assert songs == [{'title': 'Farewell Party', 'chartId': 'neonscribe/farewell-party-chords'}]


def test_song_id_from_filename_carries_the_variant_word_and_fits_64():
    assert song_id_from_core_filename('Act Naturally - Ly Core - G Chords.ly') == 'act-naturally-chords'
    assert song_id_from_core_filename('Act Naturally - Ly Core - G.ly') == 'act-naturally'
    assert song_id_from_core_filename('All of Me - Ly Core - Bbm.ly') == 'all-of-me'
    long_id = song_id_from_core_filename('Word ' * 30 + '- Ly Core - G Chords.ly')
    assert len(long_id) <= 64 and long_id.endswith('-chords') and '--' not in long_id


def test_main_key_overrides_bare_key_order(tmp_path, capsys):
    d = _core(tmp_path, 'The Long Black Veil - Ly Core - D.ly', 'd')
    e = _core(tmp_path, 'The Long Black Veil - Ly Core - E.ly', 'e')
    m = build_manifest([d, e], COMMIT, [], exported_at=EXPORTED_AT,
                       main_keys={'the long black veil': 'E'})
    by_id = {c['id']: c for c in m['charts']}
    assert by_id['neonscribe/the-long-black-veil']['sha256'] == hashlib.sha256(b'e').hexdigest()
    assert by_id['neonscribe/the-long-black-veil-2']['sha256'] == hashlib.sha256(b'd').hexdigest()
    assert 'The Long Black Veil - Ly Core - D.ly' in capsys.readouterr().err


def test_default_publisher_is_the_slug_eric_chose(tmp_path):
    # #685: "Publisher name: neonscribe". Ids are permanent once a zip ships,
    # so a bare run must not mint them under any other name.
    a = _core(tmp_path, '502 Blues - Ly Core - Am.ly')
    m = build_manifest([a], COMMIT, [], exported_at=EXPORTED_AT)
    assert m['exportedBy']['publisher'] == 'neonscribe'
    assert m['charts'][0]['id'] == 'neonscribe/502-blues'
    assert m['charts'][0]['path'] == 'charts/neonscribe/502-blues.ly'


def test_publisher_flag_changes_ids_and_rejects_bad_slug(tmp_path, capsys):
    a = _core(tmp_path, '502 Blues - Ly Core - Am.ly')
    m = build_manifest([a], COMMIT, [], exported_at=EXPORTED_AT, publisher='eb', display_name='Eric B')
    assert m['exportedBy'] == {'publisher': 'eb', 'displayName': 'Eric B'}
    assert m['charts'][0]['id'] == 'eb/502-blues' and m['charts'][0]['path'] == 'charts/eb/502-blues.ly'
    with pytest.raises(ValueError):
        build_manifest([a], COMMIT, [], publisher='Eric@Seattle')
    repo = tmp_path / 'repo'
    (repo / 'Core').mkdir(parents=True)
    _core(repo / 'Core', '502 Blues - Ly Core - Am.ly')
    subprocess.run(['git', 'init', '-q', str(repo)], check=True)
    subprocess.run(['git', '-C', str(repo), 'commit', '-q', '--allow-empty', '-m', 'x'], check=True,
                   env={**os.environ, 'GIT_AUTHOR_NAME': 't', 'GIT_AUTHOR_EMAIL': 't@t', 'GIT_COMMITTER_NAME': 't',
                        'GIT_COMMITTER_EMAIL': 't@t'})
    assert main(['--repo', str(repo), '--publisher', 'Eric@Seattle']) == 2
    assert main(['--repo', str(repo), '--publisher', 'eb', '--main', 'Nope=G']) == 0
    out = capsys.readouterr()
    assert '--publisher' in out.err and "no Core file titled 'nope'" in out.err
    assert "publisher 'eb'" in out.out


def test_build_manifest_schema(tmp_path):
    a = _core(tmp_path, '502 Blues - Ly Core - Am.ly', 'refrainKey = a\n')
    b = _core(tmp_path, "Ain't Misbehavin' - Ly Core - C.ly")
    m = build_manifest([b, a], COMMIT, [], exported_at=EXPORTED_AT)
    assert m['format'] == 'musicforge-bundle/3'
    assert m['exportedAt'] == EXPORTED_AT
    assert m['exportedBy'] == {'publisher': 'neonscribe', 'displayName': 'Eric'}
    assert m['lilypond'] == {'includesCommit': COMMIT}
    assert 'release' not in m
    assert m['setlists'] == []
    assert m['charts'] == [
        {'id': 'neonscribe/502-blues', 'title': '502 Blues', 'format': 'lilypond',
         'path': 'charts/neonscribe/502-blues.ly', 'sha256': hashlib.sha256(a.read_bytes()).hexdigest()},
        {'id': 'neonscribe/ain-t-misbehavin', 'title': "Ain't Misbehavin'", 'format': 'lilypond',
         'path': 'charts/neonscribe/ain-t-misbehavin.ly', 'sha256': hashlib.sha256(b.read_bytes()).hexdigest()},
    ]


def test_duplicate_title_in_two_keys_gets_suffix_and_warning(tmp_path, capsys):
    d = _core(tmp_path, 'The Long Black Veil - Ly Core - D.ly', 'd')
    e = _core(tmp_path, 'The Long Black Veil - Ly Core - E.ly', 'e')
    m = build_manifest([e, d], COMMIT, [], exported_at=EXPORTED_AT)
    assert [c['id'] for c in m['charts']] == ['neonscribe/the-long-black-veil', 'neonscribe/the-long-black-veil-2']
    assert m['charts'][1]['path'] == 'charts/neonscribe/the-long-black-veil-2.ly'
    assert m['charts'][1]['sha256'] == hashlib.sha256(b'e').hexdigest()
    err = capsys.readouterr().err
    assert 'The Long Black Veil - Ly Core - E.ly' in err and 'the-long-black-veil-2' in err


def test_setlists_as_interchange_v3(tmp_path, capsys):
    a = _core(tmp_path, '502 Blues - Ly Core - Am.ly')
    b = _core(tmp_path, 'All of Me - Ly Core - C.ly')
    manifest, files = build_bundle(
        [a, b], COMMIT,
        [('Standards Book', ['All of Me', '502 blues', 'Not A Song']), ('Standards Book', ['All of Me'])],
        exported_at=EXPORTED_AT)
    assert manifest['setlists'] == [
        {'path': 'setlists/standards-book.json', 'title': 'Standards Book'},
        {'path': 'setlists/standards-book-2.json', 'title': 'Standards Book'},
    ]
    doc = json.loads(files['setlists/standards-book.json'])
    assert doc == {
        'format': 'musicforge-setlist', 'version': 3, 'name': 'Standards Book', 'exportedAt': EXPORTED_AT,
        'songs': [{'title': 'All of Me', 'chartId': 'neonscribe/all-of-me'},
                  {'title': '502 Blues', 'chartId': 'neonscribe/502-blues'},
                  {'title': 'Not A Song'}],
    }
    assert 'Not A Song' in capsys.readouterr().err
    assert files['charts/neonscribe/502-blues.ly'] == a.read_bytes()
    assert json.loads(files['manifest.json']) == manifest


def _repo(tmp_path):
    repo = tmp_path / 'repo'
    (repo / 'Core').mkdir(parents=True)
    _core(repo / 'Core', '502 Blues - Ly Core - Am.ly')
    _core(repo / 'Core', 'All of Me - Ly Core - C.ly')
    _core(repo / 'Core', 'notes.txt')
    subprocess.run(['git', 'init', '-q', str(repo)], check=True)
    subprocess.run(['git', '-C', str(repo), 'add', '.'], check=True)
    subprocess.run(['git', '-C', str(repo), '-c', 'user.name=t', '-c', 'user.email=t@t',
                    'commit', '-qm', 'x'], check=True)
    head = subprocess.run(['git', '-C', str(repo), 'rev-parse', 'HEAD'], capture_output=True,
                          text=True, check=True).stdout.strip()
    return repo, head


def test_cli_dry_run_writes_nothing(tmp_path, capsys):
    repo, head = _repo(tmp_path)
    out = tmp_path / 'eric.musicforge.zip'
    assert main(['--repo', str(repo), '--out', str(out)]) == 0
    assert not out.exists()
    stdout = capsys.readouterr().out
    assert '2 charts' in stdout and head in stdout and 'DRY RUN' in stdout


def test_cli_apply_writes_zip_with_titles_filter_and_setlist(tmp_path, capsys):
    repo, head = _repo(tmp_path)
    titles = tmp_path / 'book.txt'
    titles.write_text('# the book\nAll of Me\n\n502 Blues\n')
    out = tmp_path / 'eric.musicforge.zip'
    assert main(['--repo', str(repo), '--out', str(out), '--titles', 'All of Me',
                 '--setlist', f'Book={titles}', '--apply']) == 0
    with zipfile.ZipFile(out) as z:
        names = z.namelist()
        assert names[0] == 'manifest.json'
        assert sorted(names) == ['charts/neonscribe/all-of-me.ly', 'manifest.json', 'setlists/book.json']
        manifest = json.loads(z.read('manifest.json'))
        assert manifest['lilypond']['includesCommit'] == head
        songs = json.loads(z.read('setlists/book.json'))['songs']
    # 502 Blues was filtered out by --titles, so the setlist item has no chartId.
    assert songs == [{'title': 'All of Me', 'chartId': 'neonscribe/all-of-me'}, {'title': '502 Blues'}]
    assert '1 charts' in capsys.readouterr().out


def test_cli_unknown_title_warns(tmp_path, capsys):
    repo, _ = _repo(tmp_path)
    assert main(['--repo', str(repo), '--out', str(tmp_path / 'x.zip'), '--titles', 'Nope']) == 0
    cap = capsys.readouterr()
    assert 'Nope' in cap.err and '0 charts' in cap.out


@pytest.mark.skipif(not (REPO / 'Core').is_dir(), reason='lilypond-data checkout needed')
def test_cli_dry_run_over_real_checkout(tmp_path, capsys):
    assert main(['--repo', str(REPO), '--out', str(tmp_path / 'eric.zip')]) == 0
    assert '844 charts' in capsys.readouterr().out


# --- the chart id map (stage 2) ---

from chart_ids import ChartIdMap  # noqa: E402

NOW = '2026-10-08T00:00:00Z'


def _stamped(dir_: Path, name: str, stamp: str) -> Path:
    return _core(dir_, name, body=f'songID = "{stamp}"\nrefrainKey = c\n')


def test_map_known_stamp_takes_the_recorded_id_even_after_rename(tmp_path):
    core_dir = tmp_path / 'Core'
    core_dir.mkdir()
    renamed = _stamped(core_dir, 'All Of Me (Simons) - Ly Core - C.ly', 'stamp-1')
    id_map = ChartIdMap.empty()
    id_map.mint('stamp-1', 'neonscribe', 'All of Me - Ly Core - C.ly', now=NOW)
    manifest = build_manifest([renamed], COMMIT, [], exported_at=EXPORTED_AT, id_map=id_map)
    assert [c['id'] for c in manifest['charts']] == ['neonscribe/all-of-me']
    assert manifest['charts'][0]['path'] == 'charts/neonscribe/all-of-me.ly'


def test_map_unknown_stamp_mints_around_taken_ids_and_warns(tmp_path, capsys):
    core_dir = tmp_path / 'Core'
    core_dir.mkdir()
    new = _stamped(core_dir, 'All of Me - Ly Core - F.ly', 'stamp-2')
    id_map = ChartIdMap.empty()
    id_map.mint('stamp-1', 'neonscribe', 'All of Me - Ly Core - C.ly', now=NOW)
    manifest = build_manifest([new], COMMIT, [], exported_at=EXPORTED_AT, id_map=id_map)
    assert [c['id'] for c in manifest['charts']] == ['neonscribe/all-of-me-2']
    err = capsys.readouterr().err
    assert 'minted neonscribe/all-of-me-2' in err and 'stamp-2' in err
    # The tool never records: the map is the catalog build's to write.
    assert id_map.get('stamp-2') is None


def test_map_core_without_stamp_still_gets_an_id(tmp_path, capsys):
    core_dir = tmp_path / 'Core'
    core_dir.mkdir()
    bare = _core(core_dir, 'No Stamp - Ly Core - C.ly')
    manifest = build_manifest([bare], COMMIT, [], exported_at=EXPORTED_AT, id_map=ChartIdMap.empty())
    assert [c['id'] for c in manifest['charts']] == ['neonscribe/no-stamp']
    assert 'stamp none' in capsys.readouterr().err


def test_map_ambiguous_stamp_mints_both_by_filename_and_warns(tmp_path, capsys):
    core_dir = tmp_path / 'Core'
    core_dir.mkdir()
    a = _stamped(core_dir, 'Jazz Blues - Ly Core - F.ly', 'shared')
    b = _stamped(core_dir, 'Jazz Minor Blues - Ly Core - Dm.ly', 'shared')
    manifest = build_manifest([a, b], COMMIT, [], exported_at=EXPORTED_AT, id_map=ChartIdMap.empty())
    assert sorted(c['id'] for c in manifest['charts']) == ['neonscribe/jazz-blues', 'neonscribe/jazz-minor-blues']
    err = capsys.readouterr().err
    assert 'shared' in err and 'Jazz Blues - Ly Core - F.ly' in err and 'Jazz Minor Blues - Ly Core - Dm.ly' in err


def test_cli_chart_ids_flag_reads_the_map(tmp_path, capsys):
    repo, head = _repo(tmp_path)
    # _repo writes unstamped Cores; stamp one by rewriting it.
    core = next(repo.glob('Core/All of Me*.ly'))
    core.write_text('songID = "stamp-all"\n' + core.read_text())
    id_map = ChartIdMap.empty()
    id_map.mint('stamp-all', 'neonscribe', 'All of Me (Renamed) - Ly Core - C.ly', now=NOW)
    map_path = tmp_path / 'chart_ids.json'
    id_map.save(map_path)
    assert main(['--repo', str(repo), '--chart-ids', str(map_path)]) == 0
    out = capsys.readouterr().out
    assert 'neonscribe/all-of-me-renamed' in out


def test_map_ambiguous_stamp_already_in_the_map_keeps_the_original_its_id(tmp_path, capsys):
    """A copied Core shares the original's known stamp: the recorded Core keeps
    its id, the copy mints by filename, and the map file is not written (ruling (a))."""
    repo, _ = _repo(tmp_path)
    original = _stamped(repo / 'Core', 'Act Naturally - Ly Core - G.ly', 'an')
    copy = _core(repo / 'Core', 'Act Naturally - Ly Core - G Chords.ly', body='songID = "an"\nrefrainKey = c\n% chords\n')
    id_map = ChartIdMap.empty()
    # Recorded under an id the filename rule would not give, so "kept" is visible.
    id_map.record('an', 'neonscribe/act-naturally-original', original.name, now=NOW)
    map_path = tmp_path / 'chart_ids.json'
    id_map.save(map_path)
    before = map_path.read_bytes()
    out = tmp_path / 'eric.zip'
    assert main(['--repo', str(repo), '--chart-ids', str(map_path), '--out', str(out), '--apply']) == 0
    assert 'minted neonscribe/act-naturally-chords' in capsys.readouterr().err
    with zipfile.ZipFile(out) as z:
        charts = json.loads(z.read('manifest.json'))['charts']
        assert z.read('charts/neonscribe/act-naturally-original.ly') == original.read_bytes()
        assert z.read('charts/neonscribe/act-naturally-chords.ly') == copy.read_bytes()
    assert {'neonscribe/act-naturally-original', 'neonscribe/act-naturally-chords'} <= {c['id'] for c in charts}
    assert map_path.read_bytes() == before


def test_generator_of_cores_is_not_spent_by_the_stamp_scan(tmp_path):
    core_dir = tmp_path / 'Core'
    core_dir.mkdir()
    a = _stamped(core_dir, 'All of Me - Ly Core - C.ly', 's1')
    b = _stamped(core_dir, '502 Blues - Ly Core - Am.ly', 's2')
    manifest = build_manifest((str(p) for p in [a, b]), COMMIT, [], exported_at=EXPORTED_AT, id_map=ChartIdMap.empty())
    assert sorted(c['id'] for c in manifest['charts']) == ['neonscribe/502-blues', 'neonscribe/all-of-me']


# --- format 3: release, baseOctave, the Include tree ---------------------------

def _include_tree(root: Path) -> Path:
    inc = root / 'Include'
    (inc / 'sub').mkdir(parents=True)
    (inc / 'a.ily').write_text('% a\n')
    (inc / 'b.ily').write_text('% b\n')
    (inc / 'sub' / 'deep.ily').write_text('% deep\n')
    return inc


def _wrappers(root: Path) -> Path:
    w = root / 'Wrappers'
    w.mkdir()
    core = '\\include "../Core/All of Me - Ly Core - C.ly"\n'
    (w / 'All of Me - Ly - C Standard.ly').write_text(core + "whatKey = c'\n")
    # A bass wrapper on the same Core is not a Standard wrapper and must not be read.
    (w / 'All of Me - Ly - C Bass for Standard.ly').write_text(core + 'whatKey = c,,\n')
    return w


def test_manifest_is_format_3_with_release_and_includeVersion(tmp_path):
    a = _core(tmp_path, 'All of Me - Ly Core - C.ly')
    inc = _include_tree(tmp_path)
    m = build_manifest([a], COMMIT, [], exported_at=EXPORTED_AT, include_dir=inc,
                       release={'tag': 'v12', 'ordinal': 12})
    assert m['format'] == 'musicforge-bundle/3'
    assert m['release'] == {'ordinal': 12, 'tag': 'v12', 'publishedAt': EXPORTED_AT}
    assert m['lilypond']['includesCommit'] == COMMIT
    assert re.fullmatch(r'[0-9a-f]{12}', m['lilypond']['includeVersion'])


def test_release_flags_must_come_together(tmp_path, capsys):
    repo, _ = _repo(tmp_path)
    assert main(['--repo', str(repo), '--out', str(tmp_path / 'x.zip'), '--release-tag', 'v1']) == 2
    assert '--release-ordinal' in capsys.readouterr().err


def test_baseOctave_from_the_wrapper(tmp_path):
    a = _core(tmp_path, 'All of Me - Ly Core - C.ly')
    b = _core(tmp_path, 'Nothing Wrapped - Ly Core - C.ly')
    m = build_manifest([a, b], COMMIT, [], exported_at=EXPORTED_AT, wrappers_dir=_wrappers(tmp_path))
    by_id = {c['id']: c for c in m['charts']}
    assert by_id['neonscribe/all-of-me']['baseOctave'] == 1
    # No wrapper owns the Core: no baseOctave at all (0 would claim a real octave).
    assert 'baseOctave' not in by_id['neonscribe/nothing-wrapped']


def test_missing_or_empty_wrappers_dir_warns_and_omits_baseOctave(tmp_path, capsys):
    a = _core(tmp_path, 'All of Me - Ly Core - C.ly')
    m = build_manifest([a], COMMIT, [], exported_at=EXPORTED_AT, wrappers_dir=tmp_path / 'Wrappers')
    assert 'baseOctave' not in m['charts'][0]
    assert 'Wrappers' in capsys.readouterr().err
    (tmp_path / 'Wrappers').mkdir()
    build_manifest([a], COMMIT, [], exported_at=EXPORTED_AT, wrappers_dir=tmp_path / 'Wrappers')
    assert 'Wrappers' in capsys.readouterr().err
    full = tmp_path / 'full'
    full.mkdir()
    build_manifest([a], COMMIT, [], exported_at=EXPORTED_AT, wrappers_dir=_wrappers(full))
    assert 'Wrappers' not in capsys.readouterr().err


def test_include_path_outside_the_web_grammar_fails_the_build(tmp_path):
    a = _core(tmp_path, 'All of Me - Ly Core - C.ly')
    inc = _include_tree(tmp_path)
    (inc / 'bad name.ily').write_text('% space\n')
    with pytest.raises(ValueError, match='bad name.ily'):
        build_bundle([a], COMMIT, [], exported_at=EXPORTED_AT, include_dir=inc)


def test_include_path_grammar_matches_the_web_parser():
    from build_eric_bundle import is_safe_include_path
    for ok in ('includes/Include/a.ily', 'includes/Include/sub/deep.ily', 'includes/Include/_x-1.ily'):
        assert is_safe_include_path(ok), ok
    for bad in ('includes/Include/', 'includes/Include/.hidden', 'includes/Include/a b.ily',
                'includes/Include/sub/../x.ily', 'includes/Include/a..ily', 'includes/Other/a.ily',
                'includes/Include/a.ily\n', 'includes/Include//a.ily'):
        assert not is_safe_include_path(bad), bad


def test_cli_include_path_outside_the_grammar_exits_2(tmp_path, capsys):
    repo, _ = _repo(tmp_path)
    inc = _include_tree(repo)
    (inc / '-dash.ily').write_text('% dash\n')
    assert main(['--repo', str(repo), '--out', str(tmp_path / 'x.zip')]) == 2
    assert '-dash.ily' in capsys.readouterr().err


def test_negative_release_ordinal_is_refused(tmp_path, capsys):
    repo, _ = _repo(tmp_path)
    assert main(['--repo', str(repo), '--out', str(tmp_path / 'x.zip'), '--release-tag', 'v1', '--release-ordinal', '-1']) == 2
    assert '--release-ordinal' in capsys.readouterr().err


def test_include_version_equals_build_catalog(tmp_path):
    import build_catalog
    a = _core(tmp_path, 'All of Me - Ly Core - C.ly')
    inc = _include_tree(tmp_path)
    m = build_manifest([a], COMMIT, [], exported_at=EXPORTED_AT, include_dir=inc)
    assert m['lilypond']['includeVersion'] == build_catalog.compute_include_version(inc)


def test_the_zip_carries_every_include_file(tmp_path):
    a = _core(tmp_path, 'All of Me - Ly Core - C.ly')
    inc = _include_tree(tmp_path)
    m, files = build_bundle([a], COMMIT, [], exported_at=EXPORTED_AT, include_dir=inc)
    assert m['lilypond']['includes'] == [
        {'path': f'includes/Include/{n}', 'sha256': hashlib.sha256((inc / n).read_bytes()).hexdigest()}
        for n in ('a.ily', 'b.ily', 'sub/deep.ily')
    ]
    for entry in m['lilypond']['includes']:
        assert files[entry['path']] == (inc / entry['path'].removeprefix('includes/Include/')).read_bytes()


def test_cli_apply_writes_format_3(tmp_path, capsys):
    repo, _ = _repo(tmp_path)
    _include_tree(repo)
    _wrappers(repo)
    out = tmp_path / 'e.zip'
    assert main(['--repo', str(repo), '--out', str(out), '--release-tag', 'v7', '--release-ordinal', '7', '--apply']) == 0
    with zipfile.ZipFile(out) as z:
        manifest = json.loads(z.read('manifest.json'))
        assert 'includes/Include/sub/deep.ily' in z.namelist()
    assert manifest['release']['ordinal'] == 7 and manifest['release']['tag'] == 'v7'
    import build_catalog
    assert manifest['lilypond']['includeVersion'] == build_catalog.compute_include_version(repo / 'Include')
    by_id = {c['id']: c for c in manifest['charts']}
    assert by_id['neonscribe/all-of-me']['baseOctave'] == 1
    assert 'baseOctave' not in by_id['neonscribe/502-blues']


# --- Gate B check (a): a Core the catalog hosts as its own row gets its own bundle file ---

# The four Core files behind the catalog's two-row titles ("Stumbling" and
# "Stumbling (with harmony)"; "We Three Kings of Orient Are" Five Four and
# Waltz), with the songID stamps they carry in lilypond-data/Core.
TWO_ROW_CORES = {
    'Stumbling - Ly Core - G.ly': '2026-06-01T22:16:52.820142Z',
    'Stumbling Harmony - Ly Core - F.ly': '2026-06-01T22:16:52.774436Z',
    'We Three Kings Five Four - Ly Core - Em.ly': '2026-06-01T22:16:58.068957Z',
    'We Three Kings Waltz - Ly Core - Em.ly': '2026-06-01T22:16:58.11616Z',
}
COMMITTED_ID_MAP = TOOLS.parent / 'catalog' / 'chart_ids.json'


@pytest.mark.parametrize('map_source', ['committed', 'empty'])
def test_four_two_row_cores_get_four_distinct_bundle_ids_that_match_the_catalog(tmp_path, map_source):
    """Under Drive-wins a hosted row survives only if a Drive row carries its
    chart id, so each of the four rows needs its own manifest entry. The
    expected ids are derived the way the catalog build derives a row's chart_id
    (build_catalog.assign_chart_identity: the stamp through the id map, minting
    by filename when new), against the committed map and against an empty one."""
    import build_catalog
    from chart_ids import ambiguous_stamps

    def id_map():
        return ChartIdMap.load(COMMITTED_ID_MAP) if map_source == 'committed' else ChartIdMap.empty()

    core_dir = tmp_path / 'Core'
    core_dir.mkdir()
    cores = [_stamped(core_dir, name, stamp) for name, stamp in TWO_ROW_CORES.items()]

    manifest = build_manifest(cores, COMMIT, [], exported_at=EXPORTED_AT, id_map=id_map())
    bundle_ids = {c['path'].removeprefix('charts/').removesuffix('.ly'): c['id'] for c in manifest['charts']}
    assert len(manifest['charts']) == 4
    assert len(set(bundle_ids.values())) == 4
    assert all(path == cid for path, cid in bundle_ids.items())  # one Drive file per id

    catalog_map = id_map()
    ambiguous = ambiguous_stamps(cores)
    catalog_ids = {}
    for name, stamp in TWO_ROW_CORES.items():
        row = {'song_id': stamp, 'core_files': [name]}
        ident = build_catalog.assign_chart_identity(row, 'standard', core_dir, catalog_map, ambiguous, now=NOW)
        catalog_ids[name] = ident['chart_id']

    bundle_by_core = {
        name: next(c['id'] for c in manifest['charts'] if c['sha256'] == hashlib.sha256(core.read_bytes()).hexdigest())
        for name, core in zip(TWO_ROW_CORES, cores)
    }
    assert bundle_by_core == catalog_ids
    assert bundle_by_core == {
        'Stumbling - Ly Core - G.ly': 'neonscribe/stumbling',
        'Stumbling Harmony - Ly Core - F.ly': 'neonscribe/stumbling-harmony',
        'We Three Kings Five Four - Ly Core - Em.ly': 'neonscribe/we-three-kings-five-four',
        'We Three Kings Waltz - Ly Core - Em.ly': 'neonscribe/we-three-kings-waltz',
    }
    # The song-id half is the filename slug the catalog mints from.
    assert {cid.split('/', 1)[1] for cid in bundle_by_core.values()} == {
        song_id_from_core_filename(name) for name in TWO_ROW_CORES
    }


# --- Gate B check (c): the bundle writes the catalog's title, not the filename's ---

# Core filename -> (its header title, the title the catalog build gives the row
# it builds from that Core). The header titles are the ones these Cores carry in
# lilypond-data/Core; the qualified titles are what build_catalog's collision
# pass makes of them (two Cores, one header title, different filename titles:
# each takes the part of its filename the other lacks).
CATALOG_TITLES = {
    'St Louis Blues - Ly Core - G.ly': ('St. Louis Blues', 'St. Louis Blues'),
    'Always Waltz - Ly Core - F.ly': ('Always (3/4)', 'Always (3/4)'),
    'How Long Has This Been Going On - Ly Core - G.ly':
        ('How Long Has This Been Going On?', 'How Long Has This Been Going On?'),
    'Stumbling - Ly Core - G.ly': ('Stumbling', 'Stumbling'),
    'Stumbling Harmony - Ly Core - F.ly': ('Stumbling (with harmony)', 'Stumbling (with harmony)'),
    'We Three Kings Five Four - Ly Core - Em.ly':
        ('We Three Kings of Orient Are', 'We Three Kings of Orient Are (Five Four)'),
    'We Three Kings Waltz - Ly Core - Em.ly':
        ('We Three Kings of Orient Are', 'We Three Kings of Orient Are (Waltz)'),
}


def _headed(dir_: Path, name: str, title: str) -> Path:
    return _core(dir_, name, body=f'headerTitle = "{title}"\nheaderComposer = "Someone"\nrefrainKey = c\n')


def _standard_wrapper(wrappers: Path, core_name: str) -> Path:
    """The catalog reads a Core only through a Standard wrapper that includes it."""
    filename_title = title_from_core_filename(core_name)
    key = core_name.rsplit(' - Ly Core - ', 1)[1].removesuffix('.ly')
    w = wrappers / f'{filename_title} - Ly - {key} Standard.ly'
    w.write_text(f'\\include "../Core/{core_name}"\nwhatKey = c\n')
    return w


def test_the_bundle_writes_the_catalog_title_not_the_filename_title(tmp_path):
    core_dir, wrappers = tmp_path / 'Core', tmp_path / 'Wrappers'
    core_dir.mkdir()
    wrappers.mkdir()
    cores = []
    for name, (header, _) in CATALOG_TITLES.items():
        cores.append(_headed(core_dir, name, header))
        _standard_wrapper(wrappers, name)

    manifest = build_manifest(cores, COMMIT, [], exported_at=EXPORTED_AT, wrappers_dir=wrappers)
    # Ids still come from the filename: the title changed, the identity did not.
    by_id = {c['id']: c['title'] for c in manifest['charts']}
    titles = {name: by_id[f'neonscribe/{song_id_from_core_filename(name)}'] for name in CATALOG_TITLES}
    assert titles == {name: catalog for name, (_, catalog) in CATALOG_TITLES.items()}
    assert len(by_id) == len(CATALOG_TITLES)


def test_a_core_the_catalog_does_not_host_keeps_a_title_of_its_own(tmp_path, capsys):
    """'Buckaroo Bass Line' shares the header title 'Buckaroo' but has no Standard
    wrapper, so the catalog has no row for it: it takes its filename title rather
    than a second 'Buckaroo'. A Core with no header title takes its filename title."""
    core_dir, wrappers = tmp_path / 'Core', tmp_path / 'Wrappers'
    core_dir.mkdir()
    wrappers.mkdir()
    hosted = _headed(core_dir, 'Buckaroo - Ly Core - D.ly', 'Buckaroo')
    _standard_wrapper(wrappers, hosted.name)
    bass = _headed(core_dir, 'Buckaroo Bass Line - Ly Core - D.ly', 'Buckaroo')
    lone = _headed(core_dir, 'St Louis Blues - Ly Core - G.ly', 'St. Louis Blues')
    bare = _core(core_dir, 'All of Me - Ly Core - C.ly')

    manifest = build_manifest([hosted, bass, lone, bare], COMMIT, [], exported_at=EXPORTED_AT, wrappers_dir=wrappers)
    assert {c['id']: c['title'] for c in manifest['charts']} == {
        'neonscribe/buckaroo': 'Buckaroo',
        'neonscribe/buckaroo-bass-line': 'Buckaroo Bass Line',
        'neonscribe/st-louis-blues': 'St. Louis Blues',
        'neonscribe/all-of-me': 'All of Me',
    }
    assert "'Buckaroo' is already" in capsys.readouterr().err


def test_a_setlist_names_a_chart_by_its_catalog_title_or_its_filename_title(tmp_path, capsys):
    core_dir = tmp_path / 'Core'
    core_dir.mkdir()
    core = _headed(core_dir, 'St Louis Blues - Ly Core - G.ly', 'St. Louis Blues')
    _, files = build_bundle([core], COMMIT, [('Set', ['St. Louis Blues', 'st louis blues'])], exported_at=EXPORTED_AT)
    songs = json.loads(files['setlists/set.json'])['songs']
    assert songs == [{'title': 'St. Louis Blues', 'chartId': 'neonscribe/st-louis-blues'}] * 2


def test_one_core_under_two_wrapper_names_takes_the_first_rows_title(tmp_path):
    """Bernie's Tune's one Core under two wrapper names is one catalog row and
    one bundle chart, titled with the plain title."""
    core_dir, wrappers = tmp_path / 'Core', tmp_path / 'Wrappers'
    core_dir.mkdir()
    wrappers.mkdir()
    core = _headed(core_dir, "Bernie's Tune - Ly Core - Dm.ly", "Bernie's Tune")
    _standard_wrapper(wrappers, core.name)
    (wrappers / "Bernie's Tune Lyrics - Ly - Dm Standard.ly").write_text(f'\\include "../Core/{core.name}"\n')
    manifest = build_manifest([core], COMMIT, [], exported_at=EXPORTED_AT, wrappers_dir=wrappers)
    assert [c['title'] for c in manifest['charts']] == ["Bernie's Tune"]


def test_a_title_table_the_catalog_pass_cannot_write_fails_the_build(tmp_path, monkeypatch):
    """A schema mismatch is not a per-wrapper failure: every title would fall
    back silently. The builder raises instead of warning wrapper by wrapper."""
    import sqlite3
    import build_eric_bundle

    real_connect = sqlite3.connect

    def no_qualifier_column(*args, **kwargs):
        conn = real_connect(*args, **kwargs)
        real_execute = conn.execute

        def execute(sql, *params):
            return real_execute(sql.replace(', title_qualifier TEXT', ''), *params)
        return type('Conn', (), {'execute': staticmethod(execute), 'commit': conn.commit})()

    monkeypatch.setattr(build_eric_bundle.sqlite3, 'connect', no_qualifier_column)
    core_dir, wrappers = tmp_path / 'Core', tmp_path / 'Wrappers'
    core_dir.mkdir()
    wrappers.mkdir()
    core = _headed(core_dir, 'St Louis Blues - Ly Core - G.ly', 'St. Louis Blues')
    _standard_wrapper(wrappers, core.name)
    with pytest.raises(sqlite3.OperationalError, match='title_qualifier'):
        build_manifest([core], COMMIT, [], exported_at=EXPORTED_AT, wrappers_dir=wrappers)


def test_a_title_taken_by_header_and_filename_alike_is_warned(tmp_path, capsys):
    core_dir = tmp_path / 'Core'
    core_dir.mkdir()
    a = _headed(core_dir, 'Act Naturally - Ly Core - G.ly', 'Act Naturally')
    b = _headed(core_dir, 'Act Naturally - Ly Core - G Chords.ly', 'Act Naturally')
    manifest = build_manifest([a, b], COMMIT, [], exported_at=EXPORTED_AT)
    assert [c['title'] for c in manifest['charts']] == ['Act Naturally', 'Act Naturally']
    assert "'Act Naturally' is already another chart's title" in capsys.readouterr().err


def test_a_filename_fallback_that_is_taken_too_is_warned(tmp_path, capsys):
    core_dir = tmp_path / 'Core'
    core_dir.mkdir()
    a = _headed(core_dir, 'Buckaroo - Ly Core - D.ly', 'Buckaroo')
    b = _headed(core_dir, 'Buckaroo Bass Line - Ly Core - C.ly', 'Buckaroo Bass Line')
    c = _headed(core_dir, 'Buckaroo Bass Line - Ly Core - D.ly', 'Buckaroo')
    manifest = build_manifest([a, b, c], COMMIT, [], exported_at=EXPORTED_AT)
    assert sorted(ch['title'] for ch in manifest['charts']) == ['Buckaroo', 'Buckaroo Bass Line', 'Buckaroo Bass Line']
    assert "'Buckaroo Bass Line' is already another chart's title and the filename gives no other" in capsys.readouterr().err
