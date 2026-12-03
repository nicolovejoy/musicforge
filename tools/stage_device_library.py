#!/usr/bin/env python3
"""
Stage Eric's chart sources and Include set under hash names, ready to copy to the bundle bucket.

Reads catalog.db (built by build_catalog.py) and a checkout of the chart repo
(Core/, Include/). Uploads nothing: it writes a local directory,

    <out>/ly/neonscribe/cores/<sha256>.ly                    one file per distinct Core
    <out>/zip/neonscribe/includes/<includeVersion>.zip       the Include set the version hashes

A row is staged when its chart_id starts with `neonscribe/`, it has a
chart_sha256 and a first core_files entry; every other row is counted as
skipped. The Core's bytes must hash to the row's chart_sha256. The zip holds
`sorted(Include/*.ily)`, the set build_catalog.compute_include_version hashes,
and the version must equal the standard provider's includeVersion in catalog.db.
The zip is deterministic: sorted entries, a fixed date and mode, so two runs
over one Include tree give identical bytes.

Every check runs in memory before the first file is written, so a refusal
leaves --out untouched. --out must not exist or must be empty.

    python3 tools/stage_device_library.py --db catalog.db --repo lilypond-data --out build/device-library

Exit codes: 0 done; 2 refused (the reason on stderr).
"""
import argparse
import hashlib
import io
import json
import sqlite3
import sys
import zipfile
from pathlib import Path
from typing import NamedTuple
from urllib.parse import quote

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from build_catalog import compute_include_version, include_version_files  # noqa: E402
from tools.build_eric_bundle import INCLUDES_PREFIX, is_safe_include_path  # noqa: E402

PUBLISHER = 'neonscribe'
ZIP_DATE = (1980, 1, 1, 0, 0, 0)
ZIP_MODE = 0o644
DEFAULT_MIN_CORES = 700


class StageResult(NamedTuple):
    cores: int           # distinct Core files staged (two rows on the same bytes stage one)
    skipped: int         # catalog rows that are not staged
    include_version: str
    skipped_standard: tuple = ()  # sorted titles of skipped rows whose source is 'standard' (unexpected)


class StageRefused(Exception):
    pass


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _read_catalog(db_path: Path):
    """Return (rows, include_version) from catalog.db; raise StageRefused when it is not usable."""
    if not db_path.is_file():
        raise StageRefused(f'catalog.db not found: {db_path}')
    try:
        conn = sqlite3.connect(f'file:{quote(str(db_path))}?mode=ro', uri=True)
        try:
            columns = {r[1] for r in conn.execute('PRAGMA table_info(songs)')}
            missing = [c for c in ('title', 'chart_id', 'chart_sha256', 'core_files', 'source') if c not in columns]
            if missing:
                raise StageRefused(f'{db_path.name} has no {", ".join(missing)} column: rebuild the catalog')
            rows = conn.execute('SELECT title, chart_id, chart_sha256, core_files, source '
                                'FROM songs ORDER BY title').fetchall()
            provider_row = conn.execute("SELECT value FROM metadata WHERE key = 'providers'").fetchone()
        finally:
            conn.close()
        providers = json.loads(provider_row[0]) if provider_row and provider_row[0] else {}
    except (sqlite3.Error, ValueError) as e:
        raise StageRefused(f'{db_path.name} is not a readable catalog ({type(e).__name__}: {e})')
    standard = providers.get('standard') if isinstance(providers, dict) else None
    version = standard.get('includeVersion') if isinstance(standard, dict) else None
    if not version:
        raise StageRefused(f'{db_path.name} has no standard provider with an includeVersion')
    return rows, version


def _first_core(core_files_json):
    try:
        files = json.loads(core_files_json) if core_files_json else []
    except ValueError:
        return None
    return files[0] if isinstance(files, list) and files and isinstance(files[0], str) and files[0] else None


def _include_zip(include_dir: Path) -> tuple:
    """(include version, zip bytes) for the files build_catalog.include_version_files names.

    The zip entries are in the order the version hashes them (sorted by name). The compressed
    bytes can differ between zlib builds, so a reader verifies the zip by recomputing the
    Include version from its entries, not by hashing the zip file.
    """
    if not include_dir.is_dir():
        raise StageRefused(f'{include_dir} is not a directory')
    top_level = [p for p in include_version_files(include_dir) if p.is_file()]
    if not top_level:
        raise StageRefused(f'{include_dir} has no .ily files')
    top_level_set = set(top_level)
    nested = sorted(p for p in include_dir.rglob('*.ily') if p.is_file() and p not in top_level_set)
    if nested:
        raise StageRefused(f'.ily file below the top level of Include, which the include version does not hash: '
                           f'{nested[0].relative_to(include_dir)}')
    for p in top_level:
        if not is_safe_include_path(INCLUDES_PREFIX + p.name):
            raise StageRefused(f'unsafe include path: {p.name}')

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
        for p in top_level:  # sorted by name already
            info = zipfile.ZipInfo(f'Include/{p.name}', date_time=ZIP_DATE)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = ZIP_MODE << 16
            info.create_system = 3
            z.writestr(info, p.read_bytes())
    return compute_include_version(include_dir), buf.getvalue()


def stage(db_path: Path, repo: Path, out: Path, *, min_cores: int = DEFAULT_MIN_CORES) -> StageResult:
    db_path, repo, out = Path(db_path), Path(repo), Path(out)

    if out.exists() and (not out.is_dir() or any(out.iterdir())):
        raise StageRefused(f'--out {out} is not empty')

    rows, catalog_version = _read_catalog(db_path)
    include_version, zip_bytes = _include_zip(repo / 'Include')
    if include_version != catalog_version:
        raise StageRefused(f'Include version {include_version} in {repo / "Include"} is not the version '
                           f'{catalog_version} that {db_path.name} holds: the checkout and the catalog '
                           f'were built from different commits')

    core_dir = (repo / 'Core').resolve()
    cores = {}  # sha256 -> bytes
    skipped = 0
    skipped_standard = []
    for title, chart_id, chart_sha, core_files, source in rows:
        core_name = _first_core(core_files)
        if not (chart_id or '').startswith(f'{PUBLISHER}/') or not chart_sha or not core_name:
            skipped += 1
            if source == 'standard':
                skipped_standard.append(title)
            continue
        core_path = (core_dir / core_name).resolve()
        if core_dir not in core_path.parents:
            raise StageRefused(f'{core_name} ({title}) is outside {core_dir}')
        if not core_path.is_file():
            raise StageRefused(f'{core_name} ({title}) is missing from {core_dir}')
        data = core_path.read_bytes()
        actual = _sha256(data)
        if actual != chart_sha:
            raise StageRefused(f'{core_name} ({title}) hashes to {actual}, but {db_path.name} says {chart_sha}: '
                               f'the checkout and the catalog were built from different commits')
        cores[actual] = data

    if len(cores) < min_cores:
        raise StageRefused(f'only {len(cores)} Cores to stage, fewer than --min-cores {min_cores}: '
                           f'check catalog.db and the checkout')

    # Every check has passed; write.
    cores_out = out / 'ly' / PUBLISHER / 'cores'
    zip_out = out / 'zip' / PUBLISHER / 'includes'
    cores_out.mkdir(parents=True, exist_ok=True)
    zip_out.mkdir(parents=True, exist_ok=True)
    for digest, data in sorted(cores.items()):
        (cores_out / f'{digest}.ly').write_bytes(data)
    (zip_out / f'{include_version}.zip').write_bytes(zip_bytes)
    return StageResult(cores=len(cores), skipped=skipped, include_version=include_version,
                       skipped_standard=tuple(sorted(skipped_standard)))


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--db', required=True, help='path to catalog.db')
    ap.add_argument('--repo', required=True, help="path to the chart repo checkout (has Core/ and Include/)")
    ap.add_argument('--out', required=True, help='directory to stage into (must not exist or be empty)')
    ap.add_argument('--min-cores', type=int, default=DEFAULT_MIN_CORES,
                    help=f'refuse when fewer distinct Cores than this would be staged (default {DEFAULT_MIN_CORES})')
    return ap.parse_args(argv)


def main(argv=None) -> int:
    args = parse_args(argv)
    try:
        result = stage(Path(args.db), Path(args.repo), Path(args.out), min_cores=args.min_cores)
    except StageRefused as e:
        print(f'refused: {e}', file=sys.stderr)
        return 2
    for title in result.skipped_standard:
        print(f'skipped standard row (no neonscribe chart id or no hash): {title}', file=sys.stderr)
    print(f'staged {result.cores} cores, Include {result.include_version}; skipped {result.skipped} rows')
    return 0


if __name__ == '__main__':
    sys.exit(main())
