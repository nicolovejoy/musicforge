#!/usr/bin/env python3
"""
Compile every one of Eric's Cores through the form engravers and write one form file per Core.

Reads catalog.db (built by build_catalog.py) and a checkout of the chart repo
(Core/, Include/). Writes a local directory, ready to copy to the bundle bucket:

    <out>/json/neonscribe/forms/v1/<core sha256>.json   one form file per distinct Core
    <out>/report.json                                   counts, failures, unnamed chords

Rows are selected as tools/stage_device_library.py selects them: a `neonscribe/`
chart_id, a chart_sha256 and a first core_files entry. Each distinct Core is
compiled once, with `lilypond/core-form.ily` included, in a temp folder outside
--repo that links `Core` and `Include`; the log it writes is turned into the
form file by tools/core_form_builder.py. One Core's failure (timeout,
lilypond-exit-<code>, lilypond-start: <errno>, no-log, unreadable-log: <why>,
builder: <message>, hash-mismatch, outside-core, missing-core, unreadable-core:
<errno>, or error: <exception> for anything else) is reported and never stops
the others.

    python3 tools/build_core_forms.py --db catalog.db --repo lilypond-data --out build/core-forms

Exit codes: 0 done (whatever failed, as long as at least --min-forms files were
built); 2 refused (the reason on stderr): bad arguments, an unusable catalog.db,
--out not empty, LilyPond not found, or fewer than --min-forms built, in which
case nothing is left under <out>/json.
"""
import argparse
import errno
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote

TOOLS = Path(__file__).resolve().parent
REPO_ROOT = TOOLS.parent
for p in (str(REPO_ROOT), str(TOOLS)):
    if p not in sys.path:
        sys.path.insert(0, p)

from core_form_builder import UNRESOLVED_REASONS, CoreMeta, build_form, dump_form  # noqa: E402
from tools.stage_device_library import PUBLISHER, StageRefused, _first_core, _read_catalog  # noqa: E402

CORE_FORM = REPO_ROOT / 'lilypond' / 'core-form.ily'
FORMS_PREFIX = Path(PUBLISHER) / 'forms' / 'v1'
DEFAULT_MIN_FORMS = 600
DEFAULT_TIMEOUT = 60
LEADING_EIGHTH_RE = re.compile(r'(?i)\b(refrain)?leadingEighth\s*=\s*##t')
# Eric's switch that keeps B sharp, E sharp, C flat and F flat in a chord root
# (`no-double-accidental-pitch` in Include/utilities.ily).
KEEP_WEIRD_RE = re.compile(r'\bkeepWeirdAccidentals\s*=\s*##t')


class CoreFailed(Exception):
    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


class Refused(Exception):
    pass


def _ly_string(text):
    return text.replace('\\', '\\\\').replace('"', '\\"')


def wrapper_text(core_name, key):
    """The wrapper of the fixtures README, at the catalog's default key (the
    standard wrapper's key, which can differ from the key in the Core's file
    name), a minor key without the `m`."""
    what_key = key[:-1] if key.endswith('m') else key
    return ('\\version "2.26.0"\n'
            '\\include "english.ly"\n'
            'subtitle = "Standard Key"\n'
            f'whatKey = {what_key}\n'
            'whatClef = "treble"\n'
            f'\\include "{_ly_string(str(CORE_FORM))}"\n'
            f'\\include "../Core/{_ly_string(core_name)}"\n')


def _errno_name(e):
    """`EACCES`, `ENOEXEC`: the errno's name, else the exception's class."""
    return errno.errorcode.get(e.errno) or type(e).__name__


def compile_core(core_path, key, work_dir, *, timeout, run=subprocess.run) -> str:
    """Compile one Core in `work_dir` (which holds `Core` and `Include` links and a
    `forms` folder); return the log text or raise CoreFailed(reason)."""
    core_path = Path(core_path)
    forms = Path(work_dir) / 'forms'
    stem = hashlib.sha256(core_path.name.encode('utf-8')).hexdigest()[:24]
    try:
        (forms / f'{stem}.ly').write_text(wrapper_text(core_path.name, key), encoding='utf-8')
    except OSError as e:
        raise CoreFailed(f'wrapper-write: {_errno_name(e)}')
    lilypond = shutil.which('lilypond') or 'lilypond'
    try:
        result = run([lilypond, '-dno-print-pages', '-o', stem, f'{stem}.ly'],
                     cwd=str(forms), timeout=timeout, capture_output=True, text=True)
    except subprocess.TimeoutExpired:
        raise CoreFailed('timeout')
    except OSError as e:  # the binary would not start: EACCES, ENOEXEC, a failed fork
        raise CoreFailed(f'lilypond-start: {_errno_name(e)}')
    if result.returncode != 0:
        raise CoreFailed(f'lilypond-exit-{result.returncode}')
    log = forms / f'{stem}.form.tsv'
    if not log.is_file():
        raise CoreFailed('no-log')
    try:
        return log.read_text(encoding='utf-8')
    except UnicodeDecodeError:
        raise CoreFailed('unreadable-log: not UTF-8')
    except OSError as e:
        raise CoreFailed(f'unreadable-log: {_errno_name(e)}')


def _read_rows(db_path):
    """(rows, include version): the catalog's rows with what a form file needs."""
    _, include_version = _read_catalog(db_path)  # refuses an unusable catalog
    try:
        conn = sqlite3.connect(f'file:{quote(str(db_path))}?mode=ro', uri=True)
        try:
            rows = conn.execute('SELECT title, chart_id, chart_sha256, core_files, default_key, '
                                'time_signature, tempo_bpm FROM songs ORDER BY title').fetchall()
        finally:
            conn.close()
    except sqlite3.Error as e:
        raise StageRefused(f'{Path(db_path).name} is not a readable catalog ({type(e).__name__}: {e})')
    return rows, include_version


def _select(rows, only):
    """One entry per distinct Core hash, from the first row (by title) that names it."""
    cores = {}
    for title, chart_id, chart_sha, core_files, default_key, time_sig, tempo in rows:
        core_name = _first_core(core_files)
        if not (chart_id or '').startswith(f'{PUBLISHER}/') or not chart_sha or not core_name:
            continue
        if only and only.lower() not in (title or '').lower():
            continue
        cores.setdefault(chart_sha, dict(title=title, core=core_name, sha=chart_sha, key=default_key or '',
                                         time=time_sig, tempo=tempo))
    return list(cores.values())


def _one(entry, core_dir, work_dir, include_version, timeout, run):
    """(form dict, None) or (None, reason) for one Core. Nothing raised while
    working on one Core leaves this function: it is that Core's failure."""
    try:
        return _build_one(entry, core_dir, work_dir, include_version, timeout, run)
    except Exception as e:
        return None, f'error: {type(e).__name__}: {e}'


def _build_one(entry, core_dir, work_dir, include_version, timeout, run):
    core_path = (core_dir / entry['core']).resolve()
    if core_dir not in core_path.parents:
        return None, 'outside-core'
    if not core_path.is_file():
        return None, 'missing-core'
    try:
        data = core_path.read_bytes()
    except OSError as e:
        return None, f'unreadable-core: {_errno_name(e)}'
    if hashlib.sha256(data).hexdigest() != entry['sha']:
        return None, 'hash-mismatch'
    try:
        log = compile_core(core_path, entry['key'], work_dir, timeout=timeout, run=run)
    except CoreFailed as e:
        return None, e.reason
    text = data.decode('utf-8', errors='replace')
    meta = CoreMeta(title=entry['title'], key=entry['key'], time=entry['time'], tempo_bpm=entry['tempo'],
                    core_sha256=entry['sha'], include_version=include_version,
                    leading_eighth=bool(LEADING_EIGHTH_RE.search(text)),
                    keep_weird_accidentals=bool(KEEP_WEIRD_RE.search(text)))
    try:
        return build_form(log, meta), None
    except Exception as e:  # any builder defect is this Core's failure, not the run's
        return None, f'builder: {e}'


def _by_count(counter):
    return dict(sorted(counter.items(), key=lambda kv: (-kv[1], kv[0])))


def make_report(n_cores, include_version, built, failed):
    unresolved, unnamed, instructions = Counter(), Counter(), Counter()
    for form in built.values():
        unresolved.update(form['unresolved'])
        for m in form['measures']:
            unnamed.update(h['intervalSet'] for h in m['harmony'] if h['kind'] is None)
        if not form['resolved']:
            instructions.update(t['text'] for t in form['texts'])
    return {
        'cores': n_cores,
        'built': len(built),
        'resolved': sum(1 for f in built.values() if f['resolved']),
        'unresolved': {r: unresolved[r] for r in UNRESOLVED_REASONS if unresolved[r]},
        'failed': sorted(failed, key=lambda f: (f['title'] or '', f['core'])),
        'unnamedChords': _by_count(unnamed),
        'instructions': _by_count(instructions),
        'includeVersion': include_version,
    }


def summary_lines(report):
    lines = [f"{report['cores']} cores, {report['built']} built, {report['resolved']} resolved, "
             f"{len(report['failed'])} failed"]
    for heading, key in (('unresolved', 'unresolved'), ('unnamed interval sets', 'unnamedChords'),
                         ('instructions', 'instructions')):
        lines.append(f'{heading}:')
        lines += [f'  {count:5d}  {text}' for text, count in report[key].items()]
    lines.append('failed:')
    lines += [f"  {f['title']} ({f['core']}): {f['reason']}" for f in report['failed']]
    return lines


def build(db_path, repo, out, *, min_forms, jobs, timeout, only=None, run=subprocess.run):
    """Build every form file; return the report. Raise Refused (or StageRefused)."""
    db_path, repo, out = Path(db_path), Path(repo), Path(out)
    if out.exists() and (not out.is_dir() or any(out.iterdir())):
        raise Refused(f'--out {out} is not empty')
    if shutil.which('lilypond') is None:
        raise Refused('lilypond not found on PATH')
    core_dir, include_dir = (repo / 'Core').resolve(), (repo / 'Include').resolve()
    if not core_dir.is_dir() or not include_dir.is_dir():
        raise Refused(f'{repo} has no Core and Include folders')
    rows, include_version = _read_rows(db_path)
    entries = _select(rows, only)

    work_dir = Path(tempfile.mkdtemp(prefix='core-forms-'))
    try:
        (work_dir / 'Core').symlink_to(core_dir, target_is_directory=True)
        (work_dir / 'Include').symlink_to(include_dir, target_is_directory=True)
        (work_dir / 'forms').mkdir()
        with ThreadPoolExecutor(max_workers=jobs) as pool:
            results = list(pool.map(
                lambda e: _one(e, core_dir, work_dir, include_version, timeout, run), entries))
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)

    built, failed = {}, []
    for entry, (form, reason) in zip(entries, results):
        if form is not None:
            built[entry['sha']] = form
        else:
            failed.append({'title': entry['title'], 'core': entry['core'], 'reason': reason})
    report = make_report(len(entries), include_version, built, failed)

    out.mkdir(parents=True, exist_ok=True)
    (out / 'report.json').write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    if len(built) < min_forms:
        return report, False
    forms_out = out / 'json' / FORMS_PREFIX
    forms_out.mkdir(parents=True)
    for sha, form in sorted(built.items()):
        (forms_out / f'{sha}.json').write_bytes(dump_form(form))
    return report, True


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--db', required=True, help='path to catalog.db')
    ap.add_argument('--repo', required=True, help='path to the chart repo checkout (has Core/ and Include/)')
    ap.add_argument('--out', required=True, help='directory to write into (must not exist or be empty)')
    ap.add_argument('--min-forms', type=int, default=DEFAULT_MIN_FORMS,
                    help=f'refuse when fewer form files than this are built (default {DEFAULT_MIN_FORMS})')
    ap.add_argument('--jobs', type=int, default=os.cpu_count() or 1,
                    help='compiles at once (default: the number of CPUs)')
    ap.add_argument('--timeout', type=float, default=DEFAULT_TIMEOUT,
                    help=f'seconds one compile may take (default {DEFAULT_TIMEOUT})')
    ap.add_argument('--only', help='only the rows whose title holds this text (any case)')
    args = ap.parse_args(argv)
    if args.jobs < 1 or args.timeout <= 0 or args.min_forms < 0:
        ap.error('--jobs must be at least 1, --timeout above 0 and --min-forms not negative')
    return args


def main(argv=None, *, run=subprocess.run) -> int:
    try:
        args = parse_args(argv)
    except SystemExit as e:
        return 2 if e.code else 0
    try:
        report, enough = build(args.db, args.repo, args.out, min_forms=args.min_forms, jobs=args.jobs,
                               timeout=args.timeout, only=args.only, run=run)
    except (Refused, StageRefused) as e:
        print(f'refused: {e}', file=sys.stderr)
        return 2
    print('\n'.join(summary_lines(report)))
    if not enough:
        print(f"refused: {report['built']} form files built, fewer than --min-forms {args.min_forms}: "
              f'nothing written under {Path(args.out) / "json"}', file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
