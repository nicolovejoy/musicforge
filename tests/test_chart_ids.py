"""chart_ids.py — the one minting rule, the stamp reader, the append-only map."""
import json
from pathlib import Path

import pytest

from chart_ids import (
    ChartIdMap, ambiguous_stamps, extract_core_stamp, mint_owned_chart_id, resolve_ambiguous,
    song_id_from_core_filename,
)

NOW = '2026-10-08T00:00:00Z'


def _core(dir_: Path, name: str, stamp: str | None) -> Path:
    p = dir_ / name
    body = 'refrainKey = c\n'
    if stamp:
        body = f'songID = "{stamp}"\n' + body
    p.write_text(body)
    return p


def test_song_id_rule_is_the_zip_tools():
    assert song_id_from_core_filename('502 Blues - Ly Core - Am.ly') == '502-blues'
    assert song_id_from_core_filename('Act Naturally - Ly Core - G Chords.ly') == 'act-naturally-chords'


def test_extract_core_stamp(tmp_path):
    assert extract_core_stamp(_core(tmp_path, 'A - Ly Core - C.ly', '2026-06-01T22:14:05.720278Z')) == '2026-06-01T22:14:05.720278Z'
    assert extract_core_stamp(_core(tmp_path, 'B - Ly Core - C.ly', None)) is None


def test_mint_is_append_only_and_keyed_by_stamp(tmp_path):
    m = ChartIdMap.empty()
    first = m.mint('stamp-1', 'neonscribe', 'All of Me - Ly Core - C.ly', now=NOW)
    assert first == 'neonscribe/all-of-me'
    # Renamed Core, same stamp: keeps its id.
    assert m.mint('stamp-1', 'neonscribe', 'All Of Me (Simons) - Ly Core - C.ly', now=NOW) == 'neonscribe/all-of-me'
    # New Core whose filename slugs to a taken id: gets -2, the holder is untouched.
    assert m.mint('stamp-2', 'neonscribe', 'All of Me - Ly Core - F.ly', now=NOW) == 'neonscribe/all-of-me-2'
    assert m.get('stamp-1') == 'neonscribe/all-of-me'
    assert m.new_mints == [('stamp-1', 'neonscribe/all-of-me'), ('stamp-2', 'neonscribe/all-of-me-2')]
    assert m.taken() == {'neonscribe/all-of-me', 'neonscribe/all-of-me-2'}


def test_publishers_do_not_collide():
    m = ChartIdMap.empty()
    assert m.mint('s1', 'neonscribe', 'Blue - Ly Core - C.ly', now=NOW) == 'neonscribe/blue'
    assert m.mint('custom:Blue - Ly Core - C.ly', 'musicforge', 'Blue - Ly Core - C.ly', now=NOW) == 'musicforge/blue'


def test_save_and_load_round_trip(tmp_path):
    m = ChartIdMap.empty()
    m.mint('stamp-1', 'neonscribe', 'All of Me - Ly Core - C.ly', now=NOW)
    path = tmp_path / 'chart_ids.json'
    m.save(path)
    data = json.loads(path.read_text())
    assert data == {'version': 1, 'ids': {'stamp-1': {
        'chartId': 'neonscribe/all-of-me', 'mintedAt': NOW, 'core': 'All of Me - Ly Core - C.ly'}}}
    again = ChartIdMap.load(path)
    assert again.get('stamp-1') == 'neonscribe/all-of-me'
    assert again.new_mints == []
    assert len(again) == 1


def test_save_is_sorted_and_stable(tmp_path):
    m = ChartIdMap.empty()
    m.mint('zz', 'neonscribe', 'Z - Ly Core - C.ly', now=NOW)
    m.mint('aa', 'neonscribe', 'A - Ly Core - C.ly', now=NOW)
    path = tmp_path / 'chart_ids.json'
    m.save(path)
    text = path.read_text()
    assert text.index('"aa"') < text.index('"zz"')
    assert text.endswith('\n')


def test_load_missing_file_raises(tmp_path):
    with pytest.raises(FileNotFoundError):
        ChartIdMap.load(tmp_path / 'nope.json')


def test_load_rejects_unknown_version(tmp_path):
    path = tmp_path / 'chart_ids.json'
    path.write_text(json.dumps({'version': 2, 'ids': {}}))
    with pytest.raises(ValueError):
        ChartIdMap.load(path)


def test_ambiguous_stamps(tmp_path):
    a = _core(tmp_path, 'Jazz Blues - Ly Core - F.ly', 'shared')
    b = _core(tmp_path, 'Jazz Minor Blues - Ly Core - Dm.ly', 'shared')
    c = _core(tmp_path, 'All of Me - Ly Core - C.ly', 'own')
    d = _core(tmp_path, 'No Stamp - Ly Core - C.ly', None)
    assert ambiguous_stamps([a, b, c, d]) == {'shared': ['Jazz Blues - Ly Core - F.ly', 'Jazz Minor Blues - Ly Core - Dm.ly']}


def test_mint_owned_chart_id():
    assert mint_owned_chart_id('nico', 'Blue Bossa', set()) == 'nico/blue-bossa'
    assert mint_owned_chart_id('nico', 'Blue Bossa', {'nico/blue-bossa'}) == 'nico/blue-bossa-2'
    # Another publisher's id does not block.
    assert mint_owned_chart_id('nico', 'Blue Bossa', {'neonscribe/blue-bossa'}) == 'nico/blue-bossa'
    assert mint_owned_chart_id('nico', '!!!', set()) == 'nico/song'


def test_record_refuses_to_change_a_known_key_or_reuse_an_id():
    m = ChartIdMap.empty()
    m.record('s1', 'neonscribe/a', 'A - Ly Core - C.ly', now=NOW)
    m.record('s1', 'neonscribe/a', 'A - Ly Core - C.ly', now=NOW)  # idempotent
    with pytest.raises(ValueError):
        m.record('s1', 'neonscribe/b', 'A - Ly Core - C.ly', now=NOW)
    with pytest.raises(ValueError):
        m.record('s2', 'neonscribe/a', 'B - Ly Core - C.ly', now=NOW)


def test_core_of_reads_the_recorded_core_filename():
    m = ChartIdMap.empty()
    m.mint('s1', 'neonscribe', 'Act Naturally - Ly Core - G.ly', now=NOW)
    assert m.core_of('s1') == 'Act Naturally - Ly Core - G.ly'
    assert m.core_of('unknown') is None


def test_resolve_ambiguous_keeps_the_id_on_the_recorded_core():
    """A copied Core (Eric's variant habit) shares the original's stamp: the
    file the map recorded keeps the id; the copy is new (ruling (a))."""
    m = ChartIdMap.empty()
    m.mint('s1', 'neonscribe', 'Act Naturally - Ly Core - G.ly', now=NOW)
    names = ['Act Naturally - Ly Core - G Chords.ly', 'Act Naturally - Ly Core - G.ly']
    assert resolve_ambiguous('s1', names, m) == 'Act Naturally - Ly Core - G.ly'


def test_resolve_ambiguous_keeps_nothing_when_the_stamp_is_new_or_the_core_is_gone():
    m = ChartIdMap.empty()
    names = ['Jazz Blues - Ly Core - F.ly', 'Jazz Minor Blues - Ly Core - Dm.ly']
    assert resolve_ambiguous('shared', names, m) is None
    # Known stamp, but neither file is the recorded Core (both renamed): nobody keeps it.
    m.mint('shared', 'neonscribe', 'Jazz Blues (Old) - Ly Core - F.ly', now=NOW)
    assert resolve_ambiguous('shared', names, m) is None
    assert resolve_ambiguous('shared', names, None) is None
