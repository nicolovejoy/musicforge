#!/usr/bin/env python3
"""Seed catalog/chart_ids.json from the zip tool's own ids at a lilypond-data checkout.

Run ONCE, at the pin Eric's bundle dry run was made from, so the ids he has
already seen are the ids the catalog records (ruling 1, 2026-10-08). After
that the map lives in S3 and grows append-only on each catalog build; this
tool is not run again (re-running at a later pin would not change recorded
ids, but it would mint new ones with the wrong mintedAt provenance).

    python3 tools/seed_chart_ids.py --repo lilypond-data --custom-dir custom-charts --out catalog/chart_ids.json
"""
import argparse
import sys
from datetime import datetime, timezone
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
sys.path.insert(0, str(TOOLS.parent))

from build_eric_bundle import build_bundle, find_cores, PUBLISHER  # noqa: E402
from chart_ids import ChartIdMap, ambiguous_stamps, extract_core_stamp  # noqa: E402

CUSTOM_PUBLISHER = 'musicforge'


def seed_chart_ids(repo: Path, out: Path, *, publisher: str = PUBLISHER, custom_dir: Path | None = None,
                   now: str) -> ChartIdMap:
    cores = find_cores(repo)
    # An empty map: every Core mints by filename, exactly as the zip tool printed it.
    manifest, files = build_bundle(cores, 'seed', [], exported_at=now, publisher=publisher)
    # Each chart's zip bytes are its Core's bytes; map Core -> id through them.
    id_by_bytes = {}
    for chart in manifest['charts']:
        id_by_bytes.setdefault(files[chart['path']], chart['id'])
    id_by_core = {core: id_by_bytes[core.read_bytes()] for core in cores}
    ambiguous = ambiguous_stamps(cores)
    m = ChartIdMap.empty()
    no_stamp = 0
    for core in cores:
        stamp = extract_core_stamp(core)
        if not stamp:
            no_stamp += 1
            print(f'skip (no stamp): {core.name}', file=sys.stderr)
            continue
        if stamp in ambiguous:
            continue
        m.record(stamp, id_by_core[core], core.name, now=now)
    for stamp, names in ambiguous.items():
        print(f'skip (stamp {stamp!r} on {len(names)} files): {", ".join(names)}', file=sys.stderr)
    if custom_dir is not None:
        for core in sorted((custom_dir / 'Core').glob('*.ly')):
            m.mint(f'custom:{core.name}', CUSTOM_PUBLISHER, core.name, now=now)
    m.save(out)
    print(f'{out}: {len(m)} ids recorded; skipped {no_stamp} without a stamp, '
          f'{sum(len(v) for v in ambiguous.values())} on shared stamps')
    return m


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--repo', type=Path, default=Path('lilypond-data'))
    ap.add_argument('--custom-dir', type=Path, default=None)
    ap.add_argument('--out', type=Path, default=Path('catalog/chart_ids.json'))
    ap.add_argument('--publisher', default=PUBLISHER)
    args = ap.parse_args(argv)
    if not (args.repo / 'Core').is_dir():
        print(f'error: {args.repo}/Core is not a directory', file=sys.stderr)
        return 2
    if args.out.exists():
        print(f'error: {args.out} exists; the seed is written once (refresh it from S3 by hand instead)', file=sys.stderr)
        return 2
    args.out.parent.mkdir(parents=True, exist_ok=True)
    seed_chart_ids(args.repo, args.out, publisher=args.publisher, custom_dir=args.custom_dir,
                   now=datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'))
    return 0


if __name__ == '__main__':
    sys.exit(main())
