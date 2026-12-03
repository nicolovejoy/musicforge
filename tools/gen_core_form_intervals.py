#!/usr/bin/env python3
"""Generate tools/core_form_intervals.json: interval set -> BarStock display name.

Compiles `\\chordmode { c1 c1<suffix> ... }` once through lilypond/core-form.ily,
for the bare triad, every suffix of QUALITY_TO_DISPLAY in order, then every
suffix of EXTRA_QUALITIES, one chord per bar, and records the interval set of
each logged chord. When two suffixes give one interval set with different
display names, the first in that order is kept (or the one PREFERRED names) and
the others are listed in `collisions`. The suffix list itself is written as
`suffixes`, so a test with no LilyPond can tell when the file is stale.

Usage:
    python tools/gen_core_form_intervals.py           # write the file
    python tools/gen_core_form_intervals.py --check   # exit 1 if it differs
"""

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
REPO_ROOT = TOOLS.parent
if str(TOOLS) not in sys.path:
    sys.path.insert(0, str(TOOLS))

from core_form_chords import TABLE_PATH, interval_key, parse_pitches  # noqa: E402
from ly_to_barstock import QUALITY_TO_DISPLAY  # noqa: E402

CORE_FORM = REPO_ROOT / 'lilypond' / 'core-form.ily'

# Suffixes seen in Eric's Cores that QUALITY_TO_DISPLAY does not name. They
# live here, not there: that table's order drives tools/ly_to_barstock.py's
# converter, whose output this table must not change. Each display name needs
# a DISPLAY_TO_KIND entry in core_form_chords.py.
EXTRA_QUALITIES = [
    (':5', '5'),                 # It's Different for Girls, Amie
    (':maj7.5+', 'maj7#5'),      # It Never Entered My Mind, 502 Blues, Lucky Southern
    (':m9.7+', 'mM9'),           # Django, The Pink Panther (as m7+.9)
    (':m7.5-.11', 'm11b5'),      # Small Day Tomorrow, Devil May Care
    (':13.9-.5-', '13b9b5'),     # Hot House, Tin Tin Deo
]


# Where two suffixes give one interval set, the first in order is kept unless
# the set is named here. 0,2,7 has no third, so it is sus2, not add9 (whose
# one use in the Cores is written `:sus2`).
PREFERRED = {'0,2,7': 'sus2'}


def suffixes():
    return [('', '')] + list(QUALITY_TO_DISPLAY) + EXTRA_QUALITIES


def chord_lines(suffix_list):
    """Compile every suffix on C; return the logged (pitches, flags, octavations)
    per chord."""
    lilypond = shutil.which('lilypond')
    if lilypond is None:
        sys.exit('gen_core_form_intervals: lilypond is not on PATH')
    music = ' '.join(f'c1{suffix}' for suffix, _ in suffix_list)
    source = (
        '\\version "2.26.0"\n'
        '\\include "english.ly"\n'
        f'\\include "{CORE_FORM}"\n'
        f'\\score {{ \\new ChordNames \\chordmode {{ {music} }} \\layout {{ }} }}\n'
    )
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / 'intervals.ly').write_text(source)
        run = subprocess.run(
            [lilypond, '-dno-print-pages', '-o', 'intervals', 'intervals.ly'],
            cwd=tmp, capture_output=True, text=True)
        if run.returncode != 0:
            sys.exit(f'gen_core_form_intervals: lilypond failed\n{run.stderr}')
        log = (Path(tmp) / 'intervals.form.tsv').read_text()
    lines = []
    for line in log.splitlines():
        cols = line.split('\t')
        if cols[1] == 'chord':
            lines.append((cols[5], cols[6], cols[7]))
    if len(lines) != len(suffix_list):
        sys.exit(f'gen_core_form_intervals: {len(suffix_list)} chords written, '
                 f'{len(lines)} logged')
    return lines


def build():
    suffix_list = suffixes()
    table = {}
    names = {}  # interval set -> every display name that gave it, in order
    for (_suffix, display), fields in zip(suffix_list, chord_lines(suffix_list)):
        key = interval_key(parse_pitches(*fields))
        table.setdefault(key, display)
        if display not in names.setdefault(key, []):
            names[key].append(display)
    for key, display in PREFERRED.items():
        if display not in names.get(key, []):
            sys.exit(f'gen_core_form_intervals: no suffix gives {display!r} for {key}')
        table[key] = display
    collisions = [{'key': key, 'kept': table[key], 'dropped': [d for d in found if d != table[key]]}
                  for key, found in names.items() if len(found) > 1]
    return {'table': table, 'collisions': collisions, 'suffixes': [list(s) for s in suffix_list]}


def render(data):
    return json.dumps(data, indent=2, ensure_ascii=False) + '\n'


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--check', action='store_true',
                        help='exit 1 if the file on disk differs from what would be written')
    args = parser.parse_args(argv)
    text = render(build())
    if args.check:
        on_disk = TABLE_PATH.read_text() if TABLE_PATH.exists() else None
        if on_disk != text:
            print(f'{TABLE_PATH.name} is out of date: run {Path(__file__).name}', file=sys.stderr)
            return 1
        return 0
    TABLE_PATH.write_text(text)
    print(f'wrote {TABLE_PATH}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
