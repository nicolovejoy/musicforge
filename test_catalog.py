#!/usr/bin/env python3
"""
Tests for catalog build process.

Run with: python3 test_catalog.py
Or with pytest: pytest test_catalog.py -v
"""

import json
import pytest
import sqlite3
import subprocess
import tempfile
import os
from pathlib import Path


def build_catalog(output_path: str, custom_dir: str = None, skip_ranges: bool = True, chart_ids: str = None) -> str:
    """Build catalog and return path to database."""
    cmd = ["python3", "build_catalog.py", "--output", output_path]

    if skip_ranges:
        cmd.append("--skip-ranges")

    if custom_dir:
        cmd.extend(["--custom-dir", custom_dir])

    if chart_ids:
        cmd.extend(["--chart-ids", chart_ids])

    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"Build failed: {result.stderr}")

    return output_path


# db.py holds the catalog path and its schema flags in module globals, so
# db.init_db(temp_catalog) leaks into every later test in the same process
# (#218). The temp catalog is unlinked in each `finally` below, after which
# sqlite happily reopens the vanished path as an empty database and the next
# db.get_connection() dies with "no such table: songs". Snapshot before
# init_db, restore in the same `finally` that removes the file.
_DB_MODULE_STATE = (
    '_db_path',
    '_has_whatkey_octave',
    '_has_available_options',
    '_has_presets',
    '_has_has_lyrics',
    '_has_song_id',
    '_has_work_title',
    '_has_title_qualifier',
)


def _snapshot_db_state():
    """Capture db.py's module globals so a temp init_db() can be undone."""
    import db
    return {name: getattr(db, name) for name in _DB_MODULE_STATE}


def _restore_db_state(saved):
    """Put db.py back the way _snapshot_db_state() found it."""
    import db
    for name, value in saved.items():
        setattr(db, name, value)


def test_standard_songs_included():
    """Catalog should include 700+ standard songs from lilypond-data."""
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        db_path = f.name

    try:
        build_catalog(db_path)

        conn = sqlite3.connect(db_path)
        count = conn.execute("SELECT COUNT(*) FROM songs WHERE source = 'standard'").fetchone()[0]
        conn.close()

        assert count > 700, f"Expected 700+ standard songs, got {count}"
        print(f"OK: {count} standard songs found")
    finally:
        os.unlink(db_path)


INVENTED_CUSTOM_TITLE = "Made-Up Tune for the Catalog Tests"


def _write_invented_custom_chart(root: Path) -> Path:
    """A custom-charts folder holding one invented chart: a Core and its
    Standard wrapper. custom-charts/ in the repo holds no charts, so the tests
    of the --custom-dir path bring their own. The tune is made up for this
    file (four bars, no real song). No fixture argument: `python
    test_catalog.py` calls these tests bare."""
    wrappers_dir = root / "Wrappers"
    core_dir = root / "Core"
    wrappers_dir.mkdir(parents=True)
    core_dir.mkdir(parents=True)

    (core_dir / "Made-Up Tune - Ly Core - C.ly").write_text(
        '\\version "2.24.0"\n'
        '\n'
        '\\header {\n'
        f'  title = "{INVENTED_CUSTOM_TITLE}"\n'
        '  composer = "Nobody At All"\n'
        '}\n'
        '\n'
        'refrainKey = c\n'
        '\n'
        'refrainChords = \\chordmode {\n'
        '  c1 | f1 | g1:7 | c1 |\n'
        '}\n'
        '\n'
        'refrainMelody = \\relative c\' {\n'
        '  \\key c \\major\n'
        '  \\time 4/4\n'
        '  c4 e g e | f a c a | g b d f | e1 \\bar "|."\n'
        '}\n'
    )
    (wrappers_dir / "Made-Up Tune - Ly - C Standard.ly").write_text(
        '\\version "2.24.0"\n'
        '\n'
        '\\include "english.ly"\n'
        '\n'
        'instrument = "Standard Key"\n'
        'whatKey = c\n'
        'whatClef = "treble"\n'
        '\n'
        '\\include "../Core/Made-Up Tune - Ly Core - C.ly"\n'
    )
    return root


def test_custom_songs_included():
    """Catalog should include custom songs when --custom-dir is provided."""
    import shutil
    work = Path(tempfile.mkdtemp())
    db_path = str(work / "catalog.db")

    try:
        custom_dir = _write_invented_custom_chart(work / "custom-charts")
        build_catalog(db_path, custom_dir=str(custom_dir))

        conn = sqlite3.connect(db_path)
        count = conn.execute("SELECT COUNT(*) FROM songs WHERE source = 'custom'").fetchone()[0]
        conn.close()

        assert count == 1, f"Expected the 1 invented custom song, got {count}"
        print(f"OK: {count} custom song found")
    finally:
        shutil.rmtree(work, ignore_errors=True)


def _git_out(*args: str) -> str | None:
    result = subprocess.run(['git', *args], capture_output=True, text=True)
    return result.stdout.strip() if result.returncode == 0 else None


def _lilypond_data_at_the_pin() -> tuple[bool, str]:
    """(True, sha) when lilypond-data is checked out at the commit this repo pins.

    The seed was cut for the pin. update-catalog.yml runs this file at Eric's
    HEAD, where a new Core would rightly mint, so the seed checks only hold here."""
    repo = Path(__file__).resolve().parent
    tree = _git_out('-C', str(repo), 'ls-tree', 'HEAD', 'lilypond-data')
    pinned = tree.split()[2] if tree and len(tree.split()) >= 3 else None
    head = _git_out('-C', str(repo / 'lilypond-data'), 'rev-parse', 'HEAD')
    return (pinned is not None and head == pinned), f'lilypond-data at {head}, pin {pinned}'


def test_chart_ids_from_the_seed():
    """At the pinned lilypond-data, a build from the committed seed mints nothing
    and writes back a map byte-identical to the seed; every stamped standard row
    carries a neonscribe id and every custom row a musicforge id. Skips at any
    other lilypond-data commit (Eric's HEAD in update-catalog.yml)."""
    at_pin, where = _lilypond_data_at_the_pin()
    if not at_pin:
        pytest.skip(f'seed check needs the pinned lilypond-data ({where})')
    work = Path(tempfile.mkdtemp())
    try:
        seed = Path('catalog/chart_ids.json')
        seed_copy = work / 'seed.json'
        seed_copy.write_bytes(seed.read_bytes())
        written = work / 'written.json'
        db_path = work / 'catalog.db'
        result = subprocess.run(
            ['python3', 'build_catalog.py', '--output', str(db_path), '--skip-ranges',
             '--custom-dir', 'custom-charts', '--chart-ids', str(seed_copy), '--write-chart-ids', str(written)],
            capture_output=True, text=True)
        assert result.returncode == 0, result.stdout[-2000:] + result.stderr[-2000:]
        assert ', 0 minted this run,' in result.stdout, \
            [line for line in result.stdout.splitlines() if 'Chart ids:' in line or 'minted ' in line]
        assert written.read_bytes() == seed.read_bytes()
        conn = sqlite3.connect(db_path)
        total = conn.execute("SELECT count(*) FROM songs WHERE source='standard' AND song_id IS NOT NULL").fetchone()[0]
        minted = conn.execute("SELECT count(*) FROM songs WHERE source='standard' AND chart_id LIKE 'neonscribe/%'").fetchone()[0]
        # Only rows on a shared stamp (2 Cores at the pin) may lack an id.
        assert total - minted <= 4, f'{total - minted} stamped standard rows without a chart_id'
        custom = conn.execute("SELECT count(*) FROM songs WHERE source='custom'").fetchone()[0]
        custom_minted = conn.execute("SELECT count(*) FROM songs WHERE source='custom' AND chart_id LIKE 'musicforge/%'").fetchone()[0]
        assert custom == custom_minted
        assert conn.execute("SELECT count(*) FROM songs WHERE chart_sha256 IS NULL AND core_files != '[]'").fetchone()[0] == 0
        conn.close()
    finally:
        import shutil
        shutil.rmtree(work, ignore_errors=True)


def test_specific_custom_song_exists():
    """A chart under --custom-dir is in the catalog under its header title,
    with source='custom'."""
    import shutil
    work = Path(tempfile.mkdtemp())
    db_path = str(work / "catalog.db")

    try:
        custom_dir = _write_invented_custom_chart(work / "custom-charts")
        build_catalog(db_path, custom_dir=str(custom_dir))

        conn = sqlite3.connect(db_path)
        row = conn.execute(
            "SELECT title, source FROM songs WHERE title = ?", (INVENTED_CUSTOM_TITLE,)
        ).fetchone()
        conn.close()

        assert row is not None, f"Custom chart '{INVENTED_CUSTOM_TITLE}' not found"
        assert row[1] == "custom", f"Expected source='custom', got '{row[1]}'"
        print(f"OK: Found '{row[0]}' with source='{row[1]}'")
    finally:
        shutil.rmtree(work, ignore_errors=True)


def test_no_custom_songs_without_flag():
    """Without --custom-dir, no custom songs should be included."""
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        db_path = f.name

    try:
        build_catalog(db_path)  # No custom_dir

        conn = sqlite3.connect(db_path)
        count = conn.execute("SELECT COUNT(*) FROM songs WHERE source = 'custom'").fetchone()[0]
        conn.close()

        assert count == 0, f"Expected 0 custom songs without --custom-dir, got {count}"
        print("OK: No custom songs when --custom-dir not provided")
    finally:
        os.unlink(db_path)


def test_tempo_data_populated():
    """Catalog should have tempo data for the majority of songs."""
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        db_path = f.name

    try:
        build_catalog(db_path)

        conn = sqlite3.connect(db_path)
        total = conn.execute("SELECT COUNT(*) FROM songs").fetchone()[0]
        with_tempo = conn.execute(
            "SELECT COUNT(*) FROM songs WHERE tempo_bpm IS NOT NULL"
        ).fetchone()[0]
        conn.close()

        assert with_tempo > 700, f"Expected 700+ songs with tempo_bpm, got {with_tempo}/{total}"
        print(f"OK: {with_tempo}/{total} songs have tempo data")
    finally:
        os.unlink(db_path)


def test_search_count_matches_results():
    """search_songs() COUNT query must match the actual result count."""
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        db_path = f.name

    saved_db_state = _snapshot_db_state()
    try:
        build_catalog(db_path)

        import db
        db.init_db(db_path)

        songs, total = db.search_songs(query="agua", limit=50, offset=0)
        assert total == len(songs), (
            f"COUNT ({total}) != result length ({len(songs)}) for query 'agua'"
        )
        assert total >= 1, "Expected at least 1 result for 'agua'"
        print(f"OK: search 'agua' returned {len(songs)} results, count={total}")
    finally:
        _restore_db_state(saved_db_state)
        os.unlink(db_path)


def test_diacritics_search():
    """Searching without diacritics should find songs with diacritics."""
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        db_path = f.name

    saved_db_state = _snapshot_db_state()
    try:
        build_catalog(db_path)

        import db
        db.init_db(db_path)

        songs, total = db.search_songs(query="agua", limit=50, offset=0)
        titles = [s['title'] for s in songs]
        match = any("gua de Beber" in t for t in titles)
        assert match, f"Expected 'Água de Beber' in results, got: {titles}"
        print(f"OK: diacritics search found: {titles}")
    finally:
        _restore_db_state(saved_db_state)
        os.unlink(db_path)


def test_filename_title_fallback():
    """Searching by old filename-derived title should still find the song."""
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        db_path = f.name

    saved_db_state = _snapshot_db_state()
    try:
        build_catalog(db_path)

        conn = sqlite3.connect(db_path)
        # Find a song where title differs from filename_title
        row = conn.execute(
            "SELECT title, filename_title FROM songs "
            "WHERE title != filename_title AND filename_title IS NOT NULL "
            "LIMIT 1"
        ).fetchone()
        conn.close()

        assert row is not None, "No songs with differing title/filename_title found"
        header_title, filename_title = row[0], row[1]

        import db
        db.init_db(db_path)

        songs, total = db.search_songs(query=filename_title.lower(), limit=50, offset=0)
        titles = [s['title'] for s in songs]
        assert header_title in titles, (
            f"Expected '{header_title}' when searching '{filename_title}', got: {titles}"
        )
        print(f"OK: filename_title fallback found '{header_title}' via '{filename_title}'")
    finally:
        _restore_db_state(saved_db_state)
        os.unlink(db_path)


def test_presets_ingested_and_served():
    """Wrapper presets (#140) survive build → db → both query paths.

    Guards against the silent-empty-chips failure: presets dropping out
    anywhere in the pipeline leaves the UI rendering no chips with no error.
    """
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        db_path = f.name

    saved_db_state = _snapshot_db_state()
    try:
        build_catalog(db_path)

        import db
        db.init_db(db_path)

        # Majority of songs should carry presets (801/818 in prod at last check).
        all_songs = db.get_all_songs()
        with_presets = [s for s in all_songs if s.get('presets')]
        assert len(with_presets) > 700, (
            f"Expected 700+ songs with presets, got {len(with_presets)}/{len(all_songs)}"
        )

        # Known stable example: 'Deed I Do has a standard key plus a
        # Blossom Dearie singer key.
        deed = next((s for s in all_songs if s['title'] == "'Deed I Do"), None)
        assert deed is not None, "'Deed I Do missing from catalog"
        subtitles = [p['subtitle'] for p in deed['presets']]
        assert "Standard Key" in subtitles, f"presets: {subtitles}"
        assert any('Blossom Dearie' in s for s in subtitles), f"presets: {subtitles}"

        # Preset shape matches the WrapperPreset contract both clients decode.
        preset = deed['presets'][0]
        for field in ('subtitle', 'key', 'octave', 'clef', 'isStandard', 'isAlternate', 'singers', 'options'):
            assert field in preset, f"preset missing '{field}': {preset}"

        # Per-song fetch path returns the same presets (was omitted from its
        # SELECT until 2026-06-09).
        by_title = db.get_song_by_title("'Deed I Do")
        assert by_title is not None
        assert by_title['presets'] == deed['presets'], (
            "get_song_by_title presets diverge from get_all_songs"
        )
        print(f"OK: {len(with_presets)}/{len(all_songs)} songs carry presets; both paths agree")
    finally:
        _restore_db_state(saved_db_state)
        os.unlink(db_path)


# =============================================================================
# Unit tests for extract_tempo_from_core()
# =============================================================================

from build_catalog import extract_tempo_from_core


def _write_core(tmp_path: Path, content: str) -> Path:
    """Write content to a temp .ly file and return its path."""
    p = tmp_path / "test_core.ly"
    p.write_text(content)
    return p


def test_tempo_new_format_tempoFour(tmp_path):
    """New macro: \\tempoFour with style and source."""
    p = _write_core(tmp_path, r'\tempoFour "Ballad [Chet Baker 1959]" 75')
    result = extract_tempo_from_core(p)
    assert result['tempo_bpm'] == 75
    assert result['tempo_note_value'] == 4
    assert result['tempo_style'] == 'Ballad'
    assert result['tempo_source'] == 'Chet Baker 1959'


def test_tempo_new_format_tempoEight(tmp_path):
    """New macro: \\tempoEight."""
    p = _write_core(tmp_path, r'\tempoEight "Medium Swing [Miles Davis 1960]" 135')
    result = extract_tempo_from_core(p)
    assert result['tempo_bpm'] == 135
    assert result['tempo_note_value'] == 8
    assert result['tempo_style'] == 'Medium Swing'
    assert result['tempo_source'] == 'Miles Davis 1960'


def test_tempo_new_format_tempoHalf(tmp_path):
    """New macro: \\tempoHalf."""
    p = _write_core(tmp_path, r'\tempoHalf "Bright Swing" 100')
    result = extract_tempo_from_core(p)
    assert result['tempo_bpm'] == 100
    assert result['tempo_note_value'] == 2
    assert result['tempo_style'] == 'Bright Swing'
    assert result['tempo_source'] is None


def test_tempo_old_format_with_bpm(tmp_path):
    """Old format: \\tempo with note value and BPM."""
    p = _write_core(tmp_path, r'\tempo "Medium Swing [Art Blakey 1958]" 4 = 108')
    result = extract_tempo_from_core(p)
    assert result['tempo_bpm'] == 108
    assert result['tempo_note_value'] == 4
    assert result['tempo_style'] == 'Medium Swing'
    assert result['tempo_source'] == 'Art Blakey 1958'


def test_tempo_old_format_no_source(tmp_path):
    """Old format: \\tempo without bracketed source."""
    p = _write_core(tmp_path, r'\tempo "Ballad" 4 = 75')
    result = extract_tempo_from_core(p)
    assert result['tempo_bpm'] == 75
    assert result['tempo_note_value'] == 4
    assert result['tempo_style'] == 'Ballad'
    assert result['tempo_source'] is None


def test_tempo_old_format_freely(tmp_path):
    """Old format: \\tempo "Freely" — no BPM or note value."""
    p = _write_core(tmp_path, r'\tempo "Freely"')
    result = extract_tempo_from_core(p)
    assert result['tempo_bpm'] is None
    assert result['tempo_note_value'] is None
    assert result['tempo_style'] == 'Freely'
    assert result['tempo_source'] is None


def test_time_signature(tmp_path):
    """Time signature extraction."""
    p = _write_core(tmp_path, r'\time 3/4')
    result = extract_tempo_from_core(p)
    assert result['time_signature'] == '3/4'


def test_tempo_and_time_together(tmp_path):
    """Both tempo and time signature in same file."""
    p = _write_core(tmp_path, '''
\\tempoFour "Waltz [Bill Evans 1961]" 140
\\time 3/4
''')
    result = extract_tempo_from_core(p)
    assert result['tempo_bpm'] == 140
    assert result['tempo_note_value'] == 4
    assert result['tempo_style'] == 'Waltz'
    assert result['tempo_source'] == 'Bill Evans 1961'
    assert result['time_signature'] == '3/4'


def test_no_tempo(tmp_path):
    """File with no tempo or time signature."""
    p = _write_core(tmp_path, 'melody = { c d e f }')
    result = extract_tempo_from_core(p)
    assert result['tempo_bpm'] is None
    assert result['tempo_note_value'] is None
    assert result['tempo_style'] is None
    assert result['tempo_source'] is None
    assert result['time_signature'] is None


def test_nonexistent_file():
    """Nonexistent file returns all None."""
    result = extract_tempo_from_core(Path("/nonexistent/file.ly"))
    assert result['tempo_bpm'] is None
    assert result['tempo_style'] is None
    assert result['time_signature'] is None


# =============================================================================
# Unit tests for the wrapper tempo override (#140 Part B)
#
# NOTE: these are registered in the __main__ list at the bottom. CI runs this
# file as `python test_catalog.py`, which only executes the functions in that
# list — a test that isn't listed there never runs on a runner.
# =============================================================================

from build_catalog import apply_wrapper_tempo_override, split_tempo_description


def test_split_tempo_description_with_attribution():
    assert split_tempo_description('Ballad [Chet Baker 1959]') == ('Ballad', 'Chet Baker 1959')


def test_split_tempo_description_without_attribution():
    assert split_tempo_description('Bright Swing') == ('Bright Swing', None)


def test_split_tempo_description_empty():
    assert split_tempo_description('') == (None, None)
    assert split_tempo_description(None) == (None, None)


def _core_tempo(style='Ballad', source='Ahmad Jamal 1955', bpm=70, note=4, macro='Four'):
    return {
        'tempo_style': style,
        'tempo_source': source,
        'tempo_bpm': bpm,
        'tempo_note_value': note,
        'time_signature': '4/4',
        'tempo_macro': macro,
    }


def test_override_absent_is_a_no_op():
    """No wrapper tempo vars -> the Core's tempo stands."""
    out = apply_wrapper_tempo_override(_core_tempo(), {})
    assert (out['tempo_style'], out['tempo_source'], out['tempo_bpm']) == \
        ('Ballad', 'Ahmad Jamal 1955', 70)


def test_override_replaces_both():
    """The real Spring Is Here Bill Evans case."""
    out = apply_wrapper_tempo_override(_core_tempo(), {
        'tempoIndication': 'Slow Ballad [Bill Evans 1960]',
        'tempoBPM': 57,
    })
    assert out['tempo_style'] == 'Slow Ballad'
    assert out['tempo_source'] == 'Bill Evans 1960'
    assert out['tempo_bpm'] == 57
    assert out['tempo_note_value'] == 4  # macro name owns the unit, never overridden


def test_override_indication_only_keeps_core_bpm():
    out = apply_wrapper_tempo_override(_core_tempo(), {'tempoIndication': 'Rubato'})
    assert out['tempo_style'] == 'Rubato'
    assert out['tempo_source'] is None
    assert out['tempo_bpm'] == 70


def test_override_bpm_only_keeps_core_indication():
    out = apply_wrapper_tempo_override(_core_tempo(), {'tempoBPM': 96})
    assert out['tempo_style'] == 'Ballad'
    assert out['tempo_source'] == 'Ahmad Jamal 1955'
    assert out['tempo_bpm'] == 96


def test_override_empty_indication_clears_text():
    """tempo.ily renders no text for "" — the catalog must say so too."""
    out = apply_wrapper_tempo_override(_core_tempo(), {'tempoIndication': ''})
    assert out['tempo_style'] is None
    assert out['tempo_source'] is None
    assert out['tempo_bpm'] == 70


def test_override_zero_bpm_clears_bpm_and_note_value():
    """tempoBPM = 0 means "no BPM", not 0 beats per minute."""
    out = apply_wrapper_tempo_override(_core_tempo(), {'tempoBPM': 0})
    assert out['tempo_bpm'] is None
    assert out['tempo_note_value'] is None
    assert out['tempo_style'] == 'Ballad'


def test_override_inert_without_tempo_ily_macro():
    """LilyPond's builtin \\tempo never reads the wrapper variables, so an
    override on an old-format Core would misreport the engraved page."""
    core = _core_tempo(style='Medium Swing', source=None, bpm=108, macro=None)
    out = apply_wrapper_tempo_override(core, {'tempoIndication': 'Rubato', 'tempoBPM': 40})
    assert out['tempo_style'] == 'Medium Swing'
    assert out['tempo_bpm'] == 108


def test_override_does_not_mutate_input():
    core = _core_tempo()
    apply_wrapper_tempo_override(core, {'tempoBPM': 57})
    assert core['tempo_bpm'] == 70


# =============================================================================
# Real-corpus integration: Spring Is Here (#140 Part B)
# =============================================================================

def test_spring_is_here_wrapper_tempo_reaches_song_row():
    """Eric's live tempo wrappers, end to end through extract_song_info.

    'Spring Is Here Bill Evans - Ly - Ab Standard.ly' is the default wrapper of
    its song and overrides the shared Core's `\\tempoFour "Ballad [Ahmad Jamal
    1955]" 70`. The plain 'Spring Is Here' default wrapper sets no tempo vars
    and must still report the Core's tempo — that pair is the whole contract.
    """
    from build_catalog import LILYPOND_DATA, extract_song_info

    wrappers = LILYPOND_DATA / "Wrappers"
    core_dir = LILYPOND_DATA / "Core"
    if not (wrappers / "Spring Is Here Bill Evans - Ly - Ab Standard.ly").exists():
        print("SKIP: lilypond-data submodule not checked out")
        return

    overridden = extract_song_info(
        wrappers / "Spring Is Here Bill Evans - Ly - Ab Standard.ly", core_dir=core_dir)
    assert overridden['tempo_style'] == 'Slow Ballad', overridden
    assert overridden['tempo_source'] == 'Bill Evans 1960', overridden
    assert overridden['tempo_bpm'] == 57, overridden
    assert overridden['tempo_note_value'] == 4, overridden
    assert 'tempo_macro' not in overridden, "build-time key must not reach the row"

    plain = extract_song_info(
        wrappers / "Spring Is Here - Ly - Ab Standard.ly", core_dir=core_dir)
    assert plain['tempo_style'] == 'Ballad', plain
    assert plain['tempo_source'] == 'Ahmad Jamal 1955', plain
    assert plain['tempo_bpm'] == 70, plain

    print("OK: Spring Is Here wrapper tempo override lands; plain wrapper keeps Core tempo")


def test_wrapper_tempo_present_in_presets():
    """Preset-level ingestion (#140 Part A) still carries the same values, so a
    non-default rendition can surface its own tempo."""
    from build_catalog import LILYPOND_DATA
    from wrapper_presets import build_presets_by_core, to_catalog_preset

    wrappers = LILYPOND_DATA / "Wrappers"
    if not wrappers.exists():
        print("SKIP: lilypond-data submodule not checked out")
        return

    by_core = build_presets_by_core(wrappers)
    presets = [to_catalog_preset(p)
               for p in by_core.get("Spring Is Here - Ly Core - Ab.ly", [])]
    assert presets, "expected Spring Is Here presets"

    ella = [p for p in presets if p['singers'] == ['Ella Fitzgerald']]
    assert ella, [p['subtitle'] for p in presets]
    assert all(p['tempoIndication'] == 'Ballad [Ella Fitzgerald 1956]' for p in ella), ella
    assert all(p['tempoBPM'] == 72 for p in ella), ella

    # The plain Standard wrapper sets no tempo vars -> nulls, not the Core's value.
    plain = [p for p in presets if p['subtitle'] == 'Standard Key']
    assert plain and plain[0]['tempoIndication'] is None and plain[0]['tempoBPM'] is None

    print(f"OK: {len(presets)} Spring Is Here presets carry wrapper tempo")


# =============================================================================
# Unit tests for extract_has_lyrics() — universal hideLyrics support
# =============================================================================

from build_catalog import extract_has_lyrics


def test_has_lyrics_with_refrain_lyrics(tmp_path):
    p = _write_core(tmp_path, 'refrainLyrics = \\lyricmode { the way you look to night }\n')
    assert extract_has_lyrics(p) is True


def test_has_lyrics_without_refrain_lyrics(tmp_path):
    p = _write_core(tmp_path, 'melody = { c d e f }\n')
    assert extract_has_lyrics(p) is False


def test_has_lyrics_must_be_at_line_start(tmp_path):
    p = _write_core(tmp_path, '% talks about refrainLyrics in a comment\n')
    assert extract_has_lyrics(p) is False


def test_has_lyrics_nonexistent_file_defaults_true():
    assert extract_has_lyrics(Path("/nonexistent/file.ly")) is True


def test_has_lyrics_empty_refrain_is_false(tmp_path):
    # Chords-only lead sheet with an empty scaffold (e.g. Fever, Call Me).
    p = _write_core(tmp_path, 'refrainLyrics = \\lyricmode { }\n'
                              'refrainChords = \\chordmode { c1 d1 }\n')
    assert extract_has_lyrics(p) is False


def test_has_lyrics_multipart_refrain(tmp_path):
    # Split-refrain songs (Waltz for Debby, With a Gun) name parts refrainLyricsOne.
    p = _write_core(tmp_path, 'refrainLyricsOne = \\lyricmode { my fun -- ny val -- en -- tine }\n')
    assert extract_has_lyrics(p) is True


def test_has_lyrics_verse_or_coda_only(tmp_path):
    # Verse/coda-prefixed lyrics also count (Make You Feel My Love, Pent Up House).
    p = _write_core(tmp_path, 'verseLyrics = \\lyricmode { I could make you hap -- py }\n')
    assert extract_has_lyrics(p) is True


def test_has_lyrics_gendered_wrapped_block(tmp_path):
    # Lyrics wrapped in a singerGender Scheme conditional (Stella by Starlight).
    p = _write_core(tmp_path,
        'refrainLyrics =\n'
        '#(if (and (defined? \'singerGender) (equal? singerGender "female"))\n'
        '  #{ \\lyricmode { the song a rob -- in sings } #}\n'
        '  #{ \\lyricmode { the boy a rob -- in sings } #})\n'
        'refrainKey = c\n')
    assert extract_has_lyrics(p) is True


def test_has_lyrics_disable_rename_is_false(tmp_path):
    # Eric disables lyrics by renaming the var so the template never reads it.
    p = _write_core(tmp_path, 'xrefrainLyrics = \\lyricmode { these words never render }\n')
    assert extract_has_lyrics(p) is False


def test_catalog_has_lyrics_column():
    """Catalog should populate has_lyrics with a sane mix of True/False."""
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        db_path = f.name

    try:
        build_catalog(db_path)
        conn = sqlite3.connect(db_path)
        # A known lyric song (Spring Is Here has refrainLyrics in Eric's repo).
        row = conn.execute(
            "SELECT has_lyrics FROM songs WHERE title = ?",
            ("Spring Is Here",)
        ).fetchone()
        assert row is not None, "Spring Is Here missing from catalog"
        assert row[0] == 1, "Spring Is Here should have has_lyrics=1"

        # A known instrumental — pick from the lyric-less set.
        row = conn.execute(
            "SELECT has_lyrics FROM songs WHERE title = ?",
            ("All Blues",)
        ).fetchone()
        assert row is not None, "All Blues missing from catalog"
        assert row[0] == 0, "All Blues is instrumental, should have has_lyrics=0"

        # Distribution sanity: at least 100 lyric songs and at least 50 instrumentals.
        with_lyrics = conn.execute(
            "SELECT COUNT(*) FROM songs WHERE has_lyrics = 1 AND source = 'standard'"
        ).fetchone()[0]
        without = conn.execute(
            "SELECT COUNT(*) FROM songs WHERE has_lyrics = 0 AND source = 'standard'"
        ).fetchone()[0]
        assert with_lyrics > 100, f"Too few lyric songs: {with_lyrics}"
        assert without > 50, f"Too few instrumentals: {without}"
        print(f"OK: {with_lyrics} lyric, {without} instrumental")
        conn.close()
    finally:
        os.unlink(db_path)


# =============================================================================
# Unit tests for extract_customizer_from_core() — Eric's chart-options overhaul
# =============================================================================

from build_catalog import extract_customizer_from_core


def test_customizer_choices_only(tmp_path):
    """Real Customizer block from 'Crazy He (She) Calls Me - Ly Core - F.ly'."""
    p = _write_core(tmp_path, '''%% -*- Mode: LilyPond -*-

%{

"Customizer": { "choices": { "singerGender": [ "female", "male" ] } }

%}

\\include "../Include/lead-sheets.ily"
''')
    result = extract_customizer_from_core(p)
    assert result == {"choices": {"singerGender": ["female", "male"]}}


def test_customizer_toggles_only(tmp_path):
    """Customizer with only toggles."""
    p = _write_core(tmp_path, '''%{
"Customizer": { "toggles": [ "hideLyrics" ] }
%}
''')
    result = extract_customizer_from_core(p)
    assert result == {"toggles": ["hideLyrics"]}


def test_customizer_toggles_and_choices(tmp_path):
    """Real Customizer block from 'Spring Is Here - Ly Core - Ab.ly'."""
    p = _write_core(tmp_path, '''%{

"Customizer": { "toggles": [ "hideLyrics" ],
                "choices": { "alternateChords": [ "hlrb", "billevans" ] } }

%}
''')
    result = extract_customizer_from_core(p)
    assert result == {
        "toggles": ["hideLyrics"],
        "choices": {"alternateChords": ["hlrb", "billevans"]},
    }


def test_customizer_multiple_choice_options(tmp_path):
    """Customizer with multiple choice options simultaneously."""
    p = _write_core(tmp_path, '''%{
"Customizer": { "choices": { "alternateChords": [ "hlrb", "newreal", "dfb" ],
                             "singerGender": [ "male", "female" ],
                             "lyricsLanguage": [ "english", "french" ] } }
%}
''')
    result = extract_customizer_from_core(p)
    assert result == {
        "choices": {
            "alternateChords": ["hlrb", "newreal", "dfb"],
            "singerGender": ["male", "female"],
            "lyricsLanguage": ["english", "french"],
        }
    }


def test_customizer_no_block(tmp_path):
    """Core file without Customizer block returns None."""
    p = _write_core(tmp_path, '''%% -*- Mode: LilyPond -*-

\\include "../Include/lead-sheets.ily"

\\header {
  title = "Some Song"
}
''')
    assert extract_customizer_from_core(p) is None


def test_customizer_nonexistent_file():
    """Nonexistent file returns None."""
    assert extract_customizer_from_core(Path("/nonexistent/file.ly")) is None


def test_customizer_quoted_word_only_no_block(tmp_path):
    """File mentioning the word Customizer in prose but not as a directive."""
    p = _write_core(tmp_path, '''%{
This file is a Customizer test, but no JSON follows.
%}
''')
    # No colon after "Customizer" → no block
    assert extract_customizer_from_core(p) is None


def test_customizer_malformed_json_returns_none(tmp_path, capsys):
    """Malformed JSON after Customizer: returns None and warns (does not crash)."""
    p = _write_core(tmp_path, '''%{
"Customizer": { "toggles": [ "hideLyrics" }
%}
''')
    # Eric's collect-customizers.py exits on bad JSON; we warn and skip.
    assert extract_customizer_from_core(p) is None


def test_customizer_extra_content_after_block(tmp_path):
    """Trailing LilyPond content after the JSON block does not confuse parser."""
    p = _write_core(tmp_path, '''%{

"Customizer": { "choices": { "singerGender": [ "male", "female" ] } }

%}

\\include "../Include/lead-sheets.ily"

\\header {
  title = "Test"
}

melody = { c d e f }
''')
    result = extract_customizer_from_core(p)
    assert result == {"choices": {"singerGender": ["male", "female"]}}


def test_tempo_new_format_embedded_in_file(tmp_path):
    """New format macro embedded in a realistic Core file."""
    p = _write_core(tmp_path, '''\\version "2.24.0"

\\header {
  title = "A Child Is Born"
  composer = "Thad Jones"
}

\\tempoFour "Ballad [Thad Jones 1969]" 75
\\time 3/4

melody = \\relative c' { c4 d e }
''')
    result = extract_tempo_from_core(p)
    assert result['tempo_bpm'] == 75
    assert result['tempo_note_value'] == 4
    assert result['tempo_style'] == 'Ballad'
    assert result['tempo_source'] == 'Thad Jones 1969'
    assert result['time_signature'] == '3/4'


def test_tempo_new_format_tempoTwo(tmp_path):
    """New macro: \\tempoTwo (half note, alternate name for Half)."""
    p = _write_core(tmp_path, r'\tempoTwo "Bright Swing [Count Basie 1960]" 100')
    result = extract_tempo_from_core(p)
    assert result['tempo_bpm'] == 100
    assert result['tempo_note_value'] == 2
    assert result['tempo_style'] == 'Bright Swing'
    assert result['tempo_source'] == 'Count Basie 1960'


def test_tempo_new_format_tempoTwoDot(tmp_path):
    """New macro: \\tempoTwoDot (dotted half, waltz in 1)."""
    p = _write_core(tmp_path, r'\tempoTwoDot "Fast Waltz, in 1 [Marty Robbins 1959]" 107')
    result = extract_tempo_from_core(p)
    assert result['tempo_bpm'] == 107
    assert result['tempo_note_value'] == 2
    assert result['tempo_style'] == 'Fast Waltz, in 1'
    assert result['tempo_source'] == 'Marty Robbins 1959'


def test_tempo_new_format_tempoFourDot(tmp_path):
    """New macro: \\tempoFourDot (dotted quarter, compound time)."""
    p = _write_core(tmp_path, r'\tempoFourDot "Medium [Dave Brubeck 1959]" 55')
    result = extract_tempo_from_core(p)
    assert result['tempo_bpm'] == 55
    assert result['tempo_note_value'] == 4
    assert result['tempo_style'] == 'Medium'
    assert result['tempo_source'] == 'Dave Brubeck 1959'


def test_tempo_old_format_not_matched_by_new_regex(tmp_path):
    """Old format should not be picked up by the new-format regex."""
    p = _write_core(tmp_path, r'\tempo "Bossa Nova [Jobim 1962]" 4 = 140')
    result = extract_tempo_from_core(p)
    # Should be parsed by old-format branch
    assert result['tempo_bpm'] == 140
    assert result['tempo_note_value'] == 4
    assert result['tempo_style'] == 'Bossa Nova'
    assert result['tempo_source'] == 'Jobim 1962'


def test_catalog_regression():
    """Compare a fresh catalog build against the deployed catalog.db.

    Catches title changes, tempo drops, and missing songs.
    Prints a report of differences. Fails if regressions exceed thresholds.
    """
    deployed_path = Path(__file__).parent / "catalog.db"
    if not deployed_path.exists():
        print("SKIP: No deployed catalog.db to compare against")
        return

    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        fresh_path = f.name

    try:
        build_catalog(fresh_path, custom_dir="custom-charts")

        deployed = sqlite3.connect(str(deployed_path))
        deployed.row_factory = sqlite3.Row
        fresh = sqlite3.connect(fresh_path)
        fresh.row_factory = sqlite3.Row

        # Load both catalogs keyed by filename_title (stable identifier across title renames)
        def load_songs(conn):
            rows = conn.execute(
                "SELECT title, filename_title, default_key, tempo_bpm, tempo_style, time_signature FROM songs"
            ).fetchall()
            by_filename = {}
            by_title = {}
            for r in rows:
                by_filename[r['filename_title'] or r['title']] = dict(r)
                by_title[r['title']] = dict(r)
            return by_filename, by_title

        old_by_fn, old_by_title = load_songs(deployed)
        new_by_fn, new_by_title = load_songs(fresh)

        deployed.close()
        fresh.close()

        # Detect changes
        title_changes = []
        tempo_drops = []
        missing_songs = []
        new_songs = []

        for fn_title, old_song in old_by_fn.items():
            if fn_title not in new_by_fn:
                missing_songs.append(old_song['title'])
                continue

            new_song = new_by_fn[fn_title]

            # Title changed (header title differs)
            if old_song['title'] != new_song['title']:
                title_changes.append((old_song['title'], new_song['title']))

            # Had tempo, now doesn't
            if old_song['tempo_bpm'] is not None and new_song['tempo_bpm'] is None:
                tempo_drops.append(old_song['title'])

        for fn_title in new_by_fn:
            if fn_title not in old_by_fn:
                new_songs.append(new_by_fn[fn_title]['title'])

        # Report
        print(f"\nCatalog regression report:")
        print(f"  Deployed: {len(old_by_fn)} songs")
        print(f"  Fresh build: {len(new_by_fn)} songs")
        print(f"  New songs: {len(new_songs)}")
        print(f"  Missing songs: {len(missing_songs)}")
        print(f"  Title changes: {len(title_changes)}")
        print(f"  Tempo drops: {len(tempo_drops)}")

        if title_changes:
            print(f"\n  Title changes:")
            for old_t, new_t in title_changes[:10]:
                print(f"    {old_t!r} -> {new_t!r}")
            if len(title_changes) > 10:
                print(f"    ... and {len(title_changes) - 10} more")

        if tempo_drops:
            print(f"\n  Tempo drops:")
            for t in tempo_drops[:10]:
                print(f"    {t}")

        if missing_songs:
            print(f"\n  Missing songs:")
            for t in missing_songs[:10]:
                print(f"    {t}")

        if new_songs:
            print(f"\n  New songs:")
            for t in new_songs[:10]:
                print(f"    {t}")

        # Fail thresholds
        assert len(missing_songs) <= 5, f"Too many missing songs: {len(missing_songs)}"
        assert len(tempo_drops) <= 10, f"Too many tempo drops: {len(tempo_drops)}"

        print("\nOK: Catalog regression check passed")
    finally:
        os.unlink(fresh_path)


def test_generate_code_paths():
    """Smoke test: exercise the db.py code paths used by /api/v2/generate.

    This catches schema mismatches (e.g., missing columns) that would cause
    500 errors in production. Tests a representative set of songs across
    formats: standard (LilyPond), barstock, and accented titles.
    """
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        db_path = f.name

    saved_db_state = _snapshot_db_state()
    try:
        build_catalog(db_path)

        import db
        db.init_db(db_path)

        # Representative songs to test (standard LilyPond)
        test_songs = ["Triste", "Autumn Leaves", "Blue Bossa"]
        # Add accented title if present
        all_songs = db.get_all_songs()
        accented = [s for s in all_songs if "gua de Beber" in s.get('title', '')]
        if accented:
            test_songs.append(accented[0]['title'])

        errors = []
        for title in test_songs:
            try:
                # These are the exact calls /api/v2/generate makes
                song = db.get_song_by_title(title)
                if song is None:
                    # Song might not be in this catalog build
                    continue
                key_info = db.get_song_default_key(title)
                assert len(key_info) == 3, f"get_song_default_key should return 3-tuple"
                core_files = db.get_core_files(title)
                source = db.get_song_source(title)
                params = db.get_song_available_params(title)
                print(f"  OK: {title} (key={key_info[0]}, files={len(core_files)}, source={source})")
            except Exception as e:
                errors.append(f"{title}: {e}")

        assert not errors, f"Generate code path failures:\n" + "\n".join(errors)
        print(f"OK: all {len(test_songs)} songs passed generate code path smoke test")
    finally:
        _restore_db_state(saved_db_state)
        os.unlink(db_path)


# =============================================================================
# DEFAULT WRAPPER SELECTION (#170)
# =============================================================================

from build_catalog import order_wrappers_by_standard_rule


def _wrapper_file(tmp_path, name, subtitle, what_key, core):
    p = tmp_path / name
    p.write_text(
        f'\\include "english.ly"\n'
        f'subtitle = "{subtitle}"\n'
        f'whatKey = {what_key}\n'
        f'\\include "../Core/{core}"\n'
    )
    return p


def test_standard_key_wrapper_wins(tmp_path):
    # Nature Boy Four shape: three '* Standard.ly' files (standard
    # *instrument*), only Em's subtitle declares the Standard Key.
    core = "Song A - Ly Core - Em.ly"
    dm = _wrapper_file(tmp_path, "Song A - Ly - Dm Standard.ly", "Alternate Key", "d", core)
    em = _wrapper_file(tmp_path, "Song A - Ly - Em Standard.ly", "Standard Key", "e", core)
    gm = _wrapper_file(tmp_path, "Song A - Ly - Gm Standard.ly", "Alternate Key", "g", core)

    out = order_wrappers_by_standard_rule(sorted([dm, em, gm]))
    assert out[0] == em
    assert set(out) == {dm, em, gm}


def test_core_key_match_breaks_tie_without_standard(tmp_path):
    # No Standard Key subtitle at all: the wrapper matching the Core
    # filename key wins (Eric's rule 2 applied generally).
    core = "Song B - Ly Core - Eb.ly"
    c = _wrapper_file(tmp_path, "Song B - Ly - C Standard.ly", "Alternate Key", "c", core)
    ef = _wrapper_file(tmp_path, "Song B - Ly - Eb Standard.ly", "Alternate Key", "ef", core)

    out = order_wrappers_by_standard_rule(sorted([c, ef]))
    assert out[0] == ef


def test_group_first_appearance_order_preserved(tmp_path):
    # Reordering happens within a song group only — downstream
    # title-collision handling must see songs in the input order.
    core_a = "Song A - Ly Core - Em.ly"
    core_b = "Song B - Ly Core - C.ly"
    a_dm = _wrapper_file(tmp_path, "Song A - Ly - Dm Standard.ly", "Alternate Key", "d", core_a)
    a_em = _wrapper_file(tmp_path, "Song A - Ly - Em Standard.ly", "Standard Key", "e", core_a)
    b_c = _wrapper_file(tmp_path, "Song B - Ly - C Standard.ly", "Standard Key", "c", core_b)

    out = order_wrappers_by_standard_rule(sorted([a_dm, a_em, b_c]))
    assert out == [a_em, a_dm, b_c]


def test_single_wrapper_passthrough(tmp_path):
    only = _wrapper_file(
        tmp_path, "Song C - Ly - F Standard.ly", "Standard Key", "f",
        "Song C - Ly Core - F.ly"
    )
    assert order_wrappers_by_standard_rule([only]) == [only]


# =============================================================================
# FILENAME-TITLE COLLISION CLASSIFICATION
#
# songID can't tell "same song, different key" apart from "different song,
# same filename title": it's stamped per Core file, not per song (see
# extract_song_id_from_core), so key-variant Core files for one real song
# (e.g. "Stumbling" in F and G) carry two different, non-empty songIDs in
# the actual corpus. Composer is the signal instead — Eric's headerComposer
# is byte-identical across every known same-song-different-key group.
# =============================================================================

from build_catalog import classify_title_collision


def test_classify_title_collision_different_composers_is_different():
    # Two different songs (e.g. Hendrix's and Springsteen's "Fire") that
    # happen to land on the same filename title — must not be silently
    # dropped.
    first = {'composer': 'Jimi Hendrix'}
    current = {'composer': 'Bruce Springsteen'}
    assert classify_title_collision(first, current) == 'different'


def test_classify_title_collision_same_composer_is_same():
    # Composer equality alone does not identify an arrangement; the Core
    # decision below decides skip versus qualify.
    first = {'composer': 'Zez Confrey'}
    current = {'composer': 'Zez Confrey'}
    assert classify_title_collision(first, current) == 'same'


def test_classify_title_collision_composer_normalized_before_compare():
    # Whitespace/case differences alone must not read as a different
    # composer.
    first = {'composer': 'Zez Confrey'}
    current = {'composer': '  zez   confrey  '}
    assert classify_title_collision(first, current) == 'same'


def test_classify_title_collision_missing_composer_is_suspect():
    # Missing composer requires a warning; Core identity decides retention.
    first = {'composer': 'Zez Confrey'}
    current = {'composer': None}
    assert classify_title_collision(first, current) == 'suspect'


def test_classify_title_collision_blank_composer_is_suspect():
    first = {'composer': 'Zez Confrey'}
    current = {'composer': '   '}
    assert classify_title_collision(first, current) == 'suspect'


def test_classify_title_collision_both_composers_missing_is_suspect():
    first = {'composer': None}
    current = {'composer': None}
    assert classify_title_collision(first, current) == 'suspect'


@pytest.mark.parametrize('other_core,composer,expected,warn', [
    ('Fire A - Ly Core - E.ly', 'Writer', 'skip', False),
    ('Fire B - Ly Core - G.ly', 'Writer', 'qualify', False),
    ('Fire B - Ly Core - G.ly', '', 'qualify', True),
    ('Fire A - Ly Core - E.ly', '', 'skip', True),
    ('Fire B - Ly Core - G.ly', 'Other', 'different', False),
])
def test_core_collision_decision(other_core, composer, expected, warn):
    import build_catalog as builder
    helper = getattr(builder, 'classify_core_collision', None)
    assert helper is not None, 'Missing Core collision decision'
    first = {'composer': 'Writer', 'core_identity': ('Fire A - Ly Core - E.ly',)}
    current = {'composer': composer, 'core_identity': (other_core,)}
    assert helper(first, current) == (expected, warn)


# =============================================================================
# INTEGRATION: main() actually reaches the classifier and fails the build
#
# The classify_title_collision tests above are unit-level; they don't prove
# main() is wired up to call it, collect the error, and exit non-zero. The
# standard-songs path has no CLI override (WRAPPERS_DIR is a hardcoded
# module constant), so this drives it through --custom-dir instead, same as
# test_custom_songs_included above.
# =============================================================================

def _write_collision_pair(tmp_path: Path, composer_a: str, composer_b: str, *, same_core: bool = False) -> Path:
    """Two custom wrapper+Core pairs, different keys, that both resolve to
    header title 'Fire' and filename_title 'Fire' — the collision point."""
    wrappers_dir = tmp_path / "Wrappers"
    core_dir = tmp_path / "Core"
    wrappers_dir.mkdir()
    core_dir.mkdir()

    (core_dir / "Fire A - Ly Core - E.ly").write_text(
        '\\header {\n'
        '  title = "Fire"\n'
        f'  composer = "{composer_a}"\n'
        '}\n'
    )
    (wrappers_dir / "Fire - Ly - E Standard.ly").write_text(
        '\\include "english.ly"\n'
        'whatKey = e\n'
        '\\include "../Core/Fire A - Ly Core - E.ly"\n'
    )

    (core_dir / "Fire B - Ly Core - G.ly").write_text(
        '\\header {\n'
        '  title = "Fire"\n'
        f'  composer = "{composer_b}"\n'
        '}\n'
    )
    (wrappers_dir / "Fire - Ly - G Standard.ly").write_text(
        '\\include "english.ly"\n'
        'whatKey = g\n'
        '\\include "../Core/Fire B - Ly Core - G.ly"\n'
    )

    if same_core:
        wrapper = wrappers_dir / "Fire - Ly - G Standard.ly"
        wrapper.write_text(wrapper.read_text().replace("Fire B - Ly Core - G.ly", "Fire A - Ly Core - E.ly"))
    return tmp_path


def test_main_fails_build_on_different_composer_collision(tmp_path):
    """Two different songs (Hendrix's and Springsteen's 'Fire') sharing a
    filename title must fail the whole build, naming both files — this is
    the wiring the classify_title_collision unit tests can't prove."""
    custom_dir = _write_collision_pair(tmp_path, "Jimi Hendrix", "Bruce Springsteen")
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        db_path = f.name

    try:
        result = subprocess.run(
            ["python3", "build_catalog.py", "--output", db_path,
             "--skip-ranges", "--custom-dir", str(custom_dir)],
            capture_output=True, text=True,
        )
        assert result.returncode != 0, (
            f"Expected non-zero exit on a different-composer collision, "
            f"got 0:\n{result.stdout}"
        )
        assert "DIFFERENT SONGS" in result.stdout
        assert "Fire - Ly - E Standard.ly" in result.stdout
        assert "Fire - Ly - G Standard.ly" in result.stdout
        print("OK: different-composer collision fails the build, naming both files")
    finally:
        if os.path.exists(db_path):
            os.unlink(db_path)


def test_main_succeeds_on_same_composer_collision(tmp_path):
    """Two wrappers of one Core stay one catalog row, even in different keys."""
    custom_dir = _write_collision_pair(tmp_path, "Jimi Hendrix", "Jimi Hendrix", same_core=True)
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        db_path = f.name

    try:
        result = subprocess.run(
            ["python3", "build_catalog.py", "--output", db_path,
             "--skip-ranges", "--custom-dir", str(custom_dir)],
            capture_output=True, text=True,
        )
        assert result.returncode == 0, (
            f"Expected exit 0 for a same-composer collision, got "
            f"{result.returncode}:\n{result.stdout}"
        )

        conn = sqlite3.connect(db_path)
        count = conn.execute(
            "SELECT COUNT(*) FROM songs WHERE title = 'Fire' AND source = 'custom'"
        ).fetchone()[0]
        conn.close()
        assert count == 1, f"Expected exactly 1 'Fire' entry, got {count}"
        print("OK: same-composer collision succeeds with one catalog entry")
    finally:
        if os.path.exists(db_path):
            os.unlink(db_path)


# =============================================================================
# work_title / title_qualifier (#606)
#
# A header-title collision between two VARIANT songs (different
# filename_title, e.g. "Buckaroo" vs "Buckaroo Bass Line") makes the builder
# overwrite song['title'] with a disambiguated "Title (Suffix)" form, and may
# retroactively rename the first song the same way. Both rows must keep the
# original, unqualified title alongside the disambiguated one — that's
# work_title — with the appended suffix broken out as title_qualifier.
# =============================================================================

def _write_variant_pair(tmp_path: Path) -> Path:
    """Two custom wrapper+Core pairs with the SAME header title ('Buckaroo')
    but DIFFERENT filename titles ('Buckaroo A Variant' / 'Buckaroo B
    Variant') — the variant-disambiguation branch, not the duplicate-skip
    branch. Alphabetically 'A Variant' sorts before 'B Variant', so the A file
    is processed first and is the one that may get retroactively renamed."""
    wrappers_dir = tmp_path / "Wrappers"
    core_dir = tmp_path / "Core"
    wrappers_dir.mkdir()
    core_dir.mkdir()

    (core_dir / "Buckaroo A - Ly Core - E.ly").write_text(
        '\\header {\n'
        '  title = "Buckaroo"\n'
        '  composer = "Test Composer"\n'
        '}\n'
    )
    (wrappers_dir / "Buckaroo A Variant - Ly - E Standard.ly").write_text(
        '\\include "english.ly"\n'
        'whatKey = e\n'
        '\\include "../Core/Buckaroo A - Ly Core - E.ly"\n'
    )

    (core_dir / "Buckaroo B - Ly Core - G.ly").write_text(
        '\\header {\n'
        '  title = "Buckaroo"\n'
        '  composer = "Test Composer"\n'
        '}\n'
    )
    (wrappers_dir / "Buckaroo B Variant - Ly - G Standard.ly").write_text(
        '\\include "english.ly"\n'
        'whatKey = g\n'
        '\\include "../Core/Buckaroo B - Ly Core - G.ly"\n'
    )

    return tmp_path


def test_variant_collision_carries_shared_work_title(tmp_path):
    """Both rows in a variant collision group carry the same work_title (the
    pre-disambiguation header title) with distinct title_qualifiers, and the
    invariant title == work_title (+ qualifier) holds for each."""
    custom_dir = _write_variant_pair(tmp_path)
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        db_path = f.name

    try:
        result = subprocess.run(
            ["python3", "build_catalog.py", "--output", db_path,
             "--skip-ranges", "--custom-dir", str(custom_dir)],
            capture_output=True, text=True,
        )
        assert result.returncode == 0, (
            f"Expected exit 0 for a variant collision, got "
            f"{result.returncode}:\n{result.stdout}"
        )

        conn = sqlite3.connect(db_path)
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            "SELECT title, work_title, title_qualifier FROM songs "
            "WHERE source = 'custom' AND work_title = 'Buckaroo' ORDER BY title"
        ).fetchall()
        conn.close()

        assert len(rows) == 2, f"Expected 2 rows sharing work_title 'Buckaroo', got {rows}"
        by_qualifier = {r['title_qualifier']: r['title'] for r in rows}
        assert by_qualifier == {
            'A Variant': 'Buckaroo (A Variant)',
            'B Variant': 'Buckaroo (B Variant)',
        }, f"Unexpected title/qualifier pairing: {by_qualifier}"

        for r in rows:
            assert r['work_title'] == 'Buckaroo'
            expected_title = f"{r['work_title']} ({r['title_qualifier']})"
            assert r['title'] == expected_title, (
                f"Invariant broken: title={r['title']!r} work_title={r['work_title']!r} "
                f"title_qualifier={r['title_qualifier']!r}"
            )
        print("OK: variant collision — both rows share work_title 'Buckaroo', "
              "distinct title_qualifiers, invariant holds")
    finally:
        if os.path.exists(db_path):
            os.unlink(db_path)


def test_non_colliding_song_has_null_qualifier():
    """A song with no title collision gets title == work_title and a NULL
    title_qualifier. Checked on a standard-corpus song by name ('Autumn
    Leaves' has no known variants); custom-charts/ in the repo holds no
    charts."""
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        db_path = f.name

    try:
        build_catalog(db_path)

        conn = sqlite3.connect(db_path)
        conn.row_factory = sqlite3.Row
        row = conn.execute(
            "SELECT title, work_title, title_qualifier FROM songs "
            "WHERE title = 'Autumn Leaves'"
        ).fetchone()
        conn.close()

        assert row is not None, "Expected 'Autumn Leaves' in the standard corpus"
        assert row['work_title'] == row['title'], (
            f"Expected work_title == title when unqualified, got "
            f"work_title={row['work_title']!r} title={row['title']!r}"
        )
        assert row['title_qualifier'] is None
        print(f"OK: '{row['title']}' — work_title == title, title_qualifier is NULL")
    finally:
        os.unlink(db_path)


def test_db_tolerates_catalog_without_work_title_columns():
    """db.py must keep working against an OLDER catalog.db (e.g. one pulled
    from S3 before this change) that lacks work_title/title_qualifier —
    reads should tolerate their absence and return None rather than raise."""
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        db_path = f.name

    saved_db_state = _snapshot_db_state()
    try:
        conn = sqlite3.connect(db_path)
        # Mirrors create_database()'s schema as of pre-#606 main — no
        # work_title/title_qualifier columns — so db.py's column-presence
        # checks are exercised against a genuinely old file shape.
        conn.executescript("""
            CREATE TABLE songs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT UNIQUE NOT NULL,
                filename_title TEXT,
                default_key TEXT DEFAULT 'c',
                whatkey_octave INTEGER DEFAULT 0,
                composer TEXT,
                core_files TEXT,
                low_note_midi INTEGER,
                high_note_midi INTEGER,
                source TEXT DEFAULT 'standard',
                core_modified TEXT,
                score_id TEXT,
                part_name TEXT,
                tempo_style TEXT,
                tempo_source TEXT,
                tempo_bpm INTEGER,
                tempo_note_value INTEGER,
                time_signature TEXT,
                available_params TEXT,
                available_options TEXT,
                presets TEXT,
                has_lyrics INTEGER NOT NULL DEFAULT 1,
                song_id TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT);
        """)
        conn.execute(
            "INSERT INTO songs (title, filename_title, default_key, composer, available_params) "
            "VALUES ('Old Song', 'Old Song', 'c', 'Someone', '[]')"
        )
        conn.commit()
        conn.close()

        import db
        db.init_db(db_path)
        assert db._has_work_title is False
        assert db._has_title_qualifier is False

        songs = db.get_all_songs()
        assert len(songs) == 1
        assert songs[0]['title'] == 'Old Song'
        assert songs[0]['work_title'] is None
        assert songs[0]['title_qualifier'] is None

        results, total = db.search_songs(query='old', limit=10, offset=0)
        assert total == 1
        assert results[0]['work_title'] is None
        assert results[0]['title_qualifier'] is None
        print("OK: db.py tolerates a catalog.db without work_title/title_qualifier columns")
    finally:
        _restore_db_state(saved_db_state)
        os.unlink(db_path)


if __name__ == "__main__":
    # Run tests directly
    os.chdir(Path(__file__).parent)

    tests = [
        test_standard_songs_included,
        test_custom_songs_included,
        test_chart_ids_from_the_seed,
        test_specific_custom_song_exists,
        test_no_custom_songs_without_flag,
        test_tempo_data_populated,
        test_search_count_matches_results,
        test_diacritics_search,
        test_filename_title_fallback,
        test_generate_code_paths,
        test_catalog_regression,
        # #140 Part B — wrapper tempo override
        test_split_tempo_description_with_attribution,
        test_split_tempo_description_without_attribution,
        test_split_tempo_description_empty,
        test_override_absent_is_a_no_op,
        test_override_replaces_both,
        test_override_indication_only_keeps_core_bpm,
        test_override_bpm_only_keeps_core_indication,
        test_override_empty_indication_clears_text,
        test_override_zero_bpm_clears_bpm_and_note_value,
        test_override_inert_without_tempo_ily_macro,
        test_override_does_not_mutate_input,
        test_spring_is_here_wrapper_tempo_reaches_song_row,
        test_wrapper_tempo_present_in_presets,
        # #606 — work_title / title_qualifier
        test_non_colliding_song_has_null_qualifier,
        test_db_tolerates_catalog_without_work_title_columns,
    ]

    passed = 0
    failed = 0
    skipped = 0

    for test in tests:
        print(f"\n--- {test.__name__} ---")
        try:
            test()
            passed += 1
        except pytest.skip.Exception as e:
            # pytest.skip raises a BaseException; outside pytest it is a skip, not a crash.
            print(f"SKIPPED: {e}")
            skipped += 1
        except Exception as e:
            print(f"FAILED: {e}")
            failed += 1

    print(f"\n{'='*40}")
    print(f"Results: {passed} passed, {failed} failed, {skipped} skipped")

    if failed > 0:
        exit(1)


@pytest.mark.parametrize('source', ['standard', 'custom'])
@pytest.mark.parametrize('composer_b', ['Jimi Hendrix', ''])
def test_distinct_core_arrangements_survive(tmp_path, monkeypatch, capsys, source, composer_b):
    import build_catalog as builder
    fixture = _write_collision_pair(tmp_path, 'Jimi Hendrix', composer_b)
    for name, sid in [('Fire A - Ly Core - E.ly', 'id-e'), ('Fire B - Ly Core - G.ly', 'id-g')]:
        core = fixture / 'Core' / name
        core.write_text(core.read_text() + f'\nsongID = "{sid}"\n')
    # Third wrapper of the first Core must still deduplicate after its row was renamed.
    (fixture / 'Wrappers' / 'Fire - Ly - A Standard.ly').write_text(
        '\\include "../Core/Fire A - Ly Core - E.ly"\n')
    output = tmp_path / 'out.db'
    wrappers = sorted((fixture / 'Wrappers').glob('*.ly'), reverse=True)
    monkeypatch.setattr(builder, 'get_standard_wrappers', lambda directory=None: wrappers if source == 'standard' or directory else [])
    monkeypatch.setattr(builder, 'LILYPOND_DATA', fixture)
    monkeypatch.setattr(builder, 'WRAPPERS_DIR', fixture / 'Wrappers')
    monkeypatch.setattr('sys.argv', ['build_catalog.py', '--skip-ranges', '--output', str(output)] +
                        (['--custom-dir', str(fixture)] if source == 'custom' else []))
    builder.main()
    with sqlite3.connect(output) as conn:
        rows = conn.execute('SELECT title, work_title, title_qualifier, core_files, song_id, score_id, part_name FROM songs ORDER BY title').fetchall()
    assert rows == [
        ('Fire (E)', 'Fire', 'E', json.dumps(['Fire A - Ly Core - E.ly']), 'id-e', None, None),
        ('Fire (G)', 'Fire', 'G', json.dumps(['Fire B - Ly Core - G.ly']), 'id-g', None, None),
    ]
    assert ('WARNING' in capsys.readouterr().out) == (not composer_b)


@pytest.mark.parametrize('token', ['E', 'G Chords'])
@pytest.mark.parametrize('source', ['standard', 'custom'])
def test_unqualifiable_distinct_cores_fail_build(tmp_path, monkeypatch, capsys, token, source):
    import build_catalog as builder
    fixture = _write_collision_pair(tmp_path, 'Jimi Hendrix', 'Jimi Hendrix')
    old = fixture / 'Core' / 'Fire B - Ly Core - G.ly'
    new = fixture / 'Core' / f'Fire B - Ly Core - {token}.ly'
    old.rename(new)
    wrapper = fixture / 'Wrappers' / 'Fire - Ly - G Standard.ly'
    wrapper.write_text(wrapper.read_text().replace(old.name, new.name))
    for core, sid in [(fixture / 'Core' / 'Fire A - Ly Core - E.ly', 'id-e'), (new, 'id-b')]:
        core.write_text(core.read_text() + f'\nsongID = "{sid}"\n')
    monkeypatch.setattr(builder, 'LILYPOND_DATA', fixture)
    monkeypatch.setattr(builder, 'WRAPPERS_DIR', fixture / 'Wrappers')
    monkeypatch.setattr(builder, 'get_standard_wrappers', lambda directory=None: sorted((fixture / 'Wrappers').glob('*.ly')) if source == 'standard' or directory else [])
    monkeypatch.setattr('sys.argv', ['build_catalog.py', '--skip-ranges', '--output', str(tmp_path / 'out.db')] +
                        (['--custom-dir', str(fixture)] if source == 'custom' else []))
    with pytest.raises(SystemExit) as exc:
        builder.main()
    assert exc.value.code != 0
    output = capsys.readouterr().out
    for value in ['Fire - Ly - E Standard.ly', 'Fire - Ly - G Standard.ly',
                  'Fire A - Ly Core - E.ly', new.name, 'id-e', 'id-b', 'header title']:
        assert value in output

# Audited at Eric head 74a917cb7d192d768be552fa89615c91818b28ee.
# These lack catalog-eligible Standard wrappers; repairing sources is a separate lane.
UNWRAPPED_CORE_EXCLUSIONS = {
    'Act Naturally - Ly Core - G Chords.ly': 'chords-only wrappers',
    'Buckaroo Bass Line - Ly Core - D.ly': 'bass-line wrappers only',
    'Farewell Party - Ly Core - E Chords.ly': 'chords-only wrappers',
    'Gaby Glide Bass Line - Ly Core - F.ly': 'bass-line wrappers only',
    "I'll Feel a Whole Lot Better Bass Line - Ly Core - A.ly": 'bass-line wrappers only',
    "I've Enjoyed as Much of This as I Can Stand Bass Line - Ly Core - G.ly": 'bass-line wrappers only',
    'Lebanon - Ly Core - C.ly': 'only Bass Line for Standard wrapper',
    'Route 66 Guitar Solo - Ly Core - G.ly': 'guitar-solo wrappers only',
    'Starting A Rumor Bass Line - Ly Core - G.ly': 'bass-line wrappers only',
    'The Bottle Never Lets Me Down Bass Line - Ly Core - Em.ly': 'bass-line wrappers only',
    'You Belong to Me - Ly Core - Bb.ly': 'Vanilla wrappers only; Bb Standard includes the F Core',
}
WRAPPED_CORE_EXCLUSIONS = set()  # No included Core may vanish.


@pytest.fixture(scope='module')
def corpus_catalog(tmp_path_factory):
    path = tmp_path_factory.mktemp('corpus') / 'catalog.db'
    build_catalog(str(path), custom_dir='custom-charts')
    conn = sqlite3.connect(path)
    yield conn
    conn.close()


def test_corpus_preserves_every_wrapped_core(corpus_catalog):
    from collections import Counter
    import re
    import build_catalog as builder
    included = {core for w in builder.get_standard_wrappers()
                for core in re.findall(r'\\include\s+"\.\./Core/([^"]+)"', w.read_text())}
    counts = Counter(core for (value,) in corpus_catalog.execute(
        "SELECT core_files FROM songs WHERE source = 'standard'") for core in json.loads(value))
    assert {core for core in included if not counts[core]} == WRAPPED_CORE_EXCLUSIONS
    unwrapped = {p.name for p in (builder.LILYPOND_DATA / 'Core').glob('*.ly')} - included
    revision = subprocess.check_output(
        ['git', '-C', str(builder.LILYPOND_DATA), 'rev-parse', 'HEAD'], text=True).strip()
    exclusions = set(UNWRAPPED_CORE_EXCLUSIONS)
    if revision == '55a4c115c098982eaeff02296efefb5261db2f75':
        # The committed CI pin predates removal of this unused delegate Core.
        # Independently scanned clean; do not bump the pin for this backend fix.
        exclusions.add('Round Midnight - Ly Core - Eb both.ly')
    assert unwrapped == exclusions


@pytest.fixture(scope='module')
def corpus_source_groups():
    """Independently inventory retained identities, before title disambiguation.

    One retained row per (source, Core set): key wrappers and wrapper-name
    variants of one Core collapse. No catalog row count or song
    name is frozen here: additions, removals and header renames change the input.
    """
    import re
    import build_catalog as builder
    groups = set()
    for source, directory in [('standard', builder.LILYPOND_DATA),
                              ('custom', Path('custom-charts'))]:
        for wrapper in (directory / 'Wrappers').glob('* Standard.ly'):
            if ' for Standard.ly' in wrapper.name:
                continue
            filename_title = wrapper.name.split(' - Ly - ', 1)[0]
            cores = tuple(sorted(set(re.findall(
                r'\\include\s+"\.\./Core/([^"]+)"', wrapper.read_text()))))
            work_title = filename_title
            if cores:
                # The first include supplies the authoritative header, while
                # the whole resolved Core set supplies arrangement identity.
                first_core = re.search(
                    r'\\include\s+"\.\./Core/([^"]+)"', wrapper.read_text()).group(1)
                text = (directory / 'Core' / first_core).read_text()
                header = (re.search(r'headerTitle\s*=\s*"([^"]+)"', text)
                          or re.search(r'title\s*=\s*"([^"]+)"', text))
                if header:
                    work_title = ' '.join(header.group(1).split())
            groups.add((source, work_title, cores))
    return groups


def test_corpus_retains_one_row_per_source_group(corpus_catalog, corpus_source_groups):
    from collections import Counter
    rows = corpus_catalog.execute(
        'SELECT source, work_title, core_files FROM songs').fetchall()
    retained = Counter((source, work, tuple(sorted(set(json.loads(cores)))))
                       for source, work, cores in rows)
    # Catches missing arrangements AND accidental duplicate retained rows.
    assert retained == Counter({group: 1 for group in corpus_source_groups})


def test_corpus_qualifiers_require_distinct_siblings(corpus_catalog):
    from collections import defaultdict
    from itertools import combinations
    siblings = defaultdict(list)
    for title, work, qualifier, source, cores in corpus_catalog.execute(
            'SELECT title, work_title, title_qualifier, source, core_files FROM songs'):
        siblings[work].append((title, qualifier, source,
                               tuple(sorted(set(json.loads(cores))))))
    for work, rows in siblings.items():
        for title, qualifier, *_ in rows:
            if qualifier is not None:
                assert len(rows) > 1, (work, title)
                assert title != work
            else:
                assert title == work  # Authored distinct header titles stay verbatim.
        for left, right in combinations(rows, 2):
            left_identity = (left[2], left[3])
            right_identity = (right[2], right[3])
            # One row per Core (2026-11-11): two rows never share a source and Core set.
            assert left_identity != right_identity, (work, left, right)


def test_corpus_has_one_row_per_core(corpus_catalog):
    from collections import Counter
    cores = Counter((source, tuple(sorted(set(json.loads(c)))))
                    for source, c in corpus_catalog.execute('SELECT source, core_files FROM songs'))
    assert [k for k, n in cores.items() if n > 1] == []


@pytest.mark.parametrize('first_key', ['E', 'G'])
def test_arrangement_order_and_metadata(tmp_path, monkeypatch, first_key):
    import build_catalog as builder
    fixture = _write_collision_pair(tmp_path, 'Writer', 'Writer')
    for key, bpm, sid in [('E', 90, 'id-e'), ('G', 120, 'id-g')]:
        core = fixture / 'Core' / f"Fire {'A' if key == 'E' else 'B'} - Ly Core - {key}.ly"
        core.write_text(core.read_text() + f'\nsongID = "{sid}"\n' +
                        f'\\tempoFour "Swing" {bpm}\n')
        wrapper = fixture / 'Wrappers' / f'Fire - Ly - {key} Standard.ly'
        subtitle = 'Standard Key' if key == first_key else 'Alternate Key'
        wrapper.write_text(f'subtitle = "{subtitle}"\n' + wrapper.read_text())
    ranges = tmp_path / 'ranges.txt'
    # Use main's ranges loader boundary; the values must follow each wrapper.
    monkeypatch.setattr(builder, 'parse_ranges_file', lambda path: {
        'Fire - Ly - E Standard.ly': (40, 70), 'Fire - Ly - G Standard.ly': (50, 80)})
    ranges.write_text('fixture')
    monkeypatch.setattr(builder, 'LILYPOND_DATA', fixture)
    monkeypatch.setattr(builder, 'WRAPPERS_DIR', fixture / 'Wrappers')
    monkeypatch.setattr(builder, 'get_standard_wrappers', lambda directory=None: sorted((fixture / 'Wrappers').glob('*.ly')))
    output = tmp_path / 'out.db'
    monkeypatch.setattr('sys.argv', ['build_catalog.py', '--ranges-file', str(ranges), '--output', str(output)])
    builder.main()
    with sqlite3.connect(output) as conn:
        rows = conn.execute('SELECT title, default_key, tempo_bpm, low_note_midi, high_note_midi, presets FROM songs ORDER BY title').fetchall()
    assert [row[:5] for row in rows] == [('Fire (E)', 'e', 90, 40, 70), ('Fire (G)', 'g', 120, 50, 80)]
    assert all(json.loads(row[5]) for row in rows)


def test_three_arrangements_and_repeated_wrappers(tmp_path, monkeypatch):
    import build_catalog as builder
    fixture = _write_collision_pair(tmp_path, 'Writer', 'Writer')
    (fixture / 'Core' / 'Fire C - Ly Core - C.ly').write_text('headerTitle = "Fire"\nheaderComposer = "Writer"\nsongID = "id-c"\n')
    (fixture / 'Wrappers' / 'Fire - Ly - C Standard.ly').write_text('\\include "../Core/Fire C - Ly Core - C.ly"\n')
    (fixture / 'Wrappers' / 'Fire - Ly - B Standard.ly').write_text('\\include "../Core/Fire A - Ly Core - E.ly"\n')
    monkeypatch.setattr(builder, 'LILYPOND_DATA', fixture)
    monkeypatch.setattr(builder, 'WRAPPERS_DIR', fixture / 'Wrappers')
    monkeypatch.setattr(builder, 'get_standard_wrappers', lambda directory=None: sorted((fixture / 'Wrappers').glob('*.ly')))
    output = tmp_path / 'out.db'
    monkeypatch.setattr('sys.argv', ['build_catalog.py', '--skip-ranges', '--output', str(output)])
    builder.main()
    with sqlite3.connect(output) as conn:
        assert conn.execute('SELECT title FROM songs ORDER BY title').fetchall() == [('Fire (C)',), ('Fire (E)',), ('Fire (G)',)]


# =============================================================================
# One row per Core (Nico, 2026-11-11)
# =============================================================================

def _one_core_two_names(tmp_path, variant='Tune Lyrics'):
    """One Core, two Standard wrapper names: the plain one and a variant
    that sets Bill-Evans-style options and its own tempo."""
    core_dir, wrappers = tmp_path / 'Core', tmp_path / 'Wrappers'
    core_dir.mkdir(parents=True)
    wrappers.mkdir()
    (core_dir / 'Tune - Ly Core - C.ly').write_text(
        'headerTitle = "Tune"\nheaderComposer = "Writer"\nsongID = "id-tune"\n'
        '\\tempoFour "Ballad" 70\n')
    (wrappers / 'Tune - Ly - C Standard.ly').write_text(
        'subtitle = "Standard Key"\nwhatKey = c\nhideLyrics = ##t\n'
        '\\include "../Core/Tune - Ly Core - C.ly"\n')
    (wrappers / f'{variant} - Ly - C Standard.ly').write_text(
        'subtitle = "Standard Key, Bill Evans Chords"\nwhatKey = c\n'
        'tempoIndication = "Slow Ballad [Bill Evans 1960]"\ntempoBPM = 57\n'
        'alternateChords = "billevans"\nhideLyrics = ##t\n'
        '\\include "../Core/Tune - Ly Core - C.ly"\n')
    return tmp_path


def _build_fixture(builder, fixture, monkeypatch, tmp_path):
    monkeypatch.setattr(builder, 'LILYPOND_DATA', fixture)
    monkeypatch.setattr(builder, 'WRAPPERS_DIR', fixture / 'Wrappers')
    monkeypatch.setattr(builder, 'get_standard_wrappers',
                        lambda directory=None: sorted((fixture / 'Wrappers').glob('*.ly')))
    output = tmp_path / 'out.db'
    monkeypatch.setattr('sys.argv', ['build_catalog.py', '--skip-ranges', '--output', str(output)])
    builder.main()
    conn = sqlite3.connect(output)
    conn.row_factory = sqlite3.Row
    return conn


def test_one_core_under_two_wrapper_names_is_one_row(tmp_path, monkeypatch, capsys):
    import build_catalog as builder
    fixture = _one_core_two_names(tmp_path / 'src')
    with _build_fixture(builder, fixture, monkeypatch, tmp_path) as conn:
        rows = conn.execute('SELECT title, work_title, title_qualifier, filename_title, '
                            'tempo_bpm FROM songs').fetchall()
    assert [tuple(r) for r in rows] == [('Tune', 'Tune', None, 'Tune', 70)]
    out = capsys.readouterr().out
    assert '  WARNING: one row per Core: Tune Lyrics - Ly - C Standard.ly' in out
    assert "'Tune'" in out and 'Tune - Ly - C Standard.ly' in out


def test_one_core_row_keeps_the_dropped_wrappers_preset(tmp_path, monkeypatch):
    import build_catalog as builder
    fixture = _one_core_two_names(tmp_path / 'src')
    with _build_fixture(builder, fixture, monkeypatch, tmp_path) as conn:
        (presets,) = conn.execute('SELECT presets FROM songs').fetchone()
    by_subtitle = {p['subtitle']: p for p in json.loads(presets)}
    assert by_subtitle['Standard Key, Bill Evans Chords']['options'] == {
        'alternateChords': 'billevans', 'hideLyrics': True}
    assert by_subtitle['Standard Key, Bill Evans Chords']['tempoBPM'] == 57


def test_one_core_row_title_is_the_header_title_when_the_variant_sorts_first(tmp_path, monkeypatch):
    """'Tune (Lyrics) - Ly' sorts before 'Tune - Ly' ('(' < '-'), so the
    variant's wrapper builds the row and supplies its defaults; the title is
    still the Core's header title, unqualified."""
    import build_catalog as builder
    fixture = _one_core_two_names(tmp_path / 'src', variant='Tune (Lyrics)')
    with _build_fixture(builder, fixture, monkeypatch, tmp_path) as conn:
        rows = conn.execute('SELECT title, title_qualifier, filename_title, tempo_bpm FROM songs').fetchall()
    assert [tuple(r) for r in rows] == [('Tune', None, 'Tune (Lyrics)', 57)]


def test_same_wrapper_name_on_one_core_stays_silent(tmp_path, monkeypatch, capsys):
    """Two keys of one prefix on one Core were already one row; no WARNING."""
    import build_catalog as builder
    fixture = _one_core_two_names(tmp_path / 'src')
    (fixture / 'Wrappers' / 'Tune Lyrics - Ly - C Standard.ly').unlink()
    (fixture / 'Wrappers' / 'Tune - Ly - D Standard.ly').write_text(
        'subtitle = "Alternate Key"\nwhatKey = d\n\\include "../Core/Tune - Ly Core - C.ly"\n')
    with _build_fixture(builder, fixture, monkeypatch, tmp_path) as conn:
        assert conn.execute('SELECT COUNT(*) FROM songs').fetchone()[0] == 1
    assert 'one row per Core' not in capsys.readouterr().out


def test_custom_wrapper_on_a_standard_cores_twin_file_is_not_collapsed(tmp_path):
    """Core identity is the resolved path: a custom Core with the same file
    name as a standard one is a different Core (CoreTitleCollisions docstring)."""
    import build_catalog as builder
    collisions = builder.CoreTitleCollisions()
    song = {'core_files': ['Tune - Ly Core - C.ly']}
    a = collisions.record(song, Path('a.ly'), tmp_path / 'standard' / 'Core')
    b = collisions.record(song, Path('b.ly'), tmp_path / 'custom' / 'Core')
    assert a['core_identity'] != b['core_identity']

    # Through one instance, the way the build runs both directories: the
    # standard wrapper is inserted and remembered, then the custom wrapper's
    # apply sees it. It must not be collapsed (apply returning True would drop
    # the custom chart). The two Cores have the same file name, hence the same
    # key label, so the build refuses to qualify them and fails loudly rather
    # than collapsing: apply raises, never returns True.
    def wrapper_song():
        return {'title': 'Tune', 'work_title': 'Tune', 'title_qualifier': None,
                'filename_title': 'Tune', 'default_key': 'c', 'composer': 'Writer',
                'core_files': ['Tune - Ly Core - C.ly']}

    conn = builder.create_database(tmp_path / 'twin.db')
    standard = wrapper_song()
    assert collisions.apply(conn, standard, Path('Tune - Ly - C Standard.ly'), tmp_path / 'standard' / 'Core') is False
    builder.insert_song(conn, standard, source='standard')
    collisions.remember(conn, standard, Path('Tune - Ly - C Standard.ly'), tmp_path / 'standard' / 'Core')
    custom = wrapper_song()
    with pytest.raises(ValueError, match='Cannot uniquely qualify distinct Cores'):
        collisions.apply(conn, custom, Path('Tune - Ly - C Standard.ly'), tmp_path / 'custom' / 'Core')

    # Same Core directory, same wrapper: apply does collapse (the control).
    again = wrapper_song()
    assert collisions.apply(conn, again, Path('Tune - Ly - C Standard.ly'), tmp_path / 'standard' / 'Core') is True


def test_standard_wrappers_that_include_no_core_file_are_not_collapsed(tmp_path):
    """An empty Core identity is never a match (`if current['core_identity']` in
    apply, `if record['core_identity']` in remember). Run through one instance as
    the build does: the second wrapper is not collapsed by the one-row-per-Core
    rule. What the build does today is fall through to the filename and
    work-title rules; with distinct filename titles apply returns False and both
    rows are built."""
    import build_catalog as builder
    collisions = builder.CoreTitleCollisions()
    conn = builder.create_database(tmp_path / 'empty.db')
    core_dir = tmp_path / 'Core'
    first = {'title': 'Loose', 'work_title': 'Loose', 'title_qualifier': None,
             'filename_title': 'Loose One', 'default_key': 'c', 'composer': 'Writer', 'core_files': []}
    second = {**first, 'filename_title': 'Loose Two', 'core_files': []}
    assert collisions.apply(conn, first, Path('Loose One - Ly - C Standard.ly'), core_dir) is False
    builder.insert_song(conn, first, source='standard')
    collisions.remember(conn, first, Path('Loose One - Ly - C Standard.ly'), core_dir)
    assert collisions.by_core == {}
    assert collisions.apply(conn, second, Path('Loose Two - Ly - C Standard.ly'), core_dir) is False


@pytest.mark.parametrize('authored_variant', [False, True])
@pytest.mark.parametrize('explicit_first', [False, True])
@pytest.mark.parametrize('source', ['standard', 'custom'])
def test_generated_qualifier_conflicting_with_authored_title_fails(tmp_path, monkeypatch, capsys, explicit_first, source, authored_variant):
    import build_catalog as builder
    fixture = _write_collision_pair(tmp_path, 'Writer', 'Writer')
    core = fixture / 'Core' / 'Authored - Ly Core - A.ly'
    core.write_text('headerTitle = "Fire (G)"\nheaderComposer = "Writer"\nsongID = "authored-id"\n')
    explicit = fixture / 'Wrappers' / 'Authored A - Ly - A Standard.ly'
    explicit.write_text('\\include "../Core/Authored - Ly Core - A.ly"\n')
    pair = [fixture / 'Wrappers' / f'Fire - Ly - {k} Standard.ly' for k in ['E', 'G']]
    explicit_wrappers = [explicit]
    if authored_variant:
        variant_core = fixture / 'Core' / 'Authored Variant - Ly Core - C.ly'
        variant_core.write_text(core.read_text().replace('authored-id', 'variant-id'))
        variant = fixture / 'Wrappers' / 'Authored Variant - Ly - C Standard.ly'
        variant.write_text('\\include "../Core/Authored Variant - Ly Core - C.ly"\n')
        explicit_wrappers.append(variant)
    wrappers = [*explicit_wrappers, *pair] if explicit_first else [*pair, *explicit_wrappers]
    monkeypatch.setattr(builder, 'LILYPOND_DATA', fixture)
    monkeypatch.setattr(builder, 'WRAPPERS_DIR', fixture / 'Wrappers')
    monkeypatch.setattr(builder, 'get_standard_wrappers', lambda directory=None: wrappers if source == 'standard' or directory else [])
    monkeypatch.setattr(builder, 'order_wrappers_by_standard_rule', lambda paths: paths)
    monkeypatch.setattr('sys.argv', ['build_catalog.py', '--skip-ranges', '--output', str(tmp_path / 'out.db')] + (['--custom-dir', str(fixture)] if source == 'custom' else []))
    with pytest.raises(SystemExit) as exc:
        builder.main()
    assert exc.value.code != 0
    output = capsys.readouterr().out
    assert 'header title' in output
    assert 'Authored - Ly Core - A.ly' in output
    assert 'Fire B - Ly Core - G.ly' in output


@pytest.mark.parametrize('custom_key', ['E', 'G'])
def test_standard_and_custom_core_paths_are_distinct(tmp_path, monkeypatch, capsys, custom_key):
    import build_catalog as builder
    for dirname, key in [('standard', 'E'), ('custom', custom_key)]:
        root = tmp_path / dirname
        (root / 'Core').mkdir(parents=True)
        (root / 'Wrappers').mkdir()
        (root / 'Core' / f'Fire - Ly Core - {key}.ly').write_text(
            f'headerTitle = "Fire"\nheaderComposer = "Writer"\nsongID = "{dirname}"\n')
        (root / 'Wrappers' / f'Fire - Ly - {key} Standard.ly').write_text(
            f'\\include "../Core/Fire - Ly Core - {key}.ly"\n')
    standard = tmp_path / 'standard'
    monkeypatch.setattr(builder, 'LILYPOND_DATA', standard)
    monkeypatch.setattr(builder, 'WRAPPERS_DIR', standard / 'Wrappers')
    getter = builder.get_standard_wrappers
    monkeypatch.setattr(builder, 'get_standard_wrappers', lambda directory=None: getter(directory or standard / 'Wrappers'))
    output = tmp_path / 'out.db'
    monkeypatch.setattr('sys.argv', ['build_catalog.py', '--skip-ranges', '--output', str(output), '--custom-dir', str(tmp_path / 'custom')])
    if custom_key == 'E':
        # Same basename is still a different physical Core; equal labels fail.
        with pytest.raises(SystemExit):
            builder.main()
        text = capsys.readouterr().out
        assert str(standard / 'Core') in text
        assert str(tmp_path / 'custom' / 'Core') in text
    else:
        builder.main()
        with sqlite3.connect(output) as conn:
            assert conn.execute('SELECT title, source, song_id FROM songs ORDER BY title').fetchall() == [
                ('Fire (E)', 'standard', 'standard'), ('Fire (G)', 'custom', 'custom')]


# --- #647: core_modified follows the newest of a song's Core files ----------

def _commit_core(repo: Path, name: str, date: str) -> None:
    """Write and commit one Core file with a fixed committer date (git %cI)."""
    (repo / name).write_text(f'headerTitle = "Split"\n% {name}\n')
    env = {**os.environ, 'GIT_AUTHOR_DATE': date, 'GIT_COMMITTER_DATE': date,
           'GIT_AUTHOR_NAME': 't', 'GIT_AUTHOR_EMAIL': 't@t', 'GIT_COMMITTER_NAME': 't',
           'GIT_COMMITTER_EMAIL': 't@t'}
    for args in (['add', name], ['commit', '-q', '-m', name]):
        subprocess.run(['git', '-C', str(repo), *args], check=True, env=env, capture_output=True)


def _split_song(tmp_path: Path, cores: list[str]) -> Path:
    (tmp_path / 'Core').mkdir()
    subprocess.run(['git', 'init', '-q', str(tmp_path / 'Core')], check=True)
    wrapper = tmp_path / 'Split - Ly - C Standard.ly'
    wrapper.write_text(''.join(f'\\include "../Core/{c}"\n' for c in cores))
    return wrapper


def test_core_modified_is_the_newest_core_file(tmp_path):
    """A song split across Core files goes stale when ANY of them changes, not
    just the first (#647). The newer date is later in time but smaller as a
    string (offsets differ), so the max is by parsed datetime, and the value
    is that file's own git string, unchanged."""
    from build_catalog import extract_song_info
    wrapper = _split_song(tmp_path, ['Split - Ly Core - C.ly', 'Split Part 2 - Ly Core - C.ly'])
    _commit_core(tmp_path / 'Core', 'Split - Ly Core - C.ly', '2024-01-01T10:00:00+00:00')
    _commit_core(tmp_path / 'Core', 'Split Part 2 - Ly Core - C.ly', '2024-01-01T09:00:00-05:00')
    song = extract_song_info(wrapper, core_dir=tmp_path / 'Core')
    assert song['core_modified'] == '2024-01-01T09:00:00-05:00'


def test_latest_git_commit_date_accepts_a_z_suffix():
    """git >= 2.45 prints a +00:00 commit as ...Z; Python 3.10's fromisoformat
    rejects it (review of #803)."""
    from build_catalog import _git_date_sort_key
    from datetime import datetime, timezone
    assert _git_date_sort_key('2024-01-01T10:00:00Z') == datetime(2024, 1, 1, 10, tzinfo=timezone.utc)
    assert _git_date_sort_key('2024-01-01T09:00:00-05:00') > _git_date_sort_key('2024-01-01T10:00:00Z')


def test_core_modified_single_core_file_is_its_git_date(tmp_path):
    from build_catalog import extract_song_info, get_git_commit_date
    wrapper = _split_song(tmp_path, ['Split - Ly Core - C.ly'])
    _commit_core(tmp_path / 'Core', 'Split - Ly Core - C.ly', '2024-01-01T10:00:00+02:00')
    song = extract_song_info(wrapper, core_dir=tmp_path / 'Core')
    assert song['core_modified'] == get_git_commit_date(tmp_path / 'Core' / 'Split - Ly Core - C.ly')
    assert song['core_modified'] == '2024-01-01T10:00:00+02:00'


# --- #882: first_committed_at is the song's first Core commit ----------------

def _git_mv_commit(repo: Path, old: str, new: str, date: str) -> None:
    env = {**os.environ, 'GIT_AUTHOR_DATE': date, 'GIT_COMMITTER_DATE': date,
           'GIT_AUTHOR_NAME': 't', 'GIT_AUTHOR_EMAIL': 't@t', 'GIT_COMMITTER_NAME': 't',
           'GIT_COMMITTER_EMAIL': 't@t'}
    for args in (['mv', old, new], ['commit', '-q', '-m', f'rename {old}']):
        subprocess.run(['git', '-C', str(repo), *args], check=True, env=env, capture_output=True)


def test_first_commit_date_is_the_first_commit_across_a_rename(tmp_path):
    """--follow keeps a renamed Core's date; the value is UTC in toISOString form."""
    from build_catalog import get_first_commit_date
    core = tmp_path / 'Core'
    core.mkdir()
    subprocess.run(['git', 'init', '-q', str(core)], check=True)
    _commit_core(core, 'Old - Ly Core - C.ly', '2020-03-04T05:06:07-08:00')
    _git_mv_commit(core, 'Old - Ly Core - C.ly', 'New - Ly Core - C.ly', '2024-06-01T00:00:00+00:00')
    _commit_core(core, 'New - Ly Core - C.ly', '2025-01-01T00:00:00+00:00')
    assert get_first_commit_date(core / 'New - Ly Core - C.ly') == '2020-03-04T13:06:07.000Z'


def test_first_commit_date_is_none_without_git_history(tmp_path):
    from build_catalog import get_first_commit_date
    loose = tmp_path / 'Loose - Ly Core - C.ly'
    loose.write_text('headerTitle = "Loose"\n')
    assert get_first_commit_date(loose) is None          # not a git checkout
    core = tmp_path / 'Core'
    core.mkdir()
    subprocess.run(['git', 'init', '-q', str(core)], check=True)
    (core / 'Untracked - Ly Core - C.ly').write_text('x')
    assert get_first_commit_date(core / 'Untracked - Ly Core - C.ly') is None  # in git, never committed


def test_song_info_first_committed_at_is_the_earliest_core(tmp_path):
    from build_catalog import extract_song_info
    wrapper = _split_song(tmp_path, ['Split - Ly Core - C.ly', 'Split Part 2 - Ly Core - C.ly'])
    _commit_core(tmp_path / 'Core', 'Split Part 2 - Ly Core - C.ly', '2019-05-05T10:00:00+00:00')
    _commit_core(tmp_path / 'Core', 'Split - Ly Core - C.ly', '2024-01-01T10:00:00+00:00')
    song = extract_song_info(wrapper, core_dir=tmp_path / 'Core')
    assert song['first_committed_at'] == '2019-05-05T10:00:00.000Z'


def test_song_info_first_committed_at_is_none_outside_git(tmp_path):
    from build_catalog import extract_song_info
    (tmp_path / 'Core').mkdir()
    (tmp_path / 'Core' / 'Split - Ly Core - C.ly').write_text('headerTitle = "Split"\n')
    wrapper = tmp_path / 'Split - Ly - C Standard.ly'
    wrapper.write_text('\\include "../Core/Split - Ly Core - C.ly"\n')
    song = extract_song_info(wrapper, core_dir=tmp_path / 'Core')
    assert song['first_committed_at'] is None
