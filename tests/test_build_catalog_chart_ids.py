"""build_catalog.assign_chart_identity — the catalog side of the chart id map (stage 2)."""
import hashlib
from pathlib import Path

from build_catalog import assign_chart_identity
from chart_ids import ChartIdMap

NOW = '2026-10-08T00:00:00Z'


def _core(dir_: Path, name: str, stamp: str | None) -> Path:
    dir_.mkdir(parents=True, exist_ok=True)
    p = dir_ / name
    p.write_text((f'songID = "{stamp}"\n' if stamp else '') + 'refrainKey = c\n')
    return p


def _song(core_name: str, stamp: str | None) -> dict:
    return {'title': 'x', 'core_files': [core_name], 'song_id': stamp}


def test_standard_known_stamp_keeps_its_id_after_rename(tmp_path):
    core = _core(tmp_path, 'All Of Me (Simons) - Ly Core - C.ly', 's1')
    m = ChartIdMap.empty()
    m.mint('s1', 'neonscribe', 'All of Me - Ly Core - C.ly', now=NOW)
    r = assign_chart_identity(_song(core.name, 's1'), 'standard', tmp_path, m, {}, now=NOW)
    assert r == {'chart_id': 'neonscribe/all-of-me', 'chart_sha256': hashlib.sha256(core.read_bytes()).hexdigest(), 'skipped': None}
    assert m.new_mints == [('s1', 'neonscribe/all-of-me')]


def test_standard_new_stamp_mints_and_records(tmp_path):
    core = _core(tmp_path, 'New Tune - Ly Core - G.ly', 's2')
    m = ChartIdMap.empty()
    r = assign_chart_identity(_song(core.name, 's2'), 'standard', tmp_path, m, {}, now=NOW)
    assert r['chart_id'] == 'neonscribe/new-tune'
    assert m.get('s2') == 'neonscribe/new-tune'


def test_two_rows_one_core_share_the_id(tmp_path):
    core = _core(tmp_path, "Bernie's Tune - Ly Core - Bb.ly", 's3')
    m = ChartIdMap.empty()
    a = assign_chart_identity(_song(core.name, 's3'), 'standard', tmp_path, m, {}, now=NOW)
    b = assign_chart_identity(_song(core.name, 's3'), 'standard', tmp_path, m, {}, now=NOW)
    assert a['chart_id'] == b['chart_id'] == 'neonscribe/bernie-s-tune'
    assert len(m.new_mints) == 1


def test_no_stamp_is_unminted_but_versioned(tmp_path):
    core = _core(tmp_path, 'No Stamp - Ly Core - C.ly', None)
    m = ChartIdMap.empty()
    r = assign_chart_identity(_song(core.name, None), 'standard', tmp_path, m, {}, now=NOW)
    assert r['chart_id'] is None and r['skipped'] == 'no-stamp'
    assert r['chart_sha256'] == hashlib.sha256(core.read_bytes()).hexdigest()
    assert m.new_mints == []


def test_ambiguous_stamp_is_unminted(tmp_path):
    core = _core(tmp_path, 'Jazz Blues - Ly Core - F.ly', 'shared')
    m = ChartIdMap.empty()
    r = assign_chart_identity(_song(core.name, 'shared'), 'standard', tmp_path, m, {'shared': [core.name, 'Jazz Minor Blues - Ly Core - Dm.ly']}, now=NOW)
    assert r['chart_id'] is None and r['skipped'] == 'ambiguous'
    assert m.new_mints == []


def test_custom_is_keyed_by_filename_under_musicforge(tmp_path):
    core = _core(tmp_path, 'My Song - Ly Core - Bb.ly', None)
    m = ChartIdMap.empty()
    r = assign_chart_identity(_song(core.name, None), 'custom', tmp_path, m, {}, now=NOW)
    assert r['chart_id'] == 'musicforge/my-song'
    assert m.get('custom:My Song - Ly Core - Bb.ly') == 'musicforge/my-song'


def test_no_map_assigns_nothing_but_still_hashes(tmp_path):
    core = _core(tmp_path, 'All of Me - Ly Core - C.ly', 's1')
    r = assign_chart_identity(_song(core.name, 's1'), 'standard', tmp_path, None, {}, now=NOW)
    assert r['chart_id'] is None and r['skipped'] == 'no-map' and r['chart_sha256'] is not None


def test_missing_core_has_no_hash(tmp_path):
    m = ChartIdMap.empty()
    r = assign_chart_identity(_song('Gone - Ly Core - C.ly', 's9'), 'standard', tmp_path, m, {}, now=NOW)
    assert r == {'chart_id': None, 'chart_sha256': None, 'skipped': 'no-core'}


def test_copied_core_on_a_known_stamp_leaves_the_original_its_id(tmp_path):
    """Eric copies a published Core to make a variant: both files carry the
    stamp. The file the map recorded keeps its served id; the copy is new and
    unminted until Eric re-stamps it (ruling (a))."""
    original = _core(tmp_path, 'Act Naturally - Ly Core - G.ly', 'an')
    copy = _core(tmp_path, 'Act Naturally - Ly Core - G Chords.ly', 'an')
    m = ChartIdMap.empty()
    m.mint('an', 'neonscribe', original.name, now=NOW)
    m.new_mints.clear()
    ambiguous = {'an': sorted([original.name, copy.name])}
    kept = assign_chart_identity(_song(original.name, 'an'), 'standard', tmp_path, m, ambiguous, now=NOW)
    assert kept['chart_id'] == 'neonscribe/act-naturally' and kept['skipped'] is None
    new = assign_chart_identity(_song(copy.name, 'an'), 'standard', tmp_path, m, ambiguous, now=NOW)
    assert new['chart_id'] is None and new['skipped'] == 'ambiguous'
    assert new['chart_sha256'] == hashlib.sha256(copy.read_bytes()).hexdigest()
    assert m.new_mints == []


# --- the CLI flags (subprocess; build_catalog.py resolves lilypond-data beside itself) ---

import json  # noqa: E402
import subprocess  # noqa: E402
import sys  # noqa: E402

import pytest  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
needs_checkout = pytest.mark.skipif(not (REPO / 'lilypond-data' / 'Wrappers').is_dir(),
                                    reason='lilypond-data checkout needed')


def _build(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, str(REPO / 'build_catalog.py'), '--skip-ranges', *args],
                          capture_output=True, text=True, cwd=REPO)


@needs_checkout
def test_cli_missing_map_exits_1(tmp_path):
    r = _build('--output', str(tmp_path / 'c.db'), '--chart-ids', '/nonexistent/x.json')
    assert r.returncode == 1
    assert 'chart id map not found:' in r.stderr


@needs_checkout
def test_cli_write_without_read_exits_1(tmp_path):
    out = tmp_path / 'written.json'
    r = _build('--output', str(tmp_path / 'c.db'), '--write-chart-ids', str(out))
    assert r.returncode == 1
    assert '--write-chart-ids needs --chart-ids' in r.stderr
    assert not out.exists()


@needs_checkout
def test_cli_failed_build_does_not_write_the_map(tmp_path):
    """One standard row mints into an empty map, then a broken custom wrapper
    fails the build: the mints must not reach --write-chart-ids."""
    empty = tmp_path / 'map.json'
    empty.write_text(json.dumps({'version': 1, 'ids': {}}))
    custom = tmp_path / 'custom'
    (custom / 'Wrappers').mkdir(parents=True)
    (custom / 'Core').mkdir()
    # A Standard wrapper whose filename has no ' - Ly - <key>': extract_song_info raises, the build records a FAILED row.
    (custom / 'Wrappers' / 'Unparseable Standard.ly').write_text('% nothing\n')
    out = tmp_path / 'written.json'
    r = _build('--output', str(tmp_path / 'c.db'), '--limit', '1', '--custom-dir', str(custom),
               '--chart-ids', str(empty), '--write-chart-ids', str(out))
    assert r.returncode == 1, r.stdout[-1500:]
    assert 'BUILD FAILED' in r.stdout
    assert 'minted neonscribe/' in r.stdout  # the map did take a mint before the failure
    assert not out.exists()
