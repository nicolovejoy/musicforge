#!/usr/bin/env python3
"""
Local PDF pre-warm CLI (#248 phase 1).

Compiles chart PDFs on owned hardware and uploads them to the S3 cache with
the exact metadata the backend's cache-hit check expects
(_handle_lilypond_generate, app.py ~line 1315: HEAD + includeVersion/
coreModified/crop match), so Fly serves a hit instead of paying to compile.

Cache-key/metadata parity is NOT reimplemented here. This script imports and
calls app.py's own functions directly:

  _validate_generate_request   — same request-body validation as the live
                                  POST /api/v2/generate endpoint
  _load_song_metadata          — same Firestore/catalog.db song lookup
  _compute_lilypond_cache_target — same S3 bucket/key + includeVersion/
                                  coreModified computation (#248 extraction)
  _lilypond_cache_stale_reason — same hit-vs-stale comparison (#248 extraction)
  _handle_lilypond_generate    — the actual compile + S3 upload, unmodified

so the live endpoint and this CLI always agree, by construction, on where a
chart's cache entry belongs and what its metadata should be. If a future
backend refactor removes any of those functions, main() refuses to run rather
than fall back to a hand-duplicated key formula (a near-miss key/metadata
computation would upload objects that silently poison the cache).

DRY RUN BY DEFAULT: without --apply, only HEAD-checks S3 (read-only) and
reports what would be compiled/uploaded — the exact S3 key, expected
metadata, and whether the object is already a hit. Pass --apply to actually
compile and upload.

Usage:
    # Preview a Firestore setlist's current renditions
    python3 tools/prewarm_pdfs.py --setlist "Eric and Nico"

    # Actually compile + upload
    python3 tools/prewarm_pdfs.py --setlist "Eric and Nico" --apply

    # Disambiguate a duplicate setlist name
    python3 tools/prewarm_pdfs.py --setlist-id 1KphpzgiNoce... --apply

    # A .musicforge.json interchange file instead of Firestore
    python3 tools/prewarm_pdfs.py --interchange setlists/manine-book.musicforge.json

    # Explicit songs, concert pitch treble unless overridden
    python3 tools/prewarm_pdfs.py --title "Autumn Leaves" --title "All of Me"
    python3 tools/prewarm_pdfs.py --title "Autumn Leaves" --key Bb --octave-offset -1

    # A specific instrument transposition/clef (applies to the whole run)
    python3 tools/prewarm_pdfs.py --setlist "Friday Gig" --transposition Bb --clef treble

    # Cap the run — use this for a first real --apply test
    python3 tools/prewarm_pdfs.py --setlist "Eric and Nico" --apply --limit 1

Requires:
    GOOGLE_APPLICATION_CREDENTIALS pointing at a service-account JSON with
    Firestore read access to the jazz-picker project. Song lookups
    (_load_song_metadata) must hit the SAME Firestore project the live
    backend reads, or coreModified won't line up — see ~/.secrets/
    (secrets_path memory: jazz-picker-firebase-adminsdk-fbsvc-...json).

    AWS credentials with s3:HeadObject (dry run) and s3:PutObject (--apply)
    on musicforge-pdfs / musicforge-custom-pdfs (bucket chosen automatically
    per song format, same as the backend).

    LilyPond 2.26.0 on PATH for --apply (matches Dockerfile's Fly pin —
    `which lilypond` should resolve to the 2.26.0 install; mismatched
    versions risk rendering drift between a home-warmed chart and Fly's).

    The lilypond-data submodule checked out at HEAD
    (`git submodule update --init lilypond-data`) and a local catalog.db
    built from it (`python3 build_catalog.py --ranges-file
    lilypond-data/Wrappers/range-data.txt --custom-dir custom-charts`) —
    otherwise includeVersion won't match what's live, and every upload will
    (safely) come back CacheStale on the next real request instead of being
    a genuine hit.
"""

import argparse
import json
import os
import sys
import time
from collections import Counter
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent

# Functions this tool depends on existing, unmodified, on app.py — see the
# module docstring. Checked at startup so a future backend refactor that
# removes/renames them makes this tool refuse to run instead of silently
# reimplementing (and potentially drifting from) the cache-key logic.
REQUIRED_BACKEND_ATTRS = (
    '_validate_generate_request',
    '_load_song_metadata',
    '_compute_lilypond_cache_target',
    '_lilypond_cache_stale_reason',
    '_handle_lilypond_generate',
)


# ---------------------------------------------------------------------------
# Pure logic — task construction from setlist/interchange data, no I/O.
# Unit-tested in test_prewarm_pdfs.py without importing app.py or touching
# Firestore/S3/LilyPond.
# ---------------------------------------------------------------------------

def missing_backend_attrs(backend):
    """Pure: which REQUIRED_BACKEND_ATTRS is `backend` missing, if any."""
    return [name for name in REQUIRED_BACKEND_ATTRS if not hasattr(backend, name)]


def task_from_setlist_item(item, transposition, clef):
    """Pure: turn one Firestore SetlistItem dict into a prewarm task.

    Returns None for set breaks and items with no title (nothing to warm).
    Otherwise returns a task dict; if neither rendition.concertKey nor the
    legacy top-level concertKey is set, the task carries a 'skip_reason'
    instead of being silently dropped — this is the P0 "why do setlist items
    get created with empty concertKey" data-integrity gap
    (tools/inspect_setlists.py NO_KEY_ANYWHERE), worth surfacing, not hiding.

    rendition.options -> task['params'] and rendition.lyricsLanguage folds
    into params as 'lyricsLanguage', mirroring the frontend's
    renditionToGenerateParams (frontend/src/types/chartRendition.ts). Falls
    back to legacy top-level concertKey/octaveOffset/params/lyricsLanguage
    when `rendition` itself is absent (pre-Phase-2 docs).

    A missing octaveOffset means concert pitch (0), NOT auto-calculate —
    per feedback_setlist_octave_semantic (design decision, not a bug): this
    tool never guesses an octave the way the live /generate endpoint's
    instrument_label auto-octave path can.
    """
    if item.get('isSetBreak') or item.get('break'):
        return None
    title = (item.get('songTitle') or '').strip()
    if not title:
        return None

    rendition = item.get('rendition') if isinstance(item.get('rendition'), dict) else None

    concert_key = ''
    if rendition and rendition.get('concertKey'):
        concert_key = str(rendition['concertKey'])
    elif item.get('concertKey'):
        concert_key = str(item['concertKey'])
    concert_key = concert_key.strip().lower()

    octave_offset = None
    if rendition and rendition.get('octaveOffset') is not None:
        octave_offset = rendition['octaveOffset']
    elif rendition is None and item.get('octaveOffset') is not None:
        octave_offset = item['octaveOffset']
    if octave_offset is None:
        octave_offset = 0
    try:
        octave_offset = int(octave_offset)
    except (TypeError, ValueError):
        octave_offset = 0

    if rendition is not None:
        options = rendition.get('options')
        lyrics_language = rendition.get('lyricsLanguage')
    else:
        options = item.get('params')
        lyrics_language = item.get('lyricsLanguage')
    params = dict(options) if isinstance(options, dict) else {}
    if lyrics_language and 'lyricsLanguage' not in params:
        params['lyricsLanguage'] = lyrics_language

    task = {
        'title': title,
        'concert_key': concert_key,
        'octave_offset': octave_offset,
        'params': params,
        'transposition': transposition,
        'clef': clef,
    }
    if not concert_key:
        task['skip_reason'] = 'no concertKey on setlist item (rendition and legacy both empty)'
    return task


def task_from_interchange_song(song, transposition, clef, display_to_lily):
    """Pure: turn one .musicforge.json song entry into a prewarm task.

    `display_to_lily` is injected (rather than imported from transpose_chart
    directly) so this stays testable without a backend import. Concert key
    conversion: interchange keys are ASCII ("Bb", "Gm", "F#"); the generate
    endpoint wants a bare lowercase LilyPond pitch class ("bf", "g", "fs") —
    display_to_lily also strips the minor 'm' suffix, which is correct here:
    LilyPond standard/custom charts bake major/minor into the Core file, not
    into the wrapper's whatKey.

    Returns concert_key='' when the entry has no `key` field — per
    INTERCHANGE_FORMAT.md, that means "use the catalog default key", which
    requires a catalog lookup this pure function deliberately doesn't do;
    the caller (resolve_tasks) fills it in.

    Legacy `params` as a string array (INTERCHANGE_FORMAT.md backward-compat)
    is converted to {name: True} per entry.
    """
    if song.get('break'):
        return None
    title = (song.get('title') or '').strip()
    if not title:
        return None

    key_ascii = song.get('key')
    concert_key = display_to_lily(key_ascii) if key_ascii else ''

    octave_offset = song.get('octave')
    if octave_offset is None:
        octave_offset = 0
    try:
        octave_offset = int(octave_offset)
    except (TypeError, ValueError):
        octave_offset = 0

    raw_params = song.get('params')
    if isinstance(raw_params, list):
        params = {name: True for name in raw_params}
    elif isinstance(raw_params, dict):
        params = dict(raw_params)
    else:
        params = {}

    language = song.get('language')
    if language and 'lyricsLanguage' not in params:
        params['lyricsLanguage'] = language

    return {
        'title': title,
        'concert_key': concert_key,
        'octave_offset': octave_offset,
        'params': params,
        'transposition': transposition,
        'clef': clef,
    }


def build_request_body(task):
    """Pure: task dict -> the JSON body POST /api/v2/generate expects.

    Field names/shape must match _validate_generate_request's data.get(...)
    calls exactly (song, concert_key, transposition, clef, octave_offset,
    params) — that function is reused verbatim, not reimplemented.
    """
    return {
        'song': task['title'],
        'concert_key': task['concert_key'],
        'transposition': task['transposition'],
        'clef': task['clef'],
        'octave_offset': task['octave_offset'],
        'params': task['params'],
    }


def parse_param_flags(param_flags):
    """Pure: ['whatClef=alto', 'useAlternateChords=true'] -> dict.

    'true'/'false' (any case) parse as bool; everything else stays a string.
    Raises ValueError on a flag without '='.
    """
    params = {}
    for flag in param_flags:
        if '=' not in flag:
            raise ValueError(f'--param must be NAME=VALUE, got {flag!r}')
        name, value = flag.split('=', 1)
        if value.lower() in ('true', 'false'):
            value = value.lower() == 'true'
        params[name] = value
    return params


def format_result_row(result):
    """Pure: one task's process_task() result -> a printable summary line."""
    status = result.get('status', '?')
    title = result.get('title', '?')
    key = result.get('concert_key') or ''
    line = f"{status:<26} {title:<38} [{key}]"
    if result.get('s3_key'):
        line += f"  s3://{result.get('s3_bucket')}/{result['s3_key']}"
    if result.get('stale_reason'):
        line += f"  ({result['stale_reason']})"
    if result.get('detail'):
        line += f"  detail={result['detail']}"
    if result.get('url'):
        url = result['url']
        line += f"  url={url[:70]}{'…' if len(url) > 70 else ''}"
    return line


# ---------------------------------------------------------------------------
# I/O — Firestore, catalog.db, S3, LilyPond compile. app.py is imported
# lazily (inside _load_backend, called only from main()) so everything above
# stays importable/testable without credentials or a working-directory change.
# ---------------------------------------------------------------------------

def _load_backend():
    os.chdir(REPO_ROOT)
    if str(REPO_ROOT) not in sys.path:
        sys.path.insert(0, str(REPO_ROOT))
    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit(
            'GOOGLE_APPLICATION_CREDENTIALS must point to a jazz-picker service-account JSON.\n'
            'Song lookups (coreModified) must come from the same Firestore project the live\n'
            'backend reads, or an upload could carry the wrong metadata. See the secrets_path\n'
            'memory (~/.secrets/jazz-picker-firebase-adminsdk-fbsvc-...json) and export it, e.g.:\n'
            '  export GOOGLE_APPLICATION_CREDENTIALS=~/.secrets/jazz-picker-firebase-adminsdk-fbsvc-56492159ba.json'
        )
    import app as backend  # noqa: E402  (import after chdir/env setup — mirrors tools/purge_song_cache.py)
    return backend


def load_setlist_items(backend, name=None, setlist_id=None):
    """Fetch one Firestore setlist's items array by name or doc id."""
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


def load_interchange_songs(path):
    with open(path) as f:
        data = json.load(f)
    return data.get('songs') or []


def resolve_default_key(backend, title):
    """Look up a song's catalog default key (lowercase lily pitch class)."""
    default_key, _transposition, _octave = backend.db.get_song_default_key(title)
    return (default_key or '').lower()


def process_task(backend, task, apply):
    """Validate, compute the cache target, HEAD-check S3, and — only in
    apply mode, and only on a real miss/stale — compile + upload via the
    backend's own _handle_lilypond_generate.

    Returns a result dict for reporting; never raises for an individual
    song's problems (invalid params, song not found, etc.) so one bad task
    doesn't abort the whole run.
    """
    result = {'title': task['title'], 'concert_key': task.get('concert_key')}

    with backend.app.app_context():
        body = build_request_body(task)
        req_args, err = backend._validate_generate_request(body)
        if err:
            resp, _status = err
            result['status'] = 'INVALID_REQUEST'
            result['detail'] = resp.get_json()
            return result

        song_meta = backend._load_song_metadata(req_args['song_title'])
        if song_meta is None:
            result['status'] = 'NOT_FOUND'
            return result

        if song_meta['fmt'] not in ('standard', 'custom'):
            result['status'] = 'SKIPPED'
            result['detail'] = f"format={song_meta['fmt']} (not a LilyPond chart — this tool only pre-warms standard/custom)"
            return result

        wrapper_params = req_args['wrapper_params']
        available_params = song_meta['available_params']
        if wrapper_params:
            invalid = [p for p in wrapper_params if p not in available_params]
            if invalid:
                result['status'] = 'INVALID_PARAMS'
                result['detail'] = invalid
                return result

        target = backend._compute_lilypond_cache_target(req_args, song_meta)
        if target is None:
            result['status'] = 'NO_CORE_FILE'
            return result

        result['s3_bucket'] = target['s3_bucket']
        result['s3_key'] = target['s3_key']
        result['include_version'] = target['include_version']
        result['core_modified'] = target['core_modified']

        if backend.s3_client is None:
            result['status'] = 'NO_S3_CLIENT'
            return result

        from botocore.exceptions import ClientError
        try:
            head = backend.s3_client.head_object(Bucket=target['s3_bucket'], Key=target['s3_key'])
            metadata = head.get('Metadata', {})
            stale_reason = backend._lilypond_cache_stale_reason(target, metadata)
            if stale_reason is None:
                result['status'] = 'HIT'
                return result
            result['stale_reason'] = stale_reason
            miss_kind = 'STALE'
        except ClientError as e:
            if e.response['Error']['Code'] == '404':
                miss_kind = 'MISS'
            else:
                result['status'] = 'HEAD_ERROR'
                result['detail'] = str(e)
                return result

        if not apply:
            result['status'] = f'WOULD_COMPILE_{miss_kind}'
            return result

        start_time = time.time()
        resp = backend._handle_lilypond_generate(req_args, song_meta, start_time)
        flask_resp, status_code = resp if isinstance(resp, tuple) else (resp, 200)
        data = flask_resp.get_json()
        if status_code != 200:
            result['status'] = 'COMPILE_ERROR'
            result['detail'] = data.get('details') or data.get('error')
        else:
            result['status'] = 'HIT' if data.get('cached') else 'UPLOADED'
            result['url'] = data.get('url')
        return result


def resolve_tasks(backend, args):
    tasks = []

    if args.setlist or args.setlist_id:
        items = load_setlist_items(backend, args.setlist, args.setlist_id)
        for item in items:
            task = task_from_setlist_item(item, args.transposition, args.clef)
            if task is not None:
                tasks.append(task)

    if args.interchange:
        songs = load_interchange_songs(args.interchange)
        for song in songs:
            task = task_from_interchange_song(song, args.transposition, args.clef, backend.display_to_lily)
            if task is None:
                continue
            if not task['concert_key']:
                task['concert_key'] = resolve_default_key(backend, task['title'])
                if not task['concert_key']:
                    task['skip_reason'] = 'no key given and no catalog default key found'
            tasks.append(task)

    if args.title:
        try:
            explicit_params = parse_param_flags(args.param)
        except ValueError as e:
            sys.exit(str(e))
        explicit_key = backend.display_to_lily(args.key) if args.key else ''
        for title in args.title:
            task = {
                'title': title,
                'concert_key': explicit_key,
                'octave_offset': args.octave_offset,
                'params': dict(explicit_params),
                'transposition': args.transposition,
                'clef': args.clef,
            }
            if not task['concert_key']:
                task['concert_key'] = resolve_default_key(backend, title)
                if not task['concert_key']:
                    task['skip_reason'] = 'no --key given and no catalog default key found'
            tasks.append(task)

    return tasks


def main():
    ap = argparse.ArgumentParser(
        description='Pre-warm the S3 LilyPond PDF cache from a local compile (#248).',
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    ap.add_argument('--setlist', help='Firestore setlist name (case-insensitive exact match)')
    ap.add_argument('--setlist-id', help='Firestore setlist doc id (use when --setlist is ambiguous)')
    ap.add_argument('--interchange', help='.musicforge.json interchange file path')
    ap.add_argument('--title', action='append', default=[], help='Explicit song title (repeatable)')
    ap.add_argument('--key', help='ASCII concert key for --title entries, e.g. Bb, F#, Gm (default: catalog default key)')
    ap.add_argument('--octave-offset', type=int, default=0, help='Octave offset for --title entries (default: 0)')
    ap.add_argument('--param', action='append', default=[], metavar='NAME=VALUE',
                     help='Wrapper param for --title entries, repeatable (e.g. --param whatClef=alto)')
    ap.add_argument('--transposition', choices=['C', 'Bb', 'Eb'], default='C',
                     help='Instrument transposition for the whole run (default: C, concert pitch)')
    ap.add_argument('--clef', choices=['treble', 'bass'], default='treble',
                     help='Clef for the whole run (default: treble)')
    ap.add_argument('--limit', type=int, help='Cap the number of tasks processed')
    ap.add_argument('--apply', action='store_true', help='Compile + upload for real. Default: dry run.')
    args = ap.parse_args()

    if args.interchange:
        args.interchange = str(Path(args.interchange).resolve())  # resolve before chdir in _load_backend

    if not (args.setlist or args.setlist_id or args.interchange or args.title):
        ap.error('one of --setlist / --setlist-id / --interchange / --title is required')

    backend = _load_backend()

    missing = missing_backend_attrs(backend)
    if missing:
        sys.exit(
            f'Refusing to run — app.py is missing {missing}.\n'
            'This tool only ever reuses the backend\'s own cache-key/compile functions and\n'
            'never reimplements them (a hand-duplicated key formula risks uploading near-miss\n'
            'objects that silently poison the cache). Update this tool to match the current\n'
            'app.py shape before pre-warming.'
        )

    if (args.setlist or args.setlist_id) and backend.firestore_db is None:
        sys.exit('Firestore not initialized (check GOOGLE_APPLICATION_CREDENTIALS) — required for --setlist lookups.')

    if args.apply and backend.s3_client is None:
        print('WARNING: no S3 client (check AWS credentials) — --apply will compile locally '
              'but every upload will be skipped; nothing will land in the cache.')

    tasks = resolve_tasks(backend, args)
    if args.limit is not None:
        tasks = tasks[:args.limit]

    mode = 'APPLY' if args.apply else 'DRY RUN (pass --apply to compile + upload)'
    print(f'=== prewarm_pdfs — {mode} ===')
    print(f'{len(tasks)} task(s)\n')

    counts = Counter()
    for task in tasks:
        if task.get('skip_reason'):
            print(f"{'SKIP':<26} {task['title']:<38} {task['skip_reason']}")
            counts['SKIP'] += 1
            continue
        result = process_task(backend, task, args.apply)
        counts[result['status']] += 1
        print(format_result_row(result))

    print()
    print('-' * 70)
    for status, n in sorted(counts.items()):
        print(f'{status:<26} {n}')
    if not args.apply:
        print('\nDry run — re-run with --apply to compile + upload.')


if __name__ == '__main__':
    main()
