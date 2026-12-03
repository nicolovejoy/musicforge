#!/usr/bin/env python3
"""
Materialize derived BarStock charts from LilyPond songs into Firestore (#267 P2).

For each resolved song (standard/custom LilyPond format), converts its Core
.ly file via tools/ly_to_barstock.py, gates the result through the QA harness
(tools/ly_to_barstock_qa.py — same checks used to validate the P1 corpus run),
and — only in --apply mode, and only for conversions that pass QA — writes a
read-only derived barstock document to a Firestore collection SEPARATE from
`publishedSongs` (default: `derivedCharts`).

Why a separate collection, not a second `publishedSongs` doc with the same
title: "Song identity = title string. Unique identifier across catalog,
setlists, interchange, Groove Sync" (CLAUDE.md). A derived chart shares its
title with its LilyPond source by design (docs/archive.md: "one
song, two charts, same songID") — a second publishedSongs doc with that same
title would break every title-keyed lookup (get_published_song, catalog
listing, search, dedupe). `derivedCharts` is Firestore-adjacent storage in
the same project/database, so it rides the same offline persistence (web
IndexedDB, iOS Firestore offline) the plan doc calls for, without touching
any existing publishedSongs read path. Wiring a real chart-switcher UI that
queries this collection is P3 (out of scope here) — see docs/archive.md.

Conversion quality gate (conservative by design): a song materializes only
when ly_to_barstock_qa.evaluate_song() reports ALL SIX checks passing (runs,
valid_barstock, headers, section_coverage, bar_count, lyrics) — the same gate
that separates the P1 corpus's 746 clean conversions from its 72 residual
bar_count warnings. A camp singer should see either a clean chart or the PDF,
never a chart with dropped sections or misaligned lyrics. Pass
--include-partial to force-materialize QA-failing songs anyway (their full
check results still land in the doc's `qaChecks` field either way, and
`warnings` carries any converter-level `# WARNING:` notes — stripped out of
the stored `chartContent` itself so they never render to a user).

This is a black-box wrapper: it imports and calls ly_to_barstock.py,
ly_to_barstock_qa.py, and app.py's own Firestore lookup (_load_song_metadata)
as-is. It does not reimplement the converter, the QA checks, or the
Firestore/catalog.db song-lookup fallback logic.

DRY RUN BY DEFAULT: without --apply, prints what would be written (doc id,
collection, QA pass/fail, warning count) and touches no Firestore write path.
Pass --apply to actually upsert documents. NEVER run --apply against prod
without an explicit go-ahead — this writes to the same Firestore project
prod reads from.

Usage:
    # Preview the pilot scope (Nico's "Singing" setlist, the camp proxy per
    # docs/archive.md "Scope order")
    python3 tools/materialize_barstock_derived.py --setlist "Singing"

    # Actually write derived docs
    python3 tools/materialize_barstock_derived.py --setlist "Singing" --apply

    # Disambiguate a duplicate setlist name
    python3 tools/materialize_barstock_derived.py --setlist-id abc123 --apply

    # Explicit songs
    python3 tools/materialize_barstock_derived.py --title "All of Me" --title "Autumn Leaves"

    # Force through QA-failing conversions too (still recorded as such)
    python3 tools/materialize_barstock_derived.py --setlist "Singing" --include-partial

    # Cap the run
    python3 tools/materialize_barstock_derived.py --setlist "Singing" --apply --limit 1

Requires:
    GOOGLE_APPLICATION_CREDENTIALS pointing at a service-account JSON with
    Firestore access to the jazz-picker project — see ~/.secrets/ (secrets_path
    memory: jazz-picker-firebase-adminsdk-fbsvc-...json). Firestore is required
    (not just preferred): materialization needs each source song's Firestore
    doc (composer/defaultKey/timeSignature/tempoBpm/songID) as the metadata
    template for its derived chart, and writes derived docs to Firestore.

    The lilypond-data submodule checked out (`git submodule update --init
    lilypond-data`) so Core .ly files are present to convert.
"""

import argparse
import os
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
for _p in (REPO_ROOT, REPO_ROOT / 'tools'):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from ly_to_barstock import convert_ly_to_barstock  # noqa: E402
from ly_to_barstock_qa import evaluate_song  # noqa: E402

# Bump when ly_to_barstock.py's output shape changes materially (new section
# handling, different lyric alignment, etc.) — stored on every doc so a future
# re-materialization pass can find/re-run everything produced by an older
# converter version without re-diffing content.
CONVERTER_VERSION = 'ly_to_barstock@267-p1'

DEFAULT_COLLECTION = 'derivedCharts'

# Functions this tool depends on existing, unmodified, on app.py. Checked at
# startup so a future backend refactor that removes/renames them makes this
# tool refuse to run instead of silently reimplementing (and potentially
# drifting from) the song-lookup logic. Mirrors tools/prewarm_pdfs.py.
REQUIRED_BACKEND_ATTRS = (
    '_load_song_metadata',
    'slugify',
)


# ---------------------------------------------------------------------------
# Pure logic — no I/O. Testable without Firestore/credentials.
# ---------------------------------------------------------------------------

def missing_backend_attrs(backend):
    """Pure: which REQUIRED_BACKEND_ATTRS is `backend` missing, if any."""
    return [name for name in REQUIRED_BACKEND_ATTRS if not hasattr(backend, name)]


def titles_from_setlist_items(items):
    """Pure: Firestore setlist items -> ordered, deduped song titles.

    Skips set breaks and blank titles. A title repeated across sets (or sets
    within the same setlist) is materialized once, in its first-seen order.
    """
    seen = set()
    titles = []
    for item in items:
        if item.get('isSetBreak') or item.get('break'):
            continue
        title = (item.get('songTitle') or '').strip()
        if not title or title in seen:
            continue
        seen.add(title)
        titles.append(title)
    return titles


def resolve_core_path(fmt, core_files, lilypond_data_dir, custom_charts_dir):
    """Pure: map a song's format + core_files[0] to its Core .ly filesystem
    path. Mirrors the include-path convention app.py's
    generate_wrapper_content uses ('../Core/<file>' for standard relative to
    lilypond-data/Wrappers, '../../custom-charts/Core/<file>' for custom) —
    standard Core files live under lilypond-data/Core, custom under
    custom-charts/Core. Returns None when the format has no single Core file
    to convert (barstock is already a chart; pdf-upload has no source at
    all) or core_files is empty.
    """
    if fmt not in ('standard', 'custom'):
        return None
    if not core_files:
        return None
    base = custom_charts_dir if fmt == 'custom' else lilypond_data_dir
    return str(Path(base) / 'Core' / core_files[0])


def derived_doc_id(song_id, title, slugify):
    """Pure: deterministic derivedCharts doc id for a source song. Prefers
    songID (stable across title edits, #223); falls back to a slug of the
    title for pre-songID catalog entries. `slugify` is injected (app.py's
    own function) rather than reimplemented."""
    if song_id:
        return f'{song_id}-derived'
    return f'{slugify(title)}-derived'


def strip_warning_comments(text):
    """Pure: drop '# WARNING: ...' lines ly_to_barstock.py embeds as chart
    comments. They're QA/engineering notes (the same content lands
    structurally in the doc's `warnings` field) — a camp singer reading a
    derived chart should never see them. Barstock '#' lines are comments
    (ignored by the parser) either way, so leaving them in would be harmless
    to rendering, but stripping keeps the stored chartContent clean.
    """
    return '\n'.join(
        line for line in text.split('\n') if not line.startswith('# WARNING:')
    )


def build_derived_doc(song_doc, fmt, title, chart_text, warnings, qa_checks, core_file, now):
    """Pure: assemble one derivedCharts Firestore document.

    Mirrors the barstock-relevant fields of FirestorePublishedSong
    (song_types.py) — format/defaultKey/composer/timeSignature/tempoBpm/
    chartContent — so the existing barstock viewers (web BarstockViewer, iOS
    BarstockChartView) can render this doc with no new parsing path once a
    future chart-switcher (#267 P3) surfaces it, plus derived-chart-specific
    linkage/audit fields (derived, sourceSongId/sourceTitle/sourceFormat/
    sourceCoreFile/sourceCoreModified, warnings, qaChecks, converterVersion).

    `song_doc` is the source LilyPond song's own Firestore publishedSongs
    doc (from _load_song_metadata's song_doc) — always non-None by the time
    this is called; main() refuses to run without Firestore.
    """
    return {
        'title': title,
        'format': 'barstock',
        'derived': True,
        'ownerId': None,
        'sourceSongId': song_doc.get('songID'),
        'sourceTitle': title,
        'sourceFormat': fmt,
        'sourceCoreFile': core_file,
        'sourceCoreModified': song_doc.get('coreModified'),
        'defaultKey': song_doc.get('defaultKey'),
        'composer': song_doc.get('composer'),
        'timeSignature': song_doc.get('timeSignature'),
        'tempoBpm': song_doc.get('tempoBpm'),
        'chartContent': chart_text,
        'warnings': warnings,
        'qaChecks': qa_checks,
        'converterVersion': CONVERTER_VERSION,
        'audiences': ['public'],
        'generatedAt': now,
        'updatedAt': now,
    }


def format_result_row(result):
    """Pure: one title's process_title() result -> a printable summary line."""
    status = result.get('status', '?')
    title = result.get('title', '?')
    line = f"{status:<20} {title:<38}"
    if result.get('doc_id'):
        line += f"  {result['collection']}/{result['doc_id']}"
    if result.get('qa_passed') is not None:
        line += f"  qa={'PASS' if result['qa_passed'] else 'FAIL'}"
    if result.get('warnings'):
        line += f"  warnings={len(result['warnings'])}"
    if result.get('detail'):
        detail = str(result['detail'])
        line += f"  ({detail[:120]}{'...' if len(detail) > 120 else ''})"
    return line


# ---------------------------------------------------------------------------
# I/O — Firestore, filesystem. app.py is imported lazily (inside
# _load_backend, called only from main()) so everything above stays
# importable/testable without credentials or a working-directory change.
# ---------------------------------------------------------------------------

def _load_backend():
    os.chdir(REPO_ROOT)
    if str(REPO_ROOT) not in sys.path:
        sys.path.insert(0, str(REPO_ROOT))
    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit(
            'GOOGLE_APPLICATION_CREDENTIALS must point to a jazz-picker service-account JSON.\n'
            'Materialization reads each source song\'s Firestore doc for its metadata template\n'
            'and writes derived docs to Firestore — see the secrets_path memory\n'
            '(~/.secrets/jazz-picker-firebase-adminsdk-fbsvc-...json) and export it, e.g.:\n'
            '  export GOOGLE_APPLICATION_CREDENTIALS=~/.secrets/jazz-picker-firebase-adminsdk-fbsvc-56492159ba.json'
        )
    import app as backend  # noqa: E402  (import after chdir/env setup — mirrors tools/prewarm_pdfs.py)
    return backend


def load_setlist_items(backend, name=None, setlist_id=None):
    """Fetch one Firestore setlist's items array by name or doc id.
    Self-contained copy of tools/prewarm_pdfs.py's helper of the same name —
    kept independent rather than imported so this tool has no dependency on
    prewarm_pdfs's internals."""
    coll = backend.firestore_db.collection('setlists')
    if setlist_id:
        snap = coll.document(setlist_id).get()
        if not snap.exists:
            sys.exit(f'No setlist with id {setlist_id!r}')
        data = snap.to_dict() or {}
        print(f"Loaded setlist {data.get('name', '?')!r} ({setlist_id})")
        return data.get('items') or []

    docs = list(coll.stream())
    matches = [d for d in docs if (d.to_dict() or {}).get('name', '').strip().lower() == name.strip().lower()]
    if not matches:
        sys.exit(f'No setlist found named {name!r}')
    if len(matches) > 1:
        ids = ', '.join(d.id for d in matches)
        sys.exit(f'Multiple setlists named {name!r} ({len(matches)}) — use --setlist-id: {ids}')
    data = matches[0].to_dict() or {}
    print(f"Loaded setlist {data.get('name', '?')!r} ({matches[0].id})")
    return data.get('items') or []


def process_title(backend, title, args):
    """Resolve, convert, QA-gate, and (if --apply) write the derived chart
    for one song title. Never raises for an individual song's problems, so
    one bad title doesn't abort the whole run."""
    result = {'title': title}

    song_meta = backend._load_song_metadata(title)
    if song_meta is None:
        result['status'] = 'NOT_FOUND'
        return result

    fmt = song_meta['fmt']
    if fmt not in ('standard', 'custom'):
        result['status'] = 'SKIPPED'
        result['detail'] = f'format={fmt} (not a LilyPond source — nothing to derive; barstock songs are already a chart)'
        return result

    song_doc = song_meta.get('song_doc')
    if song_doc is None:
        result['status'] = 'NO_FIRESTORE_DOC'
        result['detail'] = 'song resolved only via catalog.db fallback; materialization needs the Firestore doc for metadata'
        return result

    core_path = resolve_core_path(fmt, song_meta['core_files'], backend.LILYPOND_DATA_DIR, backend.CUSTOM_CHARTS_DIR)
    if not core_path or not Path(core_path).is_file():
        result['status'] = 'NO_CORE_FILE'
        result['detail'] = core_path
        return result

    qa_result = evaluate_song(core_path)
    result['qa_checks'] = qa_result.checks
    result['qa_passed'] = qa_result.passed
    if qa_result.error and not qa_result.checks.get('runs', False):
        result['status'] = 'CONVERT_ERROR'
        result['detail'] = qa_result.error
        return result
    if not qa_result.passed and not args.include_partial:
        result['status'] = 'SKIPPED_QA'
        failed = [k for k in qa_result.checks if not qa_result.checks[k]]
        result['detail'] = f"failed: {', '.join(failed)} — " + '; '.join(
            f'{k}={qa_result.details[k]}' for k in failed if k in qa_result.details
        )
        return result

    raw_text, warnings = convert_ly_to_barstock(core_path, report_warnings=True)
    if raw_text.startswith('# ERROR:'):
        result['status'] = 'CONVERT_ERROR'
        result['detail'] = raw_text
        return result

    chart_text = strip_warning_comments(raw_text)
    result['warnings'] = warnings

    doc_id = derived_doc_id(song_doc.get('songID'), title, backend.slugify)
    result['doc_id'] = doc_id
    result['collection'] = args.collection

    if not args.apply:
        result['status'] = 'WOULD_WRITE' if qa_result.passed else 'WOULD_WRITE_PARTIAL'
        return result

    now = datetime.now(timezone.utc)
    doc_data = build_derived_doc(song_doc, fmt, title, chart_text, warnings, qa_result.checks, core_path, now)
    backend.firestore_db.collection(args.collection).document(doc_id).set(doc_data)
    result['status'] = 'WRITTEN' if qa_result.passed else 'WRITTEN_PARTIAL'
    return result


def resolve_titles(backend, args):
    titles = []
    if args.setlist or args.setlist_id:
        items = load_setlist_items(backend, args.setlist, args.setlist_id)
        titles.extend(titles_from_setlist_items(items))
    if args.title:
        for title in args.title:
            if title not in titles:
                titles.append(title)
    return titles


def main():
    ap = argparse.ArgumentParser(
        description='Materialize derived BarStock charts from LilyPond songs into Firestore (#267 P2).',
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    ap.add_argument('--setlist', help='Firestore setlist name (case-insensitive exact match), e.g. "Singing"')
    ap.add_argument('--setlist-id', help='Firestore setlist doc id (use when --setlist is ambiguous)')
    ap.add_argument('--title', action='append', default=[], help='Explicit song title (repeatable)')
    ap.add_argument('--collection', default=DEFAULT_COLLECTION,
                     help=f'Firestore collection to write derived docs to (default: {DEFAULT_COLLECTION})')
    ap.add_argument('--include-partial', action='store_true',
                     help='Materialize songs even when the QA gate fails (default: skip, conservative)')
    ap.add_argument('--limit', type=int, help='Cap the number of titles processed')
    ap.add_argument('--apply', action='store_true', help='Write to Firestore for real. Default: dry run.')
    args = ap.parse_args()

    if not (args.setlist or args.setlist_id or args.title):
        ap.error('one of --setlist / --setlist-id / --title is required')

    backend = _load_backend()

    missing = missing_backend_attrs(backend)
    if missing:
        sys.exit(
            f'Refusing to run — app.py is missing {missing}.\n'
            'This tool only ever reuses the backend\'s own song-lookup logic and never\n'
            'reimplements it. Update this tool to match the current app.py shape first.'
        )

    if backend.firestore_db is None:
        sys.exit('Firestore not initialized (check GOOGLE_APPLICATION_CREDENTIALS) — required for materialization.')

    titles = resolve_titles(backend, args)
    if args.limit is not None:
        titles = titles[:args.limit]

    mode = 'APPLY' if args.apply else 'DRY RUN (pass --apply to write to Firestore)'
    print(f'=== materialize_barstock_derived — {mode} ===')
    print(f'collection={args.collection}  include_partial={args.include_partial}')
    print(f'{len(titles)} title(s)\n')

    counts = Counter()
    for title in titles:
        result = process_title(backend, title, args)
        counts[result['status']] += 1
        print(format_result_row(result))

    print()
    print('-' * 70)
    for status, n in sorted(counts.items()):
        print(f'{status:<20} {n}')
    if not args.apply:
        print('\nDry run — re-run with --apply to write to Firestore.')


if __name__ == '__main__':
    main()
