"""tools/seed_chart_ids.py — the one-time seed of catalog/chart_ids.json from the zip tool's own ids."""
import sys
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
sys.path.insert(0, str(TOOLS.parent))

from chart_ids import ChartIdMap  # noqa: E402
from build_eric_bundle import build_manifest  # noqa: E402
from seed_chart_ids import seed_chart_ids  # noqa: E402

NOW = '2026-10-08T00:00:00Z'


def _core(dir_: Path, name: str, stamp: str | None) -> Path:
    dir_.mkdir(parents=True, exist_ok=True)
    p = dir_ / name
    p.write_text((f'songID = "{stamp}"\n' if stamp else '') + 'refrainKey = c\n')
    return p


def test_seed_records_the_zip_tools_ids_by_stamp(tmp_path):
    repo = tmp_path / 'repo'
    _core(repo / 'Core', 'All of Me - Ly Core - C.ly', 's-all')
    _core(repo / 'Core', 'All of Me - Ly Core - F.ly', 's-all-f')      # collides -> -2
    _core(repo / 'Core', 'No Stamp - Ly Core - C.ly', None)            # skipped
    _core(repo / 'Core', 'Jazz Blues - Ly Core - F.ly', 'shared')      # ambiguous, skipped
    _core(repo / 'Core', 'Jazz Minor Blues - Ly Core - Dm.ly', 'shared')
    custom = tmp_path / 'custom-charts'
    _core(custom / 'Core', 'My Song - Ly Core - Bb.ly', None)
    out = tmp_path / 'chart_ids.json'

    m = seed_chart_ids(repo, out, custom_dir=custom, now=NOW)

    assert m.get('s-all') == 'neonscribe/all-of-me'
    assert m.get('s-all-f') == 'neonscribe/all-of-me-2'
    assert m.get('shared') is None
    assert m.get('custom:My Song - Ly Core - Bb.ly') == 'musicforge/my-song'
    assert len(m) == 3
    assert ChartIdMap.load(out).get('s-all') == 'neonscribe/all-of-me'


def test_zip_tool_over_the_seed_changes_nothing(tmp_path, capsys):
    repo = tmp_path / 'repo'
    cores = [
        _core(repo / 'Core', 'All of Me - Ly Core - C.ly', 's-all'),
        _core(repo / 'Core', 'All of Me - Ly Core - F.ly', 's-all-f'),
    ]
    out = tmp_path / 'chart_ids.json'
    seed_chart_ids(repo, out, now=NOW)
    without = build_manifest(cores, 'c', [], exported_at=NOW)
    with_map = build_manifest(cores, 'c', [], exported_at=NOW, id_map=ChartIdMap.load(out))
    assert [c['id'] for c in with_map['charts']] == [c['id'] for c in without['charts']]
    assert 'minted' not in capsys.readouterr().err
