#!/usr/bin/env python3
"""Mechanical sort by copyright-string years; not a legal determination. Every row needs human review before anything ships.

Read Core LilyPond headers and emit one quoted TSV row per headerTitle. This is
only a candidate list for Nico and Eric: it never changes sources, the catalog,
or Firestore. No network or application imports are used.

Usage (from any directory):
    python /path/to/musicforge/tools/select_public_domain_songs.py
    python tools/select_public_domain_songs.py --output build/starter-review.tsv
    python tools/select_public_domain_songs.py --core-dir /path/to/Core

Defaults are relative to this script's repository, not the working directory.
Output is restricted to a .tsv file in this repository, outside the input tree
and submodules. The first line is a review notice; the second is the TSV column
header. CSV quoting preserves commas, tabs, quotes and embedded newlines.

A 4-digit number is a year only when it falls in 1700..current year; other
numbers (street and catalog numbers) are named in the reason and otherwise
ignored, so a notice with only stray numbers is yearless.

The review CLI keeps the fixed cutoff of the reviewed 2026 pass. The catalog
build (build_catalog.py, #591) imports the same parser and classifier and
passes public_domain_cutoff_year(current year), so its cutoff moves each
January (ruled 2026-09-23). Future numbers are retained for
review but cannot make a candidate; a lone future number is not a plausible
year. Multiple distinct numbers remain ambiguous. Variants with different
buckets are conflicting and excluded; matching buckets retain all their years
and raw notices, using the first sorted source's composer and poet.
"""
from __future__ import annotations

import argparse
import csv
import re
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Mapping, Sequence, TextIO
from zoneinfo import ZoneInfo

# Eric's ruled 2026 pass: more than 95 years before 2026 means 1930 or earlier.
# The review CLI stays on this fixed pass; the catalog build calls
# public_domain_cutoff_year() with the current year instead (2026-09-23).
PUBLIC_DOMAIN_CUTOFF_YEAR = 1930
# A 4-digit number counts as a year only from here up to the current year;
# anything else (a street number, a catalog number, a typo) is ignored, so a
# notice whose only numbers are stray is yearless (ruled 2026-09-20).
EARLIEST_PLAUSIBLE_YEAR = 1700
REPO_ROOT = Path(__file__).resolve().parent.parent
BUCKETS = ('pre_cutoff', 'post_cutoff', 'ambiguous', 'no_year')
REVIEW_NOTICE = (
    'Mechanical sort by copyright-string years; not a legal determination. '
    'Every row needs human review before anything ships. '
    f'Fixed cutoff: {PUBLIC_DOMAIN_CUTOFF_YEAR}; candidate=yes means human review only.'
)
FIELDS = ('title', 'source_paths', 'composer', 'poet', 'raw_copyright',
          'extracted_years', 'bucket', 'reason', 'candidate')
_COMMENT_OR_STRING = re.compile(r'("(?:\\.|[^"\\])*")|%\{.*?%\}|%[^\n]*', re.DOTALL)
_HEADER = re.compile(
    r'^[ \t]*(headerTitle|headerComposer|headerPoet|headerCopyright)[ \t]*=[ \t]*'
    r'"((?:\\.|[^"\\])*)"', re.MULTILINE,
)
_NUMBER = re.compile(r'(?<![0-9])[0-9]{4}(?![0-9])')


@dataclass(frozen=True)
class Classification:
    years: tuple[int, ...]
    bucket: str
    reason: str
    candidate: bool


@dataclass(frozen=True)
class SongRow:
    title: str
    source_paths: tuple[str, ...]
    composer: str
    poet: str
    raw_copyright: str
    years: tuple[int, ...]
    bucket: str
    reason: str
    candidate: bool


def public_domain_cutoff_year(current_year: int) -> int:
    """Latest copyright year that clears Eric's rule in `current_year`.

    "More than 95 years before the current year" (decisions 2026-09-19):
    1930 in 2026, 1931 from 1 January 2027.
    """
    return current_year - 96


def parse_headers(source: str) -> dict[str, str]:
    """Extract quoted header values verbatim, ignoring LilyPond comments.

    Keep source escapes and whitespace inside values untouched. A missing key
    stays absent, so a delegate without headerTitle never becomes a song.
    """
    uncommented = _COMMENT_OR_STRING.sub(
        lambda match: match[1] if match[1] is not None else '\n' * match[0].count('\n'),
        source,
    )
    return dict(_HEADER.findall(uncommented))


def classify_copyright(raw: str | None, *, current_year: int,
                       cutoff: int = PUBLIC_DOMAIN_CUTOFF_YEAR) -> Classification:
    """Apply the cutoff without deciding actual public-domain status.

    `cutoff` defaults to the reviewed 2026 pass; the catalog build passes
    public_domain_cutoff_year(current_year).
    """
    numbers = tuple(dict.fromkeys(_NUMBER.findall(raw or '')))
    years = tuple(dict.fromkeys(
        int(value) for value in numbers if EARLIEST_PLAUSIBLE_YEAR <= int(value) <= current_year))
    stray = [value for value in numbers if int(value) not in years]
    ignored = (f'ignored non-year numbers (outside {EARLIEST_PLAUSIBLE_YEAR}-{current_year}): '
               f'{", ".join(stray)}') if stray else ''
    if len(years) > 1:
        reason = f'{len(years)} distinct years found: {", ".join(map(str, years))}'
        return Classification(
            years, 'ambiguous', '; '.join(filter(None, (reason, ignored))),
            all(year <= cutoff for year in years),
        )
    if not years:
        original = '(missing field)' if raw is None else repr(raw)
        reason = f'No plausible year found; string was: {original}'
        return Classification(years, 'no_year', '; '.join(filter(None, (reason, ignored))), False)
    candidate = years[0] <= cutoff
    return Classification(years, 'pre_cutoff' if candidate else 'post_cutoff', ignored, candidate)


def select_songs(sources: Mapping[str, str], *, current_year: int,
                 cutoff: int = PUBLIC_DOMAIN_CUTOFF_YEAR) -> list[SongRow]:
    """Group in-memory source texts by exact title, with stable source ordering.

    Bucket disagreements always exclude a song, including pre_cutoff versus
    an all-old ambiguous notice. Matching buckets retain every distinct number
    and every differing raw notice instead of silently preferring one file.
    """
    groups: dict[str, list[tuple[str, dict[str, str], Classification]]] = defaultdict(list)
    for path, source in sorted(sources.items()):
        headers = parse_headers(source)
        if 'headerTitle' not in headers:
            continue
        classification = classify_copyright(headers.get('headerCopyright'), current_year=current_year, cutoff=cutoff)
        groups[headers['headerTitle']].append((path, headers, classification))

    rows = []
    for title, files in sorted(groups.items()):
        representative = files[0][1]
        years = tuple(dict.fromkeys(year for _, _, result in files for year in result.years))
        conflict = len({result.bucket for _, _, result in files}) > 1
        bucket = 'ambiguous' if conflict else files[0][2].bucket
        notices = [headers.get('headerCopyright') for _, headers, _ in files]
        raw = notices[0] if len(set(notices)) == 1 else '\n'.join(
            f'{path}: {notice if notice is not None else "(missing field)"}'
            for (path, _, _), notice in zip(files, notices)
        )
        if conflict:
            reason = 'Conflicting file classifications: ' + '; '.join(
                f'{path}: {result.bucket}, numbers {", ".join(map(str, result.years)) or "none"}'
                for path, _, result in files
            )
        else:
            reason = '; '.join(dict.fromkeys(result.reason for _, _, result in files if result.reason))
        rows.append(SongRow(
            title=title,
            source_paths=tuple(path for path, _, _ in files),
            composer=representative.get('headerComposer', ''),
            poet=representative.get('headerPoet', ''),
            raw_copyright=raw if raw is not None else '(missing field)',
            years=years, bucket=bucket, reason=reason,
            candidate=not conflict and all(result.candidate for _, _, result in files),
        ))
    return rows


def write_tsv(rows: Sequence[SongRow], output: TextIO) -> None:
    """Write the review notice and quoted TSV to the supplied text stream."""
    output.write(f'# {REVIEW_NOTICE}\n')
    writer = csv.DictWriter(output, fieldnames=FIELDS, delimiter='\t', lineterminator='\n')
    writer.writeheader()
    for row in rows:
        writer.writerow({
            'title': row.title, 'source_paths': ', '.join(row.source_paths),
            'composer': row.composer, 'poet': row.poet, 'raw_copyright': row.raw_copyright,
            'extracted_years': ', '.join(map(str, row.years)),
            'bucket': row.bucket, 'reason': row.reason,
            'candidate': 'yes' if row.candidate else 'no',
        })


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--core-dir', type=Path, default=REPO_ROOT / 'lilypond-data' / 'Core',
                        help='Core input directory (default: this repository/lilypond-data/Core)')
    parser.add_argument('--output', type=Path, default=REPO_ROOT / 'build' / 'public-domain-candidates.tsv',
                        help='TSV destination under this repository (default: build/public-domain-candidates.tsv)')
    args = parser.parse_args(argv)
    core_dir = args.core_dir.resolve()
    output = args.output.resolve()
    protected = [core_dir, REPO_ROOT / 'lilypond-data', REPO_ROOT / 'barstock-core', REPO_ROOT / '.git']
    if (not output.is_relative_to(REPO_ROOT) or output.suffix.lower() != '.tsv'
            or any(output.is_relative_to(path.resolve()) for path in protected)):
        parser.error('--output must be a .tsv file under this repository, outside sources and submodules')
    if not core_dir.is_dir():
        parser.error(f'Core directory not found: {core_dir}; initialize the submodule or pass --core-dir')
    paths = sorted(core_dir.rglob('*.ly'))
    if not paths:
        parser.error(f'No .ly files found under {core_dir}')
    try:
        sources = {
            (path.relative_to(REPO_ROOT).as_posix() if path.is_relative_to(REPO_ROOT) else path.as_posix()):
            path.read_text(encoding='utf-8')
            for path in paths
        }
        rows = select_songs(sources, current_year=datetime.now(ZoneInfo('America/Los_Angeles')).year)
        if not rows:
            parser.error(f'No song files with headerTitle found under {core_dir}')
        output.parent.mkdir(parents=True, exist_ok=True)
        with output.open('w', encoding='utf-8', newline='') as handle:
            write_tsv(rows, handle)
    except (OSError, UnicodeError) as error:
        parser.error(str(error))
    song_files = sum(len(row.source_paths) for row in rows)
    counts = Counter(row.bucket for row in rows)
    print(REVIEW_NOTICE)
    print(f'files: {len(paths)}; song files: {song_files}; skipped (no headerTitle): {len(paths) - song_files}')
    print(f'songs: {len(rows)}')
    for bucket in BUCKETS:
        print(f'{bucket}: {counts[bucket]}')
    candidates = sum(row.candidate for row in rows)
    print(f'candidates: {candidates}; excluded: {len(rows) - candidates}')
    print(f'output: {output}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
